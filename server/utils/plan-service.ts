// 计划服务（M2（里程碑 2，计划与执行）工单 01 年度计划编制＋工单 02 审批与发布＋工单 03 计划变更·调减）：
// 批次（按年建立、草稿）、条目（年度条目挂批次、专项条目独立立项）、预挂（在用且有生效版本的检查单、
// 已发布模板）、覆盖预演（推导在 plan-derivation.ts，本文件只做流程与校验）；
// 工单 02：整批提交审批、通过或退回、发布（事务内冻结整批快照与各条目发布范围快照、original_selection_json 定格）、
// 专项条目独立提交与批准、编制中引用更新提示与一键更新；
// 工单 03：调减（change_type=reduce）受控申请——对已激活条目的一张或多张 plan_checklist 发起（全选即整条调减），
// 保存原因与前后快照，走 plan_workflow 审批，通过即在同一事务应用（行转 reduced、未填写实例 scope_status 转
// reduced 退出实施队列、条目全部调减时转 reduced、写 appliedAt）；已填写实例服务层先拒（ck_execution_reduce_guard
// 兜底）；变更历史追溯（演示增补，模块①得分点）：条目详情的「变更记录」聚合该条目与所属任务全部变更业务事件
// 的时间线（调减、排期与组长变更、成员与负责人调整、下发与撤回，执行层调整不走审批但留痕可翻——D7）。
// 口径（规格「年度计划编制」「审批与发布」两节，待用户裁定 D1—D3、D12、D13、D17 已裁定同意，权威记录 .scratch/plan-m2/ruling.md）：
// - 批次状态链 draft → under_review → published，退回 returned 后整批重提；审批通过**不改批次状态**
//   （保持 under_review，「审批已通过」以审批业务事件判定——状态枚举里没有「已批准」值）；
//   已发布批次不可编辑、不可删除、不出新修订（D2，纠错走工单 03 调减或新条目）；
// - 审批流程由配置 plan_workflow 驱动（D1，单节点、审批权限 plan.approve，适用批次、专项、变更三类），
//   提交时把配置标识、修订号、节点写进批次（或专项条目）的流程快照，审批时以快照为准；
//   审批幂等不走状态列：提交先记 pending 待办事件（assignedTo 指向审批人），审批办结置 completed，
//   办结后无待办、第二次审批被拒（机制照 M1（里程碑 1，检查单）工单 09 的自制检查单审批）；
// - 状态流转一律「按旧状态条件更新」（更新行数为 0 就拒绝——批次与条目表没有并发修订号列，靠这个防重复提交、
//   重复发布）；
// - 条目字段：说明（PLAN-02）与目的、对象（PLAN-19）并入 background 自由文本（条目表没有独立列——
//   规格「字段撑不住」清单第 7 条，演示归并）；FA（全面审计）联动为适用七专业、SA（系统审计）限单专业（PLAN-03）；
// - 预挂行插入时把 original_selection_json 写为当时的选择（该列非空且无默认）；发布时定格为发布时选择
//   （预挂期初值被覆盖，此后不被自动更新覆盖）；同一条目同一检查单只挂一次（唯一索引兜底，服务层先给可读原因）；
//   模板行标注「预挂模板不等于可直接下发，下发前须转为有效检查单」（ITEM-19，页面展示）；
// - 引用更新提示（ITEM-16 后半句）：草稿批次里引用的检查单存在比预挂时更新的生效版本时提示并可一键更新；
//   已发布批次与专项不提示、不更新（发布快照保护）；refreshReferences 只对草稿批次生效；
// - 每次（批次与条目的）创建、保存、删除及提交、审批、发布、专项批准都记业务事件
//   （对象类型 audit_plan_batch / audit_plan_entry——规格「数据约定」的白名单）；
//   审批事实（人、时间、意见）没有列，记业务事件（「字段撑不住」清单第 1 条）。
// 报错映射走共用函数 domainResult：被拒绝 400（PlanRejected）、找不到 404（PlanNotFound），原因放响应体 message。
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appSetting, appUser, auditPlanBatch, auditPlanEntry, auditTask, businessEvent, checklist,
  checklistExecution, checklistTemplate, checklistVersion, organization, planChange, planChecklist, role, userRole,
} from '../db/schema'
import { APPLICABLE_DISCIPLINES, DISCIPLINE_CODES } from './disciplines'
import { todayInChina } from '#shared/utils/china-date'
import { activeRoleBindingConditions } from './role-binding'
import { insertWithCodeRetry, nextBatchCode, nextEntryCode } from './numbering-service'
import type { ChecklistActor } from './custom-checklist-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class PlanRejected extends Error {}
/** 目标对象不存在（接口层转 404） */
export class PlanNotFound extends Error {}

/** 操作人（接口层把当前用户转来；业务事件快照里记账号与姓名；形状与 ChecklistActor 同一） */
export type PlanActor = ChecklistActor

/** 审计类型五枚举（PLAN-03；库约束 ck_plan_entry_audit_type 同款词表） */
export const AUDIT_TYPES = ['FA', 'SA', 'SP', 'AO', 'AI'] as const
export type AuditType = (typeof AUDIT_TYPES)[number]

/** 审计类型与中文名（界面与快照显示用） */
export const AUDIT_TYPE_NAMES: Record<AuditType, string> = {
  FA: '全面审计（FA）', SA: '系统审计（SA）', SP: '专项审计（SP）', AO: '航站外委审计（AO）', AI: '驻站机构审计（AI）',
}

/** 名称上限：批次与条目名称必填且不超过 100 字（与检查单、模板同一口径） */
const NAME_MAX = 100
/** 背景（说明／目的／对象并入）上限：自由文本，2000 字 */
const BACKGROUND_MAX = 2000

/** 批次的可编辑状态：草稿、退回（退回要能改了再整批重提——工单 02 提交允许从退回状态提交） */
const EDITABLE_BATCH_STATUSES = ['draft', 'returned'] as const

// ---------- 内部工具 ----------

/** 抛「被拒绝」——返回类型 never 让类型检查在调用点收窄 */
function reject(message: string): never {
  throw new PlanRejected(message)
}

/** 校验名称：必填（去首尾空白后非空）且不超过 100 字；返回去首尾空白后的名称 */
function validatedName(raw: unknown, label = '名称'): string {
  if (typeof raw !== 'string' || !raw.trim()) reject(`${label}必填`)
  const name = raw.trim()
  if (name.length > NAME_MAX) reject(`${label}不能超过 ${NAME_MAX} 字（当前 ${name.length} 字）`)
  return name
}

/** 计划月份的形状：'YYYY-MM'；不合法给可读原因 */
function validatedMonth(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw))
    reject(`${label}必须是「年-月」格式的月份（如 2027-03），收到「${String(raw)}」`)
  return raw as string
}

/** 记一条业务事件（对象类型 audit_plan_batch / audit_plan_entry / plan_change——工单 03 起加变更单；
 *  快照与意见随行带出；state pending 的提交事件给待办留落点，assignedTo 指向审批人） */
function recordPlanEvent(db: Dbx, event: {
  objectType: 'audit_plan_batch' | 'audit_plan_entry' | 'plan_change'
  objectId: number
  action: string
  actor: PlanActor
  now: string
  snapshot?: unknown
  state?: 'pending' | 'completed'
  comment?: string | null
  assignedTo?: number | null
  workflowSettingId?: number | null
  workflowSnapshotJson?: string | null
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
    comment: event.comment ?? null,
    assignedTo: event.assignedTo ?? null,
    workflowSettingId: event.workflowSettingId ?? null,
    workflowSnapshotJson: event.workflowSnapshotJson ?? null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

/** 批次与条目的业务事件清单（按发生顺序；动作、操作人、时间、意见、待办状态） */
export interface PlanEventRow {
  id: number
  objectType: 'audit_plan_batch' | 'audit_plan_entry' | 'plan_change'
  objectId: number
  action: string
  actorName: string
  occurredAt: string
  comment: string | null
  state: 'pending' | 'completed' | 'cancelled'
  assignedTo: number | null
  workflowSnapshot: unknown | null
  snapshot: unknown | null
}

function planEvents(db: Dbx, objectType: 'audit_plan_batch' | 'audit_plan_entry' | 'plan_change', objectId: number): PlanEventRow[] {
  const events = db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId)))
    .orderBy(asc(businessEvent.id)).all()
  return events.map((event) => {
    let actorName = ''
    try {
      actorName = (JSON.parse(event.actorSnapshotJson) as { displayName?: string }).displayName ?? ''
    } catch {
      actorName = ''
    }
    const workflow = event.workflowSnapshotJson && event.workflowSnapshotJson !== '{}'
      ? safeParse(event.workflowSnapshotJson)
      : null
    return {
      id: event.id,
      objectType,
      objectId: event.objectId,
      action: event.action,
      actorName,
      occurredAt: event.occurredAt,
      comment: event.comment,
      state: event.state as PlanEventRow['state'],
      assignedTo: event.assignedTo,
      workflowSnapshot: workflow,
      snapshot: event.contentSnapshotJson ? safeParse(event.contentSnapshotJson) : null,
    }
  })
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}

/** 加载一个批次；不存在抛「找不到」 */
function loadBatchOrThrow(db: Dbx, batchId: number): typeof auditPlanBatch.$inferSelect {
  if (!Number.isInteger(batchId) || batchId <= 0) reject('批次标识必须是正整数')
  const row = db.select().from(auditPlanBatch).where(eq(auditPlanBatch.id, batchId)).limit(1).all()[0]
  if (!row) throw new PlanNotFound(`计划批次 ${batchId} 不存在`)
  return row
}

/** 加载一个条目；不存在抛「找不到」 */
function loadEntryOrThrow(db: Dbx, entryId: number): typeof auditPlanEntry.$inferSelect {
  if (!Number.isInteger(entryId) || entryId <= 0) reject('条目标识必须是正整数')
  const row = db.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, entryId)).limit(1).all()[0]
  if (!row) throw new PlanNotFound(`计划条目 ${entryId} 不存在`)
  return row
}

const batchStatusLabel = (status: string) =>
  ({ draft: '草稿', under_review: '审批中', returned: '已退回', published: '已发布' })[status] ?? status
const entryStatusLabel = (status: string) =>
  ({ draft: '草稿', under_review: '审批中', returned: '已退回', active: '生效', reduced: '已调减' })[status] ?? status

// ---------- 条目输入的共用校验 ----------

/** 条目的写入形状（创建与更新共用；来源类型与所属批次不在其中——那些由创建入口决定、更新不改） */
export interface EntryFieldsInput {
  name?: unknown
  auditedUnitId?: unknown
  auditType?: unknown
  disciplineCodes?: unknown
  plannedMonthFrom?: unknown
  plannedMonthUntil?: unknown
  proposedLeaderId?: unknown
  background?: unknown
}

/** 条目校验后的规范化字段 */
export interface NormalizedEntryFields {
  name: string
  auditedUnitId: number
  auditType: AuditType
  disciplineCodes: string[]
  plannedMonthFrom: string
  plannedMonthUntil: string
  proposedLeaderId: number | null
  background: string | null
}

/**
 * 校验并规范化条目字段（工单 01 验收第 2 条，每条规则一个被拒用例）：
 * - 名称必填 ≤100 字；背景（说明／目的／对象并入）≤2000 字；
 * - 被审计单位须为在用组织（active）；审计类型限五枚举；
 * - 专业清单非空且全部是适用专业（CAB（客舱）对本航司不适用，不在适用七专业里）；
 *   FA（全面审计）联动为适用七专业（输入是什么都归一为七专业）；SA（系统审计）限单专业；
 * - 月份区间「上不早于下」（planned_month_from ≤ planned_month_until，字符串比较即时间比较）；
 * - 拟派组长可空，给了须为在用账号。
 */
export function normalizeEntryFields(db: Dbx, input: EntryFieldsInput): NormalizedEntryFields {
  const name = validatedName(input.name, '条目名称')
  // 被审计单位：须为在用组织
  const unitId = input.auditedUnitId
  if (!Number.isInteger(unitId) || (unitId as number) <= 0) reject('被审计单位必填（组织的标识）')
  const unit = db.select({ id: organization.id, code: organization.code, name: organization.name, status: organization.status })
    .from(organization).where(eq(organization.id, unitId as number)).limit(1).all()[0]
  if (!unit) throw new PlanNotFound(`被审计单位 ${String(unitId)} 不存在`)
  if (unit.status !== 'active') reject(`被审计单位 ${unit.name} 不在用（当前状态「${unit.status}」），不能编入计划`)
  // 审计类型：五枚举
  const auditType = input.auditType
  if (typeof auditType !== 'string' || !(AUDIT_TYPES as readonly string[]).includes(auditType))
    reject(`审计类型不合法：${String(auditType)}（只认 ${AUDIT_TYPES.join(' / ')}——FA（全面审计）、SA（系统审计）、SP（专项审计）、AO（航站外委审计）、AI（驻站机构审计））`)
  // 专业清单：非空、适用专业；FA（全面审计）联动七专业、SA（系统审计）限单专业
  const rawDisciplines = input.disciplineCodes
  if (!Array.isArray(rawDisciplines) || rawDisciplines.length === 0) reject('专业范围至少选一个专业')
  const cleaned: string[] = []
  for (const code of rawDisciplines) {
    if (typeof code !== 'string' || !DISCIPLINE_CODES.includes(code as (typeof DISCIPLINE_CODES)[number]))
      reject(`专业码不合法：${String(code)}（只认 ${DISCIPLINE_CODES.join(' / ')}）`)
    if (code === 'CAB') reject('客舱（CAB）对本航司不适用（专业字典标记不适用），不能编入计划专业范围')
    if (!cleaned.includes(code)) cleaned.push(code)
  }
  let disciplineCodes: string[]
  if (auditType === 'FA') {
    disciplineCodes = [...APPLICABLE_DISCIPLINES] // 全面审计联动为适用七专业（PLAN-03）
  } else if (auditType === 'SA') {
    if (cleaned.length !== 1) reject(`系统审计（SA）限单专业（收到 ${cleaned.length} 个），请只选一个专业`)
    disciplineCodes = cleaned
  } else {
    disciplineCodes = cleaned
  }
  // 月份区间：上不早于下
  const plannedMonthFrom = validatedMonth(input.plannedMonthFrom, '计划开始月份')
  const plannedMonthUntil = validatedMonth(input.plannedMonthUntil, '计划结束月份')
  if (plannedMonthUntil < plannedMonthFrom)
    reject(`计划月份区间不合法：结束月（${plannedMonthUntil}）早于开始月（${plannedMonthFrom}）`)
  // 拟派组长：可空；给了须为在用账号
  let proposedLeaderId: number | null = null
  if (input.proposedLeaderId !== null && input.proposedLeaderId !== undefined && input.proposedLeaderId !== '') {
    const leaderId = input.proposedLeaderId
    if (!Number.isInteger(leaderId) || (leaderId as number) <= 0) reject('拟派组长必须是用户标识（或留空）')
    const leader = db.select({ id: appUser.id, displayName: appUser.displayName, status: appUser.status })
      .from(appUser).where(eq(appUser.id, leaderId as number)).limit(1).all()[0]
    if (!leader) throw new PlanNotFound(`拟派组长（用户 ${String(leaderId)}）不存在`)
    if (leader.status !== 'active') reject(`拟派组长 ${leader.displayName} 不在用（当前状态「${leader.status}」），不能编入计划`)
    proposedLeaderId = leader.id
  }
  // 背景：可空自由文本（说明／目的／对象并入）
  let background: string | null = null
  if (input.background !== null && input.background !== undefined && input.background !== '') {
    if (typeof input.background !== 'string') reject('背景（说明／目的／对象）必须是文字')
    if (input.background.length > BACKGROUND_MAX)
      reject(`背景（说明／目的／对象）不能超过 ${BACKGROUND_MAX} 字（当前 ${input.background.length} 字）`)
    background = input.background
  }
  return { name, auditedUnitId: unit.id, auditType: auditType as AuditType, disciplineCodes, plannedMonthFrom, plannedMonthUntil, proposedLeaderId, background }
}

// ---------- 流程配置与审批人 ----------

/** 流程快照（workflow_snapshot_json 的形状，照 M1（里程碑 1，检查单）工单 09）：配置标识、修订号、节点 */
export interface PlanWorkflowSnapshot {
  settingId: number
  revisionNo: number
  nodes: { code: string; name: string; permission: string }[]
}

/** 读当前生效的计划审批流程配置 plan_workflow：没有生效配置或不是单节点时给出可读原因（工单 02 提交的门槛） */
function loadActivePlanWorkflow(db: Dbx): { snapshot: PlanWorkflowSnapshot; reason?: undefined } | { snapshot?: undefined; reason: string } {
  const [setting] = db.select({ id: appSetting.id, revisionNo: appSetting.revisionNo, valueJson: appSetting.valueJson })
    .from(appSetting)
    .where(and(eq(appSetting.code, 'plan_workflow'), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!setting) return { reason: '还没有生效的计划审批流程配置（plan_workflow）：请重跑种子装入流程配置后再提交审批' }
  let nodes: PlanWorkflowSnapshot['nodes'] = []
  try {
    const value = JSON.parse(setting.valueJson) as { nodes?: PlanWorkflowSnapshot['nodes'] }
    nodes = Array.isArray(value.nodes) ? value.nodes : []
  } catch {
    return { reason: `计划审批流程配置（plan_workflow 修订 ${setting.revisionNo}）的取值不是合法的 JSON（JavaScript 对象表示法），无法提交` }
  }
  if (nodes.length !== 1 || !nodes[0]?.code || !nodes[0]?.permission)
    return { reason: `计划审批流程配置（plan_workflow 修订 ${setting.revisionNo}）不是单节点（本切片只支持提交 → 审批的单节点流程，D1），无法提交` }
  return { snapshot: { settingId: setting.id, revisionNo: setting.revisionNo, nodes } }
}

/** 审批要求的权限码：以对象上的流程快照为准（首节点）；快照为空退回读当前生效配置；都取不到兜底 plan.approve */
export function planApprovePermissionOf(db: Dbx, snapshotJson: string | null): string {
  if (snapshotJson && snapshotJson !== '{}') {
    try {
      const snapshot = JSON.parse(snapshotJson) as PlanWorkflowSnapshot
      const permission = snapshot.nodes?.[0]?.permission
      if (permission) return permission
    } catch { /* 快照坏了走回退 */ }
  }
  const loaded = loadActivePlanWorkflow(db)
  if (!loaded.reason && loaded.snapshot?.nodes[0]?.permission) return loaded.snapshot.nodes[0]!.permission
  return 'plan.approve'
}

/**
 * 当前持有指定权限码的在用用户清单（提交时把待办的 assignedTo 指向审批人）：
 * 按角色权限集合（permissions_json）包含该码、绑定在用且当天有效、角色在用判定；
 * 权限码不在系统登记表里的绑定行忽略。演示规模（一库几个绑定），直接全查后过滤。
 */
export function usersWithPermission(db: Dbx, permission: string, now: string): number[] {
  const rows = db.select({ userId: userRole.userId, permissionsJson: role.permissionsJson })
    .from(userRole)
    .innerJoin(role, eq(userRole.roleId, role.id))
    .where(and(...activeRoleBindingConditions(todayInChina(new Date(now))))).all()
  const ids: number[] = []
  for (const row of rows) {
    let permissions: string[] = []
    try {
      permissions = JSON.parse(row.permissionsJson) as string[]
    } catch { /* 坏集合当作无权限 */ }
    if (permissions.includes(permission) && !ids.includes(row.userId)) ids.push(row.userId)
  }
  return ids
}

// ---------- 批次：创建、列表、详情、删除（工单 01） ----------

export interface CreateBatchInput {
  planYear?: unknown
  name?: unknown
}

/** 创建结果：批次标识、编号与状态 */
export interface CreatedBatch {
  batchId: number
  code: string
  planYear: number
  status: 'draft'
}

/**
 * 创建年度计划批次（工单 01 验收第 1 条）：编号 PB（计划批次）-<年>-<三位序号> 系统生成不可改、
 * 同年递增不重复（唯一索引兜底，撞上重算一次）；年份必填（2000—2100 的整数）；名称必填 ≤100 字；
 * 状态草稿。记一条 created 业务事件（对象类型 audit_plan_batch）。
 */
export function createBatch(db: Dbx, actor: PlanActor, input: CreateBatchInput, now: string): CreatedBatch {
  const planYear = input.planYear
  if (!Number.isInteger(planYear) || (planYear as number) < 2000 || (planYear as number) > 2100)
    reject(`计划年度必填且必须是 2000—2100 之间的整数年份，收到「${String(planYear)}」`)
  const year = planYear as number
  const name = validatedName(input.name, '批次名称')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const code = insertWithCodeRetry(
      (c) => d.insert(auditPlanBatch).values({
        code: c, planYear: year, name, status: 'draft', createdBy: actor.id, createdAt: now,
      }).run(),
      () => nextBatchCode(d, year),
    )
    const [created] = d.select({ id: auditPlanBatch.id }).from(auditPlanBatch)
      .where(eq(auditPlanBatch.code, code)).limit(1).all()
    if (!created) throw new PlanNotFound(`计划批次 ${code} 写入后读不到`)
    recordPlanEvent(d, {
      objectType: 'audit_plan_batch', objectId: created.id, action: 'created', actor, now,
      snapshot: { planYear: year, name },
    })
    return { batchId: created.id, code, planYear: year, status: 'draft' as const }
  })
}

/** 批次列表的一行 */
export interface BatchListRow {
  id: number
  code: string
  planYear: number
  name: string
  status: string
  statusLabel: string
  entryCount: number
  /** 是否已有「审批通过」的审批业务事件（发布按钮的页面依据；服务端仍会以审批事件判定） */
  approved: boolean
  createdByName: string | null
  createdAt: string
  publishedAt: string | null
}

/** 批次列表的筛选：年度、状态、关键词（编号或名称包含） */
export interface BatchListFilter {
  planYear?: number
  status?: string
  q?: string
}

/** 批次列表：内存筛选排序（演示规模），按年度降序、编号升序 */
export function listBatches(db: Dbx, filter: BatchListFilter = {}): { total: number; items: BatchListRow[] } {
  const rows = db.select().from(auditPlanBatch).all()
  const entryCounts = db.select({ batchId: auditPlanEntry.batchId })
    .from(auditPlanEntry).all()
    .reduce((acc, r) => { if (r.batchId !== null) acc.set(r.batchId, (acc.get(r.batchId) ?? 0) + 1); return acc }, new Map<number, number>())
  const creatorNames = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]),
  )
  const approvedIds = new Set(
    db.select({ objectId: businessEvent.objectId }).from(businessEvent)
      .where(and(
        eq(businessEvent.objectType, 'audit_plan_batch'),
        eq(businessEvent.action, 'approved'),
        eq(businessEvent.state, 'completed'),
      )).all().map((e) => e.objectId),
  )
  const needle = filter.q?.trim().toLowerCase() ?? ''
  const items = rows
    .filter((row) => (filter.planYear === undefined || row.planYear === filter.planYear)
      && (!filter.status || row.status === filter.status)
      && (!needle || `${row.code} ${row.name}`.toLowerCase().includes(needle)))
    .map((row) => ({
      id: row.id, code: row.code, planYear: row.planYear, name: row.name, status: row.status,
      statusLabel: batchStatusLabel(row.status),
      entryCount: entryCounts.get(row.id) ?? 0,
      approved: approvedIds.has(row.id),
      createdByName: creatorNames.get(row.createdBy) ?? null,
      createdAt: row.createdAt, publishedAt: row.publishedAt,
    }))
    .sort((a, z) => z.planYear - a.planYear || a.code.localeCompare(z.code, undefined, { numeric: true }))
  return { total: items.length, items }
}

/** 预挂行的展示形状（批次详情与页面共用） */
export interface PlanChecklistView {
  id: number
  /** 来源：checklist（检查单引用）/ template（已发布模板） */
  kind: 'checklist' | 'template'
  checklistId: number | null
  checklistCode: string | null
  checklistName: string | null
  checklistStatus: string | null
  checklistVersionId: number | null
  checklistVersionRevisionNo: number | null
  checklistVersionStatus: string | null
  templateId: number | null
  templateCode: string | null
  templateRevisionNo: number | null
  templateName: string | null
  /** 预挂时写下的当时选择（发布时被定格覆盖） */
  originalSelection: unknown
  status: string
  createdAt: string
}

/** 条目的展示形状（批次详情与专项清单共用） */
export interface PlanEntryView {
  id: number
  code: string
  name: string
  sourceType: string
  batchId: number | null
  auditedUnitId: number
  unitCode: string
  unitName: string
  auditType: string
  auditTypeLabel: string
  disciplineCodes: string[]
  plannedMonthFrom: string
  plannedMonthUntil: string
  proposedLeaderId: number | null
  proposedLeaderName: string | null
  background: string | null
  status: string
  statusLabel: string
  approvedAt: string | null
  publishedScope: unknown | null
  createdAt: string
  planChecklists: PlanChecklistView[]
}

/** 批次详情：批次行＋条目（带预挂行）＋批次事件＋流程快照与发布快照 */
export interface PlanBatchDetail {
  id: number
  code: string
  planYear: number
  name: string
  status: string
  statusLabel: string
  revisionNo: number
  workflowSnapshot: unknown
  publishedSnapshot: unknown | null
  createdAt: string
  publishedAt: string | null
  createdByName: string | null
  entries: PlanEntryView[]
  events: PlanEventRow[]
}

/** 预挂行的展示视图（来源、版本、状态与范围随行带出——工单 01 验收第 4 条） */
function planChecklistViews(db: Dbx, entryId: number): PlanChecklistView[] {
  const rows = db.select().from(planChecklist)
    .where(eq(planChecklist.planEntryId, entryId)).orderBy(asc(planChecklist.id)).all()
  const checklistIds = rows.map((r) => r.checklistId).filter((id): id is number => id !== null)
  const versionIds = rows.map((r) => r.checklistVersionId).filter((id): id is number => id !== null)
  const templateIds = rows.map((r) => r.templateId).filter((id): id is number => id !== null)
  const checklists = checklistIds.length
    ? db.select().from(checklist).where(inArray(checklist.id, checklistIds)).all()
    : []
  const versions = versionIds.length
    ? db.select().from(checklistVersion).where(inArray(checklistVersion.id, versionIds)).all()
    : []
  const templates = templateIds.length
    ? db.select().from(checklistTemplate).where(inArray(checklistTemplate.id, templateIds)).all()
    : []
  const checklistById = new Map(checklists.map((c) => [c.id, c]))
  const versionById = new Map(versions.map((v) => [v.id, v]))
  const templateById = new Map(templates.map((t) => [t.id, t]))
  return rows.map((row) => {
    const cl = row.checklistId !== null ? checklistById.get(row.checklistId) : undefined
    const ver = row.checklistVersionId !== null ? versionById.get(row.checklistVersionId) : undefined
    const tpl = row.templateId !== null ? templateById.get(row.templateId) : undefined
    return {
      id: row.id,
      kind: row.checklistId !== null ? 'checklist' as const : 'template' as const,
      checklistId: row.checklistId,
      checklistCode: cl?.code ?? null,
      checklistName: cl?.name ?? null,
      checklistStatus: cl?.status ?? null,
      checklistVersionId: row.checklistVersionId,
      checklistVersionRevisionNo: ver?.revisionNo ?? null,
      checklistVersionStatus: ver?.status ?? null,
      templateId: row.templateId,
      templateCode: tpl?.code ?? null,
      templateRevisionNo: tpl?.revisionNo ?? null,
      templateName: tpl?.name ?? null,
      originalSelection: safeParse(row.originalSelectionJson),
      status: row.status,
      createdAt: row.createdAt,
    }
  })
}

/** 条目的展示视图 */
function entryView(db: Dbx, row: typeof auditPlanEntry.$inferSelect): PlanEntryView {
  const unit = db.select({ code: organization.code, name: organization.name })
    .from(organization).where(eq(organization.id, row.auditedUnitId)).limit(1).all()[0]
  const leader = row.proposedLeaderId !== null
    ? db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, row.proposedLeaderId)).limit(1).all()[0]
    : undefined
  return {
    id: row.id, code: row.code, name: row.name, sourceType: row.sourceType, batchId: row.batchId,
    auditedUnitId: row.auditedUnitId, unitCode: unit?.code ?? '', unitName: unit?.name ?? '',
    auditType: row.auditType, auditTypeLabel: AUDIT_TYPE_NAMES[row.auditType as AuditType] ?? row.auditType,
    disciplineCodes: safeParse(row.disciplineCodesJson) as string[] ?? [],
    plannedMonthFrom: row.plannedMonthFrom, plannedMonthUntil: row.plannedMonthUntil,
    proposedLeaderId: row.proposedLeaderId,
    proposedLeaderName: leader?.displayName ?? null,
    background: row.background,
    status: row.status, statusLabel: entryStatusLabel(row.status),
    approvedAt: row.approvedAt,
    publishedScope: row.publishedScopeJson ? safeParse(row.publishedScopeJson) : null,
    createdAt: row.createdAt,
    planChecklists: planChecklistViews(db, row.id),
  }
}

/** 取一个批次的详情（条目带预挂行、事件带流程快照）；不存在抛「找不到」 */
export function getBatchDetail(db: Dbx, batchId: number): PlanBatchDetail {
  const row = loadBatchOrThrow(db, batchId)
  const creator = db.select({ displayName: appUser.displayName }).from(appUser)
    .where(eq(appUser.id, row.createdBy)).limit(1).all()[0]
  const entries = db.select().from(auditPlanEntry)
    .where(eq(auditPlanEntry.batchId, batchId)).orderBy(asc(auditPlanEntry.id)).all()
    .map((entry) => entryView(db, entry))
  return {
    id: row.id, code: row.code, planYear: row.planYear, name: row.name,
    status: row.status, statusLabel: batchStatusLabel(row.status),
    revisionNo: row.revisionNo,
    workflowSnapshot: row.workflowSnapshotJson && row.workflowSnapshotJson !== '{}' ? safeParse(row.workflowSnapshotJson) : null,
    publishedSnapshot: row.publishedSnapshotJson ? safeParse(row.publishedSnapshotJson) : null,
    createdAt: row.createdAt, publishedAt: row.publishedAt,
    createdByName: creator?.displayName ?? null,
    entries, events: planEvents(db, 'audit_plan_batch', batchId),
  }
}

/**
 * 删除未发布批次（工单 01 验收第 6 条）：只有草稿批次可整批删除（连同条目与预挂行）；
 * 已提交审批（含审批中、退回）或已发布的不可删。单事务；删除事件随对象一并移除，不留孤儿事件
 * （口径与自制检查单删除同一）。记一条删除事件后再清（本事务内一并移除）。
 */
export function deleteBatch(db: Dbx, actor: PlanActor, batchId: number, now: string): { deleted: true } {
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadBatchOrThrow(d, batchId)
    if (row.status !== 'draft')
      reject(`批次 ${row.code} 当前是「${batchStatusLabel(row.status)}」，不可删除（只有草稿批次可整批删除；已提交审批或已发布的不可删）`)
    const entries = d.select({ id: auditPlanEntry.id }).from(auditPlanEntry)
      .where(eq(auditPlanEntry.batchId, batchId)).all()
    const entryIds = entries.map((e) => e.id)
    recordPlanEvent(d, { objectType: 'audit_plan_batch', objectId: batchId, action: 'deleted', actor, now })
    for (const entryId of entryIds) {
      recordPlanEvent(d, { objectType: 'audit_plan_entry', objectId: entryId, action: 'deleted', actor, now })
    }
    if (entryIds.length) {
      d.delete(planChecklist).where(inArray(planChecklist.planEntryId, entryIds)).run()
      d.delete(businessEvent).where(and(
        eq(businessEvent.objectType, 'audit_plan_entry'), inArray(businessEvent.objectId, entryIds),
      )).run()
      d.delete(auditPlanEntry).where(inArray(auditPlanEntry.id, entryIds)).run()
    }
    d.delete(businessEvent).where(and(
      eq(businessEvent.objectType, 'audit_plan_batch'), eq(businessEvent.objectId, batchId),
    )).run()
    d.delete(auditPlanBatch).where(eq(auditPlanBatch.id, batchId)).run()
    return { deleted: true as const }
  })
}

// ---------- 条目：创建/更新、复制、删除、预挂（工单 01） ----------

/** 条目创建/更新的入参（upsertEntry）：entryId 给了走更新，没给按 sourceType 走创建 */
export interface UpsertEntryInput extends EntryFieldsInput {
  /** 更新的条目标识（给了则忽略 batchId / sourceType） */
  entryId?: number | null
  /** 创建：来源类型 annual（年度条目，挂批次）/ special（专项条目，不挂批次） */
  sourceType?: unknown
  /** 创建年度条目时的所属批次 */
  batchId?: number | null
  /** 创建时一并预挂（整组替换语义；省略则不预挂） */
  planChecklists?: unknown
}

/** 条目写入结果：条目标识、编号与状态 */
export interface SavedEntry {
  entryId: number
  code: string
  status: string
  planChecklistCount: number
}

/** 预挂行的入参形状（来源二选一：检查单引用 / 已发布模板） */
export interface PlanChecklistInput {
  /** 预挂检查单（在用且有生效版本——落点 selectable=true 的集合）；服务层自己钉当前生效版本 */
  checklistId?: unknown
  /** 预挂模板（已发布修订——落点 published=true 的集合） */
  templateId?: unknown
}

/** 校验一份预挂清单并返回规范化行（checklist 行钉当前生效版本；template 行须已发布修订；同检查单只挂一次） */
function normalizePlanChecklists(db: Dbx, raw: unknown): {
  checklistRows: { checklistId: number; checklistVersionId: number; originalSelection: Record<string, unknown> }[]
  templateRows: { templateId: number; originalSelection: Record<string, unknown> }[]
} {
  if (!Array.isArray(raw)) reject('预挂清单必须是数组')
  const checklistRows: { checklistId: number; checklistVersionId: number; originalSelection: Record<string, unknown> }[] = []
  const templateRows: { templateId: number; originalSelection: Record<string, unknown> }[] = []
  const seenChecklists = new Set<number>()
  const seenTemplates = new Set<number>()
  for (const [index, entry] of raw.entries()) {
    const row = entry as Partial<PlanChecklistInput> | null
    if (!row || typeof row !== 'object') reject(`预挂清单第 ${index + 1} 项不是合法的对象`)
    const hasChecklist = row.checklistId !== undefined && row.checklistId !== null
    const hasTemplate = row.templateId !== undefined && row.templateId !== null
    if (hasChecklist === hasTemplate)
      reject(`预挂清单第 ${index + 1} 项的来源不明确：checklistId（检查单引用）与 templateId（模板预挂）必须二选一`)
    if (hasChecklist) {
      const checklistId = row.checklistId
      if (!Number.isInteger(checklistId) || (checklistId as number) <= 0)
        reject(`预挂清单第 ${index + 1} 项的检查单标识必须是正整数`)
      const id = checklistId as number
      const cl = db.select().from(checklist).where(eq(checklist.id, id)).limit(1).all()[0]
      if (!cl) throw new PlanNotFound(`预挂的检查单 ${String(id)} 不存在`)
      if (cl.status !== 'active') reject(`检查单 ${cl.code} 已${cl.status === 'inactive' ? '停用' : '归档'}，不能预挂（预挂来源限「在用且有生效版本」的检查单）`)
      const effective = db.select().from(checklistVersion)
        .where(and(eq(checklistVersion.checklistId, id), eq(checklistVersion.status, 'effective'))).limit(1).all()[0]
      if (!effective) reject(`检查单 ${cl.code} 没有生效版本，不能预挂（预挂来源限「在用且有生效版本」的检查单）`)
      if (seenChecklists.has(id)) reject(`同一条目里同一检查单只挂一次：检查单 ${cl.code} 重复`)
      seenChecklists.add(id)
      checklistRows.push({
        checklistId: id,
        checklistVersionId: effective.id,
        // 预挂行插入时把 original_selection_json 写为当时的选择（该列非空且无默认；发布时由 publishPlanBatch 定格）
        originalSelection: {
          kind: 'checklist', checklistId: id, checklistCode: cl.code, checklistName: cl.name,
          checklistVersionId: effective.id, checklistVersionRevisionNo: effective.revisionNo,
        },
      })
      continue
    }
    const templateId = row.templateId
    if (!Number.isInteger(templateId) || (templateId as number) <= 0)
      reject(`预挂清单第 ${index + 1} 项的模板修订标识必须是正整数`)
    const id = templateId as number
    const tpl = db.select().from(checklistTemplate).where(eq(checklistTemplate.id, id)).limit(1).all()[0]
    if (!tpl) throw new PlanNotFound(`预挂的模板修订 ${String(id)} 不存在`)
    if (tpl.status !== 'published') reject(`模板 ${tpl.code} 第 ${tpl.revisionNo} 修订不是已发布修订（当前「${tpl.status}」），不能预挂（预挂来源限已发布模板）`)
    if (seenTemplates.has(id)) reject(`同一条目里同一模板只挂一次：模板 ${tpl.code} 重复`)
    seenTemplates.add(id)
    templateRows.push({
      templateId: id,
      originalSelection: {
        kind: 'template', templateId: id, templateCode: tpl.code, templateRevisionNo: tpl.revisionNo, templateName: tpl.name,
      },
    })
  }
  return { checklistRows, templateRows }
}

/** 整组替换条目的预挂行（事务内删旧插新；original_selection_json 写当时的选择） */
function writePlanChecklists(
  db: Dbx, entryId: number, normalized: ReturnType<typeof normalizePlanChecklists>, now: string,
): number {
  db.delete(planChecklist).where(eq(planChecklist.planEntryId, entryId)).run()
  let count = 0
  for (const row of normalized.checklistRows) {
    db.insert(planChecklist).values({
      planEntryId: entryId, checklistId: row.checklistId, checklistVersionId: row.checklistVersionId,
      templateId: null, originalSelectionJson: JSON.stringify(row.originalSelection),
      status: 'active', createdAt: now,
    }).run()
    count += 1
  }
  for (const row of normalized.templateRows) {
    db.insert(planChecklist).values({
      planEntryId: entryId, checklistId: null, checklistVersionId: null,
      templateId: row.templateId, originalSelectionJson: JSON.stringify(row.originalSelection),
      status: 'active', createdAt: now,
    }).run()
    count += 1
  }
  return count
}

/**
 * 创建或更新条目（工单 01 验收第 2、3 条）：年度条目挂批次（批次须在草稿或退回状态）、专项条目不挂批次
 * （source_type 互斥由库约束兜底，服务层先给可读原因）；编号 PE（计划条目）-<年>-<四位序号>——
 * 年度条目取批次计划年度、专项条目取计划开始月的年，同年递增（撞唯一索引重算一次）；
 * 更新只有草稿条目可改（所属批次可编辑）；创建与更新都记业务事件（对象类型 audit_plan_entry）。
 * 创建时可在同一事务里一并预挂（planChecklists）；更新带 planChecklists 时整组替换预挂行。
 */
export function upsertEntry(db: Dbx, actor: PlanActor, input: UpsertEntryInput, now: string): SavedEntry {
  // 更新分支：条目已存在，字段整组校验替换
  if (input.entryId !== undefined && input.entryId !== null) {
    const entryId = input.entryId
    if (!Number.isInteger(entryId) || (entryId as number) <= 0) reject('条目标识必须是正整数')
    const fields = normalizeEntryFields(db, input)
    return db.transaction((tx) => {
      const d = asDb(tx)
      const entry = loadEntryOrThrow(d, entryId as number)
      // 草稿与退回的条目可编辑（专项退回后改了重提；年度条目随批次退回整批重提，条目本身停在草稿）
      if (entry.status !== 'draft' && entry.status !== 'returned')
        reject(`条目 ${entry.code} 当前是「${entryStatusLabel(entry.status)}」，不可编辑（只有草稿或退回的条目可改；已发布对象的纠错走调减）`)
      if (entry.sourceType === 'annual' && entry.batchId !== null) {
        const batch = loadBatchOrThrow(d, entry.batchId)
        if (!(EDITABLE_BATCH_STATUSES as readonly string[]).includes(batch.status))
          reject(`所属批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，条目不可编辑`)
      }
      const planChecklists = input.planChecklists === undefined
        ? null
        : normalizePlanChecklists(d, input.planChecklists)
      d.update(auditPlanEntry).set({
        name: fields.name, auditedUnitId: fields.auditedUnitId, auditType: fields.auditType,
        disciplineCodesJson: JSON.stringify(fields.disciplineCodes),
        plannedMonthFrom: fields.plannedMonthFrom, plannedMonthUntil: fields.plannedMonthUntil,
        proposedLeaderId: fields.proposedLeaderId, background: fields.background,
      }).where(eq(auditPlanEntry.id, entry.id)).run()
      let count = -1 // -1＝本次没带预挂清单（不动预挂行）
      if (planChecklists) count = writePlanChecklists(d, entry.id, planChecklists, now)
      recordPlanEvent(d, {
        objectType: 'audit_plan_entry', objectId: entry.id, action: 'saved', actor, now,
        snapshot: { fields: { ...fields }, planChecklistCount: count < 0 ? undefined : count },
      })
      const rows = d.select({ id: planChecklist.id }).from(planChecklist)
        .where(eq(planChecklist.planEntryId, entry.id)).all()
      return { entryId: entry.id, code: entry.code, status: 'draft', planChecklistCount: rows.length }
    })
  }

  // 创建分支：年度条目挂批次 / 专项条目独立立项
  const sourceType = input.sourceType
  if (sourceType !== 'annual' && sourceType !== 'special')
    reject(`来源类型只认 annual（年度条目）/ special（专项条目），收到「${String(sourceType)}」`)
  const fields = normalizeEntryFields(db, input)
  return db.transaction((tx) => {
    const d = asDb(tx)
    let batchId: number | null = null
    let codeYear: number
    if (sourceType === 'annual') {
      const rawBatchId = input.batchId
      if (!Number.isInteger(rawBatchId) || (rawBatchId as number) <= 0)
        reject('年度条目必须挂批次（batchId 必填）')
      const batch = loadBatchOrThrow(d, rawBatchId as number)
      if (!(EDITABLE_BATCH_STATUSES as readonly string[]).includes(batch.status))
        reject(`批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，不能再编入条目（已提交审批或已发布的批次不可编辑）`)
      batchId = batch.id
      codeYear = batch.planYear
    } else {
      if (input.batchId !== undefined && input.batchId !== null)
        reject('专项条目独立立项、不挂批次（batchId 必须为空）')
      // 专项条目的编号年取计划开始月的年（跨年专项按自身起月归年——演示口径，记录在工单 Comments）
      codeYear = Number(fields.plannedMonthFrom.slice(0, 4))
    }
    const code = insertWithCodeRetry(
      (c) => d.insert(auditPlanEntry).values({
        batchId, sourceType, code: c, name: fields.name, auditedUnitId: fields.auditedUnitId,
        auditType: fields.auditType, disciplineCodesJson: JSON.stringify(fields.disciplineCodes),
        plannedMonthFrom: fields.plannedMonthFrom, plannedMonthUntil: fields.plannedMonthUntil,
        proposedLeaderId: fields.proposedLeaderId, background: fields.background,
        status: 'draft', createdBy: actor.id, createdAt: now,
      }).run(),
      () => nextEntryCode(d, codeYear),
    )
    const [created] = d.select({ id: auditPlanEntry.id }).from(auditPlanEntry)
      .where(eq(auditPlanEntry.code, code)).limit(1).all()
    if (!created) throw new PlanNotFound(`计划条目 ${code} 写入后读不到`)
    let count = 0
    if (input.planChecklists !== undefined) {
      count = writePlanChecklists(d, created.id, normalizePlanChecklists(d, input.planChecklists), now)
    }
    recordPlanEvent(d, {
      objectType: 'audit_plan_entry', objectId: created.id, action: 'created', actor, now,
      snapshot: {
        sourceType, batchId, fields: { ...fields }, planChecklistCount: count,
      },
    })
    return { entryId: created.id, code, status: 'draft', planChecklistCount: count }
  })
}

/**
 * 整组替换条目的预挂行（工单 01 做法 4 的 setPlanChecklists，预挂抽屉的保存落点）：事务内删旧插新，
 * 检查单行钉当前生效版本、模板行须已发布修订、同一条目同一检查单只挂一次（服务层先给可读原因）；
 * original_selection_json 写为当时的选择（发布时由 publishPlanBatch 定格）。只有草稿条目可改且所属批次可编辑；
 * 记一条 saved 业务事件（快照写行数）。
 */
export function setPlanChecklists(db: Dbx, actor: PlanActor, entryId: number, raw: unknown, now: string): { entryId: number; planChecklistCount: number } {
  if (!Number.isInteger(entryId) || entryId <= 0) reject('条目标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const entry = loadEntryOrThrow(d, entryId)
    // 预挂随条目编辑同口径：草稿与退回的条目可改（专项退回后可调整预挂再重提）
    if (entry.status !== 'draft' && entry.status !== 'returned')
      reject(`条目 ${entry.code} 当前是「${entryStatusLabel(entry.status)}」，不可改预挂（只有草稿或退回的条目可改）`)
    if (entry.sourceType === 'annual' && entry.batchId !== null) {
      const batch = loadBatchOrThrow(d, entry.batchId)
      if (!(EDITABLE_BATCH_STATUSES as readonly string[]).includes(batch.status))
        reject(`所属批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，预挂不可改`)
    }
    const normalized = normalizePlanChecklists(d, raw)
    const count = writePlanChecklists(d, entry.id, normalized, now)
    recordPlanEvent(d, {
      objectType: 'audit_plan_entry', objectId: entry.id, action: 'saved', actor, now,
      snapshot: { planChecklistsReplaced: true, planChecklistCount: count },
    })
    return { entryId: entry.id, planChecklistCount: count }
  })
}

/**
 * 复制条目（工单 01 验收第 6 条）：预挂照搬（检查单行带当时的版本钉版与原选择、模板行原样）、新编号
 * （PE（计划条目）-年-四位序号，年按来源条目的归属年）；只有草稿条目可复制且所属批次可编辑。
 * 记一条 created 业务事件（快照写来源条目）。
 */
export function copyEntry(db: Dbx, actor: PlanActor, entryId: number, now: string): SavedEntry {
  if (!Number.isInteger(entryId) || entryId <= 0) reject('条目标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const entry = loadEntryOrThrow(d, entryId)
    if (entry.status !== 'draft')
      reject(`条目 ${entry.code} 当前是「${entryStatusLabel(entry.status)}」，不可复制（只有草稿条目可复制）`)
    let codeYear: number
    if (entry.sourceType === 'annual' && entry.batchId !== null) {
      const batch = loadBatchOrThrow(d, entry.batchId)
      if (!(EDITABLE_BATCH_STATUSES as readonly string[]).includes(batch.status))
        reject(`所属批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，条目不可复制`)
      codeYear = batch.planYear
    } else {
      codeYear = Number(entry.plannedMonthFrom.slice(0, 4))
    }
    const rows = d.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId))
      .orderBy(asc(planChecklist.id)).all()
    // 复制名＝原名加「（复制）」后缀；原名已到 100 字上限时截断再接后缀（名称上限与新建同一口径）
    const copiedName = entry.name.length + 4 > NAME_MAX
      ? `${entry.name.slice(0, NAME_MAX - 4)}（复制）`
      : `${entry.name}（复制）`
    const code = insertWithCodeRetry(
      (c) => d.insert(auditPlanEntry).values({
        batchId: entry.batchId, sourceType: entry.sourceType, code: c,
        name: copiedName, auditedUnitId: entry.auditedUnitId, auditType: entry.auditType,
        disciplineCodesJson: entry.disciplineCodesJson,
        plannedMonthFrom: entry.plannedMonthFrom, plannedMonthUntil: entry.plannedMonthUntil,
        proposedLeaderId: entry.proposedLeaderId, background: entry.background,
        status: 'draft', createdBy: actor.id, createdAt: now,
      }).run(),
      () => nextEntryCode(d, codeYear),
    )
    const [created] = d.select({ id: auditPlanEntry.id }).from(auditPlanEntry)
      .where(eq(auditPlanEntry.code, code)).limit(1).all()
    if (!created) throw new PlanNotFound(`计划条目 ${code} 写入后读不到`)
    // 预挂照搬：行指向原样带走，原选择（original_selection_json）随行复制
    for (const row of rows) {
      d.insert(planChecklist).values({
        planEntryId: created.id, templateId: row.templateId, checklistId: row.checklistId,
        checklistVersionId: row.checklistVersionId, originalSelectionJson: row.originalSelectionJson,
        status: 'active', createdAt: now,
      }).run()
    }
    recordPlanEvent(d, {
      objectType: 'audit_plan_entry', objectId: created.id, action: 'created', actor, now,
      snapshot: { copiedFromEntryId: entry.id, copiedFromCode: entry.code, planChecklistCount: rows.length },
    })
    return { entryId: created.id, code, status: 'draft', planChecklistCount: rows.length }
  })
}

/**
 * 删除草稿条目（工单 01 验收第 6 条）：连同预挂行一起删；年度条目要求所属批次在草稿或退回状态、
 * 条目本身是草稿；专项条目须是草稿。单事务；删除事件随对象一并移除，不留孤儿事件。
 */
export function deleteEntry(db: Dbx, actor: PlanActor, entryId: number, now: string): { deleted: true } {
  if (!Number.isInteger(entryId) || entryId <= 0) reject('条目标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const entry = loadEntryOrThrow(d, entryId)
    if (entry.status !== 'draft')
      reject(`条目 ${entry.code} 当前是「${entryStatusLabel(entry.status)}」，不可删除（只有草稿条目可删）`)
    if (entry.sourceType === 'annual' && entry.batchId !== null) {
      const batch = loadBatchOrThrow(d, entry.batchId)
      if (!(EDITABLE_BATCH_STATUSES as readonly string[]).includes(batch.status))
        reject(`所属批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，条目不可删除`)
    }
    recordPlanEvent(d, { objectType: 'audit_plan_entry', objectId: entryId, action: 'deleted', actor, now })
    d.delete(planChecklist).where(eq(planChecklist.planEntryId, entryId)).run()
    d.delete(businessEvent).where(and(
      eq(businessEvent.objectType, 'audit_plan_entry'), eq(businessEvent.objectId, entryId),
    )).run()
    d.delete(auditPlanEntry).where(eq(auditPlanEntry.id, entryId)).run()
    return { deleted: true as const }
  })
}

// ---------- 专项条目：清单（工单 01） ----------

/** 专项条目列表的筛选：状态、关键词 */
export interface SpecialListFilter {
  status?: string
  q?: string
}

/** 专项条目列表：内存筛选排序（演示规模），按编号升序 */
export function listSpecialEntries(db: Dbx, filter: SpecialListFilter = {}): { total: number; items: PlanEntryView[] } {
  const rows = db.select().from(auditPlanEntry)
    .where(eq(auditPlanEntry.sourceType, 'special')).all()
  const needle = filter.q?.trim().toLowerCase() ?? ''
  const items = rows
    .filter((row) => (!filter.status || row.status === filter.status)
      && (!needle || `${row.code} ${row.name}`.toLowerCase().includes(needle)))
    .map((row) => entryView(db, row))
    .sort((a, z) => a.code.localeCompare(z.code, undefined, { numeric: true }))
  return { total: items.length, items }
}

// ---------- 提交审批（工单 02） ----------

/** 提交前校验条目与预挂行：条目至少一条、每条至少一张预挂行（工单 02 验收第 1 条）；违反给可读原因（逐条列出） */
function assertEntriesSubmittable(db: Dbx, batchId: number, label: string): number {
  const entries = db.select().from(auditPlanEntry).where(eq(auditPlanEntry.batchId, batchId)).all()
  if (entries.length === 0) reject(`${label}还没有条目：条目数至少一条才能提交审批`)
  const planRows = db.select({ planEntryId: planChecklist.planEntryId }).from(planChecklist).all()
    .reduce((acc, r) => acc.set(r.planEntryId, (acc.get(r.planEntryId) ?? 0) + 1), new Map<number, number>())
  const emptyEntries = entries.filter((e) => (planRows.get(e.id) ?? 0) === 0)
  if (emptyEntries.length)
    reject(`以下条目没有预挂检查单（每条至少一张预挂行）：${emptyEntries.map((e) => e.code).join('、')}`)
  return entries.length
}

/**
 * 整批提交审批（工单 02 验收第 1 条）：仅草稿或退回批次可提交；条目数至少一条、每条至少一张预挂行；
 * 提交时读取当前生效的 plan_workflow，把配置标识、修订号、节点写进批次的流程快照；
 * 库里没有生效配置或配置不是单节点时拒绝提交并说明原因。
 * 状态流转按旧状态条件更新（重复提交被挡）；提交事件先记 pending 待办（assignedTo 指向审批人——
 * 当前持有快照首节点权限码的在用用户里的第一个；一个都没有时 assignedTo 留空，待办仍可查）。
 */
export function submitBatch(db: Dbx, actor: PlanActor, batchId: number, now: string): {
  batchId: number; status: 'under_review'; workflow: PlanWorkflowSnapshot; entryCount: number
} {
  const batch = loadBatchOrThrow(db, batchId)
  if (batch.status !== 'draft' && batch.status !== 'returned')
    reject(`批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，只有草稿或已退回的批次可以提交审批`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const workflow = loadActivePlanWorkflow(d)
    if (workflow.reason) reject(workflow.reason)
    const entryCount = assertEntriesSubmittable(d, batch.id, `批次 ${batch.code}`)
    // 按旧状态条件更新（防重复提交）；流程快照只在这一步写
    const updated = d.update(auditPlanBatch).set({
      status: 'under_review', workflowSnapshotJson: JSON.stringify(workflow.snapshot!),
    }).where(and(eq(auditPlanBatch.id, batch.id), inArray(auditPlanBatch.status, ['draft', 'returned']))).run()
    if (updated.changes === 0) reject(`批次状态已变化（当前是「${batchStatusLabel(loadBatchOrThrow(d, batch.id).status)}」），请刷新后重试`)
    // 提交事件先记为待办（state pending），审批办结时置为完成；审批人＝当前持有快照首节点权限码的在用用户
    const approverIds = usersWithPermission(d, workflow.snapshot!.nodes[0]!.permission, now)
    recordPlanEvent(d, {
      objectType: 'audit_plan_batch', objectId: batch.id, action: 'submitted', actor, now,
      state: 'pending', assignedTo: approverIds[0] ?? null,
      workflowSettingId: workflow.snapshot!.settingId,
      workflowSnapshotJson: JSON.stringify(workflow.snapshot!),
      snapshot: { entryCount },
    })
    return { batchId: batch.id, status: 'under_review' as const, workflow: workflow.snapshot!, entryCount }
  })
}

/** 审批决定：通过或退回（意见必填） */
export interface PlanReviewDecision {
  decision: 'approve' | 'return'
  comment?: string | null
}

/** 审批结果：对象标识与状态（通过后批次保持 under_review——以审批事件判定「审批已通过」） */
export interface ReviewedPlan {
  objectType: 'audit_plan_batch' | 'audit_plan_entry'
  objectId: number
  status: 'under_review' | 'returned' | 'active'
}

/** 加载一条 pending 的提交待办事件；没有（可能已审批办结）给可读原因——审批幂等由待办办结拦住 */
function pendingSubmitEventOrThrow(db: Dbx, objectType: 'audit_plan_batch' | 'audit_plan_entry' | 'plan_change', objectId: number): number {
  const [pending] = db.select({ id: businessEvent.id }).from(businessEvent)
    .where(and(
      eq(businessEvent.objectType, objectType),
      eq(businessEvent.objectId, objectId),
      eq(businessEvent.action, 'submitted'),
      eq(businessEvent.state, 'pending'),
    )).limit(1).all()
  if (!pending)
    reject('没有待办结的提交待办（可能已经审批过）：审批以提交待办的办结为准，同一审批只办结一次')
  return pending!.id
}

/**
 * 整批审批（工单 02 验收第 2 条）：通过 → 批次状态**保持 under_review**，「审批已通过」以审批业务事件判定；
 * 退回 → 意见必填、批次转 returned 可整批重提。重复提交被状态条件挡住；重复审批由提交待办的办结拦住
 * （pending → completed，办结后无待办、第二次审批被拒），不产生第二条事件。
 * 审批事实（人、时间、意见）没有列，记业务事件（快照写决定，意见在 comment 列）。
 */
export function reviewBatch(db: Dbx, actor: PlanActor, batchId: number, decision: PlanReviewDecision, now: string): ReviewedPlan {
  if (decision.decision !== 'approve' && decision.decision !== 'return')
    reject(`审批决定只认 approve（通过）/ return（退回），收到「${String(decision.decision)}」`)
  if (decision.decision === 'return' && (!decision.comment || !decision.comment.trim()))
    reject('退回必须填写意见')
  const comment = decision.comment?.trim() || null
  const batch = loadBatchOrThrow(db, batchId)
  if (batch.status !== 'under_review')
    reject(`批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，只有审批中的批次可以审批`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    if (decision.decision === 'return') {
      const updated = d.update(auditPlanBatch).set({ status: 'returned' })
        .where(and(eq(auditPlanBatch.id, batch.id), eq(auditPlanBatch.status, 'under_review'))).run()
      if (updated.changes === 0) reject('批次状态已变化，请刷新后重试')
    }
    // 通过不改状态（保持 under_review）；两种决定都要办结提交待办
    const pendingId = pendingSubmitEventOrThrow(d, 'audit_plan_batch', batch.id)
    d.update(businessEvent).set({ state: 'completed' }).where(eq(businessEvent.id, pendingId)).run()
    recordPlanEvent(d, {
      objectType: 'audit_plan_batch', objectId: batch.id,
      action: decision.decision === 'approve' ? 'approved' : 'returned',
      actor, now, snapshot: { decision: decision.decision }, comment,
    })
    return {
      objectType: 'audit_plan_batch' as const, objectId: batch.id,
      status: decision.decision === 'approve' ? 'under_review' as const : 'returned' as const,
    }
  })
}

// ---------- 发布（工单 02） ----------

/** 发布前拼一条预挂行的快照形状（批次快照与条目发布范围快照同粒度共用） */
interface ChecklistSnapshotRow {
  planChecklistId: number
  kind: 'checklist' | 'template'
  checklistId: number | null
  checklistCode: string | null
  checklistName: string | null
  checklistVersionId: number | null
  checklistVersionRevisionNo: number | null
  templateId: number | null
  templateCode: string | null
  templateRevisionNo: number | null
  templateName: string | null
  /** 发布时定格的选择（预挂期初值被覆盖） */
  originalSelection: Record<string, unknown>
}

/** 发布时的「当时选择」：按行当前指向重推（检查单行＝行上的版本、模板行＝行上的修订），覆盖预挂期初值 */
function selectionAtPublish(db: Dbx, row: typeof planChecklist.$inferSelect): Record<string, unknown> {
  if (row.checklistId !== null && row.checklistVersionId !== null) {
    const cl = db.select({ code: checklist.code, name: checklist.name }).from(checklist)
      .where(eq(checklist.id, row.checklistId)).limit(1).all()[0]
    const ver = db.select({ revisionNo: checklistVersion.revisionNo }).from(checklistVersion)
      .where(eq(checklistVersion.id, row.checklistVersionId)).limit(1).all()[0]
    return {
      kind: 'checklist', checklistId: row.checklistId, checklistCode: cl?.code ?? null, checklistName: cl?.name ?? null,
      checklistVersionId: row.checklistVersionId, checklistVersionRevisionNo: ver?.revisionNo ?? null,
      publishedAtSelected: true,
    }
  }
  const tpl = row.templateId !== null
    ? db.select({ code: checklistTemplate.code, revisionNo: checklistTemplate.revisionNo, name: checklistTemplate.name })
      .from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]
    : undefined
  return {
    kind: 'template', templateId: row.templateId, templateCode: tpl?.code ?? null,
    templateRevisionNo: tpl?.revisionNo ?? null, templateName: tpl?.name ?? null,
    publishedAtSelected: true,
  }
}

/**
 * 整批发布（工单 02 验收第 3 条）：需 plan.write（接口层判）；仅「审批已通过（以审批事件判定）且未发布」可发布——
 * 批次在 under_review 且存在 completed 的 approved 业务事件。一个事务内：
 * 批次写 publishedAt 与 publishedSnapshotJson（整批条目与预挂汇总）、各年度条目写 publishedScopeJson（同粒度）
 * 与状态 active（draft → active 条件更新）、各 plan_checklist.originalSelectionJson 定格为发布时选择
 * （预挂期初值被覆盖，此后不被自动更新覆盖）；中途出错全部回滚。发布事件记一条（快照写整批快照）。
 */
export function publishPlanBatch(db: Dbx, actor: PlanActor, batchId: number, now: string): {
  batchId: number; code: string; status: 'published'; publishedAt: string; entryCount: number
} {
  const batch = loadBatchOrThrow(db, batchId)
  if (batch.status === 'published') reject(`批次 ${batch.code} 已发布，不能再次发布（已发布批次不出新修订，D2）`)
  if (batch.status !== 'under_review')
    reject(`批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，只有审批中的批次可以发布（发布须先审批通过）`)
  const [approved] = db.select({ id: businessEvent.id }).from(businessEvent)
    .where(and(
      eq(businessEvent.objectType, 'audit_plan_batch'),
      eq(businessEvent.objectId, batch.id),
      eq(businessEvent.action, 'approved'),
      eq(businessEvent.state, 'completed'),
    )).limit(1).all()
  if (!approved)
    reject(`批次 ${batch.code} 还没有审批通过的事实，不能发布（「审批已通过」以审批业务事件判定）`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const entries = d.select().from(auditPlanEntry)
      .where(eq(auditPlanEntry.batchId, batch.id)).orderBy(asc(auditPlanEntry.id)).all()
    if (!entries.length) reject(`批次 ${batch.code} 没有条目，不能发布`)
    const entrySnapshots: Record<string, unknown>[] = []
    for (const entry of entries) {
      const rows = d.select().from(planChecklist).where(eq(planChecklist.planEntryId, entry.id))
        .orderBy(asc(planChecklist.id)).all()
      if (!rows.length) reject(`条目 ${entry.code} 没有预挂检查单（每条至少一张预挂行），不能发布`)
      const unit = d.select({ code: organization.code, name: organization.name }).from(organization)
        .where(eq(organization.id, entry.auditedUnitId)).limit(1).all()[0]
      const leader = entry.proposedLeaderId !== null
        ? d.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, entry.proposedLeaderId)).limit(1).all()[0]
        : undefined
      const checklistRows: ChecklistSnapshotRow[] = rows.map((row) => ({
        planChecklistId: row.id,
        kind: row.checklistId !== null ? 'checklist' as const : 'template' as const,
        checklistId: row.checklistId,
        checklistCode: row.checklistId !== null
          ? d.select({ code: checklist.code }).from(checklist).where(eq(checklist.id, row.checklistId)).limit(1).all()[0]?.code ?? null
          : null,
        checklistName: row.checklistId !== null
          ? d.select({ name: checklist.name }).from(checklist).where(eq(checklist.id, row.checklistId)).limit(1).all()[0]?.name ?? null
          : null,
        checklistVersionId: row.checklistVersionId,
        checklistVersionRevisionNo: row.checklistVersionId !== null
          ? d.select({ revisionNo: checklistVersion.revisionNo }).from(checklistVersion)
            .where(eq(checklistVersion.id, row.checklistVersionId)).limit(1).all()[0]?.revisionNo ?? null
          : null,
        templateId: row.templateId,
        templateCode: row.templateId !== null
          ? d.select({ code: checklistTemplate.code }).from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]?.code ?? null
          : null,
        templateRevisionNo: row.templateId !== null
          ? d.select({ revisionNo: checklistTemplate.revisionNo }).from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]?.revisionNo ?? null
          : null,
        templateName: row.templateId !== null
          ? d.select({ name: checklistTemplate.name }).from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]?.name ?? null
          : null,
        originalSelection: selectionAtPublish(d, row),
      }))
      const entrySnapshot = {
        entryId: entry.id, code: entry.code, name: entry.name, sourceType: entry.sourceType,
        auditedUnitId: entry.auditedUnitId, unitCode: unit?.code ?? null, unitName: unit?.name ?? null,
        auditType: entry.auditType,
        disciplineCodes: safeParse(entry.disciplineCodesJson) as string[] ?? [],
        plannedMonthFrom: entry.plannedMonthFrom, plannedMonthUntil: entry.plannedMonthUntil,
        proposedLeaderId: entry.proposedLeaderId, proposedLeaderName: leader?.displayName ?? null,
        background: entry.background,
        publishedAt: now,
        planChecklists: checklistRows,
      }
      // 条目发布范围快照（同粒度）＋状态 active（draft → active 条件更新；年度条目不单独记审批时间——「字段撑不住」清单第 1 条）
      const scopeUpdated = d.update(auditPlanEntry).set({
        publishedScopeJson: JSON.stringify(entrySnapshot), status: 'active',
      }).where(and(eq(auditPlanEntry.id, entry.id), eq(auditPlanEntry.status, 'draft'))).run()
      if (scopeUpdated.changes === 0)
        reject(`条目 ${entry.code} 状态已变化（当前是「${entryStatusLabel(loadEntryOrThrow(d, entry.id).status)}」），不能发布`)
      // original_selection_json 定格为发布时选择（预挂期初值被覆盖，此后不被自动更新覆盖）
      for (const row of rows) {
        d.update(planChecklist)
          .set({ originalSelectionJson: JSON.stringify(selectionAtPublish(d, row)) })
          .where(eq(planChecklist.id, row.id)).run()
      }
      entrySnapshots.push(entrySnapshot)
    }
    const publishedSnapshot = { publishedAt: now, batchCode: batch.code, planYear: batch.planYear, entries: entrySnapshots }
    const published = d.update(auditPlanBatch).set({
      status: 'published', publishedAt: now, publishedSnapshotJson: JSON.stringify(publishedSnapshot),
    }).where(and(eq(auditPlanBatch.id, batch.id), eq(auditPlanBatch.status, 'under_review'))).run()
    if (published.changes === 0) reject('批次状态已变化，请刷新后重试')
    recordPlanEvent(d, {
      objectType: 'audit_plan_batch', objectId: batch.id, action: 'published', actor, now,
      snapshot: { entryCount: entrySnapshots.length },
    })
    return { batchId: batch.id, code: batch.code, status: 'published' as const, publishedAt: now, entryCount: entrySnapshots.length }
  })
}

// ---------- 专项条目：提交与批准（工单 02） ----------

/**
 * 专项条目提交审批（工单 02 验收第 6 条）：独立提交（流程快照同批次——写进条目的 workflow_snapshot_json）；
 * 仅草稿或退回的专项条目可提交，至少一张预挂行；提交事件先记 pending 待办（assignedTo 指向审批人）。
 */
export function submitSpecialEntry(db: Dbx, actor: PlanActor, entryId: number, now: string): {
  entryId: number; status: 'under_review'; workflow: PlanWorkflowSnapshot
} {
  const entry = loadEntryOrThrow(db, entryId)
  if (entry.sourceType !== 'special')
    reject(`条目 ${entry.code} 是年度条目，随整批审批发布、不能单独提交（只有专项条目独立立项审批）`)
  if (entry.status !== 'draft' && entry.status !== 'returned')
    reject(`专项条目 ${entry.code} 当前是「${entryStatusLabel(entry.status)}」，只有草稿或已退回的可以提交审批`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const workflow = loadActivePlanWorkflow(d)
    if (workflow.reason) reject(workflow.reason)
    const planRows = d.select({ id: planChecklist.id }).from(planChecklist)
      .where(eq(planChecklist.planEntryId, entry.id)).all()
    if (!planRows.length) reject(`专项条目 ${entry.code} 没有预挂检查单（每条至少一张预挂行），不能提交审批`)
    const updated = d.update(auditPlanEntry).set({
      status: 'under_review', workflowSnapshotJson: JSON.stringify(workflow.snapshot!),
    }).where(and(eq(auditPlanEntry.id, entry.id), inArray(auditPlanEntry.status, ['draft', 'returned']))).run()
    if (updated.changes === 0) reject('条目状态已变化，请刷新后重试')
    const approverIds = usersWithPermission(d, workflow.snapshot!.nodes[0]!.permission, now)
    recordPlanEvent(d, {
      objectType: 'audit_plan_entry', objectId: entry.id, action: 'submitted', actor, now,
      state: 'pending', assignedTo: approverIds[0] ?? null,
      workflowSettingId: workflow.snapshot!.settingId,
      workflowSnapshotJson: JSON.stringify(workflow.snapshot!),
      snapshot: { sourceType: 'special', planChecklistCount: planRows.length },
    })
    return { entryId: entry.id, status: 'under_review' as const, workflow: workflow.snapshot! }
  })
}

/**
 * 专项条目审批（工单 02 验收第 6 条）：独立审批——通过即写 approvedAt、状态 active（生效）；
 * 退回意见必填、转 returned 可改后重提。审批幂等由提交待办的办结拦住（同 reviewBatch）。
 */
export function reviewSpecialEntry(db: Dbx, actor: PlanActor, entryId: number, decision: PlanReviewDecision, now: string): ReviewedPlan {
  if (decision.decision !== 'approve' && decision.decision !== 'return')
    reject(`审批决定只认 approve（通过）/ return（退回），收到「${String(decision.decision)}」`)
  if (decision.decision === 'return' && (!decision.comment || !decision.comment.trim()))
    reject('退回必须填写意见')
  const comment = decision.comment?.trim() || null
  const entry = loadEntryOrThrow(db, entryId)
  if (entry.sourceType !== 'special')
    reject(`条目 ${entry.code} 是年度条目，随整批审批发布、不能单独审批（只有专项条目独立审批）`)
  if (entry.status !== 'under_review')
    reject(`专项条目 ${entry.code} 当前是「${entryStatusLabel(entry.status)}」，只有审批中的可以审批`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    if (decision.decision === 'approve') {
      const updated = d.update(auditPlanEntry).set({ status: 'active', approvedAt: now })
        .where(and(eq(auditPlanEntry.id, entry.id), eq(auditPlanEntry.status, 'under_review'))).run()
      if (updated.changes === 0) reject('条目状态已变化，请刷新后重试')
    } else {
      const updated = d.update(auditPlanEntry).set({ status: 'returned' })
        .where(and(eq(auditPlanEntry.id, entry.id), eq(auditPlanEntry.status, 'under_review'))).run()
      if (updated.changes === 0) reject('条目状态已变化，请刷新后重试')
    }
    const pendingId = pendingSubmitEventOrThrow(d, 'audit_plan_entry', entry.id)
    d.update(businessEvent).set({ state: 'completed' }).where(eq(businessEvent.id, pendingId)).run()
    recordPlanEvent(d, {
      objectType: 'audit_plan_entry', objectId: entry.id,
      action: decision.decision === 'approve' ? 'approved' : 'returned',
      actor, now, snapshot: { decision: decision.decision }, comment,
    })
    return {
      objectType: 'audit_plan_entry' as const, objectId: entry.id,
      status: decision.decision === 'approve' ? 'active' as const : 'returned' as const,
    }
  })
}

// ---------- 编制中引用更新提示（工单 02，ITEM-16 后半句） ----------

/** 一条「有新版本的引用」 */
export interface StaleReferenceRow {
  planChecklistId: number
  entryId: number
  entryCode: string
  checklistId: number
  checklistCode: string
  checklistName: string
  /** 预挂时钉住的版本（标识与修订号） */
  pinnedVersionId: number
  pinnedRevisionNo: number
  /** 当前生效版本的修订号与标识 */
  currentVersionId: number
  currentRevisionNo: number
}

/** 汇集一个批次的「有新版本的引用」：预挂行的钉版版本 ≠ 该检查单当前生效版本；
 *  只对草稿或退回批次给出（已发布批次与专项不提示——发布快照保护；ITEM-16 后半句）。
 *  版本读模型复用 checklist_version 的生效版本（M1（里程碑 1，检查单）落点背后的同一份表），不另写一套 */
export function listStaleReferences(db: Dbx, batchId: number): StaleReferenceRow[] {
  const batch = loadBatchOrThrow(db, batchId)
  if (!(EDITABLE_BATCH_STATUSES as readonly string[]).includes(batch.status)) return []
  const rows = db.select({
    planChecklistId: planChecklist.id,
    entryId: auditPlanEntry.id, entryCode: auditPlanEntry.code,
    checklistId: planChecklist.checklistId, checklistVersionId: planChecklist.checklistVersionId,
  }).from(planChecklist)
    .innerJoin(auditPlanEntry, eq(planChecklist.planEntryId, auditPlanEntry.id))
    .where(eq(auditPlanEntry.batchId, batch.id)).all()
  const out: StaleReferenceRow[] = []
  for (const row of rows) {
    if (row.checklistId === null || row.checklistVersionId === null) continue
    const pinned = db.select({ revisionNo: checklistVersion.revisionNo }).from(checklistVersion)
      .where(eq(checklistVersion.id, row.checklistVersionId)).limit(1).all()[0]
    const current = db.select({ id: checklistVersion.id, revisionNo: checklistVersion.revisionNo }).from(checklistVersion)
      .where(and(eq(checklistVersion.checklistId, row.checklistId), eq(checklistVersion.status, 'effective')))
      .limit(1).all()[0]
    if (!pinned || !current || current.id === row.checklistVersionId) continue
    const cl = db.select({ code: checklist.code, name: checklist.name }).from(checklist)
      .where(eq(checklist.id, row.checklistId)).limit(1).all()[0]
    out.push({
      planChecklistId: row.planChecklistId, entryId: row.entryId, entryCode: row.entryCode,
      checklistId: row.checklistId, checklistCode: cl?.code ?? '', checklistName: cl?.name ?? '',
      pinnedVersionId: row.checklistVersionId, pinnedRevisionNo: pinned.revisionNo,
      currentVersionId: current.id, currentRevisionNo: current.revisionNo,
    })
  }
  return out
}

/**
 * 一键全部更新到最新生效版本（工单 02 验收第 7 条）：只对草稿批次生效（退回批次的重提按提交时的快照走，
 * 更新入口只开给草稿——演示口径，记录在工单 Comments）；original_selection_json 不在这里覆盖
 * （它是预挂的当时选择；发布时由 publishPlanBatch 定格为发布时选择）。记一条 references_refreshed 事件（快照写更新明细）。
 */
export function refreshReferences(db: Dbx, actor: PlanActor, batchId: number, now: string): { updatedCount: number; rows: StaleReferenceRow[] } {
  return db.transaction((tx) => {
    const d = asDb(tx)
    const batch = loadBatchOrThrow(d, batchId)
    if (batch.status !== 'draft')
      reject(`批次 ${batch.code} 当前是「${batchStatusLabel(batch.status)}」，引用更新只对草稿批次生效（已提交审批与已发布的批次不更新）`)
    // 在事务内先更新行，再以更新后的现状列明细（更新前先取一次清单做计数）
    const before = listStaleReferences(d, batchId)
    const updatedRows: StaleReferenceRow[] = []
    for (const row of before) {
      // 按旧版本条件更新（防并发下重复更新）；预挂的 original_selection_json 不覆盖——它是预挂的当时选择，
      // 发布时由 publishPlanBatch 定格为发布时选择
      const updated = d.update(planChecklist)
        .set({ checklistVersionId: row.currentVersionId })
        .where(and(eq(planChecklist.id, row.planChecklistId), eq(planChecklist.checklistVersionId, row.pinnedVersionId)))
        .run()
      if (updated.changes === 0) continue
      updatedRows.push(row)
    }
    if (updatedRows.length) {
      recordPlanEvent(d, {
        objectType: 'audit_plan_batch', objectId: batchId, action: 'references_refreshed', actor, now,
        snapshot: {
          updatedCount: updatedRows.length,
          rows: updatedRows.map((r) => ({
            planChecklistId: r.planChecklistId, checklistCode: r.checklistCode,
            fromRevisionNo: r.pinnedRevisionNo, toRevisionNo: r.currentRevisionNo,
          })),
        },
      })
    }
    return { updatedCount: updatedRows.length, rows: updatedRows }
  })
}

// ---------- 计划变更·调减（工单 03） ----------

/** 调减原因上限（自由文本，1000 字） */
const CHANGE_REASON_MAX = 1000

/** 调减前后快照的形状（工单 03 做法 1；快照里另存 reducedPlanChecklistIds——应用时按它定位要调减的行，
 *  属实现需要的补充键，记录在工单 Comments） */
interface ReductionSnapshot {
  planChecklists: {
    id: number
    kind: 'checklist' | 'template'
    code: string | null
    name: string | null
    versionRevision: number | null
    executionStatus: string | null
    firstFilledAt: string | null
  }[]
  entryStatus: string
  reducedPlanChecklistIds: number[]
}

/** 一条调减申请（plan_change 行）的展示视图 */
export interface PlanChangeView {
  id: number
  planEntryId: number
  changeType: 'reduce'
  reason: string
  status: string
  statusLabel: string
  requestedById: number
  requestedByName: string | null
  requestedAt: string
  approvedById: number | null
  approvedByName: string | null
  approvedAt: string | null
  appliedAt: string | null
  beforeSnapshot: unknown
  afterSnapshot: unknown
  workflowSnapshot: unknown | null
}

const changeStatusLabel = (status: string) =>
  ({ draft: '草稿', under_review: '审批中', returned: '已退回', approved: '已批准', rejected: '已否决' })[status] ?? status

/** 校验调减原因：必填且不超过 1000 字 */
function validatedReason(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) reject('调减原因必填')
  const reason = (raw as string).trim()
  if (reason.length > CHANGE_REASON_MAX) reject(`调减原因不能超过 ${CHANGE_REASON_MAX} 字（当前 ${reason.length} 字）`)
  return reason
}

/** 校验并解析调减的行清单：正整数数组、至少一张、去重 */
function validatedReductionIds(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length === 0) reject('调减申请须指定要调减的计划行清单（至少一张）')
  const ids: number[] = []
  for (const item of raw) {
    if (!Number.isInteger(item) || (item as number) <= 0) reject(`计划行标识必须是正整数，收到「${String(item)}」`)
    if (!ids.includes(item as number)) ids.push(item as number)
  }
  return ids
}

/** 拼一行的快照形状（行信息＋实例状态；没有实例时实例两列为空） */
function reductionSnapshotRow(db: Dbx, row: typeof planChecklist.$inferSelect): ReductionSnapshot['planChecklists'][number] {
  const cl = row.checklistId !== null
    ? db.select({ code: checklist.code, name: checklist.name }).from(checklist).where(eq(checklist.id, row.checklistId)).limit(1).all()[0]
    : undefined
  const tpl = row.templateId !== null
    ? db.select({ code: checklistTemplate.code, name: checklistTemplate.name }).from(checklistTemplate).where(eq(checklistTemplate.id, row.templateId)).limit(1).all()[0]
    : undefined
  const ver = row.checklistVersionId !== null
    ? db.select({ revisionNo: checklistVersion.revisionNo }).from(checklistVersion).where(eq(checklistVersion.id, row.checklistVersionId)).limit(1).all()[0]
    : undefined
  const [execution] = db.select({ status: checklistExecution.status, firstFilledAt: checklistExecution.firstFilledAt })
    .from(checklistExecution).where(eq(checklistExecution.planChecklistId, row.id)).limit(1).all()
  return {
    id: row.id,
    kind: row.checklistId !== null ? 'checklist' : 'template',
    code: row.checklistId !== null ? cl?.code ?? null : tpl?.code ?? null,
    name: row.checklistId !== null ? cl?.name ?? null : tpl?.name ?? null,
    versionRevision: row.checklistVersionId !== null ? ver?.revisionNo ?? null : null,
    executionStatus: execution?.status ?? null,
    firstFilledAt: execution?.firstFilledAt ?? null,
  }
}

/**
 * 调减申请的行级守卫（创建、改草稿与提交前三处共用）：行须属于该条目且当前 active；
 * 已有填写内容（first_filled_at 非空）的实例不能调减——整单拒绝并给可读原因（库约束 ck_execution_reduce_guard
 * 在应用时兜底）。返回校验过的行清单。
 */
function guardReductionRows(db: Dbx, entryId: number, ids: number[]): typeof planChecklist.$inferSelect[] {
  const rows: typeof planChecklist.$inferSelect[] = []
  for (const id of ids) {
    const row = db.select().from(planChecklist).where(eq(planChecklist.id, id)).limit(1).all()[0]
    if (!row || row.planEntryId !== entryId) throw new PlanNotFound(`计划行 ${id} 不存在或不属于这个条目`)
    const [execution] = db.select({ firstFilledAt: checklistExecution.firstFilledAt })
      .from(checklistExecution).where(eq(checklistExecution.planChecklistId, row.id)).limit(1).all()
    // 行快照只在要拒绝时取一次、两条拒绝原因复用（R17（第 17 轮）判断题，里程碑末专项清理——原先两条各查一遍）
    if (row.status !== 'active' || (execution && execution.firstFilledAt !== null)) {
      const code = reductionSnapshotRow(db, row).code ?? id
      if (row.status !== 'active') reject(`计划行（${code}）已调减，不能重复调减`)
      reject(`检查单 ${code} 已有填写内容，不能调减（已填写实例受保护；混在申请里的整单不受理）`)
    }
    rows.push(row)
  }
  return rows
}

/** 拼调减前后快照：前＝当前范围与实例状态（含要调减的行），后＝调减后范围（要调减的行移出） */
function buildReductionSnapshots(db: Dbx, entryId: number, reduceRows: typeof planChecklist.$inferSelect[], entryStatus: string)
  : { before: ReductionSnapshot; after: ReductionSnapshot } {
  const reduceIds = new Set(reduceRows.map((r) => r.id))
  const allRows = db.select().from(planChecklist)
    .where(and(eq(planChecklist.planEntryId, entryId), eq(planChecklist.status, 'active')))
    .orderBy(asc(planChecklist.id)).all()
  const before: ReductionSnapshot = {
    planChecklists: allRows.map((row) => reductionSnapshotRow(db, row)),
    entryStatus,
    reducedPlanChecklistIds: [...reduceIds],
  }
  const after: ReductionSnapshot = {
    planChecklists: allRows.filter((row) => !reduceIds.has(row.id)).map((row) => reductionSnapshotRow(db, row)),
    entryStatus: allRows.every((row) => reduceIds.has(row.id)) ? 'reduced' : entryStatus,
    reducedPlanChecklistIds: [...reduceIds],
  }
  return { before, after }
}

/** 加载一条变更申请；不存在抛「找不到」 */
function loadChangeOrThrow(db: Dbx, changeId: number): typeof planChange.$inferSelect {
  if (!Number.isInteger(changeId) || changeId <= 0) reject('变更单标识必须是正整数')
  const row = db.select().from(planChange).where(eq(planChange.id, changeId)).limit(1).all()[0]
  if (!row) throw new PlanNotFound(`计划变更单 ${changeId} 不存在`)
  return row
}

/**
 * 发起调减申请（工单 03 验收第 1 条）：仅对 active（生效）条目发起；申请指定条目与要调减的计划行清单
 * （至少一张、全选即整条调减），原因必填；前后快照记入（前＝当前范围与实例状态，后＝调减后范围）；
 * 混有已填写实例的计划行时整单拒绝。申请保存为草稿（可改可删），记一条 created 业务事件
 * （对象类型 plan_change——规格「数据约定」白名单）。需 plan.write（接口层判）。
 */
export function createReduction(db: Dbx, actor: PlanActor, entryId: number, input: {
  planChecklistIds?: unknown
  reason?: unknown
}, now: string): { changeId: number; status: 'draft'; planChecklistCount: number } {
  const entry = loadEntryOrThrow(db, entryId)
  if (entry.status !== 'active')
    reject(`条目 ${entry.code} 当前是「${entryStatusLabel(entry.status)}」，只有生效（已发布年度条目或已批准专项）的条目可以发起调减`)
  const reason = validatedReason(input.reason)
  const ids = validatedReductionIds(input.planChecklistIds)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const rows = guardReductionRows(d, entry.id, ids)
    const { before, after } = buildReductionSnapshots(d, entry.id, rows, entry.status)
    const [inserted] = d.insert(planChange).values({
      planEntryId: entry.id, changeType: 'reduce', reason,
      beforeSnapshotJson: JSON.stringify(before), afterSnapshotJson: JSON.stringify(after),
      workflowSnapshotJson: '{}', status: 'draft', requestedBy: actor.id, requestedAt: now,
    }).returning({ id: planChange.id }).all()
    if (!inserted) throw new PlanNotFound('调减申请写入后读不到')
    recordPlanEvent(d, {
      objectType: 'plan_change', objectId: inserted.id, action: 'created', actor, now,
      snapshot: { entryId: entry.id, entryCode: entry.code, changeType: 'reduce', planChecklistIds: ids, reason },
    })
    return { changeId: inserted.id, status: 'draft' as const, planChecklistCount: ids.length }
  })
}

/**
 * 修改草稿调减申请（工单 03 验收第 1 条「草稿可改」）：只有草稿或已退回的申请可改（退回后改了重提，
 * 与批次退回重提同一口径）；行清单与原因整组校验替换，前后快照按最新范围重算。记一条 saved 业务事件。
 */
export function updateReduction(db: Dbx, actor: PlanActor, changeId: number, input: {
  planChecklistIds?: unknown
  reason?: unknown
}, now: string): { changeId: number; status: string; planChecklistCount: number } {
  const change = loadChangeOrThrow(db, changeId)
  if (change.status !== 'draft' && change.status !== 'returned')
    reject(`变更单当前是「${changeStatusLabel(change.status)}」，只有草稿或已退回的调减申请可以修改`)
  const reason = validatedReason(input.reason)
  const ids = validatedReductionIds(input.planChecklistIds)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const entry = loadEntryOrThrow(d, change.planEntryId)
    const rows = guardReductionRows(d, entry.id, ids)
    const { before, after } = buildReductionSnapshots(d, entry.id, rows, entry.status)
    d.update(planChange).set({
      reason, beforeSnapshotJson: JSON.stringify(before), afterSnapshotJson: JSON.stringify(after),
    }).where(eq(planChange.id, change.id)).run()
    recordPlanEvent(d, {
      objectType: 'plan_change', objectId: change.id, action: 'saved', actor, now,
      snapshot: { planChecklistIds: ids, reason },
    })
    return { changeId: change.id, status: change.status, planChecklistCount: ids.length }
  })
}

/**
 * 删除草稿调减申请（工单 03 验收第 1 条「草稿可删」）：只有草稿可删；删除事件随对象一并移除、不留孤儿事件
 * （口径与 deleteBatch/deleteEntry 同一）。已提交审批与已批准的不删（历史保护）。
 */
export function deleteReduction(db: Dbx, actor: PlanActor, changeId: number, now: string): { deleted: true } {
  return db.transaction((tx) => {
    const d = asDb(tx)
    const change = loadChangeOrThrow(d, changeId)
    if (change.status !== 'draft')
      reject(`变更单当前是「${changeStatusLabel(change.status)}」，只有草稿申请可以删除（已提交的走审批退回，不删除）`)
    recordPlanEvent(d, { objectType: 'plan_change', objectId: change.id, action: 'deleted', actor, now })
    d.delete(businessEvent).where(and(
      eq(businessEvent.objectType, 'plan_change'), eq(businessEvent.objectId, change.id),
    )).run()
    d.delete(planChange).where(eq(planChange.id, change.id)).run()
    return { deleted: true as const }
  })
}

/**
 * 提交调减申请（工单 03 验收第 2 条）：流程快照照工单 02 的机制（plan_workflow 单节点）——提交时把配置
 * 标识、修订号、节点写进变更单的流程快照；提交前再过一次行级守卫（草稿保存后实例可能已被填写）；
 * 草稿或已退回的申请可提交；提交事件先记 pending 待办（assignedTo 指向审批人）。
 */
export function submitReduction(db: Dbx, actor: PlanActor, changeId: number, now: string): {
  changeId: number; status: 'under_review'; workflow: PlanWorkflowSnapshot
} {
  const change = loadChangeOrThrow(db, changeId)
  if (change.status !== 'draft' && change.status !== 'returned')
    reject(`变更单当前是「${changeStatusLabel(change.status)}」，只有草稿或已退回的调减申请可以提交审批`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const workflow = loadActivePlanWorkflow(d)
    if (workflow.reason) reject(workflow.reason)
    const before = JSON.parse(change.beforeSnapshotJson) as ReductionSnapshot
    // 提交前再过行级守卫：草稿保存后实例可能已被填写（已填写的保护在提交口同样生效）
    guardReductionRows(d, change.planEntryId, before.reducedPlanChecklistIds)
    const updated = d.update(planChange).set({
      status: 'under_review', workflowSnapshotJson: JSON.stringify(workflow.snapshot!),
    }).where(and(eq(planChange.id, change.id), inArray(planChange.status, ['draft', 'returned']))).run()
    if (updated.changes === 0) reject('变更单状态已变化，请刷新后重试')
    const approverIds = usersWithPermission(d, workflow.snapshot!.nodes[0]!.permission, now)
    recordPlanEvent(d, {
      objectType: 'plan_change', objectId: change.id, action: 'submitted', actor, now,
      state: 'pending', assignedTo: approverIds[0] ?? null,
      workflowSettingId: workflow.snapshot!.settingId,
      workflowSnapshotJson: JSON.stringify(workflow.snapshot!),
      snapshot: { planChecklistIds: before.reducedPlanChecklistIds },
    })
    return { changeId: change.id, status: 'under_review' as const, workflow: workflow.snapshot! }
  })
}

/** 调减审批结果：变更单标识、状态与应用明细（通过时带） */
export interface ReviewedReduction {
  changeId: number
  status: 'under_review' | 'returned' | 'approved'
  applied: {
    reducedPlanChecklistIds: number[]
    reducedExecutionIds: number[]
    entryReduced: boolean
  } | null
}

/**
 * 调减审批与应用（工单 03 验收第 2、3、4 条）：审批人通过或退回（意见必填）；重复审批被待办办结拦住
 * （照工单 02 的机制）。**通过即在同一事务内应用**（applyReduction）：写 approvedBy/approvedAt/appliedAt、
 * 变更单转 approved；相应 plan_checklist 转 reduced（按旧状态条件更新）；已有实例且 first_filled_at 为空的，
 * 实例 scope_status 转 reduced 并退出实施队列（工单 05 队列按 scope_status=active 过滤）；条目全部计划行
 * 调减时条目转 reduced；应用前再过行级守卫——已填写实例在事务内被拒时整个审批（含状态与事件）一并回滚，
 * 库约束 ck_execution_reduce_guard 在并发竞态时兜底。退回不改范围、意见必填。两类决定都办结提交待办。
 */
export function reviewReduction(db: Dbx, actor: PlanActor, changeId: number, decision: PlanReviewDecision, now: string): ReviewedReduction {
  if (decision.decision !== 'approve' && decision.decision !== 'return')
    reject(`审批决定只认 approve（通过）/ return（退回），收到「${String(decision.decision)}」`)
  if (decision.decision === 'return' && (!decision.comment || !decision.comment.trim()))
    reject('退回必须填写意见')
  const comment = decision.comment?.trim() || null
  const change = loadChangeOrThrow(db, changeId)
  if (change.status !== 'under_review')
    reject(`变更单当前是「${changeStatusLabel(change.status)}」，只有审批中的调减申请可以审批`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    if (decision.decision === 'return') {
      const updated = d.update(planChange).set({ status: 'returned' })
        .where(and(eq(planChange.id, change.id), eq(planChange.status, 'under_review'))).run()
      if (updated.changes === 0) reject('变更单状态已变化，请刷新后重试')
      const pendingId = pendingSubmitEventOrThrow(d, 'plan_change', change.id)
      d.update(businessEvent).set({ state: 'completed' }).where(eq(businessEvent.id, pendingId)).run()
      recordPlanEvent(d, {
        objectType: 'plan_change', objectId: change.id, action: 'returned', actor, now,
        snapshot: { decision: 'return' }, comment,
      })
      return { changeId: change.id, status: 'returned' as const, applied: null }
    }
    // 通过：先过行级守卫（提交后又有人填写的情形——守卫拒绝时整个事务回滚，含下面的状态更新），再应用
    const before = JSON.parse(change.beforeSnapshotJson) as ReductionSnapshot
    guardReductionRows(d, change.planEntryId, before.reducedPlanChecklistIds)
    // 行转 reduced（按旧状态条件更新——并发下已变化的行拒绝，宁可整单回滚也不半应用）
    for (const rowId of before.reducedPlanChecklistIds) {
      const updated = d.update(planChecklist).set({ status: 'reduced' })
        .where(and(eq(planChecklist.id, rowId), eq(planChecklist.status, 'active'))).run()
      if (updated.changes === 0)
        reject(`计划行 ${rowId} 状态已变化（可能已调减或条目已调整），请刷新后重试`)
    }
    // 未填写实例 scope_status 转 reduced、退出实施队列（first_filled_at 为空条件更新；已填写的由上面的守卫拒）
    const reducedExecutionIds = db.select({ id: checklistExecution.id })
      .from(checklistExecution)
      .where(and(
        inArray(checklistExecution.planChecklistId, before.reducedPlanChecklistIds),
        eq(checklistExecution.scopeStatus, 'active'),
        isNull(checklistExecution.firstFilledAt),
      )).all().map((r) => r.id)
    if (reducedExecutionIds.length) {
      d.update(checklistExecution).set({ scopeStatus: 'reduced' })
        .where(inArray(checklistExecution.id, reducedExecutionIds)).run()
    }
    // 条目全部计划行调减时条目转 reduced（还有 active 行则条目状态不动）
    const remaining = d.select({ id: planChecklist.id }).from(planChecklist)
      .where(and(eq(planChecklist.planEntryId, change.planEntryId), eq(planChecklist.status, 'active'))).all()
    let entryReduced = false
    if (remaining.length === 0) {
      const entryUpdated = d.update(auditPlanEntry).set({ status: 'reduced' })
        .where(and(eq(auditPlanEntry.id, change.planEntryId), eq(auditPlanEntry.status, 'active'))).run()
      if (entryUpdated.changes === 0) reject('条目状态已变化，请刷新后重试')
      entryReduced = true
    }
    // 变更单：写 approvedBy/approvedAt/appliedAt、状态 approved（按旧状态条件更新）
    const changeUpdated = d.update(planChange).set({
      status: 'approved', approvedBy: actor.id, approvedAt: now, appliedAt: now,
    }).where(and(eq(planChange.id, change.id), eq(planChange.status, 'under_review'))).run()
    if (changeUpdated.changes === 0) reject('变更单状态已变化，请刷新后重试')
    const pendingId = pendingSubmitEventOrThrow(d, 'plan_change', change.id)
    d.update(businessEvent).set({ state: 'completed' }).where(eq(businessEvent.id, pendingId)).run()
    recordPlanEvent(d, {
      objectType: 'plan_change', objectId: change.id, action: 'approved', actor, now,
      snapshot: { decision: 'approve' }, comment,
    })
    // 应用单独记一条（工单 03 验收第 7 条：创建、提交、审批办结、应用各一条）
    recordPlanEvent(d, {
      objectType: 'plan_change', objectId: change.id, action: 'applied', actor, now,
      snapshot: {
        reducedPlanChecklistIds: before.reducedPlanChecklistIds,
        reducedExecutionIds, entryReduced,
      },
    })
    return {
      changeId: change.id, status: 'approved' as const,
      applied: { reducedPlanChecklistIds: before.reducedPlanChecklistIds, reducedExecutionIds, entryReduced },
    }
  })
}

/** 一个条目的调减申请清单（按申请时间升序；快照与流程快照已解析） */
export function listChanges(db: Dbx, entryId: number): PlanChangeView[] {
  loadEntryOrThrow(db, entryId)
  const rows = db.select().from(planChange)
    .where(eq(planChange.planEntryId, entryId)).orderBy(asc(planChange.id)).all()
  return changeViews(db, rows)
}

/** 全部变更单清单里一行：变更单本体＋所属条目、被审计单位与批次（「计划变更」页签用，2026-11-30 UI（用户界面）对齐） */
export interface PlanChangeListRow extends PlanChangeView {
  entry: { id: number; code: string; name: string; sourceType: string; unitName: string | null }
  batch: { id: number; code: string; planYear: number } | null
}

/**
 * 全部计划变更单（按发起时间倒序；可按计划年度过滤——专项条目没有批次，按计划月份的年份归年）。
 * 只读，对全体登录用户开放（与条目的变更记录接口同口径）
 */
export function listAllChanges(db: Dbx, filter: { planYear?: number } = {}): PlanChangeListRow[] {
  const rows = db.select().from(planChange).orderBy(asc(planChange.id)).all()
  const views = changeViews(db, rows)
  const entries = new Map(db.select().from(auditPlanEntry).all().map((e) => [e.id, e]))
  const batches = new Map(db.select().from(auditPlanBatch).all().map((b) => [b.id, b]))
  const units = new Map(db.select({ id: organization.id, name: organization.name }).from(organization).all().map((o) => [o.id, o.name]))
  const out: PlanChangeListRow[] = []
  for (const view of views) {
    const entry = entries.get(view.planEntryId)
    if (!entry) continue
    const batch = entry.batchId !== null ? batches.get(entry.batchId) ?? null : null
    const year = batch?.planYear ?? Number(entry.plannedMonthFrom.slice(0, 4))
    if (filter.planYear !== undefined && year !== filter.planYear) continue
    out.push({
      ...view,
      entry: { id: entry.id, code: entry.code, name: entry.name, sourceType: entry.sourceType, unitName: units.get(entry.auditedUnitId) ?? null },
      batch: batch ? { id: batch.id, code: batch.code, planYear: batch.planYear } : null,
    })
  }
  return out.reverse()
}

function changeViews(db: Dbx, rows: (typeof planChange.$inferSelect)[]): PlanChangeView[] {
  const userNames = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]),
  )
  return rows.map((row) => ({
    id: row.id,
    planEntryId: row.planEntryId,
    changeType: row.changeType as 'reduce',
    reason: row.reason,
    status: row.status,
    statusLabel: changeStatusLabel(row.status),
    requestedById: row.requestedBy,
    requestedByName: userNames.get(row.requestedBy) ?? null,
    requestedAt: row.requestedAt,
    approvedById: row.approvedBy,
    approvedByName: row.approvedBy !== null ? userNames.get(row.approvedBy) ?? null : null,
    approvedAt: row.approvedAt,
    appliedAt: row.appliedAt,
    beforeSnapshot: safeParse(row.beforeSnapshotJson),
    afterSnapshot: safeParse(row.afterSnapshotJson),
    workflowSnapshot: row.workflowSnapshotJson && row.workflowSnapshotJson !== '{}' ? safeParse(row.workflowSnapshotJson) : null,
  }))
}

// ---------- 变更历史追溯（工单 03 演示增补，模块①「变更历史追溯」得分点） ----------

/** 时间线的一行：一次变更业务事件（调减、排期与组长变更、成员与负责人调整、下发与撤回、换版、分工与证据） */
export interface ChangeHistoryRow {
  id: number
  objectType: 'audit_plan_entry' | 'plan_change' | 'audit_task' | 'checklist_execution'
  objectId: number
  action: string
  /** 动作的中文标签（时间线与冒烟共用一份词表） */
  actionLabel: string
  /** 事件摘要（从快照拼的可读一行；没有摘要给空串） */
  summary: string
  actorName: string
  occurredAt: string
  state: 'pending' | 'completed' | 'cancelled'
  comment: string | null
}

/** 事件动作的中文标签（工单 03 时间线；条目/变更单/任务/实例四类对象的事件并集） */
const HISTORY_ACTION_LABELS: Record<string, string> = {
  created: '创建',
  saved: '保存',
  deleted: '删除',
  submitted: '提交审批',
  approved: '审批通过',
  returned: '审批退回',
  applied: '变更应用',
  rescheduled: '排期与组长调整',
  members_updated: '成员调整',
  owner_assigned: '负责人分配',
  template_instantiated: '模板转单',
  preparation_saved: '审前准备',
  reminded: '催办',
  dispatched: '下发',
  withdrawn: '撤回',
  version_updated: '检查单换版',
  assignment_changed: '分工调整',
  temporary_appended: '追加临时项',
  evidence_uploaded: '上传证据',
  evidence_removed: '移除证据',
}

/** 从快照拼事件摘要（可读一行；形状不符时如实给空串，不编造） */
function historySummary(event: {
  objectType: string
  action: string
  snapshot: unknown
  comment: string | null
}, userName: (id: unknown) => string): string {
  const snap = (event.snapshot ?? null) as Record<string, unknown> | null
  if (!snap || typeof snap !== 'object') return event.comment ?? ''
  const name = (id: unknown) => userName(id)
  switch (`${event.objectType}:${event.action}`) {
    case 'plan_change:created':
    case 'plan_change:saved':
      return `调减 ${Array.isArray(snap.planChecklistIds) ? snap.planChecklistIds.length : '?'} 张计划行`
    case 'plan_change:applied': {
      const rows = Array.isArray(snap.reducedPlanChecklistIds) ? snap.reducedPlanChecklistIds.length : 0
      const instances = Array.isArray(snap.reducedExecutionIds) ? snap.reducedExecutionIds.length : 0
      return `调减 ${rows} 张计划行${instances ? `、${instances} 张未填写实例退出实施队列` : ''}${snap.entryReduced ? '、整条条目转已调减' : ''}`
    }
    case 'audit_plan_entry:submitted':
    case 'plan_change:submitted':
      return '待审批'
    case 'audit_task:rescheduled': {
      const dates = snap.dates && typeof snap.dates === 'object' ? Object.keys(snap.dates as Record<string, unknown>).length : 0
      return [snap.startDate ? `任务起 ${snap.startDate}` : null, snap.endDate ? `止 ${snap.endDate}` : null,
        snap.leaderId !== undefined && snap.leaderId !== null ? `组长 ${name(snap.leaderId)}` : null,
        dates ? `${dates} 张计划行执行日` : null].filter(Boolean).join(' · ')
    }
    case 'audit_task:members_updated':
      return Array.isArray(snap.memberIds) ? `成员 ${snap.memberIds.map((id) => name(id)).join('、')}` : ''
    case 'audit_task:owner_assigned': {
      const owner = snap.ownerId !== undefined && snap.ownerId !== null ? name(snap.ownerId) : ''
      return owner ? `计划行 ${String(snap.planChecklistId ?? '')} → ${owner}` : ''
    }
    case 'audit_task:template_instantiated':
      return `转出检查单 ${String(snap.checklistCode ?? '')}`
    case 'audit_task:reminded':
      return `催办（${snap.hint === 'overdue' ? '已逾期' : '临期'}）`
    case 'checklist_execution:dispatched':
      return `${snap.revived ? '撤回后复活' : '创建实例'} · 负责人 ${snap.ownerId !== undefined && snap.ownerId !== null ? name(snap.ownerId) : ''}${snap.scheduledDate ? ` · 计划执行日 ${String(snap.scheduledDate)}` : ''}`
    case 'checklist_execution:withdrawn':
      return '未填写实例撤回（退出实施，重新下发复活）'
    case 'checklist_execution:version_updated':
      return `第 ${String(snap.before && typeof snap.before === 'object' ? (snap.before as Record<string, unknown>).revisionNo ?? '?' : '?')} 版 → 第 ${String(snap.after && typeof snap.after === 'object' ? (snap.after as Record<string, unknown>).revisionNo ?? '?' : '?')} 版`
    case 'checklist_execution:assignment_changed':
      return `检查项 ${String(snap.itemKey ?? '')}：${name(snap.from)} → ${name(snap.to)}`
    case 'checklist_execution:temporary_appended':
      return `追加 ${String(snap.displayNo ?? snap.itemKey ?? '')}`
    case 'checklist_execution:evidence_uploaded':
      return `检查项 ${String(snap.itemKey ?? '')}：${String(snap.fileName ?? '')}`
    case 'checklist_execution:evidence_removed':
      return `检查项 ${String(snap.itemKey ?? '')}：${String(snap.fileName ?? '')}`
    default:
      return event.comment ?? ''
  }
}

/**
 * 条目详情的「变更记录」时间线（工单 03 演示增补）：聚合该条目与所属任务的全部变更业务事件——
 * 条目自身的（对象类型 audit_plan_entry）、调减申请的（plan_change）、任务的（audit_task：排期与组长、
 * 成员、负责人、转单、审前准备、催办）与实例的（checklist_execution：下发、撤回、换版、分工调整、
 * 临时项、证据）；执行层调整不走审批但留痕可翻（D7 的事件记录在此消费）。按事件顺序（id 升序）返回。
 */
export function entryChangeHistory(db: Dbx, entryId: number): ChangeHistoryRow[] {
  const entry = loadEntryOrThrow(db, entryId)
  const changeIds = db.select({ id: planChange.id }).from(planChange)
    .where(eq(planChange.planEntryId, entry.id)).all().map((r) => r.id)
  const taskIds = db.select({ id: auditTask.id }).from(auditTask)
    .where(eq(auditTask.planEntryId, entry.id)).all().map((r) => r.id)
  const executionIds = db.select({ id: checklistExecution.id }).from(checklistExecution)
    .innerJoin(planChecklist, eq(checklistExecution.planChecklistId, planChecklist.id))
    .where(eq(planChecklist.planEntryId, entry.id)).all().map((r) => r.id)
  const userNames = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]),
  )
  const userName = (id: unknown) => (typeof id === 'number' ? userNames.get(id) ?? String(id) : String(id ?? ''))
  // 按对象类型成组过滤（objectType + objectId 成对命中任一组合即收录），一次查询按事件顺序取回
  const objectTypeIn: string[] = ['audit_plan_entry']
  const idByType = new Map<string, number[]>([['audit_plan_entry', [entry.id]]])
  if (changeIds.length) { objectTypeIn.push('plan_change'); idByType.set('plan_change', changeIds) }
  if (taskIds.length) { objectTypeIn.push('audit_task'); idByType.set('audit_task', taskIds) }
  if (executionIds.length) { objectTypeIn.push('checklist_execution'); idByType.set('checklist_execution', executionIds) }
  const timeline = db.select().from(businessEvent)
    .where(and(
      inArray(businessEvent.objectType, objectTypeIn),
      or(
        ...objectTypeIn.map((type) => and(
          eq(businessEvent.objectType, type),
          inArray(businessEvent.objectId, idByType.get(type)!),
        ))!,
      ),
    ))
    .orderBy(asc(businessEvent.id)).all()
  return timeline.map((event) => {
    let actorName = ''
    try {
      actorName = (JSON.parse(event.actorSnapshotJson) as { displayName?: string }).displayName ?? ''
    } catch {
      actorName = ''
    }
    const snapshot = event.contentSnapshotJson ? safeParse(event.contentSnapshotJson) : null
    return {
      id: event.id,
      objectType: event.objectType as ChangeHistoryRow['objectType'],
      objectId: event.objectId,
      action: event.action,
      actionLabel: HISTORY_ACTION_LABELS[event.action] ?? event.action,
      summary: historySummary({ objectType: event.objectType, action: event.action, snapshot, comment: event.comment }, userName),
      actorName,
      occurredAt: event.occurredAt,
      state: event.state as ChangeHistoryRow['state'],
      comment: event.comment,
    }
  })
}
