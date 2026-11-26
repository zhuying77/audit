// 延期服务（M3（里程碑 3，整改闭环）工单 03，ACTION-04—06、确认记录第 2 节第 12、13 项、D1）：
// 口径唯一全列处＝.scratch/rect-m3/spec.md「期限计算与延期（工单 03）」节的延期段，此处只摘服务侧行为：
// - 申请（request）：整改责任人持 rectify.execute 对未关闭问题申请（权限在接口层判）——old_due_on 取当前
//   due_on（旧值快照）、requested_due_on 须晚于旧值（ck_extension_forward 兜底，服务层先拒给可读原因）、
//   理由必填；同一时刻仅一项待审批（uq_extension_pending 兜底，先查先拒）；已关闭问题拒绝；
//   due_on 为空（确认单未生效、期限未计算）拒绝；延期单不编号（extension_request 没有编号列——
//   「字段撑不住」清单第 2 条，以延期申请行为准）；
// - 逐次审批（approve/reject，D1：单位领导＝持 rectify.approve 的被审计单位授权签认人员，权限在接口层判）：
//   批准前不改当前期限；批准时核对申请的 old_due_on 仍等于当前 due_on——漂移（期间被其他批准改动）则拒绝
//   并提示重新申请；批准在同一事务更新 issue.due_on＝requested_due_on（updated_revision 递增），旧值与新值
//   留延期单行与业务事件（ACTION-05「延期不删除历史逾期事实」）；驳回须写意见；无次数与时长硬上限
//   （连续两次延期照常办理）；
// - 流程与事件（义务⑩⑪）：延期审批的权限沿 rectify_workflow 配置的 rectify.approve（与根因审批共用同一
//   配置）；extension_request 无流程快照列——流程快照（配置标识、修订号、节点）记业务事件（「字段撑不住」
//   清单第 9 条）；每次申请、批准、驳回记业务事件（对象类型 extension_request；申请记 pending 待办，
//   assignedTo＝按配置权限筛出的第一个在用用户，办结时置完成）。
// 报错走共用映射口径：被拒绝 400（ExtensionRejected）、找不到 404（ExtensionNotFound）；原因放消息。
import { and, asc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { appSetting, appUser, businessEvent, extensionRequest, issue } from '../db/schema'
import { extensionStatusLabel } from './issue-labels'
import { usersWithPermission, type PlanActor } from './plan-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class ExtensionRejected extends Error {}
/** 目标问题或延期申请不存在（接口层转 404） */
export class ExtensionNotFound extends Error {}

function reject(message: string): never {
  throw new ExtensionRejected(message)
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ---------- 流程配置（义务⑪：rectify_workflow——与根因审批共用；快照记业务事件） ----------

/** 延期审批流程快照（记在业务事件里——extension_request 无快照列，「字段撑不住」清单第 9 条） */
export interface ExtensionWorkflowSnapshot {
  settingId: number
  revisionNo: number
  nodes: { code: string; name: string; permission: string }[]
}

/** 读当前生效的根因与延期审批流程配置 rectify_workflow：没有生效配置或没有带权限的 approve（审批）节点时给可读原因 */
function loadActiveRectifyWorkflow(db: Dbx): { snapshot: ExtensionWorkflowSnapshot; permission: string } | { reason: string } {
  const [setting] = db.select({ id: appSetting.id, revisionNo: appSetting.revisionNo, valueJson: appSetting.valueJson })
    .from(appSetting)
    .where(and(eq(appSetting.code, 'rectify_workflow'), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!setting) return { reason: '还没有生效的根因与延期审批流程配置（rectify_workflow）：请重跑种子装入流程配置后再申请延期' }
  let nodes: ExtensionWorkflowSnapshot['nodes'] = []
  try {
    const value = JSON.parse(setting.valueJson) as { nodes?: ExtensionWorkflowSnapshot['nodes'] }
    nodes = Array.isArray(value.nodes) ? value.nodes : []
  } catch {
    return { reason: `根因与延期审批流程配置（rectify_workflow 修订 ${setting.revisionNo}）的取值不是合法的 JSON（JavaScript 对象表示法），无法申请延期` }
  }
  const approve = nodes.find((n) => n?.code === 'approve' && !!n.permission)
  if (!approve)
    return { reason: `根因与延期审批流程配置（rectify_workflow 修订 ${setting.revisionNo}）缺少带权限的 approve（审批）节点，无法申请延期` }
  return { snapshot: { settingId: setting.id, revisionNo: setting.revisionNo, nodes }, permission: approve.permission }
}

// ---------- 业务事件（对象类型 extension_request——白名单见 rectification-object-types.ts） ----------

/** 记一条延期业务事件（对象类型 extension_request；申请记 pending、批准/驳回记 completed） */
function recordExtensionEvent(db: Dbx, event: {
  objectId: number
  action: string
  actor: PlanActor
  now: string
  comment?: string | null
  snapshot?: unknown
  state?: 'pending' | 'completed' | 'cancelled'
  assignedTo?: number | null
  workflowSettingId?: number | null
  workflowSnapshotJson?: string | null
}): void {
  db.insert(businessEvent).values({
    objectType: 'extension_request',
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

// ---------- 共用装载与校验 ----------

/** 加载一条可办理延期的问题；不存在/标识不合法抛「找不到」，未入账、已撤销或已关闭给可读拒绝 */
function loadExtendableIssueOrThrow(db: Dbx, issueId: number): typeof issue.$inferSelect {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new ExtensionNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject('该问题还未入账（草稿由评估页管理），不能申请延期')
  if (row.ledgerStatus === 'withdrawn') reject('问题已受控撤销，延期不再可办理')
  if (row.status === 'closed') reject('问题已关闭，不能申请延期（延期只对未关闭问题办理）')
  return row
}

/** 日期入参：年-月-日且是真实存在的日历日，否则可读拒绝。
 *  往返校验不可省：零时区 ISO（国际标准）串里日历上不存在的日子（如 2026-11-31）会被 JS（JavaScript）
 *  引擎静默滚到下一天（2026-12-01），只查 NaN（非数）拦不住——期限值要落库，必须拒收这种串 */
function requireDate(raw: unknown, label: string): string {
  if (typeof raw !== 'string'
    || !DATE_RE.test(raw)
    || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))
    || new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) !== raw)
    reject(`${label}必须是「年-月-日」格式的真实日期（如 2026-11-30），收到「${String(raw)}」`)
  return raw as string
}

/** 文本入参：非空（去空白），否则可读拒绝 */
function requireText(raw: unknown, label: string): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) reject(`${label}必填`)
  return text
}

// ---------- 视图（整改办理页的期限与延期区块共用） ----------

/** 延期申请的一行（延期历史的展示视图） */
export interface ExtensionView {
  extensionId: number
  issueId: number
  issueNumber: string
  oldDueOn: string
  requestedDueOn: string
  reason: string
  status: 'submitted' | 'approved' | 'rejected'
  statusLabel: string
  requestedBy: { id: number; name: string | null }
  requestedAt: string
  approvedBy: { id: number; name: string | null } | null
  approvedAt: string | null
  approvalComment: string | null
}

function personBriefOf(db: Dbx, id: number | null): { id: number; name: string | null } | null {
  if (id === null) return null
  const [row] = db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()
  return { id, name: row?.name ?? null }
}

function extensionViewOf(db: Dbx, row: typeof extensionRequest.$inferSelect, issueNumber: string): ExtensionView {
  return {
    extensionId: row.id,
    issueId: row.issueId,
    issueNumber,
    oldDueOn: row.oldDueOn,
    requestedDueOn: row.requestedDueOn,
    reason: row.reason,
    status: row.status as ExtensionView['status'],
    statusLabel: extensionStatusLabel(row.status),
    requestedBy: personBriefOf(db, row.requestedBy)!,
    requestedAt: row.requestedAt,
    approvedBy: personBriefOf(db, row.approvedBy),
    approvedAt: row.approvedAt,
    approvalComment: row.approvalComment,
  }
}

/** 问题的延期清单与待审批项（GET /api/issues/[id]/extensions 的数据源）；问题不存在抛「找不到」 */
export interface ExtensionIssueView {
  issueId: number
  issueNumber: string
  status: string
  /** 当前期限（为空＝确认单未生效、期限未计算——申请被拒的形态） */
  dueOn: string | null
  /** 待审批的延期申请（同一时刻至多一项——uq_extension_pending 兜底；没有为 null） */
  pending: ExtensionView | null
  /** 延期历史（按申请先后） */
  items: ExtensionView[]
  /** 已批准次数（页面标「已延期 N 次」用；无硬上限） */
  approvedCount: number
}

export function listByIssue(db: Dbx, issueId: number): ExtensionIssueView {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [issueRow] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!issueRow) throw new ExtensionNotFound(`问题 ${issueId} 不存在`)
  const rows = db.select().from(extensionRequest).where(eq(extensionRequest.issueId, issueRow.id)).orderBy(asc(extensionRequest.id)).all()
  const items = rows.map((row) => extensionViewOf(db, row, issueRow.number))
  return {
    issueId: issueRow.id,
    issueNumber: issueRow.number,
    status: issueRow.status,
    dueOn: issueRow.dueOn,
    pending: items.find((item) => item.status === 'submitted') ?? null,
    items,
    approvedCount: items.filter((item) => item.status === 'approved').length,
  }
}

// ---------- 申请（ACTION-04：旧值快照＋三项校验＋待审批唯一） ----------

/** 延期申请入参（接口层透传 body；形状校验在这里） */
export interface ExtensionRequestInput {
  requestedDueOn?: unknown
  reason?: unknown
}

/**
 * 申请延期（工单 03 验收「延期申请」条；权限 rectify.execute 在接口层判）：
 * - 对未关闭问题申请：old_due_on 取当前 due_on（旧值快照）、requested_due_on 须晚于旧值（只能后延——
 *   ck_extension_forward 兜底）、理由必填；due_on 为空（确认单未生效、期限未计算）拒绝；
 * - 同一时刻仅一项待审批（uq_extension_pending 兜底——先查先拒给可读原因）；无次数与时长硬上限；
 * - 记 pending 业务事件（对象类型 extension_request）：理由进消息与快照，流程快照（rectify_workflow 的
 *   配置标识、修订号、节点）记在事件上——延期单没有快照列；assignedTo＝按配置权限筛出的第一个在用用户。
 */
export function request(db: Dbx, actor: PlanActor, issueId: number, input: ExtensionRequestInput, now: string): ExtensionView {
  const issueRow = loadExtendableIssueOrThrow(db, issueId)
  if (issueRow.dueOn === null)
    reject('该问题的期限还没算出来（确认单未生效），不能申请延期——先走确认单核对与签认生效')
  const requestedDueOn = requireDate(input.requestedDueOn, '申请延至的日期')
  if (requestedDueOn <= issueRow.dueOn)
    reject(`申请延至的日期必须晚于当前期限（${issueRow.dueOn}），收到「${requestedDueOn}」——延期只能后延`)
  const reason = requireText(input.reason, '延期理由')

  const [pending] = db.select().from(extensionRequest)
    .where(and(eq(extensionRequest.issueId, issueRow.id), eq(extensionRequest.status, 'submitted'))).limit(1).all()
  if (pending)
    reject(`这个问题已有一项待审批的延期申请（申请延至 ${pending.requestedDueOn}，同一时刻仅一项——先等单位领导审批办结再重新申请）`)

  const workflow = loadActiveRectifyWorkflow(db)
  if ('reason' in workflow) reject(workflow.reason)

  return db.transaction((tx) => {
    const d = asDb(tx)
    const inserted = d.insert(extensionRequest).values({
      issueId: issueRow.id,
      oldDueOn: issueRow.dueOn!,
      requestedDueOn,
      reason,
      status: 'submitted',
      requestedBy: actor.id,
      requestedAt: now,
    }).run()
    const extensionId = Number(inserted.lastInsertRowid)
    // 待办落点：按流程快照 approve（审批）节点权限筛出的第一个在用用户（演示里是兼绑 unit_signer 的单位领导）
    const approverIds = usersWithPermission(d, workflow.permission, now)
    recordExtensionEvent(d, {
      objectId: extensionId,
      action: 'requested',
      actor,
      now,
      state: 'pending',
      assignedTo: approverIds[0] ?? null,
      comment: reason,
      workflowSettingId: workflow.snapshot.settingId,
      workflowSnapshotJson: JSON.stringify(workflow.snapshot),
      snapshot: {
        issueNumber: issueRow.number,
        oldDueOn: issueRow.dueOn,
        requestedDueOn,
        reason,
        approvePermission: workflow.permission,
        approverCandidates: approverIds.length,
      },
    })
    const [row] = d.select().from(extensionRequest).where(eq(extensionRequest.id, extensionId)).limit(1).all()
    return extensionViewOf(d, row!, issueRow.number)
  })
}

// ---------- 审批（ACTION-05、ACTION-06、D1：批准前不改期限、旧值核对、同事务更新） ----------

/** 加载一条可办理的延期申请；不存在/标识不合法抛「找不到」，已办结给可读拒绝 */
function loadOpenExtensionOrThrow(db: Dbx, extensionId: number): typeof extensionRequest.$inferSelect {
  if (!Number.isInteger(extensionId) || extensionId <= 0) reject('延期申请标识必须是正整数')
  const [row] = db.select().from(extensionRequest).where(eq(extensionRequest.id, extensionId)).limit(1).all()
  if (!row) throw new ExtensionNotFound(`延期申请 ${extensionId} 不存在`)
  if (row.status !== 'submitted')
    reject(`该延期申请已办结（${extensionStatusLabel(row.status)}），不能重复审批`)
  return row
}

/** 审批意见入参（批准可空、驳回必填——各函数自行校验） */
export interface ExtensionDecisionInput {
  comment?: unknown
}

/**
 * 批准延期（工单 03 验收「逐次审批」条；权限 rectify.approve 在接口层判——D1 单位领导）：
 * - 批准前不改当前期限（本函数在核对通过前不写 issue 行）；
 * - 批准时核对申请的 old_due_on 仍等于当前 due_on——期间被其他批准改动（漂移）则拒绝并提示重新申请；
 * - 同一事务更新 issue.due_on＝requested_due_on（updated_revision 递增、乐观守卫），旧值与新值留延期单行
 *   与业务事件（ACTION-05「延期不删除历史逾期事实」）；申请待办置完成；意见可空（记事件）。
 */
export function approve(db: Dbx, actor: PlanActor, extensionId: number, input: ExtensionDecisionInput, now: string): ExtensionView {
  const row = loadOpenExtensionOrThrow(db, extensionId)
  const [issueRow] = db.select().from(issue).where(eq(issue.id, row.issueId)).limit(1).all()
  if (!issueRow) reject(`延期申请指向的问题 ${row.issueId} 不存在（异常状态）`)
  if (issueRow.status === 'closed' || issueRow.ledgerStatus !== 'registered')
    reject(`问题 ${issueRow.number} 已${issueRow.status === 'closed' ? '关闭' : '撤销'}，延期审批不再可办理`)
  if (issueRow.dueOn !== row.oldDueOn)
    reject(`当前期限已变化：这项申请按旧期限 ${row.oldDueOn} 提出，问题的当前期限已是 ${issueRow.dueOn}（期间有过其他批准）——请驳回本申请，由整改责任人按当前期限重新申请`)
  const comment = typeof input.comment === 'string' ? input.comment.trim() : ''

  return db.transaction((tx) => {
    const d = asDb(tx)
    // 同一事务更新当前期限（双守卫：旧值未漂移＋乐观修订号）；初始期限不动（original_due_on 只在确认生效时落）
    const updated = d.update(issue).set({
      dueOn: row.requestedDueOn,
      updatedAt: now,
      updatedRevision: issueRow.updatedRevision + 1,
    }).where(and(
      eq(issue.id, issueRow.id),
      eq(issue.dueOn, row.oldDueOn),
      eq(issue.updatedRevision, issueRow.updatedRevision),
    )).run()
    if (updated.changes === 0)
      reject('问题的期限刚被他人改动，本次批准未生效，请刷新后重新审批（旧值已漂移的申请应驳回重报）')
    const decided = d.update(extensionRequest).set({
      status: 'approved',
      approvedBy: actor.id,
      approvedAt: now,
      approvalComment: comment || null,
    }).where(and(eq(extensionRequest.id, row.id), eq(extensionRequest.status, 'submitted'))).run()
    if (decided.changes === 0) reject('延期申请刚被他人审批，请刷新后重试')
    // 申请待办置完成
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'extension_request'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'requested'),
      eq(businessEvent.state, 'pending'),
    )).run()
    recordExtensionEvent(d, {
      objectId: row.id,
      action: 'approved',
      actor,
      now,
      comment: comment || null,
      snapshot: {
        issueNumber: issueRow.number,
        oldDueOn: row.oldDueOn,
        newDueOn: row.requestedDueOn,
        reason: row.reason,
        requestedBy: row.requestedBy,
        issueUpdatedRevision: issueRow.updatedRevision + 1,
      },
    })
    const [fresh] = d.select().from(extensionRequest).where(eq(extensionRequest.id, row.id)).limit(1).all()
    return extensionViewOf(d, fresh!, issueRow.number)
  })
}

/**
 * 驳回延期（工单 03 验收「逐次审批」条；权限 rectify.approve 在接口层判）：意见必填（记延期单行与业务事件）；
 * 不改问题的当前期限；申请待办置完成。驳回不阻止责任人按当前期限重新申请（无次数硬上限）。
 */
export function rejectRequest(db: Dbx, actor: PlanActor, extensionId: number, input: ExtensionDecisionInput, now: string): ExtensionView {
  const row = loadOpenExtensionOrThrow(db, extensionId)
  const [issueRow] = db.select().from(issue).where(eq(issue.id, row.issueId)).limit(1).all()
  if (!issueRow) reject(`延期申请指向的问题 ${row.issueId} 不存在（异常状态）`)
  const comment = requireText(input.comment, '驳回意见')

  return db.transaction((tx) => {
    const d = asDb(tx)
    const decided = d.update(extensionRequest).set({
      status: 'rejected',
      approvedBy: actor.id,
      approvedAt: now,
      approvalComment: comment,
    }).where(and(eq(extensionRequest.id, row.id), eq(extensionRequest.status, 'submitted'))).run()
    if (decided.changes === 0) reject('延期申请刚被他人审批，请刷新后重试')
    // 申请待办置完成
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'extension_request'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'requested'),
      eq(businessEvent.state, 'pending'),
    )).run()
    recordExtensionEvent(d, {
      objectId: row.id,
      action: 'rejected',
      actor,
      now,
      comment,
      snapshot: {
        issueNumber: issueRow.number,
        oldDueOn: row.oldDueOn,
        requestedDueOn: row.requestedDueOn,
        reason: row.reason,
        requestedBy: row.requestedBy,
      },
    })
    const [fresh] = d.select().from(extensionRequest).where(eq(extensionRequest.id, row.id)).limit(1).all()
    return extensionViewOf(d, fresh!, issueRow.number)
  })
}
