// 月度排期与下发服务（M2（里程碑 2，计划与执行）工单 04）：月度工作区的全部流程与校验。
// 口径（规格「月度排期与下发」一节，待用户裁定 D3—D7、D12 已裁定同意，权威记录 .scratch/plan-m2/ruling.md）：
// - 月度提取（PLAN-09）：给定月份，列出计划月份区间命中该月的已发布年度条目（active）与全部已批准专项条目
//   （active，不限月份）——同源视图，不复制第二套计划主数据；
// - 任务幂等创建（D3）：对条目首次排期时创建任务（一条计划安排一个任务——domain-003；audit_task.plan_entry_id
//   唯一索引兜底，并发撞上读回既有行返回）；编号 AP（审计项目）-<年>-<三位序号>（编号规则唯一全列处在规格
//   「数据约定（跨工单）」），年按中国时区取「今天」；状态 preparing，组长默认取条目的拟派组长；
// - 排期＝任务起止日期＋各计划行计划执行日：没有预下发的列，暂存任务 preparation_json（规格「字段撑不住」清单第 4 条），
//   下发时写入实例 scheduled_date 与 owner_id；组长可改（D7，执行层直接维护、记业务事件不走变更审批）；
// - 成员：task_member 整组替换（roles_json 记 leader/member），候选为在用账号；
// - 负责人与授权（义务④，M1（里程碑 1，检查单）D7 延期项在此兑现）：每张计划行分配检查单负责人（限任务成员），
//   暂存 preparation_json.assignments；校验 auditor_authorization 状态 active 且当天在有效期内且专业覆盖
//   （整专业粒度——用户确认记录第 2 节第 23 项）；检查单行取当前生效版本适用范围的专业，模板行（转单前没有检查单）
//   取模板适用范围；授权不足拒绝分配并给可读原因（含缺哪个专业、授权到期日——PLAN-11）；
// - 受影响提示（QUAL-05）：任务详情对「已分配负责人但授权已失效、已暂停或已到期」的行现算警示文案，不回写库；
// - 模板转单（D4）：对模板行调模板服务的 instantiateTemplate（M1（里程碑 1，检查单）落点背后的同一函数）
//   生成草稿第 1 版检查单，plan_checklist 行原地转引用（行 id 不变、original_selection_json 保留原选择、
//   template_id 保留作来源追溯）；转出的检查单须按自制检查单流程审批生效后才能下发；重复转单被拒；
// - 审前准备（D6）：条目化记录（通知、资料、文审等演示归并）存 preparation_json，纯记录、无必填校验；
// - 下发（PLAN-13—PLAN-15）：校验每行有生效检查单版本、负责人已分配且授权当天有效，任一行不满足整单拒绝并逐行列出；
//   一个事务内逐行创建执行实例（checklist 与**当前生效**版本、负责人、计划执行日、首次下发快照、状态 not_started）
//   与评估行（按组成项逐条：键、来源类型、条款引用、来源内容快照、顺序、分工默认＝负责人）；
//   撤回后重新下发复活同一行（刷新到当前生效版本、重置状态、重建评估行——未填写所以无内容可失），不建第二份实例
//   （domain-002：uq_execution_task_checklist 键不含版本号）；对已下发的行再次下发整单拒绝（幂等）；
// - 撤回：仅限 first_filled_at 为空的实例，转 withdrawn 并同步取消下发待办事件；已填写的拒绝并给可读原因；
// - 业务事件：任务创建、排期与组长变更、成员变动、负责人分配、转单、审前准备（对象类型 audit_task）与
//   下发（assignedTo＝负责人，state pending 留待办落点——D19）、撤回（对象类型 checklist_execution）各记一条。
// 报错映射走共用函数 domainResult：被拒绝 400（TaskRejected）、找不到 404（TaskNotFound），原因放响应体 message。
// 「今天」由调用方传入的 now（零时区时间串）换算中国时区日期（chinaDateOf），测试里可给定固定时间。
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, assessment, auditItem, auditPlanBatch, auditPlanEntry, auditTask, auditorAuthorization, businessEvent,
  checklist, checklistExecution, checklistItem, checklistTemplate, checklistVersion, organization, planChecklist, taskMember,
} from '../db/schema'
import { nextTaskCode } from './numbering-service'
import { chinaDateOf } from './plan-derivation'
import { instantiateTemplate as instantiateChecklistFromTemplate } from './checklist-template-service'
import type { PlanActor } from './plan-service'
import { DISCIPLINE_NAMES } from './disciplines'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class TaskRejected extends Error {}
/** 目标对象不存在（接口层转 404） */
export class TaskNotFound extends Error {}

function reject(message: string): never {
  throw new TaskRejected(message)
}

/** 日期（年-月-日）与月份（年-月）的形状 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

/** 专业显示名（文案与拒绝原因用；字典外的编码原样显示，不猜） */
function disciplineName(code: string): string {
  return DISCIPLINE_NAMES[code as keyof typeof DISCIPLINE_NAMES] ?? code
}

/** 审前准备的一条记录（条目化——通知、资料、文审等演示归并；纯记录、无必填校验——D6） */
export interface PreparationNote {
  category: string | null
  content: string | null
  date: string | null
}

/** 任务 preparation_json 的形状：计划执行日与负责人在预下发阶段的暂存地（「字段撑不住」清单第 4 条） */
export interface TaskPreparation {
  /** 计划行标识（字符串键）→ 计划执行日（年-月-日） */
  schedule: Record<string, string>
  /** 计划行标识（字符串键）→ 检查单负责人（用户标识） */
  assignments: Record<string, number>
  /** 审前准备条目 */
  preparation: PreparationNote[]
}

function readPreparation(task: typeof auditTask.$inferSelect): TaskPreparation {
  try {
    const parsed = JSON.parse(task.preparationJson) as Partial<TaskPreparation>
    return {
      schedule: parsed && typeof parsed.schedule === 'object' && parsed.schedule !== null ? parsed.schedule : {},
      assignments: parsed && typeof parsed.assignments === 'object' && parsed.assignments !== null ? parsed.assignments : {},
      preparation: Array.isArray(parsed?.preparation) ? parsed!.preparation! : [],
    }
  } catch {
    return { schedule: {}, assignments: {}, preparation: [] }
  }
}

/** 记一条业务事件（对象类型 audit_task 或 checklist_execution；下发事件 state pending 给待办留落点） */
function recordEvent(db: Dbx, event: {
  objectType: 'audit_task' | 'checklist_execution'
  objectId: number
  action: string
  actor: PlanActor
  now: string
  snapshot?: unknown
  state?: 'pending' | 'completed' | 'cancelled'
  assignedTo?: number | null
}): void {
  db.insert(businessEvent).values({
    objectType: event.objectType,
    objectId: event.objectId,
    action: event.action,
    contentRevision: null,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: event.state ?? 'completed',
    comment: null,
    assignedTo: event.assignedTo ?? null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

/** 任务（或实例）的业务事件清单（按发生顺序） */
export interface TaskEventRow {
  id: number
  objectType: string
  objectId: number
  action: string
  actorName: string
  occurredAt: string
  state: 'pending' | 'completed' | 'cancelled'
  assignedTo: number | null
  snapshot: unknown | null
}

function objectEvents(db: Dbx, objectType: 'audit_task' | 'checklist_execution', objectId: number): TaskEventRow[] {
  return db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId)))
    .orderBy(asc(businessEvent.id)).all()
    .map((event) => {
      let actorName = ''
      try {
        actorName = (JSON.parse(event.actorSnapshotJson) as { displayName?: string }).displayName ?? ''
      } catch {
        actorName = ''
      }
      return {
        id: event.id,
        objectType,
        objectId: event.objectId,
        action: event.action,
        actorName,
        occurredAt: event.occurredAt,
        state: event.state as TaskEventRow['state'],
        assignedTo: event.assignedTo,
        snapshot: event.contentSnapshotJson ? JSON.parse(event.contentSnapshotJson) : null,
      }
    })
}

/** 加载一个任务；不存在抛「找不到」 */
function loadTaskOrThrow(db: Dbx, taskId: number): typeof auditTask.$inferSelect {
  if (!Number.isInteger(taskId) || taskId <= 0) reject('任务标识必须是正整数')
  const row = db.select().from(auditTask).where(eq(auditTask.id, taskId)).limit(1).all()[0]
  if (!row) throw new TaskNotFound(`审计任务 ${taskId} 不存在`)
  return row
}

/** 加载一个条目；不存在抛「找不到」 */
function loadEntryOrThrow(db: Dbx, entryId: number): typeof auditPlanEntry.$inferSelect {
  if (!Number.isInteger(entryId) || entryId <= 0) reject('条目标识必须是正整数')
  const row = db.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, entryId)).limit(1).all()[0]
  if (!row) throw new TaskNotFound(`计划条目 ${entryId} 不存在`)
  return row
}

/** 计划行标签（拒绝原因与页面提示里指认是哪一行） */
function rowLabel(db: Dbx, row: typeof planChecklist.$inferSelect): string {
  if (row.checklistId !== null) {
    const cl = db.select({ code: checklist.code }).from(checklist).where(eq(checklist.id, row.checklistId)).limit(1).all()[0]
    return `检查单 ${cl?.code ?? row.checklistId}`
  }
  if (row.templateId !== null) {
    const tpl = db.select({ code: checklistTemplate.code }).from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]
    return `模板 ${tpl?.code ?? row.templateId}`
  }
  return `计划行 ${row.id}`
}

/** 检查单版本适用范围（applicable_scope_json）里的专业清单 */
function scopeDisciplinesOf(scopeJson: string): string[] {
  try {
    const parsed = JSON.parse(scopeJson) as { disciplines?: unknown }
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.disciplines)
      ? parsed.disciplines.filter((c): c is string => typeof c === 'string')
      : []
  } catch {
    return []
  }
}

/** 模板适用范围（applicable_scope_json 的 disciplineCodes 键——模板与检查单的键名不同） */
function templateDisciplinesOf(scopeJson: string): string[] {
  try {
    const parsed = JSON.parse(scopeJson) as { disciplineCodes?: unknown }
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.disciplineCodes)
      ? parsed.disciplineCodes.filter((c): c is string => typeof c === 'string')
      : []
  } catch {
    return []
  }
}

/** 一张检查单当前生效版本（没有返回空） */
function effectiveVersionOf(db: Dbx, checklistId: number): typeof checklistVersion.$inferSelect | undefined {
  return db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, checklistId), eq(checklistVersion.status, 'effective')))
    .limit(1).all()[0]
}

/**
 * 计划行所涉专业（义务④授权覆盖的判断依据）：检查单行取当前生效版本适用范围的专业；
 * 模板行转单前没有检查单，取模板适用范围（模板没有标准项时为空清单＝没有要覆盖的专业，如实放行——
 * 转单后的下发校验仍会按生效版本再查一遍）。
 */
function disciplinesOfRow(db: Dbx, row: typeof planChecklist.$inferSelect): string[] {
  if (row.checklistId !== null) {
    const version = effectiveVersionOf(db, row.checklistId)
    return version ? scopeDisciplinesOf(version.applicableScopeJson) : []
  }
  if (row.templateId !== null) {
    const tpl = db.select({ scopeJson: checklistTemplate.applicableScopeJson })
      .from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]
    return tpl ? templateDisciplinesOf(tpl.scopeJson) : []
  }
  return []
}

// ---------- 整专业授权校验（义务④；用户确认记录第 2 节第 23 项） ----------

/** 授权校验结果：不通过时 reason 是给用户看的原因（含缺哪个专业、授权到期日） */
export interface AuthorizationCheck { ok: boolean; reason: string | null }

/**
 * 整专业授权校验：对每个所需专业，找一条「状态 active 且当天在有效期内（生效日与截止日当天都算在内）」的
 * auditor_authorization 行；任一专业没有满足的行即不通过。原因按专业逐条给出：
 * 没有授权记录、已暂停、已撤销、不在有效期（带授权有效期与校验日）。只读，不回写。
 */
export function checkAuthorization(db: Dbx, userId: number, disciplines: string[], today: string): AuthorizationCheck {
  if (!disciplines.length) return { ok: true, reason: null }
  const rows = disciplines.length
    ? db.select().from(auditorAuthorization)
        .where(and(eq(auditorAuthorization.userId, userId), inArray(auditorAuthorization.disciplineCode, disciplines))).all()
    : []
  const problems: string[] = []
  for (const discipline of disciplines) {
    const ofDiscipline = rows.filter((r) => r.disciplineCode === discipline)
    if (ofDiscipline.some((r) => r.status === 'active' && r.validFrom <= today && today <= r.validUntil)) continue
    const name = disciplineName(discipline)
    if (!ofDiscipline.length) {
      problems.push(`没有「${name}（${discipline}）」专业的授权记录`)
      continue
    }
    // 有记录但不满足：取有效期最晚的一条说明（可读原因要带授权到期日——票面要求）
    const latest = ofDiscipline.reduce((a, b) => (b.validUntil > a.validUntil ? b : a))
    const stateText = latest.status === 'suspended' ? '已暂停' : latest.status === 'revoked' ? '已撤销' : '不在有效期内'
    problems.push(`「${name}（${discipline}）」专业授权${stateText}（授权有效期 ${latest.validFrom} 至 ${latest.validUntil}，校验日 ${today}）`)
  }
  return problems.length ? { ok: false, reason: problems.join('；') } : { ok: true, reason: null }
}

// ---------- 月度提取（PLAN-09，同源视图） ----------

/** 月度工作区的一行（条目＋它的任务概况） */
export interface MonthlyEntryRow {
  entryId: number
  entryCode: string
  entryName: string
  sourceType: 'annual' | 'special'
  batchId: number | null
  batchCode: string | null
  planYear: number | null
  unitId: number
  unitCode: string
  unitName: string
  auditType: string
  disciplineCodes: string[]
  plannedMonthFrom: string
  plannedMonthUntil: string
  proposedLeaderId: number | null
  proposedLeaderName: string | null
  /** 该条目的任务（未排期为空——D3：首次排期才创建任务） */
  taskId: number | null
  taskCode: string | null
  taskStatus: string | null
  leaderId: number | null
  leaderName: string | null
  startDate: string | null
  endDate: string | null
  /** 有效预挂行数（调减转 reduced 的行退出） */
  planChecklistCount: number
}

/**
 * 月度提取（工单 04 验收第 1 条）：给定月份，列出计划月份区间命中该月的已发布年度条目（active，批次已发布）
 * 与全部已批准专项条目（active，不限月份——专项独立立项，不做月份过滤）。只读同源视图，不复制计划主数据；
 * 条目带批次、单位、类型、专业、有效预挂行数与任务概况（排期过就有任务行——D3：只排期不下发也有任务）。
 */
export function listMonthlyEntries(db: Dbx, rawMonth: unknown): MonthlyEntryRow[] {
  if (typeof rawMonth !== 'string' || !MONTH_RE.test(rawMonth))
    reject(`月份必须是「年-月」格式（如 2027-03），收到「${String(rawMonth)}」`)
  const month = rawMonth
  // 年度条目：active 且批次 published 且计划月份区间命中该月（'YYYY-MM' 字典序比较即时间比较）
  const annual = db.select({ entry: auditPlanEntry, batchCode: auditPlanBatch.code, planYear: auditPlanBatch.planYear })
    .from(auditPlanEntry)
    .innerJoin(auditPlanBatch, eq(auditPlanEntry.batchId, auditPlanBatch.id))
    .where(and(
      eq(auditPlanEntry.sourceType, 'annual'),
      eq(auditPlanEntry.status, 'active'),
      eq(auditPlanBatch.status, 'published'),
    )).all()
    .filter((r) => r.entry.plannedMonthFrom <= month && month <= r.entry.plannedMonthUntil)
  // 专项条目：active 全列（不限月份）
  const special = db.select().from(auditPlanEntry)
    .where(and(eq(auditPlanEntry.sourceType, 'special'), eq(auditPlanEntry.status, 'active')))
    .all().map((entry) => ({ entry, batchCode: null as string | null, planYear: null as number | null }))
  const rows = [...annual, ...special]
  const entryIds = rows.map((r) => r.entry.id)
  const tasks = entryIds.length
    ? db.select().from(auditTask).where(inArray(auditTask.planEntryId, entryIds)).all()
    : []
  const taskByEntry = new Map(tasks.map((t) => [t.planEntryId, t]))
  const planRowCounts = db.select({ planEntryId: planChecklist.planEntryId })
    .from(planChecklist)
    .where(entryIds.length
      ? and(inArray(planChecklist.planEntryId, entryIds), eq(planChecklist.status, 'active'))
      : undefined)
    .all()
    .reduce((acc, r) => acc.set(r.planEntryId, (acc.get(r.planEntryId) ?? 0) + 1), new Map<number, number>())
  const userNames = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]),
  )
  return rows.map(({ entry, batchCode, planYear }) => {
    const unit = db.select({ code: organization.code, name: organization.name })
      .from(organization).where(eq(organization.id, entry.auditedUnitId)).limit(1).all()[0]
    const task = taskByEntry.get(entry.id)
    return {
      entryId: entry.id, entryCode: entry.code, entryName: entry.name,
      sourceType: entry.sourceType as 'annual' | 'special',
      batchId: entry.batchId, batchCode, planYear,
      unitId: entry.auditedUnitId, unitCode: unit?.code ?? '', unitName: unit?.name ?? '',
      auditType: entry.auditType,
      disciplineCodes: scopeDisciplinesOfJson(entry.disciplineCodesJson),
      plannedMonthFrom: entry.plannedMonthFrom, plannedMonthUntil: entry.plannedMonthUntil,
      proposedLeaderId: entry.proposedLeaderId,
      proposedLeaderName: entry.proposedLeaderId !== null ? userNames.get(entry.proposedLeaderId) ?? null : null,
      taskId: task?.id ?? null,
      taskCode: task?.code ?? null,
      taskStatus: task?.status ?? null,
      leaderId: task?.leaderId ?? null,
      leaderName: task?.leaderId != null ? userNames.get(task.leaderId) ?? null : null,
      startDate: task?.startDate ?? null,
      endDate: task?.endDate ?? null,
      planChecklistCount: planRowCounts.get(entry.id) ?? 0,
    }
  }).sort((a, z) => a.entryCode.localeCompare(z.entryCode, undefined, { numeric: true }))
}

/** 条目的专业清单（discipline_codes_json） */
function scopeDisciplinesOfJson(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === 'string') : []
  } catch {
    return []
  }
}

// ---------- 任务：幂等创建（D3） ----------

/** ensureTask 的结果：created 为假表示并发或重复操作下读回了既有任务（同一安排同一任务） */
export interface EnsuredTask {
  taskId: number
  code: string
  status: string
  created: boolean
}

/**
 * 对条目首次排期时幂等创建任务（工单 04 验收第 2 条）：先查后插；撞 plan_entry_id 唯一索引（并发下别的操作
 * 先建了同一安排的任务）时读回既有行返回，不建第二个；编号被并发占用时重算一次再插（同编号服务口径）。
 * 只有 active 条目可建任务（年度条目须属已发布批次、专项须已批准）；组长默认取拟派组长（可改——D7）。
 * 创建记一条 created 业务事件（对象类型 audit_task）；读回既有任务不另记。
 */
export function ensureTask(db: Dbx, actor: PlanActor, planEntryId: number, now: string): EnsuredTask {
  const entry = loadEntryOrThrow(db, planEntryId)
  if (entry.status !== 'active')
    reject(`条目 ${entry.code} 当前不是生效状态（年度条目须随批次发布、专项须批准后才能排期建任务）`)
  if (entry.sourceType === 'annual' && entry.batchId !== null) {
    const batch = db.select({ status: auditPlanBatch.status }).from(auditPlanBatch)
      .where(eq(auditPlanBatch.id, entry.batchId)).limit(1).all()[0]
    if (!batch || batch.status !== 'published')
      reject(`条目 ${entry.code} 所属批次未发布，不能排期建任务`)
  }
  return db.transaction((tx) => {
    const d = asDb(tx)
    const [existing] = d.select().from(auditTask).where(eq(auditTask.planEntryId, planEntryId)).limit(1).all()
    if (existing) return { taskId: existing.id, code: existing.code, status: existing.status, created: false }
    const tryInsert = (code: string): { id: number; code: string } | null => {
      try {
        const [row] = d.insert(auditTask).values({
          planEntryId, code, name: entry.name, leaderId: entry.proposedLeaderId,
          startDate: null, endDate: null, preparationJson: '{}',
          status: 'preparing', createdAt: now, dispatchedAt: null,
        }).returning({ id: auditTask.id }).all()
        return row ? { id: row.id, code } : null
      } catch (error) {
        // 只认唯一索引冲突（plan_entry_id 或编号被并发占用），别的错误原样放行让事务回滚
        if (!(error instanceof Error) || !error.message.includes('UNIQUE constraint failed')) throw error
        return null
      }
    }
    let created = tryInsert(nextTaskCode(d, now))
    if (!created) {
      const [raced] = d.select().from(auditTask).where(eq(auditTask.planEntryId, planEntryId)).limit(1).all()
      if (raced) return { taskId: raced.id, code: raced.code, status: raced.status, created: false }
      created = tryInsert(nextTaskCode(d, now)) // 编号被占：重算一次再插（重算仍撞则放行原错误）
      if (!created) throw new TaskRejected('任务编号并发冲突，请重试')
    }
    recordEvent(d, {
      objectType: 'audit_task', objectId: created.id, action: 'created', actor, now,
      snapshot: { planEntryId, entryCode: entry.code, leaderId: entry.proposedLeaderId },
    })
    return { taskId: created.id, code: created.code, status: 'preparing', created: true }
  })
}

// ---------- 排期与组长（D7：执行层直接维护，记业务事件） ----------

/** 排期段的写入形状（PATCH 的 schedule 段） */
export interface UpdateScheduleInput {
  startDate?: unknown
  endDate?: unknown
  leaderId?: unknown
  /** 各计划行的计划执行日：键是计划行标识（JSON（JavaScript 对象表示法）键一律字符串），值为日期或空（清除） */
  dates?: unknown
}

function validatedDate(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || !DATE_RE.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`)))
    reject(`${label}必须是「年-月-日」格式的日期（如 2027-03-15），收到「${String(raw)}」`)
  return raw as string
}

/**
 * 排期与组长（工单 04 验收第 3 条）：任务起止日期、各计划行计划执行日（暂存 preparation_json.schedule——
 * 下发时写入实例 scheduled_date）、组长可改（默认取拟派组长，D7）。止早于起、日期形状不合法、组长不在用
 * 都得可读的 400。记一条 rescheduled 业务事件（快照写本次变更）。
 */
export function updateSchedule(db: Dbx, actor: PlanActor, taskId: number, input: UpdateScheduleInput, now: string)
  : { taskId: number; startDate: string | null; endDate: string | null; leaderId: number | null } {
  const task = loadTaskOrThrow(db, taskId)
  let startDate = task.startDate
  if (input.startDate !== undefined && input.startDate !== null) startDate = validatedDate(input.startDate, '任务开始日期')
  else if (input.startDate === null) startDate = null
  let endDate = task.endDate
  if (input.endDate !== undefined && input.endDate !== null) endDate = validatedDate(input.endDate, '任务结束日期')
  else if (input.endDate === null) endDate = null
  if (startDate !== null && endDate !== null && endDate < startDate)
    reject(`任务日期不合法：结束日期（${endDate}）早于开始日期（${startDate}）`)
  let leaderId = task.leaderId
  if (input.leaderId !== undefined) {
    if (input.leaderId === null || input.leaderId === '') leaderId = null
    else {
      if (!Number.isInteger(input.leaderId) || (input.leaderId as number) <= 0) reject('组长必须是用户标识（或留空）')
      const leader = db.select({ id: appUser.id, displayName: appUser.displayName, status: appUser.status })
        .from(appUser).where(eq(appUser.id, input.leaderId as number)).limit(1).all()[0]
      if (!leader) throw new TaskNotFound(`组长（用户 ${String(input.leaderId)}）不存在`)
      if (leader.status !== 'active') reject(`组长 ${leader.displayName} 不在用，不能确认为任务组长`)
      leaderId = leader.id
    }
  }
  // 各计划行的计划执行日：键须是本任务条目下有效预挂行的标识，值为日期或空（清除）
  const rowIds = new Set(
    db.select({ id: planChecklist.id }).from(planChecklist)
      .where(and(eq(planChecklist.planEntryId, task.planEntryId), eq(planChecklist.status, 'active'))).all()
      .map((r) => String(r.id)),
  )
  const datesChanged: Record<string, string | null> = {}
  if (input.dates !== undefined) {
    if (input.dates === null || typeof input.dates !== 'object' || Array.isArray(input.dates))
      reject('计划执行日必须是以计划行标识为键的对象（值是「年-月-日」日期或空）')
    for (const [key, value] of Object.entries(input.dates as Record<string, unknown>)) {
      if (!rowIds.has(key))
        reject(`计划执行日的键必须是本任务的有效预挂行标识（计划行 ${key} 不属于这个任务或已调减）`)
      datesChanged[key] = value === null || value === '' ? null : validatedDate(value, `计划行 ${key} 的计划执行日`)
    }
  }
  return db.transaction((tx) => {
    const d = asDb(tx)
    const preparation = readPreparation(task)
    for (const [key, value] of Object.entries(datesChanged)) {
      if (value === null) delete preparation.schedule[key]
      else preparation.schedule[key] = value
    }
    d.update(auditTask).set({
      startDate, endDate, leaderId, preparationJson: JSON.stringify(preparation),
    }).where(eq(auditTask.id, task.id)).run()
    recordEvent(d, {
      objectType: 'audit_task', objectId: task.id, action: 'rescheduled', actor, now,
      snapshot: { startDate, endDate, leaderId, dates: datesChanged },
    })
    return { taskId: task.id, startDate, endDate, leaderId }
  })
}

// ---------- 成员 ----------

/**
 * 任务成员整组替换（工单 04 验收第 4 条）：候选为在用账号（不在用的拒绝、不存在的 404）；
 * 重复添加不重复建（先去重，uq_task_member 唯一索引兜底）；roles_json 记 leader（当前组长）/ member。
 * 记一条 members_updated 业务事件。
 */
export function setMembers(db: Dbx, actor: PlanActor, taskId: number, memberIds: unknown, now: string): { memberCount: number } {
  const task = loadTaskOrThrow(db, taskId)
  if (!Array.isArray(memberIds)) reject('任务成员清单必须是数组（在用账号的用户标识）')
  const ids: number[] = []
  for (const raw of memberIds) {
    if (!Number.isInteger(raw) || (raw as number) <= 0) reject(`成员必须是用户标识（正整数），收到「${String(raw)}」`)
    const id = raw as number
    if (!ids.includes(id)) ids.push(id)
  }
  for (const id of ids) {
    const user = db.select({ displayName: appUser.displayName, status: appUser.status }).from(appUser)
      .where(eq(appUser.id, id)).limit(1).all()[0]
    if (!user) throw new TaskNotFound(`成员（用户 ${id}）不存在`)
    if (user.status !== 'active') reject(`成员 ${user.displayName} 不在用，不能加入任务`)
  }
  return db.transaction((tx) => {
    const d = asDb(tx)
    // 整组替换：先删后插（uq_task_member 唯一索引兜底；重复添加在前面已去重，不会撞）
    d.delete(taskMember).where(eq(taskMember.taskId, task.id)).run()
    for (const id of ids) {
      d.insert(taskMember).values({
        taskId: task.id, userId: id,
        rolesJson: JSON.stringify(id === task.leaderId ? ['leader'] : ['member']),
        performanceJson: '{}',
      }).run()
    }
    recordEvent(d, {
      objectType: 'audit_task', objectId: task.id, action: 'members_updated', actor, now,
      snapshot: { memberIds: ids },
    })
    return { memberCount: ids.length }
  })
}

// ---------- 负责人与授权校验（义务④） ----------

/**
 * 分配检查单负责人（工单 04 验收第 5 条）：限任务成员（先加成员再分配）；校验其 auditor_authorization——
 * 状态 active 且当天在有效期内且专业覆盖该检查单所涉专业（整专业粒度）；授权不足拒绝并给可读原因
 * （含缺哪个专业、授权到期日）。通过后暂存 preparation_json.assignments（下发时写入实例 owner_id），
 * 记一条 owner_assigned 业务事件。
 */
export function assignOwner(db: Dbx, actor: PlanActor, taskId: number, planChecklistId: unknown, userId: unknown, now: string)
  : { planChecklistId: number; ownerId: number } {
  const task = loadTaskOrThrow(db, taskId)
  if (!Number.isInteger(planChecklistId) || (planChecklistId as number) <= 0) reject('计划行标识必须是正整数')
  if (!Number.isInteger(userId) || (userId as number) <= 0) reject('检查单负责人必须是用户标识')
  const rowId = planChecklistId as number
  const ownerId = userId as number
  const row = db.select().from(planChecklist).where(eq(planChecklist.id, rowId)).limit(1).all()[0]
  if (!row || row.planEntryId !== task.planEntryId) throw new TaskNotFound(`计划行 ${rowId} 不存在或不属于这个任务`)
  if (row.status !== 'active') reject(`计划行（${rowLabel(db, row)}）已调减，不能分配负责人`)
  const member = db.select({ id: taskMember.id }).from(taskMember)
    .where(and(eq(taskMember.taskId, task.id), eq(taskMember.userId, ownerId))).limit(1).all()[0]
  if (!member) reject('检查单负责人必须是本任务的成员：请先把这个人加入任务成员，再分配负责人')
  const user = db.select({ displayName: appUser.displayName, status: appUser.status }).from(appUser)
    .where(eq(appUser.id, ownerId)).limit(1).all()[0]
  if (!user) throw new TaskNotFound(`负责人（用户 ${ownerId}）不存在`)
  if (user.status !== 'active') reject(`负责人 ${user.displayName} 不在用，不能分配`)
  const disciplines = disciplinesOfRow(db, row)
  const check = checkAuthorization(db, ownerId, disciplines, chinaDateOf(now))
  if (!check.ok) reject(`不能把「${rowLabel(db, row)}」的检查单负责人分配给 ${user.displayName}：${check.reason}`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const fresh = d.select().from(auditTask).where(eq(auditTask.id, task.id)).limit(1).all()[0] ?? task
    const preparation = readPreparation(fresh)
    preparation.assignments[String(rowId)] = ownerId
    d.update(auditTask).set({ preparationJson: JSON.stringify(preparation) }).where(eq(auditTask.id, task.id)).run()
    recordEvent(d, {
      objectType: 'audit_task', objectId: task.id, action: 'owner_assigned', actor, now,
      snapshot: { planChecklistId: rowId, ownerId, disciplines },
    })
    return { planChecklistId: rowId, ownerId }
  })
}

// ---------- 模板转单（D4） ----------

/** 模板转单的结果：生成的检查单与其草稿第 1 版（行原地转引用） */
export interface InstantiatedPlanRow {
  planChecklistId: number
  checklistId: number
  checklistCode: string
  checklistVersionId: number
  checklistVersionRevisionNo: number
  templateCode: string
  templateRevisionNo: number
}

/**
 * 模板行「转为检查单」（工单 04 验收第 6 条）：调模板服务的 instantiateTemplate（M1（里程碑 1，检查单）落点
 * POST /api/checklist-templates/[id]/instantiate 背后的同一函数）生成草稿第 1 版检查单，把 plan_checklist 行
 * 原地转为检查单引用——行 id 不变、original_selection_json 保留原选择、template_id 保留作来源追溯
 * （库约束只要求转出后有 checklist 引用，不要求清掉模板引用）。转出的检查单需按自制检查单流程提交审批生效后
 * 才能下发（页面写明这一链路——D4）。对已转过的行重复转单被拒。名称省略时沿用模板名。
 * 生成本身走模板服务的事务；行更新与事件在随后的事务里（两步之间失败会留下未挂接的草稿检查单，
 * 不影响计划行数据——演示口径，记录在工单 Comments）。
 */
export function instantiatePlanTemplate(db: Dbx, actor: PlanActor, taskId: number, planChecklistId: unknown, name: unknown, now: string)
  : InstantiatedPlanRow {
  const task = loadTaskOrThrow(db, taskId)
  if (!Number.isInteger(planChecklistId) || (planChecklistId as number) <= 0) reject('计划行标识必须是正整数')
  const rowId = planChecklistId as number
  const row = db.select().from(planChecklist).where(eq(planChecklist.id, rowId)).limit(1).all()[0]
  if (!row || row.planEntryId !== task.planEntryId) throw new TaskNotFound(`计划行 ${rowId} 不存在或不属于这个任务`)
  if (row.checklistId !== null)
    reject(`这一行已经是检查单引用（${rowLabel(db, row)}），模板转单只做一次、不能重复转单`)
  if (row.templateId === null) reject('这一行既不是模板行也没有检查单引用，无法转单')
  const template = db.select().from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]
  if (!template) throw new TaskNotFound(`模板修订 ${row.templateId} 不存在`)
  const checklistName = typeof name === 'string' && name.trim() ? name.trim() : template.name
  // 第一步：生成检查单（模板服务自己的事务；非已发布修订等拒绝原因由它给出）
  const created = instantiateChecklistFromTemplate(db, actor, template.id, checklistName, now)
  // 第二步：行原地转引用＋事件
  return db.transaction((tx) => {
    const d = asDb(tx)
    const version = d.select().from(checklistVersion)
      .where(eq(checklistVersion.checklistId, created.checklistId))
      .orderBy(asc(checklistVersion.revisionNo)).limit(1).all()[0]
    if (!version) throw new TaskNotFound(`生成的检查单 ${created.code} 读不到版本（异常状态）`)
    const converted = d.update(planChecklist)
      .set({ checklistId: created.checklistId, checklistVersionId: version.id })
      .where(and(eq(planChecklist.id, rowId), isNull(planChecklist.checklistId))).run()
    if (converted.changes === 0)
      reject('这一行刚被别的操作转过单（并发），请刷新后查看')
    recordEvent(d, {
      objectType: 'audit_task', objectId: task.id, action: 'template_instantiated', actor, now,
      snapshot: {
        planChecklistId: rowId, templateCode: created.templateCode, templateRevisionNo: created.templateRevisionNo,
        checklistId: created.checklistId, checklistCode: created.code,
        checklistVersionRevisionNo: version.revisionNo,
        note: '转出的检查单为草稿第 1 版，须提交审批生效后才能下发',
      },
    })
    return {
      planChecklistId: rowId, checklistId: created.checklistId, checklistCode: created.code,
      checklistVersionId: version.id, checklistVersionRevisionNo: version.revisionNo,
      templateCode: created.templateCode, templateRevisionNo: created.templateRevisionNo,
    }
  })
}

// ---------- 审前准备（D6） ----------

const PREPARATION_CATEGORY_MAX = 50
const PREPARATION_CONTENT_MAX = 2000

/**
 * 审前准备（工单 04 验收第 8 条）：条目化记录（通知、资料、文审等演示归并）整组替换进
 * preparation_json.preparation；纯记录、无必填校验（D6）——每条的类型、内容、日期都可空，
 * 只拦形状与长度。记一条 preparation_saved 业务事件。
 */
export function savePreparation(db: Dbx, actor: PlanActor, taskId: number, rows: unknown, now: string): { count: number } {
  const task = loadTaskOrThrow(db, taskId)
  if (!Array.isArray(rows)) reject('审前准备必须是条目数组（每条含类型、内容、日期，均可空）')
  const notes: PreparationNote[] = []
  for (const [index, entry] of rows.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      reject(`审前准备第 ${index + 1} 条不是合法的对象`)
    const raw = entry as { category?: unknown; content?: unknown; date?: unknown }
    let category: string | null = null
    if (raw.category !== undefined && raw.category !== null && raw.category !== '') {
      if (typeof raw.category !== 'string') reject(`审前准备第 ${index + 1} 条的类型必须是文字`)
      if (raw.category.length > PREPARATION_CATEGORY_MAX)
        reject(`审前准备第 ${index + 1} 条的类型不能超过 ${PREPARATION_CATEGORY_MAX} 字`)
      category = raw.category
    }
    let content: string | null = null
    if (raw.content !== undefined && raw.content !== null && raw.content !== '') {
      if (typeof raw.content !== 'string') reject(`审前准备第 ${index + 1} 条的内容必须是文字`)
      if (raw.content.length > PREPARATION_CONTENT_MAX)
        reject(`审前准备第 ${index + 1} 条的内容不能超过 ${PREPARATION_CONTENT_MAX} 字`)
      content = raw.content
    }
    let date: string | null = null
    if (raw.date !== undefined && raw.date !== null && raw.date !== '') date = validatedDate(raw.date, `审前准备第 ${index + 1} 条的日期`)
    notes.push({ category, content, date })
  }
  return db.transaction((tx) => {
    const d = asDb(tx)
    const preparation = readPreparation(task)
    preparation.preparation = notes
    d.update(auditTask).set({ preparationJson: JSON.stringify(preparation) }).where(eq(auditTask.id, task.id)).run()
    recordEvent(d, {
      objectType: 'audit_task', objectId: task.id, action: 'preparation_saved', actor, now,
      snapshot: { count: notes.length },
    })
    return { count: notes.length }
  })
}

// ---------- 下发与撤回 ----------

/** 一次下发的明细行 */
export interface DispatchedRow {
  planChecklistId: number
  executionId: number
  checklistVersionId: number
  /** 撤回后重新下发复活同一实例时为真 */
  revived: boolean
}

/** 下发结果 */
export interface DispatchOutcome {
  dispatchedCount: number
  rows: DispatchedRow[]
  taskStatus: string
}

/** 校验一行是否可下发；不可下发返回原因（下发前整单校验用） */
function dispatchBlockReasonOf(db: Dbx, row: typeof planChecklist.$inferSelect,
  execution: typeof checklistExecution.$inferSelect | undefined, preparation: TaskPreparation, memberIds: Set<number>, today: string)
  : string | null {
  if (row.status !== 'active') return '计划行已调减'
  if (execution && execution.status !== 'withdrawn') return `已下发（实例状态「${executionStatusLabel(execution.status)}」），不能重复下发`
  if (row.checklistId === null) return '模板行未转单：先「转为检查单」，转出的检查单审批生效后才能下发'
  const effective = effectiveVersionOf(db, row.checklistId)
  if (!effective) return `${rowLabel(db, row)}没有生效版本（转出的检查单须提交审批并生效后才能下发）`
  const ownerId = preparation.assignments[String(row.id)]
  if (ownerId === undefined) return '未分配检查单负责人'
  if (!memberIds.has(ownerId)) return `负责人（用户 ${ownerId}）已不在任务成员里，请重新分配`
  const check = checkAuthorization(db, ownerId, scopeDisciplinesOf(effective.applicableScopeJson), today)
  if (!check.ok) return `负责人授权不足：${check.reason}`
  return null
}

/** 评估行的来源内容快照（首次下发快照的组成部分：条款的编号、性质、专业、子部分、正文——英文必带、中文有则带） */
function assessmentSnapshot(item: typeof checklistItem.$inferSelect, lib: typeof auditItem.$inferSelect | undefined): Record<string, unknown> {
  if (item.sourceType === 'standard') {
    return {
      sourceType: 'standard',
      code: lib?.code ?? null,
      versionCode: lib?.versionCode ?? null,
      nature: lib?.nature ?? null,
      discipline: lib?.disciplineCode ?? null,
      subsection: lib?.subsectionCode ?? null,
      textEn: lib?.textEn ?? null,
      ...(lib?.textZh ? { textZh: lib.textZh } : {}),
      checkInstruction: item.checkInstruction,
    }
  }
  return {
    sourceType: 'internal',
    requirementText: item.requirementText,
    requirementTextEn: item.requirementTextEn,
    checkInstruction: item.checkInstruction,
  }
}

const executionStatusLabel = (status: string) =>
  ({ not_started: '未开始', filling: '填写中', submitted: '已提交', returned: '退回补充', approved: '已复核', withdrawn: '已撤回' })[status] ?? status

/**
 * 下发（工单 04 验收第 9—11 条）：先整单校验——每行有生效检查单版本（模板行未转单、或转出检查单未生效，
 * 整单拒绝并逐行列出）、负责人已分配且授权当天有效、未下发过（批量里部分行已下发时整单拒绝并列出行——
 * PLAN-15 重复点击不重复生成）。通过后一个事务内逐行创建执行实例（任务、计划行、检查单与**当前生效**版本、
 * 负责人、计划执行日、original_scope_snapshot_json＝该版本检查项组成与来源快照、状态 not_started、dispatchedAt）
 * 与评估行（按组成项逐条：键、来源类型、条款引用、来源内容快照、顺序、assigneeId 默认＝负责人）；
 * 撤回过的行复活同一实例（刷新到当前生效版本、重置状态、重建评估行——未填写所以无内容可失），不建第二份
 * （domain-002）。任务 preparing → dispatched、首下发记 dispatchedAt。每行记一条 dispatched 业务事件
 * （对象类型 checklist_execution、assignedTo＝负责人、state pending 留待办落点——D19）。中途出错全部回滚。
 */
export function dispatch(db: Dbx, actor: PlanActor, taskId: number, planChecklistIds: unknown, now: string): DispatchOutcome {
  const task = loadTaskOrThrow(db, taskId)
  if (!Array.isArray(planChecklistIds) || !planChecklistIds.length) reject('下发清单必须是非空数组（要下发的计划行标识）')
  const ids: number[] = []
  for (const raw of planChecklistIds) {
    if (!Number.isInteger(raw) || (raw as number) <= 0) reject(`计划行标识必须是正整数，收到「${String(raw)}」`)
    const id = raw as number
    if (!ids.includes(id)) ids.push(id)
  }
  const today = chinaDateOf(now)
  const preparation = readPreparation(task)
  const memberIds = new Set(
    db.select({ userId: taskMember.userId }).from(taskMember).where(eq(taskMember.taskId, task.id)).all().map((r) => r.userId),
  )
  // 整单校验：任一行不满足全部拒绝，逐行列出
  const problems: string[] = []
  const rowsById = new Map<number, typeof planChecklist.$inferSelect>()
  for (const id of ids) {
    const row = db.select().from(planChecklist).where(eq(planChecklist.id, id)).limit(1).all()[0]
    if (!row || row.planEntryId !== task.planEntryId) throw new TaskNotFound(`计划行 ${id} 不存在或不属于这个任务`)
    rowsById.set(id, row)
    const execution = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, id)).limit(1).all()[0]
    const reason = dispatchBlockReasonOf(db, row, execution, preparation, memberIds, today)
    if (reason) problems.push(`「${rowLabel(db, row)}」——${reason}`)
  }
  if (problems.length)
    reject(`以下 ${problems.length} 行不能下发，本次整单拒绝（满足条件后再试）：${problems.join('；')}`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const dispatched: DispatchedRow[] = []
    for (const id of ids) {
      const row = rowsById.get(id)!
      const effective = effectiveVersionOf(d, row.checklistId!)!
      const ownerId = preparation.assignments[String(id)]!
      const scheduledDate = preparation.schedule[String(id)] ?? null
      const composition = d.select().from(checklistItem)
        .where(eq(checklistItem.checklistVersionId, effective.id)).orderBy(asc(checklistItem.sortOrder)).all()
      // 标准项引用的条款内容（来源快照）
      const libIds = [...new Set(composition.filter((c) => c.sourceType === 'standard' && c.standardItemId !== null).map((c) => c.standardItemId!))]
      const libRows = libIds.length ? d.select().from(auditItem).where(inArray(auditItem.id, libIds)).all() : []
      const libById = new Map(libRows.map((r) => [r.id, r]))
      const cl = d.select().from(checklist).where(eq(checklist.id, row.checklistId!)).limit(1).all()[0]
      const owner = d.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, ownerId)).limit(1).all()[0]
      // 整单组成与版本信息快照（首次下发快照；撤回复活时按当次生效版本重建——未填写无内容可失）
      const scopeSnapshot = {
        dispatchedAt: now,
        checklist: { id: row.checklistId!, code: cl?.code ?? null, name: cl?.name ?? null, kind: cl?.kind ?? null },
        version: { id: effective.id, revisionNo: effective.revisionNo, effectiveAt: effective.effectiveAt },
        scope: scopeDisciplinesOfJsonSafe(effective.applicableScopeJson),
        itemCount: composition.length,
        items: composition.map((c) => ({
          itemKey: c.itemKey, sourceType: c.sourceType,
          code: c.sourceType === 'standard' ? libById.get(c.standardItemId ?? -1)?.code ?? null : null,
        })),
        ownerId, ownerName: owner?.displayName ?? null, scheduledDate,
      }
      const [existing] = d.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, id)).limit(1).all()
      let executionId: number
      let revived = false
      if (existing) {
        // 撤回后重新下发：复活同一行（唯一索引保证没有第二份），刷新版本与状态、重建评估行
        const revivedRow = d.update(checklistExecution).set({
          checklistVersionId: effective.id, ownerId, scheduledDate,
          originalScopeSnapshotJson: JSON.stringify(scopeSnapshot),
          status: 'not_started', dispatchedAt: now, updatedRevision: 1,
        }).where(and(eq(checklistExecution.id, existing.id), eq(checklistExecution.status, 'withdrawn'), isNull(checklistExecution.firstFilledAt))).run()
        if (revivedRow.changes === 0) reject(`「${rowLabel(d, row)}」的实例状态已变化，请刷新后重试`)
        executionId = existing.id
        revived = true
        d.delete(assessment).where(eq(assessment.executionId, executionId)).run()
      } else {
        const [inserted] = d.insert(checklistExecution).values({
          taskId: task.id, planChecklistId: id, checklistId: row.checklistId!, checklistVersionId: effective.id,
          ownerId, scheduledDate, originalScopeSnapshotJson: JSON.stringify(scopeSnapshot),
          status: 'not_started', scopeStatus: 'active', firstFilledAt: null, firstSubmittedAt: null,
          dispatchedAt: now, updatedRevision: 1,
        }).returning({ id: checklistExecution.id }).all()
        executionId = inserted!.id
      }
      for (const [index, item] of composition.entries()) {
        d.insert(assessment).values({
          executionId,
          itemKey: item.itemKey,
          checklistItemId: item.id,
          sourceType: item.sourceType,
          standardItemId: item.standardItemId,
          sourceSnapshotJson: JSON.stringify(assessmentSnapshot(item, item.sourceType === 'standard' ? libById.get(item.standardItemId ?? -1) : undefined)),
          sortOrder: index + 1,
          isActive: true,
          assigneeId: ownerId,
          updatedAt: now,
          updatedRevision: 1,
        }).run()
      }
      recordEvent(d, {
        objectType: 'checklist_execution', objectId: executionId, action: 'dispatched', actor, now,
        state: 'pending', assignedTo: ownerId,
        snapshot: {
          taskId: task.id, taskCode: task.code, planChecklistId: id,
          checklistCode: cl?.code ?? null, checklistVersionRevisionNo: effective.revisionNo,
          ownerId, scheduledDate, revived,
        },
      })
      dispatched.push({ planChecklistId: id, executionId, checklistVersionId: effective.id, revived })
    }
    // 任务状态：首下发 preparing → dispatched、记 dispatchedAt；其后追加下发保持既有状态
    const fresh = d.select().from(auditTask).where(eq(auditTask.id, task.id)).limit(1).all()[0] ?? task
    const nextStatus = fresh.status === 'preparing' ? 'dispatched' : fresh.status
    d.update(auditTask).set({
      status: nextStatus, dispatchedAt: fresh.dispatchedAt ?? now,
    }).where(eq(auditTask.id, task.id)).run()
    return { dispatchedCount: dispatched.length, rows: dispatched, taskStatus: nextStatus }
  })
}

/** 版本适用范围的原文解析（快照里原样保留结构） */
function scopeDisciplinesOfJsonSafe(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return {}
  }
}

/**
 * 撤回（工单 04 验收第 12 条）：仅限 first_filled_at 为空的实例（已填写的不受影响——拒绝并给可读原因）；
 * 带「临时检查项」的实例一并拒绝（工单 05 票面验收项「撤回与复活对临时项的保护」——R11（第 11 轮）存疑③
 * 约束前置：撤回复活会重建评估行、临时项没有保留语义，这里选择「撤回被拒」路径保护现场，两条允许路径取其一）；
 * 转 withdrawn、同步取消该实例 pending 的下发待办事件（待办取消），记一条 withdrawn 业务事件。
 * 撤回后重新下发走 dispatch（复活同一行）。
 */
export function withdraw(db: Dbx, actor: PlanActor, executionId: number, now: string): { executionId: number; status: 'withdrawn' } {
  if (!Number.isInteger(executionId) || executionId <= 0) reject('执行实例标识必须是正整数')
  const execution = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()[0]
  if (!execution) throw new TaskNotFound(`执行实例 ${executionId} 不存在`)
  if (execution.firstFilledAt !== null)
    reject(`实例已有实质填写内容（首次填写于 ${chinaDateOf(execution.firstFilledAt)}，已锁版），不能撤回；已填写的实例不受撤回影响`)
  const temporaryKeys = db.select({ itemKey: assessment.itemKey }).from(assessment)
    .where(and(eq(assessment.executionId, execution.id), eq(assessment.sourceType, 'temporary'), eq(assessment.isActive, true))).all()
    .map((r) => r.itemKey)
  if (temporaryKeys.length)
    reject(`实例已追加临时检查项（${temporaryKeys.join('、')}）：撤回会连同临时项一并清除且不保留，为保护现场拒绝撤回；如确需撤回，请先复核处置这些临时项`)
  if (execution.status === 'withdrawn') reject('实例已撤回过，不能重复撤回（重新下发走月度工作区的下发）')
  if (execution.status !== 'not_started')
    reject(`实例当前状态是「${executionStatusLabel(execution.status)}」，只有未填写的实例可以撤回`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = d.update(checklistExecution).set({ status: 'withdrawn' })
      .where(and(
        eq(checklistExecution.id, execution.id),
        eq(checklistExecution.status, 'not_started'),
        isNull(checklistExecution.firstFilledAt),
      )).run()
    if (updated.changes === 0) reject('实例状态已变化（可能已有人填写），请刷新后重试')
    // 同步取消待办事件：pending 的 dispatched 事件转 cancelled
    d.update(businessEvent).set({ state: 'cancelled' }).where(and(
      eq(businessEvent.objectType, 'checklist_execution'),
      eq(businessEvent.objectId, execution.id),
      eq(businessEvent.action, 'dispatched'),
      eq(businessEvent.state, 'pending'),
    )).run()
    recordEvent(d, {
      objectType: 'checklist_execution', objectId: execution.id, action: 'withdrawn', actor, now,
      snapshot: { taskId: execution.taskId, planChecklistId: execution.planChecklistId },
    })
    return { executionId: execution.id, status: 'withdrawn' as const }
  })
}

// ---------- 任务详情（月度工作区的排期视图） ----------

/** 任务详情里一张预挂行的视图 */
export interface TaskPlanRowView {
  id: number
  kind: 'checklist' | 'template'
  checklistId: number | null
  checklistCode: string | null
  checklistName: string | null
  /** 行上钉住的版本（预挂／转单时的版本） */
  pinnedVersionId: number | null
  pinnedRevisionNo: number | null
  pinnedVersionStatus: string | null
  /** 该检查单当前的生效版本（转出的草稿未生效时为空——不能下发的提示依据） */
  effectiveVersionId: number | null
  effectiveRevisionNo: number | null
  /** 模板行的模板信息；转单后 templateId 保留作来源追溯 */
  templateId: number | null
  templateCode: string | null
  templateRevisionNo: number | null
  templateName: string | null
  /** 行所涉专业（授权覆盖的判断口径） */
  disciplines: string[]
  scheduledDate: string | null
  ownerId: number | null
  ownerName: string | null
  /** 授权警示（QUAL-05：已分配负责人但其授权已失效、已暂停或已到期——打开工作区时现算、不回写） */
  authorizationWarning: string | null
  executionId: number | null
  executionStatus: string | null
  executionStatusLabel: string | null
  dispatchedAt: string | null
  /** 不能下发的原因（现算；可下发为空） */
  dispatchBlockReason: string | null
  /** 是否可撤回（已下发、未填写） */
  withdrawable: boolean
  originalSelection: unknown
  status: string
}

/** 任务成员的视图 */
export interface TaskMemberView {
  userId: number
  account: string
  displayName: string
  roles: string[]
}

/** 任务详情（排期工作区的全部数据） */
export interface TaskDetailView {
  taskId: number
  code: string
  name: string
  status: string
  statusLabel: string
  createdAt: string
  dispatchedAt: string | null
  startDate: string | null
  endDate: string | null
  leaderId: number | null
  leaderName: string | null
  entry: {
    id: number
    code: string
    name: string
    sourceType: string
    unitName: string
    auditType: string
    plannedMonthFrom: string
    plannedMonthUntil: string
  }
  members: TaskMemberView[]
  rows: TaskPlanRowView[]
  preparation: PreparationNote[]
  events: TaskEventRow[]
}

const taskStatusLabel = (status: string) =>
  ({ preparing: '排期准备', dispatched: '已下发', in_progress: '进行中', completed: '已完成', withdrawn: '已撤回' })[status] ?? status

/**
 * 任务详情（工单 04 验收第 7 条的数据面）：任务与条目概况、成员、预挂行视图（类型〔检查单/模板〕、来源、
 * 版本/状态、计划执行日、负责人、实例状态、授权警示与不能下发的明确提示——现算不回写）、审前准备与事件。
 */
export function getTaskDetail(db: Dbx, taskId: number, now: string): TaskDetailView {
  const task = loadTaskOrThrow(db, taskId)
  const entry = loadEntryOrThrow(db, task.planEntryId)
  const unit = db.select({ name: organization.name }).from(organization)
    .where(eq(organization.id, entry.auditedUnitId)).limit(1).all()[0]
  const userRows = db.select({ id: appUser.id, account: appUser.account, displayName: appUser.displayName }).from(appUser).all()
  const userById = new Map(userRows.map((u) => [u.id, u]))
  const preparation = readPreparation(task)
  const today = chinaDateOf(now)
  const memberIds = new Set(
    db.select({ userId: taskMember.userId }).from(taskMember).where(eq(taskMember.taskId, task.id)).all().map((r) => r.userId),
  )
  const rows = db.select().from(planChecklist)
    .where(eq(planChecklist.planEntryId, entry.id)).orderBy(asc(planChecklist.id)).all()
  const executions = rows.length
    ? db.select().from(checklistExecution).where(inArray(checklistExecution.planChecklistId, rows.map((r) => r.id))).all()
    : []
  const executionByRow = new Map(executions.map((e) => [e.planChecklistId, e]))
  const rowViews: TaskPlanRowView[] = rows.map((row) => {
    const kind: 'checklist' | 'template' = row.checklistId !== null ? 'checklist' : 'template'
    const cl = row.checklistId !== null
      ? db.select().from(checklist).where(eq(checklist.id, row.checklistId)).limit(1).all()[0]
      : undefined
    const pinned = row.checklistVersionId !== null
      ? db.select().from(checklistVersion).where(eq(checklistVersion.id, row.checklistVersionId)).limit(1).all()[0]
      : undefined
    const effective = row.checklistId !== null ? effectiveVersionOf(db, row.checklistId) : undefined
    const tpl = row.templateId !== null
      ? db.select().from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]
      : undefined
    const disciplines = disciplinesOfRow(db, row)
    const ownerId = preparation.assignments[String(row.id)] ?? null
    const owner = ownerId !== null ? userById.get(ownerId) : undefined
    let authorizationWarning: string | null = null
    if (ownerId !== null && disciplines.length) {
      const check = checkAuthorization(db, ownerId, disciplines, today)
      if (!check.ok) authorizationWarning = `负责人授权警示：${check.reason}`
    }
    const execution = executionByRow.get(row.id)
    const blockReason = execution && execution.status !== 'withdrawn'
      ? '已下发（不能重复下发）'
      : dispatchBlockReasonOf(db, row, execution, preparation, memberIds, today)
    return {
      id: row.id,
      kind,
      checklistId: row.checklistId,
      checklistCode: cl?.code ?? null,
      checklistName: cl?.name ?? null,
      pinnedVersionId: row.checklistVersionId,
      pinnedRevisionNo: pinned?.revisionNo ?? null,
      pinnedVersionStatus: pinned?.status ?? null,
      effectiveVersionId: effective?.id ?? null,
      effectiveRevisionNo: effective?.revisionNo ?? null,
      templateId: row.templateId,
      templateCode: tpl?.code ?? null,
      templateRevisionNo: tpl?.revisionNo ?? null,
      templateName: tpl?.name ?? null,
      disciplines,
      scheduledDate: preparation.schedule[String(row.id)] ?? null,
      ownerId,
      ownerName: owner?.displayName ?? null,
      authorizationWarning,
      executionId: execution?.id ?? null,
      executionStatus: execution?.status ?? null,
      executionStatusLabel: execution ? executionStatusLabel(execution.status) : null,
      dispatchedAt: execution?.dispatchedAt ?? null,
      dispatchBlockReason: blockReason,
      withdrawable: execution !== undefined && execution.status === 'not_started' && execution.firstFilledAt === null,
      originalSelection: scopeDisciplinesOfJsonSafe(row.originalSelectionJson),
      status: row.status,
    }
  })
  const members = db.select().from(taskMember).where(eq(taskMember.taskId, task.id)).orderBy(asc(taskMember.id)).all()
    .map((m) => {
      let roles: string[] = []
      try {
        roles = JSON.parse(m.rolesJson) as string[]
      } catch {
        roles = []
      }
      return {
        userId: m.userId,
        account: userById.get(m.userId)?.account ?? String(m.userId),
        displayName: userById.get(m.userId)?.displayName ?? String(m.userId),
        roles,
      }
    })
  return {
    taskId: task.id,
    code: task.code,
    name: task.name,
    status: task.status,
    statusLabel: taskStatusLabel(task.status),
    createdAt: task.createdAt,
    dispatchedAt: task.dispatchedAt,
    startDate: task.startDate,
    endDate: task.endDate,
    leaderId: task.leaderId,
    leaderName: task.leaderId !== null ? userById.get(task.leaderId)?.displayName ?? null : null,
    entry: {
      id: entry.id,
      code: entry.code,
      name: entry.name,
      sourceType: entry.sourceType,
      unitName: unit?.name ?? '',
      auditType: entry.auditType,
      plannedMonthFrom: entry.plannedMonthFrom,
      plannedMonthUntil: entry.plannedMonthUntil,
    },
    members,
    rows: rowViews,
    preparation: preparation.preparation,
    events: objectEvents(db, 'audit_task', task.id),
  }
}
