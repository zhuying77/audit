// AR（审计报告）任务审计报告服务（M4（里程碑 4，报告）工单 05，AR-01/02/03、义务④⑤⑧⑩、D1/D6）：
// 口径唯一全列处＝.scratch/report-m4/spec.md「任务审计报告 AR（审计报告）（工单 05）」节，此处只摘服务侧行为：
// - 创建（AR-01）：任务限 in_progress（进行中）/completed（已完成）、模板限 task（任务）且 published（已发布）、
//   语言默认 zh（中文）；编号创建时按 numbering AR（审计报告）取号（nextAuditReportNumber——工单 01 已接入，
//   TYPE＝任务所属条目审计类型、SITE＝被审计单位编码，任务→条目→单位同源取数）写 name 列（audit_report
//   无独立编号列——「字段撑不住」清单第 1 条）；ck_report_type_anchor 库层钉住任务报告不挂注册期；
//   同任务新修订递增（uq_report_task_revision）；已办结后新修订＝递增草稿、原 final（有效）在新修订办结时
//   转历史（uq_report_task_final 每任务一份有效——同事务先降级再办结，照 CR〔符合性报告〕定稿先例）；
// - 自动预填（AR-01）：任务与条目信息（计划背景、被审计单位、审计类型、专业范围）、已实施范围（各实例与
//   状态）、检查统计（完成率——复用 M2〔里程碑 2，计划与执行〕推导函数 completionRateByEntry 与
//   completionRowFacts，不另写第二套口径）、关联问题（任务的 registered〔已入账〕问题：编号、条款、类别、
//   风险、办理状态——按当前状态快照，含已关闭、withdrawn〔已撤销〕除外）；采用行 entry_key＝评估标识
//   （不按条款去重——设计 4「两类报告不同去重方式」：任务报告保留各执行位置的评估）；未实施范围单独列示
//   （AR-02「不能把未实施范围表述为已完成」——按 M2 分母行集合里 first_submitted_at 为空的行列清单，
//   不并入已完成统计）；采用行只收「已提交过的执行位置」的评估（ck_report_assessment_pair 要求
//   assessment_id 与 submission_id 成对——从未提交的实例没有提交记录可配对，其检查项属未实施范围，
//   单独列示在预填里）；预填整体存 selection_trace_json、统计存 coverage_snapshot_json；
// - 四章正文（AR-01）：审计概况、质量评价、执行情况、后续关注事项（body_json 人工补充）——保存带
//   updated_revision（修订版本）乐观锁；
// - 流程（AR-02/03、义务⑩、D1）：draft（草稿）→提交审核（under_review＋workflow_snapshot_json
//   〔report_workflow 配置标识、修订号、节点——首次提交定格，此后按快照办理〕＋pending〔待办〕业务事件
//   〔assigned_to 空、state=pending——角色待办，工单 07 按「持节点权限码」消费〕＋给持 report.review 的
//   用户写站内通知行〔对象类型 audit_report〕）→审核：通过即办结（final＋finalized_by/finalized_at＋
//   签署留痕——办结人、时间、所签内容修订记业务事件快照）、退回（returned＋意见必填记业务事件——意见
//   不另设列照批次审批先例；退回给起草人留 pending 待办，沿 M3〔里程碑 3，整改闭环〕确认单先例）→
//   修改重提（回 under_review、新一次审核事件）；审核人与起草人可为同一人（不设回避——D6）；
// - 重新汇总（AR-03）：对草稿（draft/returned〔已退回〕的当前修订）重跑预填→变更提示（差异现算展示
//   不入库）→确认后更新；body_json 正文编辑保留、采用行补充说明按 entry_key（条目键＝评估标识）保留；
//   已办结报告只读、源变化经指纹比对提示新修订（复用工单 04 的指纹哈希函数 stableFingerprint——AR（审计报告）条目
//   形状不同、哈希实现同一份）；审批历史与正文保留（业务事件不删不改）。
// 汇编、刷新、提交审核、审核退回、办结记业务事件（对象类型 audit_report——白名单见
// report-object-types.ts）；正文保存不记（分工沿 CR〔符合性报告〕）。报错走共用映射口径：被拒绝 400
// （ArReportRejected）、找不到 404（ArReportNotFound）、无权 403（ArReportDenied——按快照权限办理的
// 服务层校验；权限码层面的 403 在接口层 requirePermission）。
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, assessment, auditReport, auditTask, auditPlanEntry, businessEvent, checklist,
  checklistExecution, checklistTemplate, executionSubmission, issue, notification, organization,
  planChecklist, reportAssessment, taskMember,
} from '../db/schema'
import { nextAuditReportNumber } from './numbering-service'
import { getReportTemplateRevision, ReportTemplateNotFound } from './report-template-service'
import { readReportOutputSetting, loadActiveWorkflowSetting, type WorkflowNodesSnapshot } from './setting-service'
import { completionRateByEntry, completionRowFacts } from './plan-derivation'
import { usersWithPermission } from './plan-service'
import { CONCLUSION_LABELS, displayNoOf, type AssessmentSourceSnapshot } from './execution-service'
import { executionStatusLabel, taskStatusLabel } from './execution-labels'
import { ISSUE_CATEGORY_LABELS, ISSUE_STATUS_LABELS } from './issue-labels'
import { DISCIPLINE_NAMES } from './disciplines'
import { stableFingerprint } from './cr-report-service'
import { permissionsOf } from './permission-service'
import { todayInChina } from '#shared/utils/china-date'
import type { ReportActor } from './report-http'

/** 数据库句柄（普通连接）。事务句柄与之同构，事务回调里用 asDb 收窄后同样按 Dbx 使用（照报告侧各服务先例） */
type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class ArReportRejected extends Error {}
/** 目标报告或任务不存在（接口层转 404） */
export class ArReportNotFound extends Error {}
/** 无权办理（按流程快照的节点权限判定——接口层转 403；权限码层面的 403 在接口层 requirePermission） */
export class ArReportDenied extends Error {}

function reject(message: string): never {
  throw new ArReportRejected(message)
}

/** 四章正文的长度上限（与 CR〔符合性报告〕的正文上限一致） */
const TEXT_MAX = 5000
/** 报告名称（＝编号）由编号服务生成，不做二次编辑；章节正文为可空长文本 */

// ---------- 任务组长判定（D6：起草与提交开放任务组长——同 M2〔里程碑 2，计划与执行〕复核权先例） ----------

/**
 * 是否该任务的审计组长（audit_task.leader_id 等于本人，或其任务成员角色为 leader——与 M2 的
 * isTaskLeader 同一判定，按任务标识直取；工单 05 的接口层「先判任务角色再查权限码」从这里取）
 */
export function isArTaskLeader(db: Dbx, taskId: number, userId: number): boolean {
  const [task] = db.select({ leaderId: auditTask.leaderId }).from(auditTask).where(eq(auditTask.id, taskId)).limit(1).all()
  if (task && task.leaderId === userId) return true
  const members = db.select().from(taskMember).where(and(eq(taskMember.taskId, taskId), eq(taskMember.userId, userId))).all()
  return members.some((m) => {
    try {
      return (JSON.parse(m.rolesJson) as string[]).includes('leader')
    } catch {
      return false
    }
  })
}

// ---------- 装载与门槛 ----------

/** 加载一条任务报告行；不存在抛「找不到」；非 task（任务）行给可读拒绝 */
function loadArReportOrThrow(db: Dbx, reportId: number): typeof auditReport.$inferSelect {
  if (!Number.isInteger(reportId) || reportId <= 0) reject('报告标识必须是正整数')
  const [row] = db.select().from(auditReport).where(eq(auditReport.id, reportId)).limit(1).all()
  if (!row) throw new ArReportNotFound(`报告 ${reportId} 不存在`)
  if (row.reportType !== 'task')
    reject(`报告 ${reportId} 不是 AR（审计报告）（report_type＝${row.reportType}）——本服务只管任务报告`)
  return row
}

/** 取报告的任务标识（接口层判任务组长用——闸在取 body 前）；不存在或非任务报告与装载同口径报错 */
export function arTaskIdOf(db: Dbx, reportId: number): number {
  return loadArReportOrThrow(db, reportId).taskId as number
}

/** 同任务的全部 AR（审计报告）修订（修订号升序） */
const revisionsOfTask = (db: Dbx, taskId: number) =>
  db.select().from(auditReport)
    .where(and(eq(auditReport.taskId, taskId), eq(auditReport.reportType, 'task')))
    .orderBy(asc(auditReport.revisionNo)).all()

/** 该任务当前修订号（全部修订里最大者——AR（审计报告）的「当前」按最大修订号判定，草稿/退回件都在其上编辑） */
function currentRevisionOf(db: Dbx, taskId: number): number {
  const rows = revisionsOfTask(db, taskId)
  return rows.length ? Math.max(...rows.map((r) => r.revisionNo)) : 0
}

/**
 * 编辑/刷新/提交门槛：必须是该任务当前修订且状态为 draft（草稿）或 returned（已退回——退回件沿同一修订
 * 修改重提，不另建修订）。under_review（审核中）不可改；final（已办结）/historical（历史）只读；更早修订
 * ＝已废弃历史（存在更高修订）。
 */
function assertEditableAr(db: Dbx, row: typeof auditReport.$inferSelect, doing: string): void {
  if (row.status === 'under_review') reject(`报告（第 ${row.revisionNo} 修订）审核中，不能${doing}——待审核办结或退回`)
  if (row.status === 'final') reject(`报告（第 ${row.revisionNo} 修订）已办结（final〔有效〕），不能${doing}——办结内容冻结，源数据变化请新建修订`)
  if (row.status === 'historical') reject(`报告（第 ${row.revisionNo} 修订）是历史版本，不能${doing}——只读保留`)
  const current = currentRevisionOf(db, row.taskId as number)
  if (current !== row.revisionNo)
    reject(`第 ${row.revisionNo} 修订已被第 ${current} 修订替代（已废弃历史，只读保留）——请操作最新修订`)
}

// ---------- 源事实装载（预填与指纹共用一份取数——纯读，不写任何业务表） ----------

/** 预填里「已实施范围」的一行（任务的一个执行实例与状态） */
export interface ArExecutionRow {
  executionId: number
  checklistCode: string
  checklistName: string
  checklistKind: string
  ownerId: number
  ownerName: string | null
  status: string
  statusLabel: string
  scheduledDate: string | null
  firstSubmittedAt: string | null
}

/** 预填里「未实施范围」的一行（M2 分母行集合里尚未首次提交的计划检查单——AR-02 单独列示，不并入已完成） */
export interface ArUnimplementedRow {
  planChecklistId: number
  checklistCode: string | null
  checklistName: string | null
  /** 该计划行的执行实例状态（null＝尚未下发实例） */
  executionStatus: string | null
  executionStatusLabel: string | null
}

/** 预填里「关联问题」的一行（任务的 registered〔已入账〕问题——按当前状态快照，含已关闭；撤销除外） */
export interface ArIssueRow {
  issueId: number
  number: string
  /** 条款（评估来源快照的显示编号；内部/临时项为其显示编号） */
  displayNo: string | null
  itemKey: string
  category: string | null
  categoryLabel: string | null
  /** 风险（人工调整等级优先，无则自动等级；都空为 null） */
  riskLevel: number | null
  status: string
  statusLabel: string
  discoveredOn: string
  dueOn: string | null
}

/** 检查统计（完成率——M2 推导函数直连结果：numerator/denominator 取 completionRateByEntry 该条目行） */
export interface ArCompletionStats {
  numerator: number
  denominator: number
  /** 空分母显示「—」（不冒充 0% 或 100%） */
  rateLabel: string
}

/** 预填整体（selection_trace_json 的形状——创建/刷新时定格，页面与差异计算都读它） */
export interface ArPrefill {
  assembledAt: string
  task: {
    taskId: number
    taskCode: string
    taskName: string
    status: string
    statusLabel: string
    startDate: string | null
    endDate: string | null
    leaderName: string | null
  }
  entry: {
    entryId: number
    entryCode: string
    entryName: string
    /** 计划背景（AR-01「任务与条目信息——计划背景」） */
    background: string | null
    auditType: string
    unitId: number
    unitCode: string
    unitName: string
    disciplines: string[]
    disciplineNames: string[]
  }
  /** 已实施范围（各实例与状态） */
  executions: ArExecutionRow[]
  /** 检查统计（完成率——M2 口径） */
  stats: ArCompletionStats
  /** 未实施范围（单独列示——AR-02） */
  unimplemented: ArUnimplementedRow[]
  /** 关联问题（registered，当前状态快照） */
  issues: ArIssueRow[]
}

/** 任务的 registered 问题行（含关联评估与实例标识——条目行与指纹的共用装载） */
interface TaskIssueFact {
  issue: typeof issue.$inferSelect
  assessmentRow: typeof assessment.$inferSelect
  executionId: number
}

/** 任务的问题事实（registered；按问题标识升序——稳定序） */
function taskIssueFactsOf(db: Dbx, taskId: number): TaskIssueFact[] {
  return db.select({ issue, assessmentRow: assessment, executionId: checklistExecution.id })
    .from(issue)
    .innerJoin(assessment, eq(issue.assessmentId, assessment.id))
    .innerJoin(checklistExecution, eq(assessment.executionId, checklistExecution.id))
    .where(and(eq(checklistExecution.taskId, taskId), eq(issue.ledgerStatus, 'registered')))
    .orderBy(asc(issue.id)).all()
}

/** 问题的展示行（ArIssueRow——按当前状态快照） */
function issueRowOf(fact: TaskIssueFact): ArIssueRow {
  let snapshot: Partial<AssessmentSourceSnapshot> = {}
  try {
    snapshot = JSON.parse(fact.assessmentRow.sourceSnapshotJson) as Partial<AssessmentSourceSnapshot>
  } catch { /* 坏快照按无显示编号处理——如实展示 null */ }
  return {
    issueId: fact.issue.id,
    number: fact.issue.number,
    displayNo: displayNoOf(fact.assessmentRow, snapshot as AssessmentSourceSnapshot) ?? null,
    itemKey: fact.assessmentRow.itemKey,
    category: fact.issue.category,
    categoryLabel: fact.issue.category ? (ISSUE_CATEGORY_LABELS[fact.issue.category] ?? fact.issue.category) : null,
    riskLevel: fact.issue.adjustedRiskLevel ?? fact.issue.automaticRiskLevel ?? null,
    status: fact.issue.status,
    statusLabel: ISSUE_STATUS_LABELS[fact.issue.status] ?? fact.issue.status,
    discoveredOn: fact.issue.discoveredOn,
    dueOn: fact.issue.dueOn,
  }
}

/** 预填装载（纯读）：任务与条目信息、各实例与状态、完成率（M2 推导函数）、未实施清单、关联问题 */
function prefillOf(db: Dbx, taskId: number, now: string): { prefill: ArPrefill, task: typeof auditTask.$inferSelect, entry: typeof auditPlanEntry.$inferSelect } {
  const [task] = db.select().from(auditTask).where(eq(auditTask.id, taskId)).limit(1).all()
  if (!task) throw new ArReportNotFound(`任务 ${taskId} 不存在`)
  const [entry] = db.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, task.planEntryId)).limit(1).all()
  if (!entry) throw new ArReportNotFound(`任务 ${taskId} 的计划条目不存在`)
  const [unit] = db.select().from(organization).where(eq(organization.id, entry.auditedUnitId)).limit(1).all()
  const [leader] = task.leaderId !== null
    ? db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, task.leaderId)).limit(1).all()
    : []
  let disciplines: string[] = []
  try {
    disciplines = JSON.parse(entry.disciplineCodesJson) as string[]
  } catch { /* 坏 JSON（JavaScript 对象表示法）按空专业范围展示 */ }

  // 已实施范围：任务的全部执行实例与状态（含已撤回——如实展示，未提交的另行进未实施清单）
  const execRows = db.select({ execution: checklistExecution, checklist })
    .from(checklistExecution)
    .innerJoin(checklist, eq(checklistExecution.checklistId, checklist.id))
    .where(eq(checklistExecution.taskId, taskId))
    .orderBy(asc(checklistExecution.id)).all()
  const ownerIds = [...new Set(execRows.map((r) => r.execution.ownerId))]
  const owners = new Map(
    ownerIds.length
      ? db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).where(inArray(appUser.id, ownerIds)).all().map((u) => [u.id, u.displayName])
      : [],
  )
  const executions: ArExecutionRow[] = execRows.map(({ execution, checklist: cl }) => ({
    executionId: execution.id,
    checklistCode: cl.code,
    checklistName: cl.name,
    checklistKind: cl.kind,
    ownerId: execution.ownerId,
    ownerName: owners.get(execution.ownerId) ?? null,
    status: execution.status,
    statusLabel: executionStatusLabel(execution.status),
    scheduledDate: execution.scheduledDate,
    firstSubmittedAt: execution.firstSubmittedAt,
  }))
  const executionById = new Map(execRows.map((r) => [r.execution.id, r.execution]))

  // 检查统计（完成率——M2 推导函数直连）：取按条目聚合里该条目的一行；行级清单用同一份分母行集合
  const completionRow = completionRateByEntry(db, {}, now).find((r) => r.entryId === entry.id) ?? null
  const stats: ArCompletionStats = {
    numerator: completionRow?.numerator ?? 0,
    denominator: completionRow?.denominator ?? 0,
    rateLabel: completionRow && completionRow.rate !== null ? `${Math.round(completionRow.rate * 100)}%` : '—',
  }

  // 未实施范围（AR-02 单独列示）：M2 分母行集合（completionRowFacts 同一口径）里尚未首次提交的行
  const unsubmittedRows = completionRowFacts(db).filter((r) => r.planEntryId === entry.id && r.submittedAt === null)
  const planRowIds = unsubmittedRows.map((r) => r.planChecklistId)
  const planRows = planRowIds.length
    ? db.select().from(planChecklist).where(inArray(planChecklist.id, planRowIds)).all()
    : []
  const checklistIds = planRows.map((r) => r.checklistId).filter((v): v is number => v !== null)
  const templateIds = planRows.map((r) => r.templateId).filter((v): v is number => v !== null)
  const checklistById = new Map(
    checklistIds.length
      ? db.select({ id: checklist.id, code: checklist.code, name: checklist.name }).from(checklist).where(inArray(checklist.id, checklistIds)).all().map((c) => [c.id, c])
      : [],
  )
  const templateById = new Map(
    templateIds.length
      ? db.select({ id: checklistTemplate.id, code: checklistTemplate.code, name: checklistTemplate.name }).from(checklistTemplate).where(inArray(checklistTemplate.id, templateIds)).all().map((t) => [t.id, t])
      : [],
  )
  const executionByPlanRow = new Map(execRows.map((r) => [r.execution.planChecklistId, r.execution]))
  const unimplemented: ArUnimplementedRow[] = unsubmittedRows.map((row) => {
    const planRow = planRows.find((p) => p.id === row.planChecklistId)
    const cl = planRow?.checklistId !== null && planRow?.checklistId !== undefined ? checklistById.get(planRow.checklistId) : undefined
    const tpl = planRow?.templateId !== null && planRow?.templateId !== undefined ? templateById.get(planRow.templateId) : undefined
    const execution = executionByPlanRow.get(row.planChecklistId) ?? null
    return {
      planChecklistId: row.planChecklistId,
      checklistCode: cl?.code ?? tpl?.code ?? null,
      checklistName: cl?.name ?? tpl?.name ?? null,
      executionStatus: execution?.status ?? null,
      executionStatusLabel: execution ? executionStatusLabel(execution.status) : null,
    }
  })

  const issueFacts = taskIssueFactsOf(db, taskId)
  const prefill: ArPrefill = {
    assembledAt: now,
    task: {
      taskId: task.id,
      taskCode: task.code,
      taskName: task.name,
      // 任务阶段按实例进展推导（状态列下发后不推进——见 taskReportStageOf）；推不出来时照原存值
      status: taskReportStageOf(db, task) ?? task.status,
      statusLabel: (() => { const stage = taskReportStageOf(db, task); return stage ? TASK_STAGE_LABELS[stage] : taskStatusLabel(task.status) })(),
      startDate: task.startDate,
      endDate: task.endDate,
      leaderName: leader?.displayName ?? null,
    },
    entry: {
      entryId: entry.id,
      entryCode: entry.code,
      entryName: entry.name,
      background: entry.background,
      auditType: entry.auditType,
      unitId: entry.auditedUnitId,
      unitCode: unit?.code ?? '',
      unitName: unit?.name ?? '',
      disciplines,
      disciplineNames: disciplines.map((d) => DISCIPLINE_NAMES[d as keyof typeof DISCIPLINE_NAMES] ?? d),
    },
    executions,
    stats,
    unimplemented,
    issues: issueFacts.map(issueRowOf),
  }
  return { prefill, task, entry }
}

// ---------- 源指纹（复用工单 04 的哈希实现 stableFingerprint——AR（审计报告）条目形状，哈希同一份） ----------

/** AR（审计报告）源指纹的条目形状：实例（状态与首次提交）、评估（结论/日期/分工）、问题（办理状态） */
interface ArFingerprintFact {
  executions: Array<{ id: number; status: string; firstSubmittedAt: string | null }>
  assessments: Array<{ id: number; itemKey: string; conclusion: string | null; assessedOn: string | null; assigneeId: number }>
  issues: Array<{ id: number; number: string; ledgerStatus: string; status: string }>
}

/** 任务的当前源事实（指纹原料——纯读；各段按标识升序保证稳定序） */
function arFingerprintFactOf(db: Dbx, taskId: number): ArFingerprintFact {
  const execRows = db.select().from(checklistExecution).where(eq(checklistExecution.taskId, taskId)).orderBy(asc(checklistExecution.id)).all()
  const executionIds = execRows.map((e) => e.id)
  const assessmentRows = executionIds.length
    ? db.select().from(assessment).where(inArray(assessment.executionId, executionIds)).orderBy(asc(assessment.id)).all()
    : []
  return {
    executions: execRows.map((e) => ({ id: e.id, status: e.status, firstSubmittedAt: e.firstSubmittedAt })),
    assessments: assessmentRows
      .filter((a) => a.isActive)
      .map((a) => ({ id: a.id, itemKey: a.itemKey, conclusion: a.conclusion, assessedOn: a.assessedOn, assigneeId: a.assigneeId })),
    issues: taskIssueFactsOf(db, taskId).map((f) => ({
      id: f.issue.id, number: f.issue.number, ledgerStatus: f.issue.ledgerStatus, status: f.issue.status,
    })),
  }
}

/** AR（审计报告）源指纹＝stableFingerprint（工单 04 的同一份哈希实现）对任务源事实的稳定哈希 */
const arFingerprintOf = (db: Dbx, taskId: number): string => stableFingerprint([arFingerprintFactOf(db, taskId)])

// ---------- 业务事件与站内通知（对象类型 audit_report——义务⑨；pending 事件与通知行先例沿 M2/M3） ----------

function recordArEvent(db: Dbx, event: {
  reportId: number
  revisionNo: number
  action: string
  actor: ReportActor
  now: string
  state?: 'pending' | 'completed' | 'cancelled'
  assignedTo?: number | null
  comment?: string | null
  workflowSettingId?: number | null
  workflowSnapshotJson?: string | null
  snapshot?: unknown
}): void {
  db.insert(businessEvent).values({
    objectType: 'audit_report',
    objectId: event.reportId,
    action: event.action,
    contentRevision: event.revisionNo,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: event.state ?? 'completed',
    comment: event.comment ?? null,
    assignedTo: event.assignedTo ?? null,
    workflowSettingId: event.workflowSettingId ?? null,
    workflowSnapshotJson: event.workflowSnapshotJson ?? null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

/** 给一批收件人写站内通知行（幂等：收件人＋事件键唯一索引兜底；对象类型 audit_report——通知行登记见
 *  report-object-types.ts；工单 07 的通知中心首次消费） */
function notifyArReviewers(db: Dbx, recipientIds: number[], report: typeof auditReport.$inferSelect, round: number, now: string): number {
  let created = 0
  for (const recipientId of recipientIds) {
    const inserted = db.insert(notification).values({
      recipientId,
      eventKey: `ar:review:${report.id}:r${report.revisionNo}:${round}`,
      category: '待办',
      urgency: 'normal',
      title: `AR（审计报告）待审核：${report.name}`,
      content: `任务审计报告「${report.name}」（第 ${report.revisionNo} 修订）已提交审核，请持 report.review（AR〔审计报告〕审核与办结）权限办理。`,
      objectType: 'audit_report',
      objectId: report.id,
      createdAt: now,
      readAt: null,
    }).onConflictDoNothing().returning({ id: notification.id }).all()
    if (inserted.length > 0) created += 1
  }
  return created
}

// ---------- 采用行构造（任务侧：entry_key＝评估标识，不按条款去重） ----------

/** 采用行 source_snapshot_json（源快照）的形状：评估侧事实＋定位键（实例、检查单、任务编号） */
export interface ArSourceSnapshot {
  executionId: number
  checklistCode: string
  taskCode: string
  itemKey: string
  displayNo: string
  sourceType: string
  conclusion: string | null
  conclusionLabel: string | null
  assessedOn: string | null
  assigneeId: number
  assigneeName: string | null
  comment: string | null
  referenceDocuments: string[]
  notApplicableReason: string | null
}

/** 关联问题快照（与预填的问题行同形——按评估派生） */
export type ArEntryIssueSnapshot = ArIssueRow

/**
 * 任务侧采用行原料：已提交过的执行位置（该实例至少有一份提交记录——ck_report_assessment_pair 要求
 * assessment_id 与 submission_id 成对，从未提交的实例没有提交记录可配对，其检查项属未实施范围）的在范围
 * 评估行。submissionId 取该实例当前有效提交（approved〔已复核〕者优先，否则最新一次提交）。
 */
function buildArEntryValues(db: Dbx, taskId: number): {
  entryKey: string
  targetItemId: number | null
  assessmentId: number
  submissionId: number
  sourceSnapshotJson: string
  relatedIssuesSnapshotJson: string
  supplementalNote: null
}[] {
  const execRows = db.select().from(checklistExecution).where(eq(checklistExecution.taskId, taskId)).orderBy(asc(checklistExecution.id)).all()
  if (!execRows.length) return []
  const checklistById = new Map(
    db.select({ id: checklist.id, code: checklist.code }).from(checklist)
      .where(inArray(checklist.id, execRows.map((e) => e.checklistId))).all().map((c) => [c.id, c.code]),
  )
  const [task] = db.select({ code: auditTask.code }).from(auditTask).where(eq(auditTask.id, taskId)).limit(1).all()
  // 各实例的当前有效提交：approved（已复核）优先，否则最新一次提交
  const submissionRows = db.select().from(executionSubmission)
    .where(inArray(executionSubmission.executionId, execRows.map((e) => e.id))).all()
  const submissionOfExecution = new Map<number, number>()
  for (const execution of execRows) {
    const mine = submissionRows.filter((s) => s.executionId === execution.id)
    if (!mine.length) continue
    const approved = mine.find((s) => s.reviewStatus === 'approved')
    const latest = [...mine].sort((a, z) => z.submissionNo - a.submissionNo)[0]!
    submissionOfExecution.set(execution.id, (approved ?? latest).id)
  }
  const issueFacts = taskIssueFactsOf(db, taskId)
  const assigneeIds = [...new Set(
    db.select({ assigneeId: assessment.assigneeId }).from(assessment)
      .where(inArray(assessment.executionId, execRows.map((e) => e.id))).all().map((r) => r.assigneeId),
  )]
  const assigneeNames = new Map(
    assigneeIds.length
      ? db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).where(inArray(appUser.id, assigneeIds)).all().map((u) => [u.id, u.displayName])
      : [],
  )
  const entries: ReturnType<typeof buildArEntryValues> = []
  for (const execution of execRows) {
    const submissionId = submissionOfExecution.get(execution.id)
    if (submissionId === undefined) continue // 从未提交的实例——其检查项属未实施范围，不建采用行
    const rows = db.select().from(assessment)
      .where(and(eq(assessment.executionId, execution.id), eq(assessment.isActive, true)))
      .orderBy(asc(assessment.id)).all()
    for (const row of rows) {
      let snapshot: Partial<AssessmentSourceSnapshot> = {}
      try {
        snapshot = JSON.parse(row.sourceSnapshotJson) as Partial<AssessmentSourceSnapshot>
      } catch { /* 坏快照按无显示编号处理 */ }
      let referenceDocuments: string[] = []
      try {
        const parsed = JSON.parse(row.referenceDocumentsJson) as unknown
        if (Array.isArray(parsed)) referenceDocuments = parsed.filter((d): d is string => typeof d === 'string')
      } catch { /* 坏 JSON（JavaScript 对象表示法）按空参考文件展示 */ }
      const source: ArSourceSnapshot = {
        executionId: execution.id,
        checklistCode: checklistById.get(execution.checklistId) ?? '',
        taskCode: task?.code ?? '',
        itemKey: row.itemKey,
        displayNo: displayNoOf(row, snapshot as AssessmentSourceSnapshot),
        sourceType: row.sourceType,
        conclusion: row.conclusion,
        conclusionLabel: row.conclusion ? (CONCLUSION_LABELS[row.conclusion] ?? row.conclusion) : null,
        assessedOn: row.assessedOn,
        assigneeId: row.assigneeId,
        assigneeName: assigneeNames.get(row.assigneeId) ?? null,
        comment: row.comment,
        referenceDocuments,
        notApplicableReason: row.notApplicableReason,
      }
      const related = issueFacts.filter((f) => f.assessmentRow.id === row.id).map(issueRowOf)
      entries.push({
        entryKey: String(row.id), // entry_key＝评估标识（不按条款去重——各执行位置并存）
        targetItemId: row.standardItemId ?? null,
        assessmentId: row.id,
        submissionId,
        sourceSnapshotJson: JSON.stringify(source),
        relatedIssuesSnapshotJson: JSON.stringify(related),
        supplementalNote: null,
      })
    }
  }
  return entries
}

// ---------- 四章正文（body_json 的形状与解析） ----------

/** 四章正文（AR-01：审计概况、质量评价、执行情况、后续关注事项——人工补充，刷新不覆盖） */
export interface ArBody {
  overviewText: string | null
  qualityText: string | null
  executionText: string | null
  followUpText: string | null
}

/** 解析 body_json；坏形状回空（宽松口径与既有服务的 JSON（JavaScript 对象表示法）列一致） */
function parseArBody(json: string): ArBody {
  try {
    const parsed = JSON.parse(json) as Partial<ArBody>
    return {
      overviewText: typeof parsed.overviewText === 'string' ? parsed.overviewText : null,
      qualityText: typeof parsed.qualityText === 'string' ? parsed.qualityText : null,
      executionText: typeof parsed.executionText === 'string' ? parsed.executionText : null,
      followUpText: typeof parsed.followUpText === 'string' ? parsed.followUpText : null,
    }
  } catch {
    return { overviewText: null, qualityText: null, executionText: null, followUpText: null }
  }
}

// ---------- 创建（AR-01） ----------

/** 创建入参（接口层透传 body；形状校验在这里） */
export interface CreateArDraftInput {
  taskId?: unknown
  templateId?: unknown
  /** 报告语言 zh/en（中文/英文）；缺省 zh（中文） */
  language?: unknown
}

/** 创建结果（接口响应与测试断言用） */
export interface CreatedArDraft {
  reportId: number
  taskId: number
  revisionNo: number
  /** AR（审计报告）编号（＝写进 name 列的取号结果） */
  number: string
  stats: ArCompletionStats
  entryCount: number
  issueCount: number
}

/**
 * 创建 AR（审计报告）草稿（工单 05 验收「创建与编号」条）：校验任务（限 in_progress〔进行中〕/
 * completed〔已完成〕）与模板（限 task〔任务〕且 published〔已发布〕）→ 取号（nextAuditReportNumber，
 * TYPE＝条目审计类型、SITE＝被审计单位编码——任务→条目→单位同源）写 name 列→单事务写报告行（预填
 * selection_trace_json、统计 coverage_snapshot_json、源指纹、输出参数快照〔report_output 当前值——PDF-03
 * 报告创建时取当前值快照〕）与全部采用行（entry_key＝评估标识）→ 记 created 业务事件。
 * 修订号＝该任务既有最大修订号＋1（uq_report_task_revision 唯一兜底）；该任务存在审核中/已退回的修订时
 * 拒绝新建（审核中待办结或退回；退回件沿同一修订修改重提——不另建修订，取舍见工单 Comments）；
 * 已办结后新建＝递增草稿（原 final〔有效〕在新修订办结时转历史，见 reviewAr）。
 */
export function createArDraft(db: Dbx, actor: ReportActor, input: CreateArDraftInput, now: string): CreatedArDraft {
  const taskId = Number(input.taskId)
  if (!Number.isInteger(taskId) || taskId <= 0) reject(`任务标识必须是正整数，收到「${String(input.taskId)}」`)
  const [task] = db.select().from(auditTask).where(eq(auditTask.id, taskId)).limit(1).all()
  if (!task) throw new ArReportNotFound(`任务 ${taskId} 不存在`)
  const stage = taskReportStageOf(db, task)
  if (stage === null)
    reject(`任务 ${task.code} 还没有开始实施（没有检查单开始填写或提交），不能起草审计报告——请在检查实施开始后再起草`)

  const templateId = Number(input.templateId)
  if (!Number.isInteger(templateId) || templateId <= 0) reject(`报告模板修订标识必须是正整数，收到「${String(input.templateId)}」`)
  let template: ReturnType<typeof getReportTemplateRevision>
  try {
    template = getReportTemplateRevision(db, templateId)
  } catch (error) {
    if (error instanceof ReportTemplateNotFound) throw new ArReportNotFound(error.message)
    throw error
  }
  if (template.reportType !== 'task')
    reject(`模板 ${template.code} 是 conformance（符合性报告）模板——AR（审计报告）起草只能选 task（任务报告）模板`)
  if (template.status !== 'published')
    reject(`模板 ${template.code} 第 ${template.revisionNo} 修订是${template.status === 'draft' ? '草稿' : template.status === 'historical' ? '历史' : '已停用'}修订——起草只能选已发布（published）模板`)

  if (input.language !== undefined && input.language !== 'zh' && input.language !== 'en')
    reject(`报告语言必须是 zh（中文）或 en（英文），收到「${String(input.language)}」（缺省 zh〔中文〕）`)
  const language = (input.language ?? 'zh') as 'zh' | 'en'

  // 流程中的修订不另建：审核中待办结或退回；退回件沿同一修订修改重提
  const existing = revisionsOfTask(db, taskId)
  const blocking = existing.filter((r) => r.status === 'under_review' || r.status === 'returned')
    .sort((a, z) => z.revisionNo - a.revisionNo)[0]
  if (blocking)
    reject(`任务 ${task.code} 的第 ${blocking.revisionNo} 修订${blocking.status === 'under_review' ? '审核中' : '已退回待修改'}——${blocking.status === 'under_review' ? '待审核办结或退回后再新建修订' : '退回件沿同一修订修改重提，不另建修订'}`)

  // 预填与取号（TYPE＝条目审计类型、SITE＝被审计单位编码——任务→条目→单位同源取数）
  const { prefill, entry } = prefillOf(db, taskId, now)
  const number = nextAuditReportNumber(db, { auditType: entry.auditType, siteCode: prefill.entry.unitCode }, now)

  return db.transaction((tx) => {
    const d = asDb(tx)
    const revisionNo = Math.max(0, ...revisionsOfTask(d, taskId).map((r) => r.revisionNo)) + 1
    const outputSetting = readReportOutputSetting(d)
    const [created] = d.insert(auditReport).values({
      reportType: 'task',
      registrationPeriodId: null, // ck_report_type_anchor：任务报告不挂注册期（库层钉住）
      taskId,
      revisionNo,
      name: number, // AR（审计报告）编号写 name 列（无独立编号列——「字段撑不住」清单第 1 条）
      language,
      templateId,
      templateSnapshotJson: JSON.stringify({
        templateId: template.id, code: template.code, revisionNo: template.revisionNo,
        name: template.name, sections: template.sections, validationNote: template.validationNote,
        applicableStandardVersionId: template.applicableStandardVersionId,
        applicableStandardVersionCode: template.applicableStandardVersionCode,
      }),
      assessmentCutoffOn: todayInChina(new Date(now)), // 列非空：记创建日（AR（审计报告）按当前状态快照、不按截止日过滤——取舍见工单 Comments）
      issueStateCapturedAt: now,
      selectionParametersJson: JSON.stringify({
        taskId, taskCode: prefill.task.taskCode, entryId: entry.id, entryCode: prefill.entry.entryCode,
        unitId: prefill.entry.unitId, unitCode: prefill.entry.unitCode, auditType: entry.auditType,
        disciplines: prefill.entry.disciplines, language,
      }),
      selectionTraceJson: JSON.stringify(prefill),
      sourceFingerprint: arFingerprintOf(d, taskId),
      companySnapshotJson: '{}',
      bodyJson: JSON.stringify({ overviewText: null, qualityText: null, executionText: null, followUpText: null } satisfies ArBody),
      warningsSnapshotJson: '[]',
      coverageSnapshotJson: JSON.stringify(prefill.stats),
      outputParametersJson: outputSetting === null
        ? '{}'
        : JSON.stringify({ settingRevisionNo: outputSetting.revisionNo, value: outputSetting.value }),
      workflowSnapshotJson: '{}',
      status: 'draft',
      createdBy: actor.id,
      createdAt: now,
      finalizedBy: null,
      finalizedAt: null,
      updatedRevision: 1,
    }).returning({ id: auditReport.id }).all()
    const reportId = created!.id

    const entries = buildArEntryValues(d, taskId)
    if (entries.length) {
      d.insert(reportAssessment).values(entries.map((e) => ({ reportId, reportType: 'task', ...e }))).run()
    }
    recordArEvent(d, {
      reportId, revisionNo, action: 'created', actor, now,
      snapshot: {
        number, taskCode: prefill.task.taskCode, templateCode: template.code, templateRevisionNo: template.revisionNo,
        language, stats: prefill.stats, entryCount: entries.length, issueCount: prefill.issues.length,
        unimplementedCount: prefill.unimplemented.length,
      },
    })
    return {
      reportId, taskId, revisionNo, number,
      stats: prefill.stats, entryCount: entries.length, issueCount: prefill.issues.length,
    }
  })
}

// ---------- 读模型：台账列表与可起草任务 ----------

/** AR（审计报告）状态显示名（草稿细分「当前草稿／已废弃草稿」由 isCurrentDraft 派生） */
function arStatusLabel(status: string): string {
  if (status === 'draft') return '草稿'
  if (status === 'under_review') return '审核中'
  if (status === 'returned') return '已退回'
  if (status === 'final') return '已办结（有效）'
  if (status === 'historical') return '历史'
  return status
}

/** 台账列表一行（任务维度：任务、修订、编号〔＝name〕、状态、办结信息与源比对提示） */
export interface ArReportListRow {
  id: number
  taskId: number
  taskCode: string
  taskName: string
  revisionNo: number
  /** AR（审计报告）编号（＝写进 name 列的取号结果） */
  number: string
  language: 'zh' | 'en'
  status: string
  statusLabel: string
  isCurrentDraft: boolean
  finalRevisionNo: number | null
  createdAt: string
  createdByName: string | null
  finalizedAt: string | null
  finalizedByName: string | null
  entryCount: number
  issueCount: number
  unimplementedCount: number
  /** 源指纹现算比对（已办结/历史形态现算）：true＝源数据已变化、false＝一致、null＝草稿或无法现算 */
  sourceChanged: boolean | null
}

/** 台账列表：任务类型报告按任务＋修订号（新任务在前、同任务修订新在前），带采用/问题/未实施计数与源比对提示。
 *  now 可传参固定时刻（测试用，缺省当前时刻） */
export function listArReports(db: Dbx, now: string = new Date().toISOString()): ArReportListRow[] {
  const rows = db.select({ report: auditReport, task: auditTask })
    .from(auditReport)
    .innerJoin(auditTask, eq(auditReport.taskId, auditTask.id))
    .where(eq(auditReport.reportType, 'task'))
    .orderBy(asc(auditReport.taskId), asc(auditReport.revisionNo)).all()
  const counts = new Map<string, { total: number }>(
    db.select({ reportId: reportAssessment.reportId, total: sql<number>`count(*)` })
      .from(reportAssessment).where(eq(reportAssessment.reportType, 'task'))
      .groupBy(reportAssessment.reportId).all().map((r) => [String(r.reportId), { total: Number(r.total) }]),
  )
  // 起草人与办结人都要取姓名（原先只取起草人：审核人未起草过报告时，办结人一栏显示为空——2026-11-30 走查）
  const creatorIds = [...new Set(rows.flatMap((r) => [r.report.createdBy, r.report.finalizedBy]).filter((v): v is number => v !== null))]
  const userNames = new Map(
    creatorIds.length
      ? db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).where(inArray(appUser.id, creatorIds)).all().map((u) => [u.id, u.displayName])
      : [],
  )
  // 每任务的当前修订号与有效修订号（派生「已废弃」与「有效」标识）
  const byTask = new Map<number, typeof rows>()
  for (const row of rows) {
    const list = byTask.get(row.report.taskId as number) ?? []
    list.push(row)
    byTask.set(row.report.taskId as number, list)
  }
  const currentOf = new Map<number, number>()
  const finalOf = new Map<number, number | null>()
  for (const [taskId, list] of byTask) {
    currentOf.set(taskId, Math.max(...list.map((r) => r.report.revisionNo)))
    const finals = list.filter((r) => r.report.status === 'final').map((r) => r.report.revisionNo)
    finalOf.set(taskId, finals.length ? Math.max(...finals) : null)
  }
  // 源比对现算的备忘录（同任务一次现算，逐行对各自行内指纹比对——任务维度口径与创建时同一份；
  // 现算失败按 null：提示条是增强信息，不拖垮列表——沿 CR〔符合性报告〕列表的降级口径）
  const currentFingerprintMemo = new Map<number, string | null>()
  const items: ArReportListRow[] = rows.map(({ report, task }) => {
    const trace = parsePrefill(report.selectionTraceJson) // 各行自己的预填快照（创建/刷新时定格）
    const isCurrent = currentOf.get(report.taskId as number) === report.revisionNo
    let sourceChanged: boolean | null = null
    if (report.status === 'final' || report.status === 'historical') {
      if (!currentFingerprintMemo.has(report.taskId as number)) {
        let fingerprint: string | null = null
        try {
          fingerprint = arFingerprintOf(db, report.taskId as number)
        } catch {
          fingerprint = null
        }
        currentFingerprintMemo.set(report.taskId as number, fingerprint)
      }
      const current = currentFingerprintMemo.get(report.taskId as number) ?? null
      sourceChanged = current !== null ? current !== report.sourceFingerprint : null
    }
    const finalizerName = report.finalizedBy !== null ? (userNames.get(report.finalizedBy) ?? null) : null
    return {
      id: report.id,
      taskId: report.taskId as number,
      taskCode: task.code,
      taskName: task.name,
      revisionNo: report.revisionNo,
      number: report.name,
      language: report.language as 'zh' | 'en',
      status: report.status,
      statusLabel: report.status === 'draft' && !isCurrent ? '已废弃草稿（历史保留）' : arStatusLabel(report.status),
      isCurrentDraft: report.status === 'draft' && isCurrent,
      finalRevisionNo: finalOf.get(report.taskId as number) ?? null,
      createdAt: report.createdAt,
      createdByName: userNames.get(report.createdBy) ?? null,
      finalizedAt: report.finalizedAt,
      finalizedByName: finalizerName,
      entryCount: counts.get(String(report.id))?.total ?? 0,
      issueCount: trace.issues.length,
      unimplementedCount: trace.unimplemented.length,
      sourceChanged,
    }
  })
  items.sort((a, z) => (a.taskCode === z.taskCode
    ? z.revisionNo - a.revisionNo
    : z.taskCode.localeCompare(a.taskCode)))
  return items
}

/** 预填的宽松解析（坏形状回空骨架——列表照常，不因单行坏 JSON（JavaScript 对象表示法）拖垮） */
function parsePrefill(json: string): ArPrefill {
  try {
    const parsed = JSON.parse(json) as Partial<ArPrefill>
    return {
      assembledAt: typeof parsed.assembledAt === 'string' ? parsed.assembledAt : '',
      task: parsed.task ?? { taskId: 0, taskCode: '', taskName: '', status: '', statusLabel: '', startDate: null, endDate: null, leaderName: null },
      entry: parsed.entry ?? {
        entryId: 0, entryCode: '', entryName: '', background: null, auditType: '', unitId: 0, unitCode: '', unitName: '',
        disciplines: [], disciplineNames: [],
      },
      executions: Array.isArray(parsed.executions) ? parsed.executions : [],
      stats: parsed.stats ?? { numerator: 0, denominator: 0, rateLabel: '—' },
      unimplemented: Array.isArray(parsed.unimplemented) ? parsed.unimplemented : [],
      issues: Array.isArray(parsed.issues) ? parsed.issues : [],
    }
  } catch {
    return {
      assembledAt: '',
      task: { taskId: 0, taskCode: '', taskName: '', status: '', statusLabel: '', startDate: null, endDate: null, leaderName: null },
      entry: {
        entryId: 0, entryCode: '', entryName: '', background: null, auditType: '', unitId: 0, unitCode: '', unitName: '',
        disciplines: [], disciplineNames: [],
      },
      executions: [], stats: { numerator: 0, denominator: 0, rateLabel: '—' }, unimplemented: [], issues: [],
    }
  }
}

/** 可起草任务一行（台账页起草向导的任务选择：in_progress/completed 任务与其报告现状） */
export interface ArDraftableTask {
  taskId: number
  taskCode: string
  taskName: string
  status: string
  statusLabel: string
  unitName: string
  auditType: string
  startDate: string | null
  endDate: string | null
  /** 该任务已有的 AR（审计报告）修订数 */
  reportCount: number
  /** 最新一份修订的状态（无报告为 null——向导提示「首份」或「第 n 修订」） */
  latestStatus: string | null
}

/**
 * 任务能否起草审计报告、处在哪个阶段（2026-11-30 走查发现：任务状态列在下发后不再推进——没有任何流程把它写成
 * in_progress（进行中）/completed（已完成），原先只认这两个存值，正常流程里一个可起草任务都没有）。
 * 现按检查单实例的实际进展推导（与计划执行跟踪 executionStateOf 同一口径，推导不回写）：
 * 存值已是进行中/已完成的照认；已下发任务里有效实例全部复核通过＝已完成，有实例开始填写或已提交＝进行中；
 * 其余（未下发、已撤回、下发后还没人动手）返回 null＝不可起草。
 */
export function taskReportStageOf(db: Dbx, task: typeof auditTask.$inferSelect): 'in_progress' | 'completed' | null {
  if (task.status === 'in_progress' || task.status === 'completed') return task.status
  if (task.status !== 'dispatched') return null
  const live = db.select({ status: checklistExecution.status, scopeStatus: checklistExecution.scopeStatus, firstSubmittedAt: checklistExecution.firstSubmittedAt })
    .from(checklistExecution).where(eq(checklistExecution.taskId, task.id)).all()
    .filter((i) => i.status !== 'withdrawn' && i.scopeStatus === 'active')
  if (!live.length) return null
  if (live.every((i) => i.status === 'approved')) return 'completed'
  return live.some((i) => i.status !== 'not_started' || i.firstSubmittedAt !== null) ? 'in_progress' : null
}

/** 任务阶段的中文（审计报告侧展示用） */
const TASK_STAGE_LABELS = { in_progress: taskStatusLabel('in_progress'), completed: taskStatusLabel('completed') } as const

/** 可起草任务清单：已开始实施或已完成的任务（阶段按 taskReportStageOf 推导；任务→条目→单位同源带出） */
export function listArDraftableTasks(db: Dbx): ArDraftableTask[] {
  const rows = db.select({ task: auditTask, entry: auditPlanEntry, unit: organization })
    .from(auditTask)
    .innerJoin(auditPlanEntry, eq(auditTask.planEntryId, auditPlanEntry.id))
    .innerJoin(organization, eq(auditPlanEntry.auditedUnitId, organization.id))
    .where(inArray(auditTask.status, ['dispatched', 'in_progress', 'completed']))
    .orderBy(desc(auditTask.id)).all()
    .map((r) => ({ ...r, stage: taskReportStageOf(db, r.task) }))
    .filter((r) => r.stage !== null)
  const reportRows = db.select({ taskId: auditReport.taskId, revisionNo: auditReport.revisionNo, status: auditReport.status })
    .from(auditReport).where(eq(auditReport.reportType, 'task')).all()
  return rows.map(({ task, entry, unit, stage }) => {
    const mine = reportRows.filter((r) => r.taskId === task.id)
    const latest = mine.sort((a, z) => z.revisionNo - a.revisionNo)[0] ?? null
    return {
      taskId: task.id,
      taskCode: task.code,
      taskName: task.name,
      status: stage!,
      statusLabel: TASK_STAGE_LABELS[stage!],
      unitName: unit.name,
      auditType: entry.auditType,
      startDate: task.startDate,
      endDate: task.endDate,
      reportCount: mine.length,
      latestStatus: latest?.status ?? null,
    }
  })
}

// ---------- 详情（编辑/预览/审核页的数据源） ----------

/** 详情里一条采用行的展示形态（源快照解析后） */
export interface ArEntryDetail {
  id: number
  entryKey: string
  targetItemId: number | null
  assessmentId: number | null
  submissionId: number | null
  source: ArSourceSnapshot
  relatedIssues: ArEntryIssueSnapshot[]
  supplementalNote: string | null
}

/** 详情里的审批历史一行（业务事件——正文与审批历史保留的展示源） */
export interface ArEventRow {
  id: number
  action: string
  actionLabel: string
  actorName: string | null
  occurredAt: string
  state: string
  assignedToName: string | null
  comment: string | null
  contentRevision: number | null
  snapshot: unknown
}

/** 动作显示名（审批历史的时间线文案） */
const AR_EVENT_LABELS: Record<string, string> = {
  created: '起草（自动预填）',
  refreshed: '重新汇总',
  submitted: '提交审核',
  returned: '审核退回',
  finalized: '审核办结（签署留痕）',
}

/** 源指纹比对结果（已办结/历史形态现算——AR-03「源变化经指纹比对提示新修订」） */
export interface ArSourceChange {
  changed: boolean | null
  stored: string | null
  current: string | null
  note: string | null
}

/** 报告详情（编辑/预览/审核页数据源；任何状态可读——final〔已办结〕与历史行只读展示） */
export interface ArReportDetail {
  report: {
    id: number
    taskId: number
    taskCode: string
    taskName: string
    revisionNo: number
    number: string
    language: 'zh' | 'en'
    status: string
    statusLabel: string
    isCurrentDraft: boolean
    /** 当前修订且 draft（草稿）/returned（已退回）＝可编辑与可提交（页面的编辑/提交入口） */
    editable: boolean
    createdAt: string
    createdByName: string | null
    issueStateCapturedAt: string
    sourceFingerprint: string | null
    updatedRevision: number
    finalizedAt: string | null
    finalizedByName: string | null
    /** 源指纹现算比对（仅已办结/历史形态现算；草稿的源变化走重新汇总差异预览） */
    sourceChange: ArSourceChange | null
    /** 流程快照（首次提交定格；未提交为 null） */
    workflow: WorkflowNodesSnapshot | null
  }
  prefill: ArPrefill
  template: {
    templateId: number
    code: string
    revisionNo: number
    name: string
    validationNote: string | null
  }
  body: ArBody
  entries: ArEntryDetail[]
  events: ArEventRow[]
}

/** 详情装配（任何状态可读）；now 可传参固定时刻（测试用，缺省当前时刻） */
export function getArReportDetail(db: Dbx, reportId: number, now: string = new Date().toISOString()): ArReportDetail {
  const row = loadArReportOrThrow(db, reportId)
  const [task] = db.select().from(auditTask).where(eq(auditTask.id, row.taskId as number)).limit(1).all()
  const userNames = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]),
  )
  const entryRows = db.select().from(reportAssessment).where(eq(reportAssessment.reportId, row.id)).orderBy(asc(reportAssessment.id)).all()
  const eventRows = db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'audit_report'), eq(businessEvent.objectId, row.id)))
    .orderBy(asc(businessEvent.id)).all()
  const current = currentRevisionOf(db, row.taskId as number)
  const isCurrent = current === row.revisionNo
  const template = JSON.parse(row.templateSnapshotJson) as ArReportDetail['template']
  let workflow: WorkflowNodesSnapshot | null = null
  try {
    const parsed = JSON.parse(row.workflowSnapshotJson) as Partial<WorkflowNodesSnapshot>
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.nodes) && typeof parsed.settingId === 'number')
      workflow = parsed as WorkflowNodesSnapshot
  } catch { /* 坏快照按无流程展示——提交时会重新定格 */ }
  let sourceChange: ArSourceChange | null = null
  if (row.status === 'final' || row.status === 'historical') {
    let currentFingerprint: string | null = null
    try {
      currentFingerprint = arFingerprintOf(db, row.taskId as number)
    } catch {
      currentFingerprint = null
    }
    sourceChange = currentFingerprint === null
      ? { changed: null, stored: row.sourceFingerprint, current: null, note: '无法现算源比对（任务事实装载失败）' }
      : currentFingerprint === row.sourceFingerprint
        ? { changed: false, stored: row.sourceFingerprint, current: currentFingerprint, note: null }
        : {
            changed: true, stored: row.sourceFingerprint, current: currentFingerprint,
            note: '源数据已变化，需新修订体现（已办结内容不改写——新修订起草后重新汇总）',
          }
  }
  return {
    report: {
      id: row.id,
      taskId: row.taskId as number,
      taskCode: task?.code ?? '',
      taskName: task?.name ?? '',
      revisionNo: row.revisionNo,
      number: row.name,
      language: row.language as 'zh' | 'en',
      status: row.status,
      statusLabel: row.status === 'draft' && !isCurrent ? '已废弃草稿（历史保留）' : arStatusLabel(row.status),
      isCurrentDraft: row.status === 'draft' && isCurrent,
      editable: isCurrent && (row.status === 'draft' || row.status === 'returned'),
      createdAt: row.createdAt,
      createdByName: userNames.get(row.createdBy) ?? null,
      issueStateCapturedAt: row.issueStateCapturedAt,
      sourceFingerprint: row.sourceFingerprint,
      updatedRevision: row.updatedRevision,
      finalizedAt: row.finalizedAt,
      finalizedByName: row.finalizedBy !== null ? (userNames.get(row.finalizedBy) ?? null) : null,
      sourceChange,
      workflow,
    },
    prefill: parsePrefill(row.selectionTraceJson),
    template,
    body: parseArBody(row.bodyJson),
    entries: entryRows.map((entry) => ({
      id: entry.id,
      entryKey: entry.entryKey,
      targetItemId: entry.targetItemId ?? null,
      assessmentId: entry.assessmentId,
      submissionId: entry.submissionId,
      source: JSON.parse(entry.sourceSnapshotJson) as ArSourceSnapshot,
      relatedIssues: JSON.parse(entry.relatedIssuesSnapshotJson) as ArEntryIssueSnapshot[],
      supplementalNote: entry.supplementalNote,
    })),
    events: eventRows.map((e) => ({
      id: e.id,
      action: e.action,
      actionLabel: AR_EVENT_LABELS[e.action] ?? e.action,
      actorName: e.actorId !== null ? (userNames.get(e.actorId) ?? null) : null,
      occurredAt: e.occurredAt,
      state: e.state,
      assignedToName: e.assignedTo !== null ? (userNames.get(e.assignedTo) ?? null) : null,
      comment: e.comment,
      contentRevision: e.contentRevision,
      snapshot: e.contentSnapshotJson ? JSON.parse(e.contentSnapshotJson) : null,
    })),
  }
}

// ---------- 正文保存（AR-01 四章正文：乐观锁；可空长文本校验） ----------

/** 正文保存的入参（省略的键＝本次不动；四章都是可空长文本） */
export interface UpdateArBodyInput {
  updatedRevision?: unknown
  /** 审计概况正文 */
  overviewText?: unknown
  /** 质量评价正文 */
  qualityText?: unknown
  /** 执行情况正文 */
  executionText?: unknown
  /** 后续关注事项正文 */
  followUpText?: unknown
}

/** 可空长文本的校验（四章共用）：null/undefined＝清空或不动、字符串限长 */
function optionalText(raw: unknown, current: string | null, label: string): string | null {
  if (raw === undefined) return current
  if (raw === null) return null
  if (typeof raw !== 'string') reject(`${label}必须是文本或空`)
  if (raw.length > TEXT_MAX) reject(`${label}不能超过 ${TEXT_MAX} 字（当前 ${raw.length} 字）`)
  return raw
}

/**
 * 保存 AR（审计报告）四章正文（工单 05 验收「四章正文」条）：审计概况、质量评价、执行情况、后续关注
 * 事项。保存带 updated_revision（修订版本）乐观校验（不符给可读冲突）；只对该任务当前修订的
 * draft（草稿）/returned（已退回）开放（审核中/已办结/历史/已废弃都给可读拒绝）。
 * 预填与采用行不动（正文编辑不记业务事件——分工沿 CR〔符合性报告〕：汇编/刷新/提交/审核/办结才记）。
 */
export function updateArBody(db: Dbx, actor: ReportActor, reportId: number, input: UpdateArBodyInput, now: string)
  : { updatedRevision: number } {
  void actor // 正文保存不记事件（分工沿 CR〔符合性报告〕）——操作人仅接口层留会话
  void now
  const row = loadArReportOrThrow(db, reportId)
  assertEditableAr(db, row, '编辑正文')
  const updatedRevision = Number(input.updatedRevision)
  if (!Number.isInteger(updatedRevision) || updatedRevision <= 0)
    reject(`修订版本号（updated_revision）必须是正整数，收到「${String(input.updatedRevision)}」`)
  if (updatedRevision !== row.updatedRevision)
    reject(`内容已被他人更新（你看到的是第 ${updatedRevision} 版，当前已是第 ${row.updatedRevision} 版）——请刷新后重试`)

  const body = parseArBody(row.bodyJson)
  const next: ArBody = {
    overviewText: optionalText(input.overviewText, body.overviewText, '审计概况正文'),
    qualityText: optionalText(input.qualityText, body.qualityText, '质量评价正文'),
    executionText: optionalText(input.executionText, body.executionText, '执行情况正文'),
    followUpText: optionalText(input.followUpText, body.followUpText, '后续关注事项正文'),
  }
  return db.transaction((tx) => {
    const d = asDb(tx)
    d.update(auditReport).set({
      bodyJson: JSON.stringify(next satisfies ArBody),
      updatedRevision: row.updatedRevision + 1,
    }).where(and(eq(auditReport.id, row.id), eq(auditReport.updatedRevision, row.updatedRevision))).run()
    return { updatedRevision: row.updatedRevision + 1 }
  })
}

// ---------- 重新汇总（AR-03：差异预览 → 确认应用两步） ----------

/** 一条评估结论变化（entry_key＝评估标识） */
export interface ArConclusionChange {
  entryKey: string
  displayNo: string | null
  from: string | null
  fromLabel: string | null
  to: string | null
  toLabel: string | null
}

/** 一条实例状态变化 */
export interface ArExecutionChange {
  executionId: number
  checklistCode: string | null
  from: string | null
  to: string | null
}

/** 一条关联问题变化 */
export interface ArIssueChange {
  issueId: number
  number: string
  kind: '新增展示' | '不再展示' | '状态变化'
  detail: string
}

/** 重新汇总的变更影响清单（先返回、确认后才应用——「字段撑不住」清单第 3 条：差异现算不入库） */
export interface ArRefreshDiff {
  assembledAt: { current: string; after: string }
  stats: { before: ArCompletionStats; after: ArCompletionStats }
  executionChanges: ArExecutionChange[]
  /** 新进采用行的执行位置（此前从未提交、本次已有提交记录的实例） */
  addedExecutions: number[]
  /** 退出采用行的执行位置（此前有提交、本次提交记录仍在但评估退出范围等罕见形态——如实列出） */
  removedExecutions: number[]
  entryChanges: {
    before: { total: number }
    after: { total: number }
    added: string[]
    removed: string[]
  }
  conclusionChanges: ArConclusionChange[]
  issueChanges: ArIssueChange[]
  unimplementedChanges: { added: number[]; removed: number[] }
  sourceFingerprint: { current: string | null; after: string }
}

/** 当前采用行的轻量形态（差异计算的「前」侧） */
interface ArCurrentEntry {
  conclusion: string | null
  conclusionLabel: string | null
  source: ArSourceSnapshot
}

const arCurrentEntriesOf = (db: Dbx, reportId: number): Map<string, ArCurrentEntry> => {
  const rows = db.select().from(reportAssessment).where(eq(reportAssessment.reportId, reportId)).all()
  const out = new Map<string, ArCurrentEntry>()
  for (const row of rows) {
    const source = JSON.parse(row.sourceSnapshotJson) as ArSourceSnapshot
    out.set(row.entryKey, { conclusion: source.conclusion, conclusionLabel: source.conclusionLabel, source })
  }
  return out
}

/** 差异计算（预览与应用共用同一份——两步看到的是同一份差异） */
function arDiffOf(db: Dbx, row: typeof auditReport.$inferSelect, current: Map<string, ArCurrentEntry>, now: string): ArRefreshDiff {
  const { prefill } = prefillOf(db, row.taskId as number, now)
  const stored = parsePrefill(row.selectionTraceJson)

  // 实例状态变化（按执行位置比对快照与现值；新增/退出采用行的执行位置单独列）
  const beforeExecutions = new Map(stored.executions.map((e) => [e.executionId, e]))
  const afterExecutions = new Map(prefill.executions.map((e) => [e.executionId, e]))
  const executionChanges: ArExecutionChange[] = []
  for (const [executionId, after] of afterExecutions) {
    const before = beforeExecutions.get(executionId)
    if (before && before.status !== after.status)
      executionChanges.push({ executionId, checklistCode: after.checklistCode, from: before.status, to: after.status })
  }
  const submittedBefore = new Set(stored.executions.filter((e) => e.firstSubmittedAt !== null).map((e) => e.executionId))
  const submittedAfter = new Set(prefill.executions.filter((e) => e.firstSubmittedAt !== null).map((e) => e.executionId))

  // 采用行：重算「后」侧行（同一份构造），比对结论与增减
  const afterEntries = new Map(buildArEntryValues(db, row.taskId as number).map((e) => {
    const source = JSON.parse(e.sourceSnapshotJson) as ArSourceSnapshot
    return [e.entryKey, { source, conclusion: source.conclusion, conclusionLabel: source.conclusionLabel } satisfies ArCurrentEntry]
  }))
  const conclusionChanges: ArConclusionChange[] = []
  for (const [entryKey, after] of afterEntries) {
    const before = current.get(entryKey)
    if (!before) continue
    if ((before.conclusion ?? null) !== (after.conclusion ?? null)) {
      conclusionChanges.push({
        entryKey,
        displayNo: after.source.displayNo ?? null,
        from: before.conclusion ?? null, fromLabel: before.conclusionLabel ?? null,
        to: after.conclusion ?? null, toLabel: after.conclusionLabel ?? null,
      })
    }
  }
  // 关联问题变化（按问题标识比对快照与现值）
  const beforeIssues = new Map(stored.issues.map((i) => [i.issueId, i]))
  const afterIssues = new Map(prefill.issues.map((i) => [i.issueId, i]))
  const issueChanges: ArIssueChange[] = []
  for (const [issueId, issue] of afterIssues) {
    const existed = beforeIssues.get(issueId)
    if (!existed) issueChanges.push({ issueId, number: issue.number, kind: '新增展示', detail: `问题 ${issue.number} 已入账，将进入关联问题快照` })
    else if (existed.status !== issue.status || existed.riskLevel !== issue.riskLevel)
      issueChanges.push({
        issueId, number: issue.number, kind: '状态变化',
        detail: `问题 ${issue.number} 办理状态从「${existed.statusLabel}」变为「${issue.statusLabel}」${existed.riskLevel !== issue.riskLevel ? `（风险 ${existed.riskLevel ?? '—'}→${issue.riskLevel ?? '—'}）` : ''}`,
      })
  }
  for (const [issueId, issue] of beforeIssues) {
    if (!afterIssues.has(issueId))
      issueChanges.push({ issueId, number: issue.number, kind: '不再展示', detail: `问题 ${issue.number} 已受控撤销，将退出关联问题快照（已办结报告不受影响）` })
  }
  // 未实施清单变化（按计划行标识比对）
  const beforeUnimplemented = new Set(stored.unimplemented.map((u) => u.planChecklistId))
  const afterUnimplemented = new Set(prefill.unimplemented.map((u) => u.planChecklistId))

  return {
    assembledAt: { current: stored.assembledAt, after: now },
    stats: { before: stored.stats, after: prefill.stats },
    executionChanges,
    addedExecutions: [...submittedAfter].filter((id) => !submittedBefore.has(id)),
    removedExecutions: [...submittedBefore].filter((id) => !submittedAfter.has(id)),
    entryChanges: {
      before: { total: current.size },
      after: { total: afterEntries.size },
      added: [...afterEntries.keys()].filter((key) => !current.has(key)),
      removed: [...current.keys()].filter((key) => !afterEntries.has(key)),
    },
    conclusionChanges,
    issueChanges,
    unimplementedChanges: {
      added: [...afterUnimplemented].filter((id) => !beforeUnimplemented.has(id)),
      removed: [...beforeUnimplemented].filter((id) => !afterUnimplemented.has(id)),
    },
    sourceFingerprint: { current: row.sourceFingerprint, after: arFingerprintOf(db, row.taskId as number) },
  }
}

/** 重新汇总·差异预览（AR-03 第一步）：重跑预填现算变更影响清单返回——不写任何行 */
export function refreshArDiffPreview(db: Dbx, reportId: number, now: string): ArRefreshDiff {
  const row = loadArReportOrThrow(db, reportId)
  return arDiffOf(db, row, arCurrentEntriesOf(db, row.id), now)
}

/**
 * 重新汇总·确认应用（AR-03 第二步）：重跑预填→删除并重建采用行——body_json（四章正文）不动、逐条
 * supplemental_note（补充说明）按 entryKey（条目键＝评估标识）匹配保留（不提示不覆盖人工编辑）；
 * selection_trace_json（预填）、coverage_snapshot_json（统计）、source_fingerprint（源指纹）与
 * issue_state_captured_at（问题状态取数时间）随刷新更新；updated_revision（修订版本）加一；记 refreshed
 * 业务事件。只对该任务当前修订的 draft（草稿）/returned（已退回）开放。
 */
export function applyArRefresh(db: Dbx, actor: ReportActor, reportId: number, now: string): { updatedRevision: number; diff: ArRefreshDiff } {
  const row = loadArReportOrThrow(db, reportId)
  assertEditableAr(db, row, '重新汇总')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const diff = arDiffOf(d, row, arCurrentEntriesOf(d, row.id), now)
    const { prefill } = prefillOf(d, row.taskId as number, now)
    // 补充说明按条目键保留（entry_key＝评估标识——同一评估行的说明随行保留）
    const noteByKey = new Map(
      d.select({ entryKey: reportAssessment.entryKey, note: reportAssessment.supplementalNote })
        .from(reportAssessment).where(eq(reportAssessment.reportId, row.id)).all()
        .map((r) => [r.entryKey, r.note]),
    )
    d.delete(reportAssessment).where(eq(reportAssessment.reportId, row.id)).run()
    const entries = buildArEntryValues(d, row.taskId as number)
    if (entries.length) {
      d.insert(reportAssessment).values(entries.map((entry) => ({
        reportId: row.id,
        reportType: 'task',
        ...entry,
        supplementalNote: noteByKey.get(entry.entryKey) ?? null,
      }))).run()
    }
    const updated = d.update(auditReport).set({
      selectionTraceJson: JSON.stringify(prefill),
      coverageSnapshotJson: JSON.stringify(prefill.stats),
      sourceFingerprint: diff.sourceFingerprint.after,
      issueStateCapturedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(eq(auditReport.id, row.id)).run()
    if (updated.changes === 0) reject('报告状态已变化，请刷新后重试')
    recordArEvent(d, {
      reportId: row.id, revisionNo: row.revisionNo, action: 'refreshed', actor, now,
      snapshot: {
        stats: diff.stats,
        executionChangeCount: diff.executionChanges.length,
        addedExecutions: diff.addedExecutions,
        removedExecutions: diff.removedExecutions,
        entryChanges: diff.entryChanges,
        conclusionChangeCount: diff.conclusionChanges.length,
        issueChangeCount: diff.issueChanges.length,
        unimplementedChanges: diff.unimplementedChanges,
      },
    })
    return { updatedRevision: row.updatedRevision + 1, diff }
  })
}

// ---------- 提交审核（AR-02：under_review＋流程快照＋pending 事件＋通知行） ----------

/** 流程快照的宽松解析（坏形状按 null——提交时重新定格） */
function parseWorkflowSnapshot(json: string): WorkflowNodesSnapshot | null {
  try {
    const parsed = JSON.parse(json) as Partial<WorkflowNodesSnapshot>
    if (parsed && typeof parsed === 'object' && typeof parsed.settingId === 'number'
      && typeof parsed.revisionNo === 'number' && Array.isArray(parsed.nodes))
      return parsed as WorkflowNodesSnapshot
  } catch { /* 坏快照按无流程处理 */ }
  return null
}

/** 已办结的 AR（审计报告）视图（办结结果与测试断言用） */
export interface ArReviewOutcome {
  reportId: number
  revisionNo: number
  status: 'under_review' | 'returned' | 'final'
  /** 办结（pass）时的签署留痕快照（办结人、时间、所签内容修订与正文哈希） */
  signedSnapshot: { finalizedBy: { id: number; account: string; displayName: string }; finalizedAt: string; signedRevisionNo: number; signedBodyHash: string } | null
  /** 本次办结把哪一修订从 final（有效）转成了 historical（历史）；首次办结为 null */
  previousFinalRevisionNo: number | null
}

/**
 * 提交审核（工单 05 验收「流程」条；权限 report.write 或任务组长在接口层「先判任务角色再查码」）：
 * draft（草稿）/returned（已退回）的当前修订可提交；首次提交把 report_workflow 的配置标识、修订号、
 * 节点写进 workflow_snapshot_json（此后按快照办理——提交后改配置，旧报告仍按快照）；状态转
 * under_review；记 pending（待办）业务事件（assigned_to 空——角色待办，工单 07 按「持节点权限码」
 * 消费）并给持审核权限（按快照节点权限）的用户写站内通知行（对象类型 audit_report）；退回产生的
 * 起草侧待办随重提办结。
 */
export function submitArReview(db: Dbx, actor: ReportActor, reportId: number, now: string): ArReviewOutcome {
  const row = loadArReportOrThrow(db, reportId)
  assertEditableAr(db, row, '提交审核')
  return db.transaction((tx) => {
    const d = asDb(tx)
    let snapshot = parseWorkflowSnapshot(row.workflowSnapshotJson)
    let settingId: number | null = null
    if (snapshot === null) {
      const loaded = loadActiveWorkflowSetting(d, {
        code: 'report_workflow',
        name: '任务报告审核流程配置',
        purpose: '提交审核',
        expectedNodes: [{ code: 'review', label: 'review（审核）' }],
      })
      if ('reason' in loaded) reject(loaded.reason)
      snapshot = loaded.snapshot
      settingId = loaded.snapshot.settingId
    } else {
      settingId = snapshot.settingId // 此后按快照办理：流程快照已定格
    }
    const updated = d.update(auditReport).set({
      status: 'under_review',
      workflowSnapshotJson: JSON.stringify(snapshot),
    }).where(and(eq(auditReport.id, row.id), eq(auditReport.status, row.status))).run()
    if (updated.changes === 0) reject('报告状态刚被他人改动，请刷新后重试')
    // 退回产生的起草侧待办随重提办结
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'audit_report'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'returned'),
      eq(businessEvent.state, 'pending'),
    )).run()
    // 提交轮次（同修订第几次提交——站内通知的事件键按轮次幂等）
    const round = d.select({ id: businessEvent.id }).from(businessEvent).where(and(
      eq(businessEvent.objectType, 'audit_report'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'submitted'),
    )).all().length + 1
    recordArEvent(d, {
      reportId: row.id, revisionNo: row.revisionNo, action: 'submitted', actor, now,
      state: 'pending',
      assignedTo: null, // 角色待办：留空，工单 07 按「持节点权限码的未完成事件」消费（D7）
      workflowSettingId: settingId,
      workflowSnapshotJson: JSON.stringify(snapshot),
      snapshot: { round, reviewPermission: snapshot.nodes.find((n) => n?.code === 'review')?.permission ?? 'report.review' },
    })
    // 站内通知行：按快照 review（审核）节点权限的持有人（不给无权限者发通知）
    const reviewPermission = snapshot.nodes.find((n) => n?.code === 'review')?.permission ?? 'report.review'
    notifyArReviewers(d, usersWithPermission(d, reviewPermission, now), row, round, now)
    return { reportId: row.id, revisionNo: row.revisionNo, status: 'under_review', signedSnapshot: null, previousFinalRevisionNo: null }
  })
}

/** 审核入参：decision=pass（通过即办结）或 return（退回，comment 必填——记业务事件不落列） */
export interface ArReviewInput {
  decision?: unknown
  comment?: unknown
}

/**
 * 审核办理（工单 05 验收「流程」条；权限 report.review 在接口层判，本函数再按快照节点权限复核——
 * 「办理以快照为准」，配置改了权限码也不放行旧快照外的办理人）：仅 under_review（审核中）可办。
 * - 通过即办结（final＋finalized_by/finalized_at——签署留痕：办结人、时间、所签内容修订记业务事件快照，
 *   另记正文哈希绑定内容版本；电子签认＝业务层绑定人/时间/内容版本——ADR-0002〔架构决策记录第 2 号〕）；
 *   同一事务内先降级该任务原有 final（有效）为 historical（历史）（uq_report_task_final 每任务一份有效），
 *   提交待办随办结置完成；
 * - 退回（returned＋意见必填记业务事件——「字段撑不住」清单第 2 条：意见不落列）：提交待办置完成，
 *   给起草人留 pending（待办）事件（沿 M3〔里程碑 3，整改闭环〕确认单退回先例）。
 * 审核人与起草人可为同一人（演示单账号；不设回避——D6）。
 */
export function reviewAr(db: Dbx, actor: ReportActor, reportId: number, input: ArReviewInput, now: string): ArReviewOutcome {
  const row = loadArReportOrThrow(db, reportId)
  if (row.status !== 'under_review')
    reject(`报告（第 ${row.revisionNo} 修订）当前是「${arStatusLabel(row.status)}」，只有审核中（under_review）的报告可以办理审核（流程：起草 → 提交审核 → 通过办结/退回 → 修改重提）`)
  const decision = input.decision
  if (decision !== 'pass' && decision !== 'return')
    reject('审核决定必须是 pass（通过即办结）或 return（退回）')
  const comment = typeof input.comment === 'string' ? input.comment.trim() : ''
  if (decision === 'return' && !comment)
    reject('退回必须填写审核意见（意见记业务事件，不落报告列——「字段撑不住」清单第 2 条）')

  // 按快照办理：审核权限以流程快照的 review（审核）节点为准（接口层的 report.review 是种子配置的当前值）
  const snapshot = parseWorkflowSnapshot(row.workflowSnapshotJson)
  const reviewPermission = snapshot?.nodes.find((n) => n?.code === 'review')?.permission ?? 'report.review'
  const effective = permissionsOf(db, actor.id, todayInChina(new Date(now)))
  if (!effective.permissions.includes(reviewPermission))
    throw new ArReportDenied(`办理本报告审核须持「${reviewPermission}」权限（以提交时定格的流程快照为准）`)

  return db.transaction((tx) => {
    const d = asDb(tx)
    // 事务内复核状态（跨进程并发的第一道闸）
    const [fresh] = d.select().from(auditReport).where(eq(auditReport.id, row.id)).limit(1).all()
    if (!fresh || fresh.status !== 'under_review') reject('报告状态刚被他人改动，请刷新后重试')

    // 提交待办随办理置完成
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'audit_report'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'submitted'),
      eq(businessEvent.state, 'pending'),
    )).run()

    if (decision === 'return') {
      const returnedRun = d.update(auditReport).set({ status: 'returned' })
        .where(and(eq(auditReport.id, row.id), eq(auditReport.status, 'under_review'))).run()
      if (returnedRun.changes === 0) reject('报告状态刚被他人改动，请刷新后重试')
      recordArEvent(d, {
        reportId: row.id, revisionNo: row.revisionNo, action: 'returned', actor, now,
        state: 'pending',
        assignedTo: row.createdBy, // 退回给起草人留待办（沿确认单退回先例——修改重提时办结）
        comment: comment || null,
        snapshot: { decision, comment },
      })
      return { reportId: row.id, revisionNo: row.revisionNo, status: 'returned', signedSnapshot: null, previousFinalRevisionNo: null }
    }

    // 通过即办结：先降级该任务原有 final（有效）为 historical（历史）——uq_report_task_final 每任务一份有效
    const [previousFinal] = d.select({ id: auditReport.id, revisionNo: auditReport.revisionNo }).from(auditReport)
      .where(and(
        eq(auditReport.taskId, row.taskId as number),
        eq(auditReport.reportType, 'task'),
        eq(auditReport.status, 'final'),
      )).limit(1).all()
    if (previousFinal) {
      d.update(auditReport).set({ status: 'historical' }).where(eq(auditReport.id, previousFinal.id)).run()
    }
    // 签署留痕快照：办结人、时间、所签内容修订与正文哈希（绑定内容版本——业务层电子签认）
    const signedSnapshot = {
      finalizedBy: { id: actor.id, account: actor.account, displayName: actor.displayName ?? actor.account },
      finalizedAt: now,
      signedRevisionNo: row.revisionNo,
      signedBodyHash: stableFingerprint([{ bodyJson: row.bodyJson, revisionNo: row.revisionNo }]),
    }
    const finalizedRun = d.update(auditReport).set({
      status: 'final',
      finalizedBy: actor.id,
      finalizedAt: now,
    }).where(and(eq(auditReport.id, row.id), eq(auditReport.status, 'under_review'))).run()
    if (finalizedRun.changes === 0) reject('报告状态刚被他人改动，请刷新后重试')
    recordArEvent(d, {
      reportId: row.id, revisionNo: row.revisionNo, action: 'finalized', actor, now,
      snapshot: { decision: 'pass', ...signedSnapshot, previousFinalRevisionNo: previousFinal?.revisionNo ?? null },
    })
    return {
      reportId: row.id, revisionNo: row.revisionNo, status: 'final',
      signedSnapshot, previousFinalRevisionNo: previousFinal?.revisionNo ?? null,
    }
  })
}
