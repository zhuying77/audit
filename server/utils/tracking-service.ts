// 计划执行跟踪服务（M2（里程碑 2，计划与执行）工单 09，PLAN-21—PLAN-23）：跟踪页的全部数据现算＋催办。
// 口径（规格「计划执行跟踪」一节，待用户裁定 D13、D19、D22 已裁定同意，权威记录 .scratch/plan-m2/ruling.md）：
// - 跟踪查询（listTracking）：按年度、月份、单位、审计类型、组长筛选任务明细——行＝任务（关联条目与批次信息），
//   展开＝实例清单（检查单、版本、负责人、计划执行日、状态、首次提交时间）；筛选值不合法给可读的 400；
//   月份命中＝任务起止日期区间与该月有重叠（无结束日期的任务不参与月份筛选——演示取舍，见工单 09 Comments）；
// - 完成率：总体用 plan-derivation 的 completionRate（口径唯一全列处见规格「提交复核与完成口径」节——
//   同一份函数，页面不另算）、按条目用 completionRateByEntry（同一份分母行集合按条目聚合）；空分母「—」；
// - 任务临期与逾期（taskDeadlineMarks）：按任务 end_date 与「今天」（可传参）推导——临期两级
//   （notification_thresholds.taskDueRemindDays 的两档，如 7 日内、3 日内）、逾期显示逾期天数；
//   无 end_date 的任务不参与标记；全部只读、不回写库（义务③）；
// - 频次到期预警（frequencyDueBoard）：按单位×专业列出上次审计日期、下次到期日（档位映射 D13——
//   与工单 01 覆盖预演共用 plan-derivation 的同一套推导函数）、临期（auditDueRemindDays）与逾期
//   （含 auditOverdueEscalationDays 的升级档）；推导不回写库；
// - 催办（remindTask，PLAN-23 的最简落实、D19）：只对临期/逾期任务——给组长与未完成实例的负责人各写一行
//   站内通知（notification，event_key＝task.remind.<任务标识>.<年-月-日>，uq_notification_event 唯一索引
//   兜底：同日重复催办不重复建通知）＋一条业务事件（对象类型 audit_task）。需 plan.write（接口层判），
//   权限判定在接口层做，服务层只做业务校验。通知中心页面与邮件延后（D19）。
// 报错映射走共用函数 domainResult：被拒绝 400（复用 TaskRejected）、找不到 404（复用 TaskNotFound），
// 原因放响应体 message。「今天」由调用方传入的 now（零时区时间串）换算中国时区日期（chinaDateOf），测试可固定。
import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, auditPlanBatch, auditPlanEntry, auditTask, businessEvent, checklist,
  checklistExecution, checklistVersion, organization,
} from '../db/schema'
import {
  completionRate, completionRateByEntry, daysBetween, dueHint, lastAuditFacts, loadAuditFrequency,
  nextDueDate, type CompletionRate,
} from './plan-derivation'
import { insertReminderNotification, reminderCounts } from './reminder-notification'
import { parseActiveSettingValue, positiveIntListOf } from './setting-service'
import { chinaDateOf } from '#shared/utils/china-date'
import { AUDIT_TYPES, AUDIT_TYPE_NAMES, type AuditType, type PlanActor } from './plan-service'
// 异常类与任务侧共用同一对「被拒绝（TaskRejected→400）/找不到（TaskNotFound→404）」——数据约定的共用映射；
// 接口层从 task-dispatch-service 直接取，不在本文件转出（转出会与 Nuxt 的服务端自动导入撞名）
import { TaskNotFound, TaskRejected } from './task-dispatch-service'
import { executionStatusLabel, taskStatusLabel } from './execution-labels'
import { DISCIPLINE_NAMES } from './disciplines'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

function reject(message: string): never {
  throw new TaskRejected(message)
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

// ---------- notification_thresholds 配置（长风格键——义务⑦） ----------

/** 任务临期提醒的提前天数（由近及远升序）；没有生效配置或取值坏时返回空（临期两级失效，逾期仍可推导）。
 *  「查配置→解析→坏值回空」与「取键→正整数过滤→升序」自里程碑末清理起走 setting-service 的共用提取
 *  （与整改预警、计划推导的装载同构——三份收拢，行为逐字保持） */
function loadTaskDueRemindDays(db: Dbx): number[] {
  return positiveIntListOf(parseActiveSettingValue(db, 'notification_thresholds')?.taskDueRemindDays)
}

/** audit_frequency 的逾期升级提醒天数（升序，用于频次预警区的升级档计数——过滤走共用提取） */
function escalationDaysOf(config: ReturnType<typeof loadAuditFrequency>): number[] {
  return positiveIntListOf(config?.auditOverdueEscalationDays)
}

// ---------- 筛选校验 ----------

/** 跟踪查询的原始筛选（接口层把查询串原样转来；服务层统一校验并给可读原因） */
export interface TrackingFilterInput {
  year?: unknown
  month?: unknown
  unitId?: unknown
  auditType?: unknown
  leaderId?: unknown
}

/** 校验后的筛选：给了的项保证形状与存在性合法 */
export interface TrackingFilter {
  planYear?: number
  month?: string
  unitId?: number
  auditType?: AuditType
  leaderId?: number
}

/** 可选正整数：接受数字或纯数字串（查询参数）；不合法给可读原因 */
function optionalPositiveInt(raw: unknown, label: string): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  const value = typeof raw === 'number'
    ? raw
    : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isInteger(value) || (value as number) <= 0)
    reject(`${label}必须是正整数，收到「${String(raw)}」`)
  return value as number
}

/** 校验跟踪筛选（工单 09 验收第 1 条）：年度（2000—2100）、月份（年-月）、单位（须存在）、审计类型（五枚举）、组长（须存在） */
export function normalizeTrackingFilter(db: Dbx, raw: TrackingFilterInput): TrackingFilter {
  const filter: TrackingFilter = {}
  if (raw.year !== undefined && raw.year !== null && raw.year !== '') {
    const year = typeof raw.year === 'number' ? raw.year : typeof raw.year === 'string' && /^\d+$/.test(raw.year) ? Number(raw.year) : Number.NaN
    if (!Number.isInteger(year) || (year as number) < 2000 || (year as number) > 2100)
      reject(`年度必须是 2000—2100 之间的整数年份，收到「${String(raw.year)}」`)
    filter.planYear = year as number
  }
  if (raw.month !== undefined && raw.month !== null && raw.month !== '') {
    if (typeof raw.month !== 'string' || !MONTH_RE.test(raw.month))
      reject(`月份必须是「年-月」格式（如 2027-03），收到「${String(raw.month)}」`)
    filter.month = raw.month as string
  }
  const unitId = optionalPositiveInt(raw.unitId, '被审计单位标识')
  if (unitId !== undefined) {
    const unit = db.select({ id: organization.id }).from(organization)
      .where(eq(organization.id, unitId)).limit(1).all()[0]
    if (!unit) reject(`筛选的被审计单位（标识 ${unitId}）不存在`)
    filter.unitId = unitId
  }
  if (raw.auditType !== undefined && raw.auditType !== null && raw.auditType !== '') {
    if (typeof raw.auditType !== 'string' || !(AUDIT_TYPES as readonly string[]).includes(raw.auditType))
      reject(`审计类型不合法：${String(raw.auditType)}（只认 ${AUDIT_TYPES.join(' / ')}）`)
    filter.auditType = raw.auditType as AuditType
  }
  const leaderId = optionalPositiveInt(raw.leaderId, '组长标识')
  if (leaderId !== undefined) {
    const leader = db.select({ id: appUser.id }).from(appUser)
      .where(eq(appUser.id, leaderId)).limit(1).all()[0]
    if (!leader) reject(`筛选的组长（用户 ${leaderId}）不存在`)
    filter.leaderId = leaderId
  }
  return filter
}

// ---------- 任务临期与逾期标记 ----------

/** 一条任务的临期/逾期标记（无 end_date 或既不临期也没逾期的任务没有标记行） */
export interface TaskDeadlineMark {
  taskId: number
  taskCode: string
  endDate: string
  /** overdue=已逾期 / due_soon=临期（两级由 windowDays 区分：如 3 日内、7 日内） */
  hint: 'overdue' | 'due_soon'
  /** 逾期天数（overdue 时） */
  daysLate: number
  /** 距结束天数（due_soon 时） */
  daysLeft: number
  /** 临期窗口档（taskDueRemindDays 里命中的最小档；配置缺失时为 null——只剩逾期可推导） */
  windowDays: number | null
}

/**
 * 任务临期与逾期标记（工单 09 验收第 3 条）：按任务 end_date 与「今天」推导——
 * 逾期（结束日期早于今天）显示逾期天数；临期分两级（notification_thresholds.taskDueRemindDays
 * 的两档，距结束天数不超过最小档为「N 日内」、不超过次小档为「M 日内」）；无 end_date 的任务不参与。
 * 只读、不回写库。返回行按任务标识升序。
 */
export function taskDeadlineMarks(db: Dbx, now: string): TaskDeadlineMark[] {
  const today = chinaDateOf(now)
  const remindDays = loadTaskDueRemindDays(db)
  const tasks = db.select({ id: auditTask.id, code: auditTask.code, endDate: auditTask.endDate, planEntryId: auditTask.planEntryId })
    .from(auditTask).where(isNotNull(auditTask.endDate))
    .orderBy(auditTask.id).all()
  // 已办结的任务不临期也不逾期、不参与预警与催办（2026-11-30 演示核对发现：此前只比结束日期，
  // 三月已办结的任务也报「已逾期 255 天」）。办结＝完成率满（PLAN-22 口径）且有效实例全部复核通过——
  // 提交即计完成，但退回补充与待复核的仍有事要办（PLAN-22：退回记录仍须补充和复核），照常预警与催办
  const done = closedTaskIds(db, now)
  const marks: TaskDeadlineMark[] = []
  for (const task of tasks) {
    if (done.has(task.id)) continue
    const endDate = task.endDate as string
    if (endDate < today) {
      marks.push({ taskId: task.id, taskCode: task.code, endDate, hint: 'overdue', daysLate: -daysBetween(endDate, today), daysLeft: 0, windowDays: null })
      continue
    }
    const daysLeft = daysBetween(endDate, today)
    const windowDays = remindDays.find((w) => daysLeft <= w)
    if (windowDays === undefined) continue // 不在任何临期档：无标记
    marks.push({ taskId: task.id, taskCode: task.code, endDate, hint: 'due_soon', daysLate: 0, daysLeft, windowDays })
  }
  return marks
}

/** 已完成的条目：有效计划行全部有效提交过（完成率分子＝分母且分母非零；与 completionRateByEntry 同一份事实） */
function completedEntryIds(db: Dbx, now: string): Set<number> {
  return new Set(completionRateByEntry(db, {}, now)
    .filter((row) => row.denominator > 0 && row.numerator === row.denominator).map((row) => row.entryId))
}

/** 已办结的任务：条目已完成（见上）且任务下有效实例（未撤回、未调减）全部复核通过 */
function closedTaskIds(db: Dbx, now: string): Set<number> {
  const doneEntries = completedEntryIds(db, now)
  const tasks = db.select({ id: auditTask.id, planEntryId: auditTask.planEntryId }).from(auditTask).all()
    .filter((t) => doneEntries.has(t.planEntryId))
  if (!tasks.length) return new Set()
  const executions = db.select({ taskId: checklistExecution.taskId, status: checklistExecution.status, scopeStatus: checklistExecution.scopeStatus })
    .from(checklistExecution).where(inArray(checklistExecution.taskId, tasks.map((t) => t.id))).all()
  return new Set(tasks.filter((t) => {
    const live = executions.filter((e) => e.taskId === t.id && e.status !== 'withdrawn' && e.scopeStatus === 'active')
    return live.length > 0 && live.every((e) => e.status === 'approved')
  }).map((t) => t.id))
}

/**
 * 任务的执行状态（推导、不回写库——任务表的状态只走到「已下发」，执行进度由实例事实决定）：
 * 已完成＝有效计划行全部有效提交过且有效实例全部复核通过（与预警的「办结」同一口径）；执行中＝有实例已开始填写、
 * 已提交待复核或退回补充；待执行＝已下发、实例都未开始；待下发＝还没有下发的实例。
 * 对齐原型「计划执行看板」的执行状态（待执行 / 执行中 / 已完成）
 */
export type TaskExecutionState = 'not_dispatched' | 'pending' | 'in_progress' | 'completed'
export const TASK_EXECUTION_STATE_LABELS: Record<TaskExecutionState, string> = {
  not_dispatched: '待下发', pending: '待执行', in_progress: '执行中', completed: '已完成',
}
function executionStateOf(entryDone: boolean, instances: TrackingInstanceRow[]): TaskExecutionState {
  const live = instances.filter((i) => i.status !== 'withdrawn' && i.scopeStatus === 'active')
  if (entryDone && live.length && live.every((i) => i.status === 'approved')) return 'completed'
  if (!live.length) return 'not_dispatched'
  return live.some((i) => i.status !== 'not_started' || i.firstSubmittedAt !== null) ? 'in_progress' : 'pending'
}

// ---------- 频次到期预警区 ----------

/** 频次到期预警区的一行（单位×专业；推导展示，不回写库——义务③） */
export interface FrequencyDueRow {
  unitId: number
  unitName: string
  discipline: string
  disciplineName: string
  lastAuditAt: string | null
  lastAuditOn: string | null
  /** 下次到期日（档位映射 D13：按最近一次事实的条目审计类型；类型不计周期或配置缺档为 null——「—」） */
  nextDueOn: string | null
  hint: 'overdue' | 'dueSoon' | 'ok' | null
  /** 距到期天数（有到期日时） */
  daysLeft: number | null
  /** 逾期天数（overdue 时） */
  daysLate: number | null
  /** 逾期升级档（已越过的 auditOverdueEscalationDays 阈值个数；未逾期为 0） */
  escalationLevel: number
}

/**
 * 频次到期预警区（工单 09 验收第 4 条，义务③）：按单位×专业列出上次审计日期（实例首次提交事实）、
 * 下次到期日（档位映射 D13）、临期（auditDueRemindDays）与逾期（含 auditOverdueEscalationDays 的升级档）。
 * 与工单 01 覆盖预演共用 plan-derivation 的同一套推导函数（lastAuditFacts / nextDueDate / dueHint /
 * loadAuditFrequency）；无实施记录的单位×专业不出现（如实不伪造）。只读、不回写库。
 * 排序：逾期在前、临期次之、正常最后，同档按单位与专业。
 */
export function frequencyDueBoard(db: Dbx, now: string): FrequencyDueRow[] {
  const today = chinaDateOf(now)
  const config = loadAuditFrequency(db)
  const escalationDays = escalationDaysOf(config)
  const hintOrder = { overdue: 0, dueSoon: 1, ok: 2 } as const
  return lastAuditFacts(db).map((fact): FrequencyDueRow => {
    const nextDueOn = nextDueDate(fact.lastOn, fact.auditType, config)
    const hint = dueHint(nextDueOn, today, config)
    const daysLeft = nextDueOn !== null ? daysBetween(nextDueOn, today) : null
    const daysLate = hint === 'overdue' && daysLeft !== null ? -daysLeft : null
    return {
      unitId: fact.unitId, unitName: fact.unitName,
      discipline: fact.discipline,
      disciplineName: DISCIPLINE_NAMES[fact.discipline as keyof typeof DISCIPLINE_NAMES] ?? fact.discipline,
      lastAuditAt: fact.lastAt, lastAuditOn: fact.lastOn,
      nextDueOn, hint, daysLeft, daysLate,
      escalationLevel: daysLate !== null ? escalationDays.filter((d) => (daysLate as number) >= d).length : 0,
    }
  }).sort((a, z) =>
    ((hintOrder[(a.hint ?? 'ok') as keyof typeof hintOrder]) - (hintOrder[(z.hint ?? 'ok') as keyof typeof hintOrder]))
    || a.unitName.localeCompare(z.unitName, 'zh-Hans-CN')
    || a.discipline.localeCompare(z.discipline))
}

// ---------- 跟踪查询 ----------

/** 任务行里一张实例的视图（展开行） */
export interface TrackingInstanceRow {
  executionId: number
  planChecklistId: number
  checklistId: number | null
  checklistCode: string | null
  checklistName: string | null
  /** 实例执行版本的修订号 */
  versionRevisionNo: number | null
  ownerId: number | null
  ownerName: string | null
  scheduledDate: string | null
  status: string
  statusLabel: string
  scopeStatus: string
  firstSubmittedAt: string | null
  /** 首次提交的中国时区日期（「年-月-日」） */
  firstSubmittedOn: string | null
}

/** 跟踪表的一行（任务，关联条目与批次信息） */
export interface TrackingTaskRow {
  taskId: number
  taskCode: string
  taskName: string
  taskStatus: string
  taskStatusLabel: string
  /** 执行状态（由实例事实推导，见 executionStateOf） */
  executionState: TaskExecutionState
  executionStateLabel: string
  entryId: number
  entryCode: string
  entryName: string
  sourceType: string
  batchId: number | null
  batchCode: string | null
  planYear: number | null
  unitId: number
  unitCode: string
  unitName: string
  auditType: string
  auditTypeLabel: string
  plannedMonthFrom: string
  plannedMonthUntil: string
  leaderId: number | null
  leaderName: string | null
  startDate: string | null
  endDate: string | null
  /** 临期/逾期标记（无 end_date 或不临期为 null） */
  deadline: TaskDeadlineMark | null
  /** 该任务条目下的实例清单（下发过的行；按计划行序） */
  instances: TrackingInstanceRow[]
  /** 该条目的完成率（与 completionRate 同一份分母行集合按条目聚合；空分母「—」） */
  completion: { numerator: number; denominator: number; rate: number | null }
}

/** 跟踪页全部数据（一个接口装齐：任务明细、总体完成率、频次到期预警区） */
export interface TrackingView {
  generatedAt: string
  today: string
  tasks: TrackingTaskRow[]
  /** 总体完成率（completionRate 同一份函数；切片＝年度与单位——月份/类型/组长只是任务明细的展示筛选） */
  completion: CompletionRate
  frequencyBoard: FrequencyDueRow[]
}

/** 月份区间（首日与末日，「年-月-日」）；月份数值不合法时原样返回空区间（入口已校验形状） */
function monthRange(month: string): [string, string] {
  const year = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  if (!Number.isInteger(year) || !Number.isInteger(m) || m < 1 || m > 12) return ['', '']
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate()
  return [`${month}-01`, `${month}-${String(lastDay).padStart(2, '0')}`]
}

/** 任务起止日期区间是否与该月有重叠（缺失的一端视为不设限；起止都没有的任务不参与月份筛选——演示取舍） */
function taskHitsMonth(startDate: string | null, endDate: string | null, month: string): boolean {
  if (startDate === null && endDate === null) return false
  const [monthFirst, monthLast] = monthRange(month)
  return (startDate === null || startDate <= monthLast) && (endDate === null || endDate >= monthFirst)
}

/**
 * 跟踪查询（工单 09 验收第 1、2 条）：按年度、月份、单位、审计类型、组长筛选任务明细——
 * 行＝任务（关联条目与批次信息），展开＝实例清单；每个任务行带该条目的完成率（同一份分母行集合）、
 * 总体完成率（completionRate 同一份函数，切片＝年度与单位）与频次到期预警区数据。
 * 全部现算、只读、不回写库（义务③）；年度切片与完成率同一语义（专项条目不挂批次、不进年度切片）。
 */
export function listTracking(db: Dbx, raw: TrackingFilterInput, now: string): TrackingView {
  const filter = normalizeTrackingFilter(db, raw)
  const userNames = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]),
  )
  const units = new Map(
    db.select({ id: organization.id, code: organization.code, name: organization.name }).from(organization).all()
      .map((u) => [u.id, u]),
  )
  const marks = new Map(taskDeadlineMarks(db, now).map((mark) => [mark.taskId, mark]))

  // 任务（联条目与批次）；年度切片与 completionRate 同一语义：给了年度只看年度条目（经批次的计划年度）
  const taskRows = db.select({ task: auditTask, entry: auditPlanEntry, batchCode: auditPlanBatch.code, batchYear: auditPlanBatch.planYear })
    .from(auditTask)
    .innerJoin(auditPlanEntry, eq(auditTask.planEntryId, auditPlanEntry.id))
    .leftJoin(auditPlanBatch, eq(auditPlanEntry.batchId, auditPlanBatch.id))
    .all()
    .filter(({ task, entry, batchYear }) => {
      if (filter.planYear !== undefined && batchYear !== filter.planYear) return false
      if (filter.month !== undefined && !taskHitsMonth(task.startDate, task.endDate, filter.month)) return false
      if (filter.unitId !== undefined && entry.auditedUnitId !== filter.unitId) return false
      if (filter.auditType !== undefined && entry.auditType !== filter.auditType) return false
      if (filter.leaderId !== undefined && task.leaderId !== filter.leaderId) return false
      return true
    })
    .sort((a, z) => a.task.code.localeCompare(z.task.code, undefined, { numeric: true }))

  // 实例清单（按任务分组；检查单编号、执行版本修订号、负责人随行带出）
  const taskIds = taskRows.map((r) => r.task.id)
  const executions = taskIds.length
    ? db.select().from(checklistExecution).where(inArray(checklistExecution.taskId, taskIds)).all()
    : []
  const checklistIds = [...new Set(executions.map((e) => e.checklistId))]
  const versionIds = [...new Set(executions.map((e) => e.checklistVersionId))]
  const checklists = checklistIds.length
    ? db.select({ id: checklist.id, code: checklist.code, name: checklist.name }).from(checklist).where(inArray(checklist.id, checklistIds)).all()
    : []
  const versions = versionIds.length
    ? db.select({ id: checklistVersion.id, revisionNo: checklistVersion.revisionNo }).from(checklistVersion).where(inArray(checklistVersion.id, versionIds)).all()
    : []
  const checklistById = new Map(checklists.map((c) => [c.id, c]))
  const versionById = new Map(versions.map((v) => [v.id, v]))
  const instancesByTask = new Map<number, TrackingInstanceRow[]>()
  for (const execution of executions) {
    const list = instancesByTask.get(execution.taskId) ?? []
    list.push({
      executionId: execution.id,
      planChecklistId: execution.planChecklistId,
      checklistId: execution.checklistId,
      checklistCode: checklistById.get(execution.checklistId)?.code ?? null,
      checklistName: checklistById.get(execution.checklistId)?.name ?? null,
      versionRevisionNo: versionById.get(execution.checklistVersionId)?.revisionNo ?? null,
      ownerId: execution.ownerId,
      ownerName: userNames.get(execution.ownerId) ?? null,
      scheduledDate: execution.scheduledDate,
      status: execution.status,
      statusLabel: executionStatusLabel(execution.status),
      scopeStatus: execution.scopeStatus,
      firstSubmittedAt: execution.firstSubmittedAt,
      firstSubmittedOn: execution.firstSubmittedAt !== null ? chinaDateOf(execution.firstSubmittedAt) : null,
    })
    instancesByTask.set(execution.taskId, list)
  }

  // 完成率：总体（同一份 completionRate）＋按条目（同一份分母行集合；条目自身就是一个完整切片，不做年度过滤）
  const completion = completionRate(db, { planYear: filter.planYear, unitId: filter.unitId }, now)
  const entryCompletion = new Map(completionRateByEntry(db, {}, now).map((row) => [row.entryId, row]))

  const tasks: TrackingTaskRow[] = taskRows.map(({ task, entry, batchCode, batchYear }) => {
    const unit = units.get(entry.auditedUnitId)
    const entryRate = entryCompletion.get(entry.id)
    const entryDone = !!entryRate && entryRate.denominator > 0 && entryRate.numerator === entryRate.denominator
    const executionState = executionStateOf(entryDone, instancesByTask.get(task.id) ?? [])
    return {
      taskId: task.id,
      taskCode: task.code,
      taskName: task.name,
      taskStatus: task.status,
      taskStatusLabel: taskStatusLabel(task.status),
      executionState,
      executionStateLabel: TASK_EXECUTION_STATE_LABELS[executionState],
      entryId: entry.id,
      entryCode: entry.code,
      entryName: entry.name,
      sourceType: entry.sourceType,
      batchId: entry.batchId,
      batchCode,
      planYear: batchYear,
      unitId: entry.auditedUnitId,
      unitCode: unit?.code ?? '',
      unitName: unit?.name ?? '',
      auditType: entry.auditType,
      auditTypeLabel: AUDIT_TYPE_NAMES[entry.auditType as AuditType] ?? entry.auditType,
      plannedMonthFrom: entry.plannedMonthFrom,
      plannedMonthUntil: entry.plannedMonthUntil,
      leaderId: task.leaderId,
      leaderName: task.leaderId !== null ? userNames.get(task.leaderId) ?? null : null,
      startDate: task.startDate,
      endDate: task.endDate,
      deadline: marks.get(task.id) ?? null,
      instances: (instancesByTask.get(task.id) ?? []).sort((a, z) => a.planChecklistId - z.planChecklistId),
      completion: {
        numerator: entryRate?.numerator ?? 0,
        denominator: entryRate?.denominator ?? 0,
        rate: entryRate?.rate ?? null,
      },
    }
  })
  return {
    generatedAt: now,
    today: chinaDateOf(now),
    tasks,
    completion,
    frequencyBoard: frequencyDueBoard(db, now),
  }
}

// ---------- 催办（PLAN-23 的最简落实，D19） ----------

/** 催办的一名收件人 */
export interface RemindRecipient {
  userId: number
  displayName: string
  /** leader=任务组长 / owner=未完成实例的负责人 */
  role: 'leader' | 'owner'
  /** 本次是否新建了通知行（false＝同日已催办过、被 uq_notification_event 兜底跳过） */
  notified: boolean
}

/** 催办结果 */
export interface RemindOutcome {
  taskId: number
  taskCode: string
  hint: 'overdue' | 'due_soon'
  endDate: string
  recipients: RemindRecipient[]
  /** 本次新建通知行数 */
  notifiedCount: number
  /** 同日已催办过、本次跳过的收件人数 */
  skippedCount: number
}

/**
 * 催办（工单 09 验收第 5 条）：只对临期/逾期任务——给组长与未完成实例的负责人各写一行站内通知
 * （notification；未完成＝实例在有效范围、未撤回且 first_submitted_at 为空——与完成口径同一份「未完成」判定）、
 * 另记一条催办业务事件（对象类型 audit_task）。event_key＝task.remind.<任务标识>.<年-月-日>（中国时区日期），
 * uq_notification_event 唯一索引兜底：同日重复催办同一个人不重复建通知（调用仍成功、事件仍记）。
 * 没有可催办对象（未确认组长且全部实例都已提交或撤回）时拒绝并给可读原因。
 * 权限（plan.write）在接口层判；本函数只做业务校验与写入。
 */
export function remindTask(db: Dbx, actor: PlanActor, taskId: number, now: string): RemindOutcome {
  if (!Number.isInteger(taskId) || taskId <= 0) reject('任务标识必须是正整数')
  const [task] = db.select().from(auditTask).where(eq(auditTask.id, taskId)).limit(1).all()
  if (!task) throw new TaskNotFound(`审计任务 ${taskId} 不存在`)
  if (task.endDate === null)
    reject(`任务 ${task.code} 没有结束日期：临期与逾期按任务结束日期推导，无结束日期的任务不参与标记，无需催办`)
  const mark = taskDeadlineMarks(db, now).find((m) => m.taskId === task.id)
  if (!mark) {
    const daysLeft = daysBetween(task.endDate as string, chinaDateOf(now))
    reject(`任务 ${task.code} 尚未临期（结束日期 ${task.endDate}，距今 ${daysLeft} 天）：只有临期或逾期的任务可以催办`)
  }
  // 收件人＝组长＋未完成实例的负责人（去重；组长同时是负责人时只记组长一条通知）
  const recipients: RemindRecipient[] = []
  const seen = new Set<number>()
  if (task.leaderId !== null) {
    const [leader] = db.select({ displayName: appUser.displayName }).from(appUser)
      .where(eq(appUser.id, task.leaderId)).limit(1).all()
    recipients.push({ userId: task.leaderId, displayName: leader?.displayName ?? String(task.leaderId), role: 'leader', notified: false })
    seen.add(task.leaderId)
  }
  const unfinished = db.select().from(checklistExecution)
    .where(and(
      eq(checklistExecution.taskId, task.id),
      eq(checklistExecution.scopeStatus, 'active'),
    )).all()
    .filter((execution) => execution.status !== 'withdrawn' && execution.firstSubmittedAt === null)
  for (const execution of unfinished) {
    if (seen.has(execution.ownerId)) continue
    seen.add(execution.ownerId)
    recipients.push({
      userId: execution.ownerId,
      displayName: userDisplayNameOf(db, execution.ownerId),
      role: 'owner', notified: false,
    })
  }
  if (!recipients.length)
    reject(`任务 ${task.code} 没有可催办的对象：任务未确认组长，且全部实例都已提交（完成口径）或已撤回`)

  const today = chinaDateOf(now)
  const eventKey = `task.remind.${task.id}.${today}`
  const hintText = mark!.hint === 'overdue' ? `已逾期 ${mark!.daysLate} 天` : `距结束仅 ${mark!.daysLeft} 天（${mark!.windowDays} 日内临期档）`
  const [entry] = db.select({ code: auditPlanEntry.code, name: auditPlanEntry.name })
    .from(auditPlanEntry).where(eq(auditPlanEntry.id, task.planEntryId)).limit(1).all()
  const title = `催办：任务 ${task.code} ${mark!.hint === 'overdue' ? '已逾期' : '临期'}`
  const content = `计划执行跟踪催办——任务「${task.name}」（条目 ${entry?.code ?? task.planEntryId}）结束日期 ${task.endDate}，${hintText}；未完成提交的实例 ${unfinished.length} 张，请尽快办理。`
  // 通知行插入与收件人计数走催办/预警共用件（里程碑末清理——与整改催办、预警同步三处同构收拢，行为逐字保持）
  for (const recipient of recipients) {
    recipient.notified = insertReminderNotification(db, {
      recipientId: recipient.userId,
      eventKey,
      kind: mark!.hint,
      title, content,
      objectType: 'audit_task',
      objectId: task.id,
    }, now)
  }
  const { notifiedCount, skippedCount } = reminderCounts(recipients)
  const outcome: RemindOutcome = {
    taskId: task.id, taskCode: task.code, hint: mark!.hint, endDate: task.endDate as string,
    recipients, notifiedCount, skippedCount,
  }
  db.insert(businessEvent).values({
    objectType: 'audit_task',
    objectId: task.id,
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
      hint: outcome.hint, endDate: outcome.endDate, eventKey,
      recipients: outcome.recipients.map((r) => ({ userId: r.userId, displayName: r.displayName, role: r.role, notified: r.notified })),
      notifiedCount: outcome.notifiedCount, skippedCount: outcome.skippedCount,
    }),
  }).run()
  return outcome
}

/** 用户姓名（通知文案用；账号不存在时显示标识，不猜） */
function userDisplayNameOf(db: Dbx, userId: number): string {
  const [user] = db.select({ displayName: appUser.displayName }).from(appUser)
    .where(eq(appUser.id, userId)).limit(1).all()
  return user?.displayName ?? `用户 ${userId}`
}
