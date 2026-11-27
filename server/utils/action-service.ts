// 措施与执行服务（M3（里程碑 3，整改闭环）工单 05，ACTION-01、ACTION-03、domain-002 第 2、3、5 条、
// 义务③⑦⑩、D9、确认记录第 2 节第 21 项）：
// 口径唯一全列处＝.scratch/rect-m3/spec.md「措施与执行（工单 05）」节，此处只摘服务侧行为：
// - 制定（ACTION-01）：措施只能挂在已批准的根因下（corrective_action.root_cause_id 外键＋服务层校验
//   issue.root_approval_status=approved——未批准/草稿/已退回各给可读拒绝）；每项措施只属一个根因
//   （domain-002 第 2 条）；action_type 限 corrective（纠正）/preventive（预防）（ck_action_type 兜底）；
//   责任部门与完成日期继承问题——措施表不设独立部门与期限列（「字段撑不住」清单第 4 条），视图带出问题的
//   当前期限供页面展示；排序按根因内清单顺序落 sortOrder（服务端赋值，不信客户端序号）；
// - 执行流转（ACTION-03）：execution_status 走 planned（待执行）→in_progress（执行中）→completed（已完成）
//   不可跳级（服务层校验＋ck_action_execution_status 限枚举）；completed_at 记实际完成事实；执行说明
//   execution_note 与证据（file_link 对象类型 corrective_action、用途 evidence（证据）——义务⑩使用侧）随执行
//   维护；每次流转记业务事件（对象类型 corrective_action——台账详情措施区块与事件轨迹共用同一份）；
// - 状态联动：首条措施转 in_progress（执行中）时 issue.status 联动转 rectifying（整改中）——办理状态映射以
//   规格「办理状态映射」表为准；仅在 action_planning（措施计划）时翻转（乐观守卫——验证失败回整改的问题
//   已在 rectifying，不再重复翻）；
// - 提交验证的前提（D9、ACTION-03、确认记录第 2 节第 21 项）：validateReadyForVerification 纯校验函数
//   单独导出——全部措施 completed（已完成）、每条有执行说明、每条至少一条证据附件，且确认单已生效；
//   缺项逐条报出（返回缺项清单、不写库、不因业务缺项抛异常——工单 06 复用，签名稳定后不回改）；
// - 边界：措施在问题关闭前可增改（记事件）；问题关闭后只读；根因批准不锁措施（锁定只及根因与分析说明
//   ——domain-002 第 4 条字面——批准后仍可增改措施）；
// - 证据附件（义务⑦⑩）：上传照确认单附件先例（类型白名单与 20MB（兆字节）上限沿评估证据的同一份
//   EVIDENCE_MEDIA_TYPES/EVIDENCE_MAX_BYTES）；下载与预览的受控打开带路径归属校验（文件必须属于路径中的
//   措施标识——R14（第 14 轮）规格轴存疑①）并记操作日志（动作沿用 evidence.download、对象类型
//   corrective_action——登记后连同 M2（里程碑 2，计划与执行）两类共五类业务对象；权限码 evidence.download
//   在接口层 requirePermission 先判）。存档落盘/落库与受控打开的机械段自 R14（第 14 轮）起走存档共用件
//   archive-file-service（三处复抄收拢：评估证据、确认单附件、措施执行证据）。
// 报错走共用映射口径：被拒绝 400（ActionRejected）、找不到 404（ActionNotFound）；原因放消息。
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, businessEvent, correctiveAction, fileLink, issue, problemConfirmation, rootCause, storedFile,
} from '../db/schema'
import {
  EVIDENCE_MEDIA_TYPES, checkArchiveUploadFile, mediaTypeExtension, openArchiveFile, saveArchiveFile,
} from './archive-file-service'
import {
  actionExecutionStatusLabel, actionTypeLabel,
} from './issue-labels'
import { recordOperation } from './operation-log-service'
import type { PlanActor } from './plan-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class ActionRejected extends Error {}
/** 目标问题或措施不存在（接口层转 404） */
export class ActionNotFound extends Error {}

function reject(message: string): never {
  throw new ActionRejected(message)
}

// ---------- 装载与共用校验 ----------

/** 加载一条可办理措施的问题；不存在/标识不合法抛「找不到」，未入账、已撤销、已关闭给可读拒绝（关闭后只读） */
function loadIssueOrThrow(db: Dbx, issueId: number): typeof issue.$inferSelect {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new ActionNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject('该问题还未入账（草稿由评估页管理），不能办理措施')
  if (row.ledgerStatus === 'withdrawn') reject('问题已受控撤销，措施不再可办理')
  if (row.status === 'closed') reject('问题已关闭，措施只读（问题关闭后不得增改——重开属后续受控流程，当前不提供）')
  return row
}

/** 加载一条措施与其根因；措施不存在抛「找不到」 */
function loadActionOrThrow(db: Dbx, actionId: number): { action: typeof correctiveAction.$inferSelect; cause: typeof rootCause.$inferSelect } {
  if (!Number.isInteger(actionId) || actionId <= 0) throw new ActionNotFound(`措施标识必须是正整数，收到「${String(actionId)}」`)
  const [action] = db.select().from(correctiveAction).where(eq(correctiveAction.id, actionId)).limit(1).all()
  if (!action) throw new ActionNotFound(`措施 ${actionId} 不存在`)
  const [cause] = db.select().from(rootCause).where(eq(rootCause.id, action.rootCauseId)).limit(1).all()
  if (!cause) throw new ActionNotFound(`措施 ${actionId} 指向的根因条目不存在（异常状态）`)
  return { action, cause }
}

// ---------- 业务事件（对象类型 corrective_action——R12（第 12 轮）对齐点：措施级事件各归各类型） ----------

/** 记一条措施业务事件（对象类型 corrective_action——白名单见 rectification-object-types.ts；
 *  关闭归档的全程快照事件并集自工单 05 起含该类型——closure-service 的 closeAndArchiveTx） */
function recordActionEvent(db: Dbx, event: {
  objectId: number
  action: string
  actor: PlanActor
  now: string
  comment?: string | null
  snapshot?: unknown
}): void {
  db.insert(businessEvent).values({
    objectType: 'corrective_action',
    objectId: event.objectId,
    action: event.action,
    contentRevision: null,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: 'completed',
    comment: event.comment ?? null,
    assignedTo: null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

// ---------- 制定（createAction：只能挂在已批准的根因下） ----------

/** 制措施的入参（接口层透传 body；形状校验在这里） */
export interface ActionCreateInput {
  rootCauseId?: unknown
  actionType?: unknown
  description?: unknown
}

/**
 * 制定措施（工单 05 验收「制定」条；权限 rectify.execute 在接口层判）：
 * - 前提：问题已入账未关闭且根因已批准（root_approval_status=approved——未批准先走根因填报与审批）；
 *   根因条目必须属于这个问题（外键天然约束之外的服务层归属校验）；
 * - action_type 限 corrective（纠正）/preventive（预防）——ck_action_type 兜底；描述必填；
 * - 排序按根因内既有最大值递增（sortOrder 服务端赋值）；
 * - 记 action_created 业务事件（对象类型 corrective_action）；根因批准不锁措施（domain-002 第 4 条字面
 *   只锁根因与分析说明）——批准后仍可增改。
 */
export function createAction(db: Dbx, actor: PlanActor, issueId: number, input: ActionCreateInput, now: string): ActionIssueView {
  const row = loadIssueOrThrow(db, issueId)
  if (row.rootApprovalStatus !== 'approved')
    reject('根因还没批准，不能制定措施（措施只能挂在已批准的根因下——先由整改责任人填报并提交、单位领导批准）')
  const rootCauseId = Number(input.rootCauseId)
  if (!Number.isInteger(rootCauseId) || rootCauseId <= 0)
    reject(`根因条目标识必须是正整数，收到「${String(input.rootCauseId)}」`)
  const [cause] = db.select().from(rootCause).where(eq(rootCause.id, rootCauseId)).limit(1).all()
  if (!cause || cause.issueId !== row.id)
    throw new ActionNotFound(`根因条目 ${String(input.rootCauseId)} 不属于这个问题（刷新后重试）`)
  const actionType = input.actionType
  if (actionType !== 'corrective' && actionType !== 'preventive')
    reject('措施类型必须是 corrective（纠正）或 preventive（预防）——纠正针对已发生的不符合、预防针对潜在的不符合')
  const description = typeof input.description === 'string' ? input.description.trim() : ''
  if (!description) reject('措施描述必填')

  return db.transaction((tx) => {
    const d = asDb(tx)
    const siblings = d.select({ sortOrder: correctiveAction.sortOrder }).from(correctiveAction)
      .where(eq(correctiveAction.rootCauseId, cause.id)).all()
    const sortOrder = siblings.reduce((max, s) => Math.max(max, s.sortOrder), 0) + 1
    const inserted = d.insert(correctiveAction).values({
      rootCauseId: cause.id,
      sortOrder,
      actionType,
      description,
      executionStatus: 'planned',
      createdAt: now,
      updatedAt: now,
    }).run()
    const actionId = Number(inserted.lastInsertRowid)
    recordActionEvent(d, {
      objectId: actionId,
      action: 'action_created',
      actor,
      now,
      snapshot: {
        issueId: row.id,
        rootCauseId: cause.id,
        rootCauseSortOrder: cause.sortOrder,
        actionType,
        actionTypeLabel: actionTypeLabel(actionType),
        description,
        sortOrder,
        executionStatus: 'planned',
      },
    })
    return getActionView(d, row.id)
  })
}

// ---------- 修改（updateAction：问题关闭前可增改；关闭后只读） ----------

/** 修改措施的入参（省略的键＝本次不动） */
export interface ActionUpdateInput {
  actionType?: unknown
  description?: unknown
  /** 执行说明（随执行维护）；显式 null＝清空 */
  executionNote?: unknown
}

/**
 * 修改措施（工单 05 验收「边界」条；权限 rectify.execute 在接口层判）：问题关闭前可增改（记事件），
 * 问题关闭后只读（loadIssueOrThrow 拦）；根因批准不锁措施。措施类型/描述/执行说明三项选择性修改；
 * 描述不可清空；执行说明可写可清（D9 的「每条有执行说明」在提交验证前提校验把关，不在保存时强制）。
 * 记 action_updated 业务事件（旧值留事件快照）。
 */
export function updateAction(db: Dbx, actor: PlanActor, actionId: number, input: ActionUpdateInput, now: string): ActionIssueView {
  const { action, cause } = loadActionOrThrow(db, actionId)
  const row = loadIssueOrThrow(db, cause.issueId)

  const patch: Partial<typeof correctiveAction.$inferInsert> = {}
  const changes: Record<string, unknown> = {}
  if (input.actionType !== undefined) {
    if (input.actionType !== 'corrective' && input.actionType !== 'preventive')
      reject('措施类型必须是 corrective（纠正）或 preventive（预防）')
    patch.actionType = input.actionType
    changes.actionType = input.actionType
  }
  if (input.description !== undefined) {
    const description = typeof input.description === 'string' ? input.description.trim() : ''
    if (!description) reject('措施描述必填（不能清空）')
    patch.description = description
    changes.description = description
  }
  if (input.executionNote !== undefined) {
    if (input.executionNote !== null && typeof input.executionNote !== 'string')
      reject('执行说明必须是文本（可空——null 或空串清空）')
    const note = typeof input.executionNote === 'string' ? input.executionNote.trim() : ''
    patch.executionNote = note || null
    changes.executionNote = patch.executionNote
  }
  if (Object.keys(patch).length === 0)
    reject('没有要修改的内容（至少给一项：措施类型、措施描述、执行说明）')

  return db.transaction((tx) => {
    const d = asDb(tx)
    // 乐观守卫：corrective_action 没有 updated_revision 列——以 updated_at 兜底（同刻并发由 SQLite（嵌入式单文件数据库）单写者串行化）
    const updated = d.update(correctiveAction).set({ ...patch, updatedAt: now })
      .where(and(eq(correctiveAction.id, action.id), eq(correctiveAction.updatedAt, action.updatedAt))).run()
    if (updated.changes === 0) reject('措施刚被他人改动，本次修改未生效，请刷新后重试')
    recordActionEvent(d, {
      objectId: action.id,
      action: 'action_updated',
      actor,
      now,
      snapshot: {
        previous: { actionType: action.actionType, description: action.description, executionNote: action.executionNote },
        changes,
        executionStatus: action.executionStatus,
      },
    })
    return getActionView(d, cause.issueId)
  })
}

// ---------- 执行流转（transitionAction：不可跳级＋completed_at＋首条执行中的状态联动） ----------

/** 流转入参（to＝目标状态；executionNote 可选——完成时顺带补执行说明，也可单独用 updateAction 维护） */
export interface ActionTransitionInput {
  to?: unknown
  executionNote?: unknown
}

/** 流转邻接表：planned→in_progress→completed（不可跳级；completed 为终态） */
const NEXT_EXECUTION_STATUS: Record<string, string | undefined> = {
  planned: 'in_progress',
  in_progress: 'completed',
  completed: undefined,
}

/**
 * 执行流转（工单 05 验收「执行流转」「状态联动」条；权限 rectify.execute 在接口层判）：
 * - to 只收 in_progress（执行中）/completed（已完成）且必须恰是下一态——planned（待执行）直提 completed
 *   （已完成）是跳级被拒（ACTION-03「不可跳级」）；completed 为终态，不能再流转；
 * - 同一事务：execution_status 翻转（乐观守卫带旧状态与 updated_at）；转 completed 时 completed_at 记
 *   实际完成事实（本服务的 now）；带 executionNote 时顺带落执行说明；
 * - 首条措施转 in_progress 且问题还在 action_planning（措施计划）时，issue.status 联动转 rectifying
 *   （整改中）——办理状态映射（规格「办理状态映射」表；乐观守卫，验证失败回整改的问题已在此态不重复翻）；
 * - 每次流转记业务事件（对象类型 corrective_action——action_started（转执行中）/action_completed（转完成），
 *   快照带 from/to、完成时刻与联动后的问题状态）。
 */
export function transitionAction(db: Dbx, actor: PlanActor, actionId: number, input: ActionTransitionInput, now: string): ActionIssueView {
  const { action, cause } = loadActionOrThrow(db, actionId)
  const row = loadIssueOrThrow(db, cause.issueId)
  const to = input.to
  if (to !== 'in_progress' && to !== 'completed')
    reject('流转目标必须是 in_progress（执行中）或 completed（已完成）')
  const next = NEXT_EXECUTION_STATUS[action.executionStatus]
  if (next === undefined)
    reject(`措施已完成（${actionExecutionStatusLabel(action.executionStatus)}），不能再流转`)
  if (to !== next)
    reject(action.executionStatus === 'planned'
      ? '执行状态不可跳级：待执行的措施先转「执行中」，再转「已完成」——planned（待执行）→in_progress（执行中）→completed（已完成）'
      : `措施当前是「${actionExecutionStatusLabel(action.executionStatus)}」，流转目标应是 completed（已完成）`)
  // 顺带执行说明的清空口径（R14（第 14 轮）规格轴存疑②——与 updateAction「显式 null 才清空」对称）：
  // 缺省或空串＝不动已有说明；非空＝更新；显式 null＝清空
  let note: string | null | undefined
  if (input.executionNote === null) {
    note = null
  } else if (typeof input.executionNote === 'string') {
    const text = input.executionNote.trim()
    if (text) note = text
  } else if (input.executionNote !== undefined) {
    reject('执行说明必须是文本（可空——空串不动、null 清空）')
  }

  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = d.update(correctiveAction).set({
      executionStatus: to,
      ...(to === 'completed' ? { completedAt: now } : {}),
      ...(note !== undefined ? { executionNote: note } : {}),
      updatedAt: now,
    }).where(and(
      eq(correctiveAction.id, action.id),
      eq(correctiveAction.executionStatus, action.executionStatus),
      eq(correctiveAction.updatedAt, action.updatedAt),
    )).run()
    if (updated.changes === 0) reject('措施的执行状态刚被他人改动，请刷新后重试')
    // 首条措施转执行中：issue.status 联动转 rectifying（仅 action_planning 时翻——乐观守卫照先例）
    let issueStatusAfter = row.status
    if (to === 'in_progress' && row.status === 'action_planning') {
      const flipped = d.update(issue).set({
        status: 'rectifying',
        updatedAt: now,
        updatedRevision: row.updatedRevision + 1,
      }).where(and(
        eq(issue.id, row.id),
        eq(issue.status, 'action_planning'),
        eq(issue.updatedRevision, row.updatedRevision),
      )).run()
      if (flipped.changes === 0) reject('问题的办理状态刚被他人改动，本次流转未生效，请刷新后重试')
      issueStatusAfter = 'rectifying'
    }
    recordActionEvent(d, {
      objectId: action.id,
      action: to === 'in_progress' ? 'action_started' : 'action_completed',
      actor,
      now,
      snapshot: {
        from: action.executionStatus,
        to,
        completedAt: to === 'completed' ? now : null,
        executionNote: note !== undefined ? note : action.executionNote,
        issueStatusAfter,
      },
    })
    return getActionView(d, cause.issueId)
  })
}

// ---------- 提交验证的前提校验（D9：纯校验函数单独导出——工单 06 复用，不写库） ----------

/** 前提校验的结果：ready＝全部满足；missing＝缺项清单（逐条报出，每条是一句可读中文） */
export interface VerifyReadiness {
  ready: boolean
  missing: string[]
}

/**
 * 提交验证材料的前提校验（工单 05 验收「提交验证前提」条；D9、确认记录第 2 节第 21 项）：
 * 全部措施 completed（已完成）、每条有执行说明、每条至少一条证据附件，且确认单已生效；缺项逐条报出。
 * 纯校验——只读库、不写库、不因业务缺项抛异常（问题不存在仍按「找不到」形态抛出——读类异常）；
 * 一条措施都没有按缺项报出（「全部措施完成」不按空集放行——没有措施就没有可验证的整改事实）。
 * 工单 06 提交验证材料时复用本函数（签名稳定后不回改）；页面预检接口 GET /api/issues/[id]/verify-readiness。
 */
export function validateReadyForVerification(db: Dbx, issueId: number): VerifyReadiness {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new ActionNotFound(`问题 ${issueId} 不存在`)
  const missing: string[] = []
  // 确认单已生效（一对一——不存在或未生效都是缺项）
  const [confirmation] = db.select({ id: problemConfirmation.id, status: problemConfirmation.status })
    .from(problemConfirmation).where(eq(problemConfirmation.issueId, row.id)).limit(1).all()
  if (!confirmation || confirmation.status !== 'effective')
    missing.push('现场问题确认单未生效（提交验证材料前确认单须已签认生效）')
  const causes = db.select({ id: rootCause.id }).from(rootCause)
    .where(eq(rootCause.issueId, row.id)).orderBy(asc(rootCause.sortOrder), asc(rootCause.id)).all()
  const actions = causes.length
    ? db.select().from(correctiveAction)
        .where(inArray(correctiveAction.rootCauseId, causes.map((c) => c.id)))
        .orderBy(asc(correctiveAction.sortOrder), asc(correctiveAction.id)).all()
    : []
  if (actions.length === 0)
    missing.push('还没有制定任何措施（在已批准的根因下制定纠正/预防措施并执行完成后才能提交验证材料）')
  for (const action of actions) {
    const label = `措施「${action.description}」（${actionTypeLabel(action.actionType)}）`
    if (action.executionStatus !== 'completed')
      missing.push(`${label}还未完成（当前「${actionExecutionStatusLabel(action.executionStatus)}」——待执行→执行中→已完成逐级流转）`)
    if (!action.executionNote || !action.executionNote.trim())
      missing.push(`${label}缺执行说明（执行情况随执行维护）`)
    const evidence = db.select({ id: fileLink.id }).from(fileLink)
      .where(and(
        eq(fileLink.objectType, 'corrective_action'),
        eq(fileLink.usage, 'evidence'),
        eq(fileLink.objectId, action.id),
      )).all()
    if (evidence.length === 0)
      missing.push(`${label}没有证据附件（至少上传一条执行证据）`)
  }
  return { ready: missing.length === 0, missing }
}

// ---------- 证据附件（义务⑦⑩：file_link 对象类型 corrective_action、用途 evidence） ----------

/** 证据上传的入参（multipart（多部分表单）解析后由接口层拼好） */
export interface ActionEvidenceInput {
  originalName: string
  mediaType?: string
  data: Buffer
}

/** 一条执行证据的展示视图 */
export interface ActionEvidenceView {
  /** stored_file 行标识（下载与预览用它） */
  fileId: number
  fileName: string
  mediaType: string
  mediaTypeLabel: string
  byteSize: number
  uploadedByName: string | null
  uploadedAt: string
}

/**
 * 上传执行证据（工单 05 验收「执行流转」条——证据随执行维护；权限 rectify.execute 在接口层判）：
 * 问题关闭前可传（关闭后只读）；文件入存档根目录下「对象＋日期」子目录（actions/<措施标识>/<年-月-日>/，
 * ADR-0002（架构决策记录第 2 号）配套体系「附件存储」行），元数据入 stored_file、关联入 file_link
 * （对象类型 corrective_action、用途 evidence（证据）——content_revision 列对措施无版本可绑，固定 1）；
 * 类型白名单与 20MB（兆字节）上限沿评估证据的同一份（EVIDENCE_MEDIA_TYPES/EVIDENCE_MAX_BYTES——不另写一份）；
 * 记 evidence_uploaded 业务事件（对象类型 corrective_action）。落盘与落库（临时文件→二传守卫→事务→归位→
 * 失败撤销）自 R14（第 14 轮）起走存档共用件 saveArchiveFile（三处复抄收拢，行为不变；归位失败撤销库行
 * ——不留下「元数据在、文件不在」的中间态）。
 */
export function uploadActionEvidence(db: Dbx, actor: PlanActor, actionId: number, file: ActionEvidenceInput, now: string): ActionEvidenceView {
  const { cause } = loadActionOrThrow(db, actionId)
  loadIssueOrThrow(db, cause.issueId)

  // 五检（内容缺失/文件名/空文件/上限/白名单）走存档共用件（M3（里程碑 3，整改闭环）里程碑末清理——四份同构收拢，文案逐字不变）
  const { name, mediaType } = checkArchiveUploadFile(
    file, { contentNoun: '证据文件', fileNoun: '证据文件', typeNoun: '证据' }, ActionRejected,
  )

  // 扩展段按媒体类型反查（走 evidence-service 的单一来源反查，不复抄映射表）；
  // 落盘与落库走存档共用件 saveArchiveFile（R14（第 14 轮）必改 3 收拢）
  const ext = mediaTypeExtension(mediaType) ?? ''
  const saved = saveArchiveFile(db, {
    rejected: ActionRejected,
    dirKind: 'actions',
    dirObjectId: actionId,
    linkObjectType: 'corrective_action',
    linkObjectId: actionId,
    usage: 'evidence',
    contentRevision: 1,
    objectNoun: '措施',
    fileNoun: '证据',
    logTag: '[措施]',
    actorId: actor.id,
    onInserted: (d, fileId) => {
      recordActionEvent(d, {
        objectId: actionId,
        action: 'evidence_uploaded',
        actor,
        now,
        snapshot: { fileName: name, fileId, byteSize: file.data.length, mediaType },
      })
    },
  }, { originalName: name, mediaType, data: file.data, ext }, now)

  return {
    fileId: saved.fileId,
    fileName: name,
    mediaType,
    mediaTypeLabel: EVIDENCE_MEDIA_TYPES[mediaType] ?? mediaType,
    byteSize: file.data.length,
    uploadedByName: actor.displayName ?? actor.account,
    uploadedAt: now,
  }
}

/**
 * 执行证据的受控预览与下载（工单 05 验收「证据下载」条——义务⑦）：按文件标识定位——只接受标识、
 * 不接受任何路径；存档路径由服务端从库里取并限定在存档根目录之内（路径越界与文件缺失都按「找不到」404）；
 * 路径归属校验（R14（第 14 轮）规格轴存疑①）：文件所属措施必须就是路径中的措施标识——不属于按
 * 「找不到」404 拒（可读原因），路径语义不再虚设。数据范围＝仅权限码（evidence.download 在接口层
 * requirePermission 先判；不做任务成员范围校验——那是评估证据的口径）。发送在接口层；成功记操作日志
 * （动作沿用 evidence.download、对象类型 corrective_action、对象为措施标识——发送前已落）。
 * 定位与资源层受控走存档共用件 openArchiveFile（R14（第 14 轮）必改 3 收拢，行为不变）。
 */
export function openActionEvidence(db: Dbx, actor: PlanActor, actionId: number, fileId: number, disposition: 'inline' | 'attachment' = 'attachment'): {
  absolutePath: string
  fileName: string
  mediaType: string
  byteSize: number
  actionId: number
  issueId: number
} {
  const opened = openArchiveFile(db, fileId, {
    missing: ActionNotFound,
    fileNoun: '证据',
    linkObjectType: 'corrective_action',
    usage: 'evidence',
    linkMissingMessage: (id) => `证据文件 ${id} 没有措施证据关联（不是措施的执行证据）`,
  })
  // 路径归属校验：fileId 所属对象＝路径中的措施标识（不属于则 404——可读原因）
  if (!Number.isInteger(actionId) || actionId !== opened.link.objectId)
    throw new ActionNotFound(`证据文件 ${fileId} 不属于措施 ${String(actionId)}（下载路径与文件归属不一致，请从措施自己的证据清单打开）`)
  const [action] = db.select().from(correctiveAction).where(eq(correctiveAction.id, opened.link.objectId)).limit(1).all()
  if (!action) throw new ActionNotFound(`证据文件 ${fileId} 指向的措施不存在`)
  const [cause] = db.select().from(rootCause).where(eq(rootCause.id, action.rootCauseId)).limit(1).all()
  if (!cause) throw new ActionNotFound(`证据文件 ${fileId} 指向的根因条目不存在（异常状态）`)

  // 下载与预览记操作日志（动作沿用 evidence.download——规格「操作日志」节；对象为措施标识）
  recordOperation(db, {
    actorId: actor.id,
    actor: { account: actor.account, displayName: actor.displayName },
    action: 'evidence.download',
    objectType: 'corrective_action',
    objectId: action.id,
    result: 'success',
    details: { fileName: opened.file.originalName, fileId, disposition },
  })
  return {
    absolutePath: opened.absolutePath,
    fileName: opened.file.originalName,
    mediaType: opened.file.mediaType,
    byteSize: opened.file.byteSize,
    actionId: action.id,
    issueId: cause.issueId,
  }
}

// ---------- 视图（整改办理页措施区块与台账详情措施区块共用） ----------

/** 一条措施的展示行（含证据清单与该措施的事件轨迹） */
export interface ActionRowView {
  id: number
  sortOrder: number
  actionType: string
  actionTypeLabel: string
  description: string
  executionStatus: string
  executionStatusLabel: string
  executionNote: string | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
  evidence: ActionEvidenceView[]
  events: { id: number; action: string; actorName: string; occurredAt: string; comment: string | null }[]
}

/** 按根因分组的一组措施（页面按根因分组列出） */
export interface ActionGroupView {
  rootCauseId: number
  sortOrder: number
  description: string
  basis: string | null
  actions: ActionRowView[]
}

/** 措施视图：问题的办理口径（含当前期限——措施无独立期限）＋按根因分组的措施＋前提校验结果＋动作可用口径 */
export interface ActionIssueView {
  issueId: number
  number: string
  status: string
  rootApprovalStatus: string
  /** 问题的当前期限（责任部门与完成日期继承问题——措施不设独立期限列，「字段撑不住」清单第 4 条） */
  dueOn: string | null
  originalDueOn: string | null
  groups: ActionGroupView[]
  /** 提交验证材料的前提校验（纯现算——D9 缺项清单同页展示） */
  readiness: VerifyReadiness
  /** 动作可用口径（页面按钮显隐共用；服务端校验不依赖显隐——权限码另在接口层判） */
  can: {
    /** 制定/修改/流转/传证据（问题未关闭且根因已批准——权限 rectify.execute 在接口层判） */
    edit: boolean
  }
}

function actionRowOf(db: Dbx, action: typeof correctiveAction.$inferSelect): ActionRowView {
  const evidenceRows = db.select({ link: fileLink, file: storedFile })
    .from(fileLink)
    .innerJoin(storedFile, eq(fileLink.fileId, storedFile.id))
    .where(and(
      eq(fileLink.objectType, 'corrective_action'),
      eq(fileLink.usage, 'evidence'),
      eq(fileLink.objectId, action.id),
    )).orderBy(asc(fileLink.id)).all()
  const uploaderIds = [...new Set(evidenceRows.map((r) => r.link.createdBy).filter((id): id is number => id !== null))]
  const names = new Map<number, string | null>(uploaderIds.length
    ? db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
        .where(inArray(appUser.id, uploaderIds)).all().map((u) => [u.id, u.displayName])
    : [])
  const events = db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'corrective_action'), eq(businessEvent.objectId, action.id)))
    .orderBy(asc(businessEvent.id)).all()
    .map((event) => {
      let actorName = ''
      try {
        actorName = (JSON.parse(event.actorSnapshotJson) as { displayName?: string }).displayName ?? ''
      } catch {
        actorName = ''
      }
      return { id: event.id, action: event.action, actorName, occurredAt: event.occurredAt, comment: event.comment }
    })
  return {
    id: action.id,
    sortOrder: action.sortOrder,
    actionType: action.actionType,
    actionTypeLabel: actionTypeLabel(action.actionType),
    description: action.description,
    executionStatus: action.executionStatus,
    executionStatusLabel: actionExecutionStatusLabel(action.executionStatus),
    executionNote: action.executionNote,
    completedAt: action.completedAt,
    createdAt: action.createdAt,
    updatedAt: action.updatedAt,
    evidence: evidenceRows.map((r) => ({
      fileId: r.file.id,
      fileName: r.file.originalName,
      mediaType: r.file.mediaType,
      mediaTypeLabel: EVIDENCE_MEDIA_TYPES[r.file.mediaType] ?? r.file.mediaType,
      byteSize: r.file.byteSize,
      uploadedByName: r.link.createdBy !== null ? names.get(r.link.createdBy) ?? null : null,
      uploadedAt: r.link.createdAt,
    })),
    events,
  }
}

/** 组装措施视图（GET /api/issues/[id]/actions 的数据源） */
export function getActionView(db: Dbx, issueId: number): ActionIssueView {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new ActionNotFound(`问题 ${issueId} 不存在`)
  const causes = db.select().from(rootCause).where(eq(rootCause.issueId, row.id))
    .orderBy(asc(rootCause.sortOrder), asc(rootCause.id)).all()
  const groups: ActionGroupView[] = causes.map((cause) => ({
    rootCauseId: cause.id,
    sortOrder: cause.sortOrder,
    description: cause.description,
    basis: cause.basis,
    actions: db.select().from(correctiveAction).where(eq(correctiveAction.rootCauseId, cause.id))
      .orderBy(asc(correctiveAction.sortOrder), asc(correctiveAction.id)).all()
      .map((action) => actionRowOf(db, action)),
  }))
  return {
    issueId: row.id,
    number: row.number,
    status: row.status,
    rootApprovalStatus: row.rootApprovalStatus,
    dueOn: row.dueOn,
    originalDueOn: row.originalDueOn,
    groups,
    readiness: validateReadyForVerification(db, row.id),
    can: {
      edit: row.ledgerStatus === 'registered' && row.status !== 'closed' && row.rootApprovalStatus === 'approved',
    },
  }
}

// ---------- 台账详情的轻量摘要（R14（第 14 轮）判断题⑥处置·M3（里程碑 3，整改闭环）里程碑末清理落地）： ----------
// ---------- 台账详情措施区块只要分组与计数——不再连带 getActionView 现算 readiness 与逐措施证据/事件清单 ----------

/** 台账详情「措施与执行」区块的摘要行（工单 05 点亮：类型、描述、执行状态、执行说明、完成时刻与证据件数。
 *  自 M3（里程碑 3，整改闭环）里程碑末清理起从 issue-ledger-service 移入本文件（轻量装载与类型同处），
 *  issue-ledger-service 转口再导出——页面与测试的导入路径不变） */
export interface ActionSummaryRow {
  id: number
  actionTypeLabel: string
  description: string
  executionStatusLabel: string
  executionNote: string | null
  completedAt: string | null
  /** 证据件数（file_link 对象类型 corrective_action、用途 evidence（证据）的关联行数） */
  evidenceCount: number
}

/** 台账详情「措施与执行」区块的按根因分组（办理入口在整改办理页，台账只读展示） */
export interface ActionSummaryGroup {
  rootCauseId: number
  sortOrder: number
  description: string
  basis: string | null
  actions: ActionSummaryRow[]
}

/** 轻量摘要装载（台账详情措施区块的数据源）：分组与排序口径同 getActionView，证据只取按措施分组的
 *  批量计数（全量视图会为每条措施现拉全部证据行与上传人名并逐措施查事件——台账摘要用不到），
 *  也不连带现算 validateReadyForVerification（那是整改办理页预检与提交验证的口径） */
export function getActionSummaryGroups(db: Dbx, issueId: number): ActionSummaryGroup[] {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select({ id: issue.id }).from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new ActionNotFound(`问题 ${issueId} 不存在`)
  const causes = db.select().from(rootCause).where(eq(rootCause.issueId, row.id))
    .orderBy(asc(rootCause.sortOrder), asc(rootCause.id)).all()
  if (causes.length === 0) return []
  const actions = db.select().from(correctiveAction)
    .where(inArray(correctiveAction.rootCauseId, causes.map((c) => c.id)))
    .orderBy(asc(correctiveAction.sortOrder), asc(correctiveAction.id)).all()
  // 证据件数按措施分组批量计数（对象类型 corrective_action、用途 evidence——与全量视图的关联口径同一份）
  const actionIds = actions.map((a) => a.id)
  const counts = new Map<number, number>(actionIds.length
    ? db.select({ objectId: fileLink.objectId, n: sql<number>`count(*)` }).from(fileLink)
        .where(and(
          eq(fileLink.objectType, 'corrective_action'),
          eq(fileLink.usage, 'evidence'),
          inArray(fileLink.objectId, actionIds),
        )).groupBy(fileLink.objectId).all().map((r) => [r.objectId, Number(r.n)])
    : [])
  return causes.map((cause) => ({
    rootCauseId: cause.id,
    sortOrder: cause.sortOrder,
    description: cause.description,
    basis: cause.basis,
    actions: actions.filter((a) => a.rootCauseId === cause.id).map((a) => ({
      id: a.id,
      actionTypeLabel: actionTypeLabel(a.actionType),
      description: a.description,
      executionStatusLabel: actionExecutionStatusLabel(a.executionStatus),
      executionNote: a.executionNote,
      completedAt: a.completedAt,
      evidenceCount: counts.get(a.id) ?? 0,
    })),
  }))
}
