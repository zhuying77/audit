// 我的工作台与通知中心的聚合服务（M4（里程碑 4，报告）工单 07，PORTAL-01—08、D7——M2（里程碑 2，
// 计划与执行）D19「通知只写数据」的兑现位）。只读＋已读维护，不建工作台/看板专属表（「字段撑不住」
// 清单第 6 条——全部现算读事实，设计 8.3「不另建统计台账」）。口径：
// - 待办两类（D7）：①个人＝business_event.state='pending' 且 assigned_to＝本人；②角色＝assigned_to
//   为空且本人持事件流程快照（workflow_snapshot_json）节点权限码的 pending（待办）事件（如 AR（审计
//   报告）审核——ar-report-service 提交时留的角色待办）。无快照的 pending 事件不计入角色待办（快照
//   是权限码的唯一来源——没有快照就无从判持码，如实口径记工单 Comments）。覆盖八类环节（计划审批、
//   检查单审批、检查实施〔下发〕、评估复核、确认单核对、根因审批、延期审批、报告审核——M1（里程碑 1，
//   检查单）—M4（里程碑 4，报告）各流程已写的 pending 事件落点；验证办理环节当前没有 pending 事件落点，
//   见工单 Comments 的如实说明）；
// - 期限与标记（PORTAL-03）：按对象类型取期限——实例侧取 checklist_execution.scheduled_date（临期窗
//   消费 notification_thresholds.taskDueRemindDays 的最外档）、整改侧取 issue.due_on（临期窗消费
//   rectificationDueRemindDays 的最外档）；期限早于今天＝逾期、今天起至最外档内＝临期；无期限不标；
// - 直达（PORTAL-04）：每条待办带办理入口路由，returnUrl（返回工作台参数）由页面拼——工作台不提供
//   「标为完成」，只能进业务对象按其校验办理；
// - 同步（PORTAL-05）：待办读未完成事件——业务办理、撤回、退回、重派后事件置完成/取消（既有行为），
//   待办自然消失；本服务不写 business_event；
// - 已办（PORTAL-08）：本人办理动作（actor_id＝本人）＋时间、结果、来源；「当前归属业务的状态视图，
//   非完整个人操作历史」由页面标识；
// - 通知（PORTAL-07）：notification 行按本人过滤；已读只动 read_at——业务行不变（断言在测试）；
//   进入来源按对象类型路由（audit_task／checklist_execution／issue／audit_report 四类，其余类型不给
//   直达路由、如实显示「—」）；
// - 近期安排与进度（PORTAL-06）：本人相关近期任务（任务成员或实例负责人、scheduled_date 未来
//   taskDueRemindDays 天内且未提交未撤回）、实施进度复用 M2（里程碑 2，计划与执行）完成率推导
//   （completionRate——进度不因整改未关闭扣减，RULE-04：分母分子只看计划行与首次提交事实）。
// 「今天」全部由调用方传 now（零时区时间串）换算中国时区日历日（测试可固定日期钉档位）；权限判定
// （permissionsOf）的「今天」与临期窗的「今天」用同一份。报错口径：通知不存在或不属于本人 404
// （PortalNotFound）；筛选值不合法 400（PortalRejected）——接口层经共用映射转响应。
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, auditPlanBatch, auditPlanEntry, auditReport, auditTask, businessEvent, checklist,
  checklistExecution, checklistVersion, executionSubmission, extensionRequest, issue, notification,
  organization, planChange, problemConfirmation, taskMember,
} from '../db/schema'
import { chinaDateOf } from '#shared/utils/china-date'
import { completionRate, completionRateByEntry, daysBetween } from './plan-derivation'
import { permissionsOf } from './permission-service'
import { parseActiveSettingValue, positiveIntListOf, type WorkflowNodesSnapshot } from './setting-service'
import { executionStatusLabel } from './execution-labels'
import { confirmationStatusLabel, extensionStatusLabel, rootApprovalStatusLabel } from './issue-labels'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

/** 目标通知不存在（或不属于本人——不区分两者，接口层转 404） */
export class PortalNotFound extends Error {}
/** 筛选值不合法（接口层转 400） */
export class PortalRejected extends Error {}

function reject(message: string): never {
  throw new PortalRejected(message)
}

// ---------- 环节分类（八类——按对象类型＋动作映射既有 pending 事件落点） ----------
// 词表与映射函数在 portal-labels.ts（零依赖、页面共用——本文件引数据库层，页面不能从这里导运行时值；
// 这里不转出，避免 Nuxt（前端框架）服务端自动导入按名去重时报重名——plan-derivation 同款先例）

import { TODO_STAGE_LABELS as STAGE_LABELS, actionLabelOf, stageOf } from './portal-labels'

// ---------- 期限窗（PORTAL-03：消费 notification_thresholds 的任务与整改两键——长风格键） ----------

/** 临期窗：任务侧（实例 scheduled_date）与整改侧（issue.due_on）各自的最外档天数；配置缺失或取值坏时为 null（只剩逾期可标） */
export interface TodoWindows {
  taskDays: number | null
  rectDays: number | null
}

function loadTodoWindows(db: Dbx): TodoWindows {
  const taskDays = positiveIntListOf(parseActiveSettingValue(db, 'notification_thresholds')?.taskDueRemindDays)
  const rectDays = positiveIntListOf(parseActiveSettingValue(db, 'notification_thresholds')?.rectificationDueRemindDays)
  return {
    taskDays: taskDays.length ? Math.max(...taskDays) : null,
    rectDays: rectDays.length ? Math.max(...rectDays) : null,
  }
}

/** 期限标记：逾期（早于今天）/ 临期（今天起至最外档内）/ null（无期限或配置缺失时的非逾期） */
function dueMarkOf(dueOn: string | null, today: string, windowDays: number | null): { mark: 'overdue' | 'due_soon' | null; daysLeft: number | null } {
  if (!dueOn) return { mark: null, daysLeft: null }
  const daysLeft = daysBetween(dueOn, today)
  if (daysLeft < 0) return { mark: 'overdue', daysLeft: -daysLeft }
  if (windowDays !== null && daysLeft <= windowDays) return { mark: 'due_soon', daysLeft }
  return { mark: null, daysLeft: null }
}

// ---------- 查询筛选与分页的校验（待办、通知与已办共用一份分页口径） ----------

/** 分页参数校验（缺省第 1 页、每页 20；上限 100） */
export function normalizePage(raw: { page?: unknown; pageSize?: unknown }): { page: number; pageSize: number } {
  const page = raw.page === undefined || raw.page === null || raw.page === '' ? 1 : Number(raw.page)
  if (!Number.isInteger(page) || page < 1) reject(`页码必须是正整数，收到「${String(raw.page)}」`)
  const pageSize = raw.pageSize === undefined || raw.pageSize === null || raw.pageSize === '' ? 20 : Number(raw.pageSize)
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
    reject(`每页条数必须是 1—100 的整数，收到「${String(raw.pageSize)}」`)
  return { page, pageSize }
}

/** 待办查询的原始筛选（接口层把查询串原样转来；服务层统一校验并给可读原因） */
export interface TodoFilterInput {
  stage?: unknown
  due?: unknown
  keyword?: unknown
  page?: unknown
  pageSize?: unknown
}

/** 校验后的待办筛选 */
export interface TodoFilter {
  stage?: TodoStage
  due?: 'overdue' | 'due_soon'
  keyword?: string
  page: number
  pageSize: number
}

/** 校验待办筛选：环节（九枚举）、期限（逾期/临期）、关键词（去空白）、分页 */
export function normalizeTodoFilter(raw: TodoFilterInput): TodoFilter {
  const filter: TodoFilter = { ...normalizePage(raw) }
  if (raw.stage !== undefined && raw.stage !== null && raw.stage !== '') {
    if (typeof raw.stage !== 'string' || !(Object.keys(STAGE_LABELS) as string[]).includes(raw.stage))
      reject(`环节筛选值不合法：${String(raw.stage)}（只认 ${Object.keys(STAGE_LABELS).join(' / ')}）`)
    filter.stage = raw.stage as TodoStage
  }
  if (raw.due !== undefined && raw.due !== null && raw.due !== '') {
    if (raw.due !== 'overdue' && raw.due !== 'due_soon')
      reject(`期限筛选值不合法：${String(raw.due)}（只认 overdue（逾期）/ due_soon（临期））`)
    filter.due = raw.due
  }
  if (typeof raw.keyword === 'string' && raw.keyword.trim()) filter.keyword = raw.keyword.trim()
  return filter
}

// ---------- 待办（PORTAL-01/02/03/05，D7 两类） ----------

/** 一条待办（展示列对 PORTAL-02：任务名称、来源编号、环节、责任单位、期限、状态与办理入口） */
export interface TodoRow {
  eventId: number
  /** personal＝个人待办（assigned_to 本人）；role＝角色待办（assigned_to 空且本人持快照节点权限码——D7） */
  kind: 'personal' | 'role'
  stage: TodoStage
  stageLabel: string
  objectType: string
  objectId: number
  /** 任务/对象名称 */
  title: string
  /** 来源编号（对象自身的编号或编码；没有为 null） */
  sourceNumber: string | null
  /** 责任单位（批次级对象没有单一单位，如实 null） */
  unitName: string | null
  /** 期限（年-月-日；无期限 null） */
  dueOn: string | null
  /** 逾期/临期标记 */
  dueMark: 'overdue' | 'due_soon' | null
  /** 剩余/逾期天数（dueMark 有值时给，逾期为已过天数） */
  daysLeft: number | null
  /** 业务对象当前状态（显示名） */
  statusLabel: string
  /** 办理入口路由（returnUrl 由页面拼，服务端只给业务对象路由） */
  route: string
  occurredAt: string
}

/** 待办分页结果（counts 是筛选前的全量计数——工作台汇总卡片与列表同一份口径） */
export interface TodoListResult {
  items: TodoRow[]
  total: number
  page: number
  pageSize: number
  counts: { total: number; overdue: number; dueSoon: number; personal: number; role: number }
}

/** 流程快照的宽松解析（坏形状按 null——无快照不计入角色待办，D7 口径） */
function parseSnapshot(json: string | null): WorkflowNodesSnapshot | null {
  if (!json || json === '{}') return null
  try {
    const parsed = JSON.parse(json) as Partial<WorkflowNodesSnapshot>
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.nodes)) return parsed as WorkflowNodesSnapshot
  } catch { /* 坏快照按无流程处理 */ }
  return null
}

/** 演示规模的名称映射（组织、用户、条目、任务、检查单——一库几十行，全查后组映射） */
function nameMaps(db: Dbx) {
  const units = new Map<number, string>(
    db.select({ id: organization.id, name: organization.name }).from(organization).all().map((r) => [r.id, r.name]),
  )
  const entries = new Map<number, typeof auditPlanEntry.$inferSelect>(
    db.select().from(auditPlanEntry).all().map((r) => [r.id, r]),
  )
  const tasks = new Map<number, typeof auditTask.$inferSelect>(
    db.select().from(auditTask).all().map((r) => [r.id, r]),
  )
  const checklists = new Map<number, typeof checklist.$inferSelect>(
    db.select().from(checklist).all().map((r) => [r.id, r]),
  )
  return { units, entries, tasks, checklists }
}

/** 实例 → 待办展示要素（来源编号、名称、单位、期限〔任务窗〕、状态；execution_submission 经 executionId 复用） */
interface ObjectParts {
  title: string
  sourceNumber: string | null
  unitName: string | null
  dueOn: string | null
  /** 期限窗类别：task（任务侧 scheduled_date）/ rect（整改侧 due_on） */
  window: 'task' | 'rect'
  statusLabel: string
  route: string
}

/** 实例侧展示要素（下发与提交复核两类事件共用） */
function executionParts(maps: ReturnType<typeof nameMaps>, execution: typeof checklistExecution.$inferSelect | undefined): ObjectParts | null {
  if (!execution) return null
  const cl = maps.checklists.get(execution.checklistId)
  const task = maps.tasks.get(execution.taskId)
  const entry = task ? maps.entries.get(task.planEntryId) : undefined
  return {
    title: cl ? `${cl.code} ${cl.name}` : `检查单实例 ${execution.id}`,
    sourceNumber: cl?.code ?? null,
    unitName: entry ? maps.units.get(entry.auditedUnitId) ?? null : null,
    dueOn: execution.scheduledDate,
    window: 'task',
    statusLabel: executionStatusLabel(execution.status),
    route: `/execution/assessment?id=${execution.id}`,
  }
}

/** 整改侧展示要素（问题行 → 单位与期限〔整改窗〕） */
function issueParts(maps: ReturnType<typeof nameMaps>, issueRow: typeof issue.$inferSelect): { unitName: string | null; dueOn: string | null } {
  return {
    unitName: issueRow.departmentId !== null ? maps.units.get(issueRow.departmentId) ?? null : null,
    dueOn: issueRow.dueOn,
  }
}

/**
 * 待办清单（PORTAL-01/02/03，D7 两类）：读全部 pending（待办）事件——assigned_to 本人（个人）或
 * assigned_to 空且本人持快照节点权限码（角色）；逐条按对象类型补展示列（来源编号、责任单位、期限、
 * 状态、办理入口），期限按对象类型取 scheduled_date（任务窗）或 due_on（整改窗）标逾期/临期；
 * 环节、期限、关键词筛选与分页。只读——本函数不写任何表（同步由既有业务办理路径置事件完成实现）。
 */
export function listTodos(db: Dbx, userId: number, now: string, filter: TodoFilter): TodoListResult {
  const today = chinaDateOf(now)
  const windows = loadTodoWindows(db)
  const effective = permissionsOf(db, userId, today)
  const maps = nameMaps(db)

  // 两段取数正好各吃 ix_business_event_todo 索引（assigned_to＋state）的一段
  const personal = db.select().from(businessEvent)
    .where(and(eq(businessEvent.state, 'pending'), eq(businessEvent.assignedTo, userId)))
    .orderBy(asc(businessEvent.occurredAt), asc(businessEvent.id)).all()
  const unassigned = db.select().from(businessEvent)
    .where(and(eq(businessEvent.state, 'pending'), isNull(businessEvent.assignedTo)))
    .orderBy(asc(businessEvent.occurredAt), asc(businessEvent.id)).all()
  const candidates = [...personal, ...unassigned]

  // 按出现的对象标识批量装载各对象类型的业务行（演示规模一次取全，避免逐行回查）
  const idsOf = (type: string) => candidates.filter((e) => e.objectType === type).map((e) => e.objectId)
  const submissionRows = idsOf('execution_submission').length
    ? db.select().from(executionSubmission).where(inArray(executionSubmission.id, idsOf('execution_submission'))).all()
    : []
  const executionIds = new Set<number>([...idsOf('checklist_execution'), ...submissionRows.map((s) => s.executionId)])
  const executionRowsById = executionIds.size
    ? db.select().from(checklistExecution).where(inArray(checklistExecution.id, [...executionIds])).all()
    : []
  const executionById = new Map<number, typeof checklistExecution.$inferSelect>(executionRowsById.map((r) => [r.id, r]))
  const issueById = new Map<number, typeof issue.$inferSelect>()
  for (const id of idsOf('issue')) {
    const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
    if (row) issueById.set(row.id, row)
  }
  const confirmationRows = idsOf('problem_confirmation').length
    ? db.select().from(problemConfirmation).where(inArray(problemConfirmation.id, idsOf('problem_confirmation'))).all()
    : []
  const extensionRows = idsOf('extension_request').length
    ? db.select().from(extensionRequest).where(inArray(extensionRequest.id, idsOf('extension_request'))).all()
    : []
  for (const row of [...confirmationRows.map((c) => c.issueId), ...extensionRows.map((x) => x.issueId)]) {
    if (issueById.has(row)) continue
    const [found] = db.select().from(issue).where(eq(issue.id, row)).limit(1).all()
    if (found) issueById.set(found.id, found)
  }
  const reportById = new Map<number, typeof auditReport.$inferSelect>((idsOf('audit_report').length
    ? db.select().from(auditReport).where(inArray(auditReport.id, idsOf('audit_report'))).all()
    : []).map((r) => [r.id, r]))
  const batchById = new Map<number, typeof auditPlanBatch.$inferSelect>((idsOf('audit_plan_batch').length
    ? db.select().from(auditPlanBatch).where(inArray(auditPlanBatch.id, idsOf('audit_plan_batch'))).all()
    : []).map((r) => [r.id, r]))
  const changeById = new Map<number, typeof planChange.$inferSelect>((idsOf('plan_change').length
    ? db.select().from(planChange).where(inArray(planChange.id, idsOf('plan_change'))).all()
    : []).map((r) => [r.id, r]))
  const checklistIds = idsOf('checklist')
  const versionRows = checklistIds.length
    ? db.select().from(checklistVersion).where(inArray(checklistVersion.checklistId, checklistIds))
        .orderBy(desc(checklistVersion.revisionNo)).all()
    : []

  /** 单条事件 → 待办行（对象行缺失时如实跳过——事件比对象活得久的异常态不冒充待办） */
  const toRow = (event: typeof businessEvent.$inferSelect, kind: 'personal' | 'role'): TodoRow | null => {
    const stage = stageOf(event.objectType, event.action)
    let parts: ObjectParts | null = null
    switch (event.objectType) {
      case 'checklist': {
        const cl = maps.checklists.get(event.objectId)
        if (!cl) return null
        // 事件所指修订的版本优先（检查单审批待办挂在提交的那一修订上）；取不到再退最新版本
        const version = versionRows.find((v) => v.checklistId === cl.id && v.revisionNo === event.contentRevision)
          ?? versionRows.find((v) => v.checklistId === cl.id)
        parts = {
          title: cl.name,
          sourceNumber: cl.code,
          unitName: null,
          dueOn: null,
          window: 'task',
          statusLabel: version
            ? ({ draft: '草稿', under_review: '审批中', returned: '已退回', effective: '已生效', historical: '历史版本', inactive: '已停用' })[version.status] ?? version.status
            : cl.status,
          route: '/items/custom-checklists',
        }
        break
      }
      case 'audit_plan_batch': {
        const batch = batchById.get(event.objectId)
        if (!batch) return null
        parts = {
          title: batch.name,
          sourceNumber: batch.code,
          unitName: null, // 批次跨单位——没有单一责任单位，如实「—」
          dueOn: null,
          window: 'task',
          statusLabel: ({ draft: '草稿', under_review: '审批中', returned: '已退回', published: '已发布' })[batch.status] ?? batch.status,
          route: '/plans/annual',
        }
        break
      }
      case 'audit_plan_entry': {
        const entry = maps.entries.get(event.objectId)
        if (!entry) return null
        parts = {
          title: entry.name,
          sourceNumber: entry.code,
          unitName: maps.units.get(entry.auditedUnitId) ?? null,
          dueOn: null,
          window: 'task',
          statusLabel: ({ draft: '草稿', under_review: '审批中', returned: '已退回', active: '已生效', reduced: '已调减' })[entry.status] ?? entry.status,
          route: '/plans/annual',
        }
        break
      }
      case 'plan_change': {
        const change = changeById.get(event.objectId)
        const entry = change ? maps.entries.get(change.planEntryId) : undefined
        if (!change || !entry) return null
        parts = {
          title: `${entry.name}（计划变更）`,
          sourceNumber: entry.code,
          unitName: maps.units.get(entry.auditedUnitId) ?? null,
          dueOn: null,
          window: 'task',
          statusLabel: ({ draft: '草稿', under_review: '审批中', returned: '已退回', approved: '已批准', rejected: '已驳回' })[change.status] ?? change.status,
          route: '/plans/annual',
        }
        break
      }
      case 'checklist_execution': {
        parts = executionParts(maps, executionById.get(event.objectId))
        break
      }
      case 'execution_submission': {
        const submission = submissionRows.find((s) => s.id === event.objectId)
        parts = submission ? executionParts(maps, executionById.get(submission.executionId)) : null
        break
      }
      case 'problem_confirmation': {
        const confirmation = confirmationRows.find((c) => c.id === event.objectId)
        const issueRow = confirmation ? issueById.get(confirmation.issueId) : undefined
        if (!confirmation || !issueRow) return null
        const base = issueParts(maps, issueRow)
        parts = {
          title: `问题 ${issueRow.number} 现场确认单`,
          sourceNumber: confirmation.number,
          unitName: base.unitName,
          dueOn: event.action === 'checked_returned' ? base.dueOn : null, // 退回重提按问题当前期限提示；首提核对无期限
          window: 'rect',
          statusLabel: confirmationStatusLabel(confirmation.status),
          route: '/issues/rectify',
        }
        break
      }
      case 'issue': {
        const issueRow = issueById.get(event.objectId)
        if (!issueRow) return null
        const base = issueParts(maps, issueRow)
        parts = {
          title: `问题 ${issueRow.number} 整改（根因）`,
          sourceNumber: issueRow.number,
          unitName: base.unitName,
          dueOn: base.dueOn,
          window: 'rect',
          statusLabel: rootApprovalStatusLabel(issueRow.rootApprovalStatus),
          route: '/issues/rectify',
        }
        break
      }
      case 'extension_request': {
        const extension = extensionRows.find((x) => x.id === event.objectId)
        const issueRow = extension ? issueById.get(extension.issueId) : undefined
        if (!extension || !issueRow) return null
        const base = issueParts(maps, issueRow)
        parts = {
          title: `问题 ${issueRow.number} 延期申请`,
          sourceNumber: issueRow.number,
          unitName: base.unitName,
          dueOn: extension.requestedDueOn, // 审批对象是新期限——临期/逾期按申请新期限提示
          window: 'rect',
          statusLabel: extensionStatusLabel(extension.status),
          route: '/issues/rectify',
        }
        break
      }
      case 'audit_report': {
        const report = reportById.get(event.objectId)
        if (!report) return null
        const task = report.taskId !== null ? maps.tasks.get(report.taskId) : undefined
        const entry = task ? maps.entries.get(task.planEntryId) : undefined
        parts = {
          title: report.name, // AR（审计报告）编号即 name（「字段撑不住」清单第 1 条）
          sourceNumber: report.name,
          unitName: entry ? maps.units.get(entry.auditedUnitId) ?? null : null,
          dueOn: null,
          window: 'task',
          statusLabel: report.status === 'draft' ? '草稿'
            : report.status === 'under_review' ? '审核中'
            : report.status === 'returned' ? '已退回'
            : report.status === 'final' ? '已办结（有效）'
            : report.status === 'historical' ? '历史'
            : report.status,
          route: '/reports/ar',
        }
        break
      }
      default:
        // 未登记对象类型：如实以「其他环节」展示（对象行不可读——展示对象键，入口回首页）
        parts = { title: `${event.objectType} ${event.objectId}`, sourceNumber: null, unitName: null, dueOn: null, window: 'task', statusLabel: '待办', route: '/' }
        break
    }
    if (!parts) return null
    const { mark, daysLeft } = dueMarkOf(parts.dueOn, today, parts.window === 'task' ? windows.taskDays : windows.rectDays)
    return {
      eventId: event.id,
      kind,
      stage,
      stageLabel: STAGE_LABELS[stage],
      objectType: event.objectType,
      objectId: event.objectId,
      title: parts.title,
      sourceNumber: parts.sourceNumber,
      unitName: parts.unitName,
      dueOn: parts.dueOn,
      dueMark: mark,
      daysLeft,
      statusLabel: parts.statusLabel,
      route: parts.route,
      occurredAt: event.occurredAt,
    }
  }

  const rows: TodoRow[] = []
  for (const event of personal) {
    const row = toRow(event, 'personal')
    if (row) rows.push(row)
  }
  for (const event of unassigned) {
    // 角色待办：本人持快照任一节点权限码。快照取事件的 workflow_snapshot_json；唯一例外是 M1（里程碑 1，
    // 检查单）的检查单审批事件——它的快照写在版本行上（审批权限判定 approvePermissionOf 同源），事件本身
    // 不带，对 checklist 类型回退读事件所指修订的版本快照（取舍记工单 Comments）。其余无快照的事件不计（D7 口径）
    let snapshot = parseSnapshot(event.workflowSnapshotJson)
    if (!snapshot && event.objectType === 'checklist' && event.contentRevision !== null) {
      const [version] = db.select({ json: checklistVersion.workflowSnapshotJson }).from(checklistVersion)
        .where(and(eq(checklistVersion.checklistId, event.objectId), eq(checklistVersion.revisionNo, event.contentRevision)))
        .limit(1).all()
      snapshot = parseSnapshot(version?.json ?? null)
    }
    if (!snapshot) continue
    const held = snapshot.nodes.some((n) => n && typeof n.permission === 'string' && effective.permissions.includes(n.permission))
    if (!held) continue
    const row = toRow(event, 'role')
    if (row) rows.push(row)
  }
  // 排序：逾期在前、临期次之、其余按期限与发生时间（无期限排后）
  rows.sort((a, z) =>
    (a.dueMark === 'overdue' ? 0 : a.dueMark === 'due_soon' ? 1 : 2)
    - (z.dueMark === 'overdue' ? 0 : z.dueMark === 'due_soon' ? 1 : 2)
    || (a.dueOn ?? '9999-12-31').localeCompare(z.dueOn ?? '9999-12-31')
    || a.occurredAt.localeCompare(z.occurredAt)
    || a.eventId - z.eventId)

  const counts = {
    total: rows.length,
    overdue: rows.filter((r) => r.dueMark === 'overdue').length,
    dueSoon: rows.filter((r) => r.dueMark === 'due_soon').length,
    personal: rows.filter((r) => r.kind === 'personal').length,
    role: rows.filter((r) => r.kind === 'role').length,
  }
  const filtered = rows.filter((row) =>
    (filter.stage === undefined || row.stage === filter.stage)
    && (filter.due === undefined || row.dueMark === filter.due)
    && (filter.keyword === undefined
      || row.title.includes(filter.keyword)
      || (row.sourceNumber ?? '').includes(filter.keyword)
      || (row.unitName ?? '').includes(filter.keyword)))
  const start = (filter.page - 1) * filter.pageSize
  return {
    items: filtered.slice(start, start + filter.pageSize),
    total: filtered.length,
    page: filter.page,
    pageSize: filter.pageSize,
    counts,
  }
}

// ---------- 已办（PORTAL-08：本人办理动作；「当前归属业务的状态视图」由页面标识） ----------

/** 一条已办（本人办理的事件：时间、结果、来源） */
export interface DoneRow {
  eventId: number
  occurredAt: string
  stage: TodoStage
  stageLabel: string
  objectType: string
  objectId: number
  title: string
  sourceNumber: string | null
  unitName: string | null
  /** 办理动作（显示名） */
  actionLabel: string
  /** 事件终态：completed（已办结）/ cancelled（已取消） */
  resultLabel: '已办结' | '已取消'
  comment: string | null
}

/** 已办分页结果 */
export interface DoneListResult {
  items: DoneRow[]
  total: number
  page: number
  pageSize: number
}

/**
 * 已办清单（PORTAL-08）：本人办理动作（business_event.actor_id＝本人，按时间倒序）＋时间、结果、来源。
 * 系统事件（actor_id 空——预警推导等）天然不在其中；完整个人操作历史（含查询类留痕）在操作日志
 * （M1（里程碑 1，检查单）工单 05）——「当前归属业务的状态视图」的标识文案由页面展示。
 */
export function listDone(db: Dbx, userId: number, page: { page: number; pageSize: number }): DoneListResult {
  const events = db.select().from(businessEvent)
    .where(eq(businessEvent.actorId, userId))
    .orderBy(desc(businessEvent.occurredAt), desc(businessEvent.id))
    .all()
  const maps = nameMaps(db)
  const idsOf = (type: string) => events.filter((e) => e.objectType === type).map((e) => e.objectId)
  const executionById = new Map<number, typeof checklistExecution.$inferSelect>()
  for (const id of idsOf('checklist_execution')) {
    const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, id)).limit(1).all()
    if (row) executionById.set(row.id, row)
  }
  const submissionRows = idsOf('execution_submission').length
    ? db.select().from(executionSubmission).where(inArray(executionSubmission.id, idsOf('execution_submission'))).all()
    : []
  for (const s of submissionRows) {
    if (executionById.has(s.executionId)) continue
    const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, s.executionId)).limit(1).all()
    if (row) executionById.set(row.id, row)
  }
  const issueById = new Map<number, typeof issue.$inferSelect>()
  for (const id of idsOf('issue')) {
    const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
    if (row) issueById.set(row.id, row)
  }
  const confirmationRows = idsOf('problem_confirmation').length
    ? db.select().from(problemConfirmation).where(inArray(problemConfirmation.id, idsOf('problem_confirmation'))).all()
    : []
  const extensionRows = idsOf('extension_request').length
    ? db.select().from(extensionRequest).where(inArray(extensionRequest.id, idsOf('extension_request'))).all()
    : []
  for (const row of [...confirmationRows.map((c) => c.issueId), ...extensionRows.map((x) => x.issueId)]) {
    if (issueById.has(row)) continue
    const [found] = db.select().from(issue).where(eq(issue.id, row)).limit(1).all()
    if (found) issueById.set(found.id, found)
  }
  const reportById = new Map<number, typeof auditReport.$inferSelect>((idsOf('audit_report').length
    ? db.select().from(auditReport).where(inArray(auditReport.id, idsOf('audit_report'))).all()
    : []).map((r) => [r.id, r]))
  const batchById = new Map<number, typeof auditPlanBatch.$inferSelect>((idsOf('audit_plan_batch').length
    ? db.select().from(auditPlanBatch).where(inArray(auditPlanBatch.id, idsOf('audit_plan_batch'))).all()
    : []).map((r) => [r.id, r]))

  const rows: DoneRow[] = []
  for (const event of events) {
    const stage = stageOf(event.objectType, event.action)
    let title = `${event.objectType} ${event.objectId}`
    let sourceNumber: string | null = null
    let unitName: string | null = null
    switch (event.objectType) {
      case 'checklist': {
        const cl = maps.checklists.get(event.objectId)
        if (cl) { title = cl.name; sourceNumber = cl.code }
        break
      }
      case 'audit_plan_batch': {
        const batch = batchById.get(event.objectId)
        if (batch) { title = batch.name; sourceNumber = batch.code }
        break
      }
      case 'audit_plan_entry': {
        const entry = maps.entries.get(event.objectId)
        if (entry) { title = entry.name; sourceNumber = entry.code; unitName = maps.units.get(entry.auditedUnitId) ?? null }
        break
      }
      case 'plan_change': {
        const [change] = db.select().from(planChange).where(eq(planChange.id, event.objectId)).limit(1).all()
        const entry = change ? maps.entries.get(change.planEntryId) : undefined
        if (entry) { title = `${entry.name}（计划变更）`; sourceNumber = entry.code; unitName = maps.units.get(entry.auditedUnitId) ?? null }
        break
      }
      case 'checklist_execution': {
        const execution = executionById.get(event.objectId)
        const cl = execution ? maps.checklists.get(execution.checklistId) : undefined
        const task = execution ? maps.tasks.get(execution.taskId) : undefined
        const entry = task ? maps.entries.get(task.planEntryId) : undefined
        if (execution && cl) {
          title = `${cl.code} ${cl.name}`
          sourceNumber = cl.code
          unitName = entry ? maps.units.get(entry.auditedUnitId) ?? null : null
        }
        break
      }
      case 'execution_submission': {
        const submission = submissionRows.find((s) => s.id === event.objectId)
        const execution = submission ? executionById.get(submission.executionId) : undefined
        const cl = execution ? maps.checklists.get(execution.checklistId) : undefined
        const task = execution ? maps.tasks.get(execution.taskId) : undefined
        const entry = task ? maps.entries.get(task.planEntryId) : undefined
        if (execution && cl) {
          title = `${cl.code} ${cl.name}`
          sourceNumber = cl.code
          unitName = entry ? maps.units.get(entry.auditedUnitId) ?? null : null
        }
        break
      }
      case 'problem_confirmation': {
        const confirmation = confirmationRows.find((c) => c.id === event.objectId)
        const issueRow = confirmation ? issueById.get(confirmation.issueId) : undefined
        if (confirmation && issueRow) {
          title = `问题 ${issueRow.number} 现场确认单`
          sourceNumber = confirmation.number
          unitName = issueRow.departmentId !== null ? maps.units.get(issueRow.departmentId) ?? null : null
        }
        break
      }
      case 'issue': {
        const issueRow = issueById.get(event.objectId)
        if (issueRow) {
          title = `问题 ${issueRow.number}`
          sourceNumber = issueRow.number
          unitName = issueRow.departmentId !== null ? maps.units.get(issueRow.departmentId) ?? null : null
        }
        break
      }
      case 'extension_request': {
        const extension = extensionRows.find((x) => x.id === event.objectId)
        const issueRow = extension ? issueById.get(extension.issueId) : undefined
        if (extension && issueRow) {
          title = `问题 ${issueRow.number} 延期申请`
          sourceNumber = issueRow.number
          unitName = issueRow.departmentId !== null ? maps.units.get(issueRow.departmentId) ?? null : null
        }
        break
      }
      case 'audit_report': {
        const report = reportById.get(event.objectId)
        if (report) { title = report.name; sourceNumber = report.name }
        break
      }
      default:
        break
    }
    rows.push({
      eventId: event.id,
      occurredAt: event.occurredAt,
      stage,
      stageLabel: STAGE_LABELS[stage],
      objectType: event.objectType,
      objectId: event.objectId,
      title,
      sourceNumber,
      unitName,
      actionLabel: actionLabelOf(event.action),
      resultLabel: event.state === 'cancelled' ? '已取消' : '已办结',
      comment: event.comment,
    })
  }
  const start = (page.page - 1) * page.pageSize
  return { items: rows.slice(start, start + page.pageSize), total: rows.length, page: page.page, pageSize: page.pageSize }
}

// ---------- 消息通知（PORTAL-07：notification 行；已读只动 read_at——业务行不变） ----------

/** 通知对象类型 → 直达来源路由（四类；其余类型没有登记的页面路由，如实给 null 显示「—」） */
export function notificationRoute(objectType: string, objectId: number): string | null {
  if (objectType === 'audit_task') return '/plans/tracking'
  if (objectType === 'checklist_execution') return `/execution/assessment?id=${objectId}`
  if (objectType === 'issue') return '/issues'
  if (objectType === 'audit_report') return '/reports/ar'
  return null
}

/** 一条通知（铃铛弹层与通知中心共用行形） */
export interface NotificationRow {
  id: number
  category: string
  urgency: string
  title: string
  content: string
  objectType: string
  objectId: number
  createdAt: string
  readAt: string | null
  /** 直达来源路由（未登记对象类型为 null——如实显示「—」） */
  route: string | null
}

/** 通知分页结果（unread 是本人口箱的未读总数——弹层徽标与中心共用） */
export interface NotificationListResult {
  items: NotificationRow[]
  total: number
  page: number
  pageSize: number
  unread: number
}

/** 通知查询的原始筛选（接口层把查询串原样转来；服务层统一校验） */
export interface NotificationFilterInput {
  box?: unknown
  category?: unknown
  page?: unknown
  pageSize?: unknown
}

/** 校验通知筛选：box（unread（未读）/all（全部））、category（通知业务分类——分派/待办/临期/逾期等库内值）、分页 */
export function normalizeNotificationFilter(raw: NotificationFilterInput): { box: 'unread' | 'all'; category?: string; page: number; pageSize: number } {
  const box = raw.box === undefined || raw.box === null || raw.box === '' ? 'all' : raw.box
  if (box !== 'unread' && box !== 'all') reject(`通知档位不合法：${String(raw.box)}（只认 unread（未读）/ all（全部））`)
  const filter: { box: 'unread' | 'all'; category?: string; page: number; pageSize: number } = { box, ...normalizePage(raw) }
  if (raw.category !== undefined && raw.category !== null && raw.category !== '') {
    if (typeof raw.category !== 'string') reject(`通知分类必须是字符串，收到「${String(raw.category)}」`)
    filter.category = raw.category
  }
  return filter
}

const toNotificationRow = (r: typeof notification.$inferSelect): NotificationRow => ({
  id: r.id,
  category: r.category,
  urgency: r.urgency,
  title: r.title,
  content: r.content,
  objectType: r.objectType,
  objectId: r.objectId,
  createdAt: r.createdAt,
  readAt: r.readAt,
  route: notificationRoute(r.objectType, r.objectId),
})

/** 通知清单（PORTAL-07）：本人通知行按时间倒序，档位（未读/全部）与分类筛选、分页；只读 */
export function listNotifications(db: Dbx, userId: number, filter: { box: 'unread' | 'all'; category?: string; page: number; pageSize: number }): NotificationListResult {
  const rows = db.select().from(notification)
    .where(eq(notification.recipientId, userId))
    .orderBy(desc(notification.createdAt), desc(notification.id))
    .all()
  const unread = rows.filter((r) => r.readAt === null).length
  const filtered = rows.filter((r) =>
    (filter.box === 'all' || r.readAt === null)
    && (filter.category === undefined || r.category === filter.category))
  const start = (filter.page - 1) * filter.pageSize
  return {
    items: filtered.slice(start, start + filter.pageSize).map(toNotificationRow),
    total: filtered.length,
    page: filter.page,
    pageSize: filter.pageSize,
    unread,
  }
}

/** 未读数（铃铛徽标）：本人未读通知行数 */
export function unreadCount(db: Dbx, userId: number): number {
  return db.select({ id: notification.id }).from(notification)
    .where(and(eq(notification.recipientId, userId), isNull(notification.readAt))).all().length
}

/**
 * 逐条已读（PORTAL-07）：只写本人在读这行的 read_at（已读的再点不重写——保持首次已读时间）；
 * 通知不存在或不属于本人按 404（不区分两者——不探测他人通知）。业务行不动（断言在测试）。
 */
export function markRead(db: Dbx, userId: number, notificationId: unknown, now: string): NotificationRow {
  if (!Number.isInteger(notificationId) || (notificationId as number) <= 0)
    reject(`通知标识必须是正整数，收到「${String(notificationId)}」`)
  const [row] = db.select().from(notification)
    .where(and(eq(notification.id, notificationId as number), eq(notification.recipientId, userId)))
    .limit(1).all()
  if (!row) throw new PortalNotFound(`通知 ${String(notificationId)} 不存在或不属于本人`)
  if (row.readAt === null) {
    db.update(notification).set({ readAt: now })
      .where(and(eq(notification.id, row.id), isNull(notification.readAt))).run()
  }
  const [fresh] = db.select().from(notification).where(eq(notification.id, row.id)).limit(1).all()
  return toNotificationRow(fresh!)
}

/** 全部已读（PORTAL-07）：本人全部未读通知写 read_at（同一时刻）；返回本次置为已读的行数 */
export function markAllRead(db: Dbx, userId: number, now: string): number {
  const result = db.update(notification).set({ readAt: now })
    .where(and(eq(notification.recipientId, userId), isNull(notification.readAt))).run()
  return result.changes
}

// ---------- 近期安排与进度（PORTAL-06） ----------

/** 一条近期安排（本人相关、未来临期窗内的未提交实例） */
export interface UpcomingRow {
  executionId: number
  checklistCode: string
  checklistName: string
  taskCode: string | null
  taskName: string | null
  unitName: string | null
  ownerName: string | null
  scheduledDate: string
  /** 距计划执行日的天数（今天起算） */
  daysLeft: number
  statusLabel: string
  route: string
}

/** 一条条目完成率（M2（里程碑 2，计划与执行）推导直连——进度不因整改未关闭扣减，RULE-04） */
export interface UpcomingEntryProgress {
  entryId: number
  entryCode: string
  entryName: string
  numerator: number
  denominator: number
  rateLabel: string
}

/** 近期安排与进度一屏（PORTAL-06） */
export interface UpcomingView {
  generatedAt: string
  today: string
  /** 临期窗（taskDueRemindDays 最外档；配置缺失为 null——窗口失效时近期清单为空，如实） */
  windowDays: number | null
  rows: UpcomingRow[]
  /** 总体实施进度（M2（里程碑 2，计划与执行）completionRate 全量切片直连） */
  progress: { numerator: number; denominator: number; rateLabel: string }
  /** 本人参与任务的条目进度（按条目——同一推导函数的另一视图） */
  entryProgress: UpcomingEntryProgress[]
}

const rateLabelOf = (rate: number | null): string => (rate === null ? '—（无有效计划行）' : `${Math.round(rate * 100)}%`)

/**
 * 近期安排与进度（PORTAL-06）：本人相关近期任务（任务成员或实例负责人、scheduled_date 未来
 * taskDueRemindDays 最外档天内、未提交未撤回且范围在效）＋总体与本人条目的实施进度（复用 M2（里程碑 2，
 * 计划与执行）完成率推导——completionRate／completionRateByEntry 直连，不另写第二套口径；进度不因整改
 * 未关闭扣减——RULE-04：分子分母只看计划行与首次提交事实）。只读。
 */
export function listUpcoming(db: Dbx, userId: number, now: string): UpcomingView {
  const today = chinaDateOf(now)
  const windowDays = loadTodoWindows(db).taskDays
  const rows = db.select({
    execution: checklistExecution,
    checklistCode: checklist.code,
    checklistName: checklist.name,
    taskCode: auditTask.code,
    taskName: auditTask.name,
    unitId: auditPlanEntry.auditedUnitId,
    ownerName: appUser.displayName,
  }).from(checklistExecution)
    .innerJoin(checklist, eq(checklistExecution.checklistId, checklist.id))
    .innerJoin(auditTask, eq(checklistExecution.taskId, auditTask.id))
    .innerJoin(auditPlanEntry, eq(auditTask.planEntryId, auditPlanEntry.id))
    .innerJoin(appUser, eq(checklistExecution.ownerId, appUser.id))
    .where(and(
      isNull(checklistExecution.firstSubmittedAt),
      inArray(checklistExecution.status, ['not_started', 'filling', 'returned']),
      eq(checklistExecution.scopeStatus, 'active'),
    )).all()

  // 本人相关：实例负责人，或任务成员（含组长）；再按排期取未来窗内的行
  const myTaskIds = new Set(db.select({ taskId: taskMember.taskId }).from(taskMember)
    .where(eq(taskMember.userId, userId)).all().map((r) => r.taskId))
  const unitNames = new Map<number, string>(
    db.select({ id: organization.id, name: organization.name }).from(organization).all().map((r) => [r.id, r.name]),
  )

  const upcoming: UpcomingRow[] = []
  for (const row of rows) {
    if (row.execution.ownerId !== userId && !myTaskIds.has(row.execution.taskId)) continue
    const scheduled = row.execution.scheduledDate
    if (!scheduled || windowDays === null) continue // 无排期或窗口失效：不在「近期安排」（待实施队列仍可见）
    const daysLeft = daysBetween(scheduled, today)
    if (daysLeft < 0 || daysLeft > windowDays) continue // 只取未来窗内（已过排期的在待办/队列里提示）
    upcoming.push({
      executionId: row.execution.id,
      checklistCode: row.checklistCode,
      checklistName: row.checklistName,
      taskCode: row.taskCode,
      taskName: row.taskName,
      unitName: unitNames.get(row.unitId) ?? null,
      ownerName: row.ownerName,
      scheduledDate: scheduled,
      daysLeft,
      statusLabel: executionStatusLabel(row.execution.status),
      route: `/execution/assessment?id=${row.execution.id}`,
    })
  }
  upcoming.sort((a, z) => a.scheduledDate.localeCompare(z.scheduledDate) || a.executionId - z.executionId)

  // 进度：M2（里程碑 2，计划与执行）推导直连（总体全量切片＋本人参与条目的行——两视图同一函数）。
  // 本人参与条目＝任务成员（含组长）的任务条目 ∪ 本人任负责人的实例所属任务条目
  const overall = completionRate(db, {}, now)
  const myEntries = new Set(
    db.select({ entryId: auditTask.planEntryId }).from(auditTask)
      .where(inArray(auditTask.id, [...myTaskIds])).all().map((r) => r.entryId),
  )
  const ownedEntryRows = db.select({ planEntryId: auditTask.planEntryId })
    .from(checklistExecution)
    .innerJoin(auditTask, eq(checklistExecution.taskId, auditTask.id))
    .where(eq(checklistExecution.ownerId, userId)).all()
  for (const t of ownedEntryRows) myEntries.add(t.planEntryId)

  return {
    generatedAt: now,
    today,
    windowDays,
    rows: upcoming,
    progress: { numerator: overall.numerator, denominator: overall.denominator, rateLabel: rateLabelOf(overall.rate) },
    entryProgress: completionRateByEntry(db, {}, now)
      .filter((e) => myEntries.has(e.entryId))
      .map((e) => ({ entryId: e.entryId, entryCode: e.entryCode, entryName: e.entryName, numerator: e.numerator, denominator: e.denominator, rateLabel: rateLabelOf(e.rate) })),
  }
}

// ---------- 工作台汇总（卡片计数——待办/通知/近期一次取齐） ----------

/** 工作台汇总（页头卡片：待办数、逾期、临期、未读通知、近期安排数） */
export interface WorkbenchSummary {
  todos: { total: number; overdue: number; dueSoon: number; personal: number; role: number }
  unreadNotifications: number
  upcomingCount: number
}

/** 汇总（待办清单的 counts 与铃铛未读数、近期清单行数的同一份口径） */
export function workbenchSummary(db: Dbx, userId: number, now: string): WorkbenchSummary {
  const todos = listTodos(db, userId, now, normalizeTodoFilter({}))
  return {
    todos: todos.counts,
    unreadNotifications: unreadCount(db, userId),
    upcomingCount: listUpcoming(db, userId, now).rows.length,
  }
}
