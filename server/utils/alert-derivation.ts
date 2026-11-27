// 整改预警推导与催办（M3（里程碑 3，整改闭环）工单 07，ARCH-01、义务⑧⑩、D7；模块④「逾期预警＋通知界面」）：
// 口径唯一全列处＝.scratch/rect-m3/spec.md「整改预警与催办（工单 07）」节，此处只摘服务侧行为：
// - 推导（deriveAlerts，只读、不写库——domain-003 同款「推导不回写」，issue 无任何列被写）：
//   对象＝due_on 非空且未关闭未撤销的已入账问题（ledger_status=registered、status<>closed）；
//   剩余天数＝due_on−今天（中国时区日历日，「今天」由调用方传 now 换算——测试可固定日期）；
//   剩余天数命中 notification_thresholds.rectificationDueRemindDays（演示值 [2,5]）为临期（标注档位——
//   命中的最小档：剩 5 天→5 日档、剩 2 天与到期当天→2 日档）；逾期天数命中
//   rectificationOverdueEscalationDays（演示值 [3,7]，已越过的最大阈值）为逾期升级档，其余逾期为普通逾期；
//   配置缺失或取值坏时临期档与升级档失效（只剩普通逾期可推导——沿 M2（里程碑 2，计划与执行）任务临期先例）；
// - 通知行（syncNotifications，M2（里程碑 2，计划与执行）D19 先例——只写数据、不做通知中心页面）：
//   打开预警页时对命中档位的问题写站内通知行——临期通知整改责任人（responsible_person_id）、逾期升级通知
//   整改责任人＋原发现审计员（discovered_by——D7 固定口径、收件人不配置化）；eventKey 带问题标识与档位，
//   靠 uq_notification_event（收件人＋事件键）天然幂等——重复打开不重复写、档位变化（如 5 日档收窄到 2 日档、
//   普通逾期升到 3/7 日档）才是新事件键；普通逾期不写通知行（规格只列临期与逾期升级两口径）；
// - 逾期业务事件（dedupKey 幂等）：逾期首次出现（普通逾期档）记 overdue_detected、每越过一个升级阈值记
//   overdue_escalated——dedupKey 按档位编码（同档不重复、升档新事件）；首次出现即升级档的问题直接记升级事件
//   （它的「首次出现」就是升级，如实记）；事件快照带本次通知的收件人清单（已通知状态在事件里可查）；
//   事件的操作者是系统预警推导（无人工操作者——actorId 置空、快照注明来源）；
// - 催办（remindIssue/remindIssues，ARCH-01）：持 ledger.manage 者对临期/逾期问题单项或批量催办——
//   给整改责任人写站内通知行（D7：催办通知整改责任人）并记业务事件（对象类型 issue、动作 reminded）；
//   eventKey＝issue.remind.<问题标识>.<年-月-日>（照 M2（里程碑 2，计划与执行）任务催办先例：同日重复催办
//   同一人不重复建通知行，调用仍成功、事件仍记）；非临期/逾期对象（期限未算、已关闭、已撤销、不在预警窗）
//   一律可读拒绝；批量先逐项校验再统一落库（任一对象不合规整批拒绝——全有或全无，缺项在原因里点名）。
// 无调度器：预警在页面打开时现算（ADR-0001（架构决策记录第 1 号）「一个进程＋一个文件」——后台定时任务
// 与逾期自动升级的定时触发属 Out of Scope）。报错走共用映射口径：被拒绝 400（AlertRejected）、找不到 404
// （AlertNotFound）；原因放消息。台账与预警查询不记操作日志（沿「不记一般查询」口径）。
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appSetting, appUser, businessEvent, issue, notification, organization,
} from '../db/schema'
import { alertKindLabel, alertLevelLabel, issueCategoryLabel, issueStatusLabel } from './issue-labels'
import { daysBetween } from './plan-derivation'
import type { PlanActor } from './plan-service'
import { chinaDateOf } from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class AlertRejected extends Error {}
/** 目标问题不存在（接口层转 404） */
export class AlertNotFound extends Error {}

function reject(message: string): never {
  throw new AlertRejected(message)
}

// ---------- 配置装载（义务⑧：消费 notification_thresholds 的整改两键——长风格键，种子已备） ----------

/** notification_thresholds 配置取值里整改两键的形状（种子默认 rectificationDueRemindDays: [2,5]、
 *  rectificationOverdueEscalationDays: [3,7]；同配置还住着任务侧与授权侧的键——这里只取整改两键） */
interface RectThresholdsConfig {
  rectificationDueRemindDays?: number[]
  rectificationOverdueEscalationDays?: number[]
}

/** 整改预警的阈值档位：临期提醒的提前天数（由近及远升序）与逾期升级的阈值天数（升序）；
 *  没有生效配置或取值坏时两列回空（临期档与升级档失效、只剩普通逾期可推导——沿任务临期先例，不抛错） */
export interface RectThresholds {
  remindDays: number[]
  escalationDays: number[]
}

export function loadRectThresholds(db: Dbx): RectThresholds {
  const [row] = db.select({ valueJson: appSetting.valueJson }).from(appSetting)
    .where(and(eq(appSetting.code, 'notification_thresholds'), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!row) return { remindDays: [], escalationDays: [] }
  try {
    const value = JSON.parse(row.valueJson) as RectThresholdsConfig
    const positiveSorted = (raw: unknown): number[] =>
      (Array.isArray(raw) ? raw : []).filter((n) => Number.isInteger(n) && (n as number) > 0).sort((a, b) => (a as number) - (b as number)) as number[]
    return {
      remindDays: positiveSorted(value?.rectificationDueRemindDays),
      escalationDays: positiveSorted(value?.rectificationOverdueEscalationDays),
    }
  } catch {
    return { remindDays: [], escalationDays: [] }
  }
}

// ---------- 档位判定（纯函数——deriveAlerts 与催办共用同一份口径） ----------

/** 预警档位的三类取值：临期（due_soon）/ 普通逾期（overdue_normal）/ 逾期升级（overdue_escalated） */
export type AlertKind = 'due_soon' | 'overdue_normal' | 'overdue_escalated'

/** 一条问题的档位判定结果（不在预警窗为 null——不派生行、不通知、不可催办） */
export interface AlertTier {
  kind: AlertKind
  /** 临期命中的档位天数（rectificationDueRemindDays 里命中的最小档）；非临期为 null */
  windowDays: number | null
  /** 逾期已越过的最大升级阈值（rectificationOverdueEscalationDays）；普通逾期与非逾期为 null */
  escalationDays: number | null
  /** 剩余天数（due_on−今天；临期时有值，逾期为负已折进 daysLate） */
  daysLeft: number | null
  /** 逾期天数（今天−due_on；逾期时有值） */
  daysLate: number | null
}

/**
 * 档位判定（推导口径唯一全列处的函数化）：剩余天数＝due_on−今天；不小于零且命中临期档（daysLeft≤最小够得着的档）
 * 为临期、标注该档；小于零为逾期——逾期天数已越过任一升级阈值（取越过的最大阈值）为升级档，否则普通逾期。
 * 到期当天（剩余 0 天）命中最小临期档（期限日当天仍是「临期」，次日才是逾期）。不在预警窗返回 null。
 */
export function tierOf(dueOn: string, today: string, thresholds: RectThresholds): AlertTier | null {
  const daysLeft = daysBetween(dueOn, today)
  if (daysLeft >= 0) {
    const windowDays = thresholds.remindDays.find((w) => daysLeft <= w)
    if (windowDays === undefined) return null // 距期限超过最外档：不在预警窗
    return { kind: 'due_soon', windowDays, escalationDays: null, daysLeft, daysLate: null }
  }
  const daysLate = -daysLeft
  const passed = thresholds.escalationDays.filter((d) => daysLate >= d)
  if (passed.length === 0) return { kind: 'overdue_normal', windowDays: null, escalationDays: null, daysLeft: null, daysLate }
  return { kind: 'overdue_escalated', windowDays: null, escalationDays: passed[passed.length - 1]!, daysLeft: null, daysLate }
}

// ---------- 推导（只读——issue 无任何列被写） ----------

/** 预警列表的一行（分级展示与催办校验共用） */
export interface AlertRow {
  issueId: number
  number: string
  fact: string | null
  category: 'finding' | 'observation' | null
  categoryLabel: string | null
  status: string
  statusLabel: string
  departmentId: number | null
  departmentName: string | null
  responsiblePersonId: number | null
  responsiblePersonName: string | null
  /** 原发现审计员（逾期升级通知的第二收件人——D7） */
  discoveredById: number
  discoveredByName: string | null
  dueOn: string
  kind: AlertKind
  kindLabel: string
  /** 完整档位标注（如「临期·5 日档」「逾期升级·3 日档」——词表在 issue-labels.ts） */
  levelLabel: string
  windowDays: number | null
  escalationDays: number | null
  daysLeft: number | null
  daysLate: number | null
}

/** 预警页一屏数据：生成时刻、今天、阈值配置回显、各档计数与分级列表 */
export interface AlertView {
  generatedAt: string
  today: string
  remindDays: number[]
  escalationDays: number[]
  summary: { dueSoon: number; overdueNormal: number; overdueEscalated: number; total: number }
  rows: AlertRow[]
}

/** 档位排序权重：逾期升级最前、普通逾期次之、临期最后（同档内逾期按天数降序、临期按剩余天数升序，再按编号） */
const KIND_ORDER: Record<AlertKind, number> = { overdue_escalated: 0, overdue_normal: 1, due_soon: 2 }

/**
 * 现算整改预警分级（工单 07 验收「推导」条）：对象＝due_on 非空且未关闭未撤销的已入账问题，
 * 剩余/逾期天数与档位判定见 tierOf。只读、不写库（domain-003 同款原则——issue 无任何列被写）；
 * 「今天」由调用方传 now（零时区时间串）换算中国时区日历日，测试可固定日期钉档位。
 */
export function deriveAlerts(db: Dbx, now: string): AlertView {
  const today = chinaDateOf(now)
  const thresholds = loadRectThresholds(db)
  const rows = db.select().from(issue).where(and(
    isNotNull(issue.dueOn),
    eq(issue.ledgerStatus, 'registered'),
    ne(issue.status, 'closed'),
  )).all()

  const tiers = new Map<number, AlertTier>()
  for (const row of rows) {
    const tier = tierOf(row.dueOn as string, today, thresholds)
    if (tier !== null) tiers.set(row.id, tier)
  }
  const alerting = rows.filter((row) => tiers.has(row.id))

  // 名称的批量子查询（部门、责任人、原发现审计员）
  const departmentIds = [...new Set(alerting.map((r) => r.departmentId).filter((v): v is number => v !== null))]
  const departments = new Map<number, string>(departmentIds.length
    ? db.select({ id: organization.id, name: organization.name }).from(organization).where(inArray(organization.id, departmentIds)).all()
        .map((r) => [r.id, r.name])
    : [])
  const personIds = [...new Set(alerting.flatMap((r) => [r.responsiblePersonId, r.discoveredBy]).filter((v): v is number => v !== null))]
  const persons = new Map<number, string>(personIds.length
    ? db.select({ id: appUser.id, name: appUser.displayName }).from(appUser).where(inArray(appUser.id, personIds)).all()
        .map((r) => [r.id, r.name])
    : [])

  const alertRows = alerting.map((row) => {
    const tier = tiers.get(row.id)!
    return {
      issueId: row.id,
      number: row.number,
      fact: row.fact,
      category: row.category as 'finding' | 'observation' | null,
      categoryLabel: row.category !== null ? issueCategoryLabel(row.category) : null,
      status: row.status,
      statusLabel: issueStatusLabel(row.status),
      departmentId: row.departmentId,
      departmentName: row.departmentId !== null ? departments.get(row.departmentId) ?? null : null,
      responsiblePersonId: row.responsiblePersonId,
      responsiblePersonName: row.responsiblePersonId !== null ? persons.get(row.responsiblePersonId) ?? null : null,
      discoveredById: row.discoveredBy,
      discoveredByName: persons.get(row.discoveredBy) ?? null,
      dueOn: row.dueOn as string,
      kind: tier.kind,
      kindLabel: alertKindLabel(tier.kind),
      levelLabel: alertLevelLabel(tier.kind, tier.windowDays, tier.escalationDays),
      windowDays: tier.windowDays,
      escalationDays: tier.escalationDays,
      daysLeft: tier.daysLeft,
      daysLate: tier.daysLate,
    }
  }).sort((a, z) =>
    (KIND_ORDER[a.kind] - KIND_ORDER[z.kind])
    || ((z.daysLate ?? 0) - (a.daysLate ?? 0))
    || ((a.daysLeft ?? 0) - (z.daysLeft ?? 0))
    || a.number.localeCompare(z.number, undefined, { numeric: true }))

  return {
    generatedAt: now,
    today,
    remindDays: thresholds.remindDays,
    escalationDays: thresholds.escalationDays,
    summary: {
      dueSoon: alertRows.filter((r) => r.kind === 'due_soon').length,
      overdueNormal: alertRows.filter((r) => r.kind === 'overdue_normal').length,
      overdueEscalated: alertRows.filter((r) => r.kind === 'overdue_escalated').length,
      total: alertRows.length,
    },
    rows: alertRows,
  }
}

// ---------- 通知行与逾期业务事件（打开预警页时同步；幂等） ----------

/** 通知行的一位收件人（角色标注——D7 固定口径） */
export interface AlertRecipient {
  userId: number
  displayName: string
  /** responsible=整改责任人 / discoverer=原发现审计员（逾期升级的第二收件人） */
  role: 'responsible' | 'discoverer'
  /** 本次是否新建了通知行（false＝该收件人该档位已通知过、被 uq_notification_event 兜底跳过） */
  notified: boolean
}

/** 一次同步的落库结果（接口随视图返回——页面显示「本次打开新建通知行 N 条」） */
export interface AlertSyncOutcome {
  /** 新建的通知行数（被幂等跳过的不计） */
  notificationsCreated: number
  /** 新记的逾期业务事件数（同档已有事件被 dedupKey 跳过的不计） */
  eventsCreated: number
  /** 本次实际落库的明细（按问题归组——测试与核对用） */
  items: {
    issueId: number
    number: string
    kind: AlertKind
    eventKeys: string[]
    recipients: AlertRecipient[]
    /** 本次新记的逾期事件（普通逾期＝overdue_detected／升级＝overdue_escalated；本次没记为 null） */
    eventAction: 'overdue_detected' | 'overdue_escalated' | null
  }[]
}

/** 通知行文案（临期与逾期升级两口径；标题与内容里带问题编号、期限与天数——站内行自足可读） */
function notificationTexts(row: AlertRow): { category: string; urgency: string; title: string; content: string } {
  if (row.kind === 'due_soon') {
    return {
      category: '临期',
      urgency: 'normal',
      title: `整改临期提醒：问题 ${row.number} 距期限还有 ${row.daysLeft} 天`,
      content: `问题「${row.number}」（责任部门 ${row.departmentName ?? '—'}）当前期限 ${row.dueOn}，距今 ${row.daysLeft} 天（${row.windowDays} 日临期档），请尽快安排整改。`,
    }
  }
  return {
    category: '逾期',
    urgency: 'high',
    title: `整改逾期升级提醒：问题 ${row.number} 已逾期 ${row.daysLate} 天`,
    content: `问题「${row.number}」（责任部门 ${row.departmentName ?? '—'}）当前期限 ${row.dueOn}，已逾期 ${row.daysLate} 天（越过 ${row.escalationDays} 日升级档），已同步通知整改责任人与原发现审计员，请尽快整改。`,
  }
}

/** 记一条逾期业务事件（对象类型 issue、操作者＝系统预警推导——无人工操作者，actorId 置空、快照注明来源；
 *  dedupKey 按问题＋档位编码，onConflictDoNothing 幂等——同档不重复） */
function recordOverdueEvent(db: Dbx, row: AlertRow, now: string, recipients: (AlertRecipient & { eventKey: string })[]): boolean {
  const action = row.kind === 'overdue_escalated' ? 'overdue_escalated' : 'overdue_detected'
  const dedupKey = row.kind === 'overdue_escalated'
    ? `issue.overdue.${row.issueId}.escalated.${row.escalationDays}`
    : `issue.overdue.${row.issueId}.normal`
  const inserted = db.insert(businessEvent).values({
    objectType: 'issue',
    objectId: row.issueId,
    action,
    contentRevision: null,
    actorId: null,
    actorSnapshotJson: JSON.stringify({ displayName: '系统预警', note: '打开整改预警页时现算（推导不回写问题）' }),
    occurredAt: now,
    state: 'completed',
    comment: null,
    assignedTo: null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: JSON.stringify({
      number: row.number,
      dueOn: row.dueOn,
      daysLate: row.daysLate,
      escalationDays: row.escalationDays,
      eventKeys: recipients.map((r) => r.eventKey),
      notified: recipients.map((r) => ({ userId: r.userId, displayName: r.displayName, role: r.role, notified: r.notified })),
    }),
    dedupKey,
  }).onConflictDoNothing().returning({ id: businessEvent.id }).all()
  return inserted.length > 0
}

/**
 * 同步通知行与逾期事件（工单 07 验收「通知行」「逾期事件」条）：对命中档位的问题——
 * 临期给整改责任人、逾期升级给整改责任人＋原发现审计员（D7）各写一行站内通知（eventKey 带问题标识与档位，
 * uq_notification_event 天然幂等——重复打开不重复写）；普通逾期不写通知行、只记逾期事件；逾期首次出现
 * （普通逾期档）记 overdue_detected、每越过一个升级阈值记 overdue_escalated（dedupKey 幂等——同档不重复、
 * 升档新事件）。只写 notification 与 business_event 两表，issue 无任何列被写（推导不回写）。
 */
export function syncNotifications(db: Dbx, view: AlertView, now: string): AlertSyncOutcome {
  const outcome: AlertSyncOutcome = { notificationsCreated: 0, eventsCreated: 0, items: [] }
  for (const row of view.rows) {
    // 收件人（D7 固定口径）：临期＝整改责任人；逾期升级＝整改责任人＋原发现审计员（同一人时只记一条通知）；
    // 普通逾期＝不写通知行（规格只列临期与逾期升级两口径），只有逾期事件
    const recipients: (AlertRecipient & { eventKey: string })[] = []
    const texts = row.kind === 'due_soon' || row.kind === 'overdue_escalated' ? notificationTexts(row) : null
    if (texts !== null) {
      const eventKey = row.kind === 'due_soon'
        ? `issue.alert.due_soon.${row.issueId}.${row.windowDays}`
        : `issue.alert.overdue.${row.issueId}.${row.escalationDays}`
      const seen = new Set<number>()
      const addRecipient = (userId: number | null, displayName: string | null, role: AlertRecipient['role']) => {
        if (userId === null || seen.has(userId)) return
        seen.add(userId)
        const inserted = db.insert(notification).values({
          recipientId: userId,
          eventKey,
          category: texts.category,
          urgency: texts.urgency,
          title: texts.title,
          content: texts.content,
          objectType: 'issue',
          objectId: row.issueId,
          createdAt: now,
          readAt: null,
        }).onConflictDoNothing().returning({ id: notification.id }).all()
        recipients.push({ userId, displayName: displayName ?? `用户 ${userId}`, role, notified: inserted.length > 0, eventKey })
      }
      addRecipient(row.responsiblePersonId, row.responsiblePersonName, 'responsible')
      if (row.kind === 'overdue_escalated') addRecipient(row.discoveredById, row.discoveredByName, 'discoverer')
    }

    // 逾期事件（普通逾期与升级档都记——dedupKey 幂等）；临期不记事件（规格只把逾期事件列为验收条）
    let eventAction: 'overdue_detected' | 'overdue_escalated' | null = null
    if (row.kind === 'overdue_normal' || row.kind === 'overdue_escalated') {
      if (recordOverdueEvent(db, row, now, recipients)) eventAction = row.kind === 'overdue_escalated' ? 'overdue_escalated' : 'overdue_detected'
    }

    if (recipients.length !== 0 || eventAction !== null) {
      outcome.items.push({
        issueId: row.issueId,
        number: row.number,
        kind: row.kind,
        eventKeys: recipients.map((r) => r.eventKey),
        recipients: recipients.map(({ userId, displayName, role, notified }) => ({ userId, displayName, role, notified })),
        eventAction,
      })
      outcome.notificationsCreated += recipients.filter((r) => r.notified).length
      if (eventAction !== null) outcome.eventsCreated += 1
    }
  }
  return outcome
}

// ---------- 催办（ARCH-01：持 ledger.manage 者对临期/逾期问题单项或批量催办——D7 通知整改责任人） ----------

/** 催办的一名收件人（命名避开 M2（里程碑 2，计划与执行）任务催办的 RemindRecipient——Nuxt（前端框架）
 *  服务端自动导入按名去重，同名导出会被忽略） */
export interface IssueRemindRecipient {
  userId: number
  displayName: string
  role: 'responsible'
  /** 本次是否新建了通知行（false＝同日已催办过、被 uq_notification_event 兜底跳过） */
  notified: boolean
}

/** 单条问题的催办结果（命名避开任务催办的 RemindOutcome——同上） */
export interface IssueRemindOutcome {
  issueId: number
  number: string
  /** 催办时问题所处的档位（临期或逾期——含档位天数） */
  kind: AlertKind
  levelLabel: string
  dueOn: string
  recipients: IssueRemindRecipient[]
  /** 本次新建通知行数 */
  notifiedCount: number
  /** 同日已催办过、本次跳过的收件人数 */
  skippedCount: number
}

/** 装载并校验一条可催办的问题（非临期/逾期对象给可读拒绝——400；不存在 404） */
function loadRemindableIssue(db: Dbx, issueId: number, now: string): { row: typeof issue.$inferSelect; tier: AlertTier } {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new AlertNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject(`问题 ${row.number} 还未入账（草稿由评估页管理），不在预警范围`)
  if (row.ledgerStatus === 'withdrawn') reject(`问题 ${row.number} 已受控撤销，整改不再办理，无需催办`)
  if (row.status === 'closed') reject(`问题 ${row.number} 已关闭（已归档），无需催办`)
  if (row.dueOn === null) reject(`问题 ${row.number} 还没有期限（确认单未生效），不在预警范围`)
  const tier = tierOf(row.dueOn, chinaDateOf(now), loadRectThresholds(db))
  if (tier === null) {
    const daysLeft = daysBetween(row.dueOn, chinaDateOf(now))
    reject(`问题 ${row.number} 尚未临期（当前期限 ${row.dueOn}，距今 ${daysLeft} 天）：只有临期或逾期的整改问题可以催办`)
  }
  if (row.responsiblePersonId === null) reject(`问题 ${row.number} 没有整改责任人（异常状态——已入账问题必有责任人），无法催办`)
  return { row, tier: tier! }
}

/** 一条问题的催办落库（校验过的行：写通知行＋业务事件） */
function writeRemind(db: Dbx, actor: PlanActor, row: typeof issue.$inferSelect, tier: AlertTier, now: string): IssueRemindOutcome {
  const today = chinaDateOf(now)
  const eventKey = `issue.remind.${row.id}.${today}`
  const [person] = db.select({ displayName: appUser.displayName }).from(appUser)
    .where(eq(appUser.id, row.responsiblePersonId as number)).limit(1).all()
  const hintText = tier.kind === 'due_soon'
    ? `距期限还有 ${tier.daysLeft} 天（${tier.windowDays} 日临期档）`
    : tier.kind === 'overdue_escalated'
      ? `已逾期 ${tier.daysLate} 天（越过 ${tier.escalationDays} 日升级档）`
      : `已逾期 ${tier.daysLate} 天`
  const title = `催办：问题 ${row.number} ${tier.kind === 'due_soon' ? '临期' : '已逾期'}`
  const content = `整改预警催办——问题「${row.number}」当前期限 ${row.dueOn}，${hintText}；请尽快安排整改并按要求提交验证材料。`
  const inserted = db.insert(notification).values({
    recipientId: row.responsiblePersonId as number,
    eventKey,
    category: tier.kind === 'due_soon' ? '临期' : '逾期',
    urgency: tier.kind === 'due_soon' ? 'normal' : 'high',
    title, content,
    objectType: 'issue',
    objectId: row.id,
    createdAt: now,
    readAt: null,
  }).onConflictDoNothing().returning({ id: notification.id }).all()
  const recipients: IssueRemindRecipient[] = [{
    userId: row.responsiblePersonId as number,
    displayName: person?.displayName ?? `用户 ${row.responsiblePersonId}`,
    role: 'responsible',
    notified: inserted.length > 0,
  }]
  const outcome: IssueRemindOutcome = {
    issueId: row.id,
    number: row.number,
    kind: tier.kind,
    levelLabel: alertLevelLabel(tier.kind, tier.windowDays, tier.escalationDays),
    dueOn: row.dueOn as string,
    recipients,
    notifiedCount: recipients.filter((r) => r.notified).length,
    skippedCount: recipients.length - recipients.filter((r) => r.notified).length,
  }
  db.insert(businessEvent).values({
    objectType: 'issue',
    objectId: row.id,
    action: 'reminded',
    contentRevision: null,
    actorId: actor.id,
    actorSnapshotJson: JSON.stringify({ account: actor.account, displayName: actor.displayName ?? actor.account }),
    occurredAt: now,
    state: 'completed',
    comment: null,
    assignedTo: null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: JSON.stringify({
      number: outcome.number,
      kind: outcome.kind,
      levelLabel: outcome.levelLabel,
      dueOn: outcome.dueOn,
      eventKey,
      recipients: outcome.recipients.map((r) => ({ userId: r.userId, displayName: r.displayName, role: r.role, notified: r.notified })),
      notifiedCount: outcome.notifiedCount,
      skippedCount: outcome.skippedCount,
    }),
    dedupKey: null, // 催办事件每次都记（照任务催办先例）：通知行按收件人＋事件键幂等，事件留每次催办的事实
  }).run()
  return outcome
}

/**
 * 单项催办（工单 07 验收「催办」条）：只对临期/逾期问题——给整改责任人写一行站内通知
 *（eventKey＝issue.remind.<问题标识>.<年-月-日>，同日重复催办不重复建通知行——uq_notification_event 兜底）
 * 并记一条催办业务事件（对象类型 issue、动作 reminded）。权限（ledger.manage）在接口层判。
 */
export function remindIssue(db: Dbx, actor: PlanActor, issueId: number, now: string): IssueRemindOutcome {
  const { row, tier } = loadRemindableIssue(db, issueId, now)
  return writeRemind(db, actor, row, tier, now)
}

/**
 * 批量催办：先逐项校验（任一对象不存在给出 404 语义的找不到、非临期/逾期给出可读拒绝——整批不落库），
 * 再统一落库写通知行与事件（一次写多行）。标识清单去重后仍为空、或清单不是正整数数组时拒绝。
 */
export function remindIssues(db: Dbx, actor: PlanActor, issueIds: unknown, now: string): IssueRemindOutcome[] {
  if (!Array.isArray(issueIds) || issueIds.length === 0) reject('催办的问题清单必填（至少一个问题标识）')
  const ids = [...new Set(issueIds.map((raw) => {
    const n = Number(raw)
    if (!Number.isInteger(n) || n <= 0) reject(`问题清单里的每个标识必须是正整数，收到「${String(raw)}」`)
    return n
  }))]
  if (ids.length === 0) reject('催办的问题清单必填（至少一个问题标识）')
  const loaded = ids.map((id) => loadRemindableIssue(db, id, now)) // 先全量校验：任一不合规整批拒绝（全有或全无）
  return loaded.map(({ row, tier }) => writeRemind(db, actor, row, tier, now))
}
