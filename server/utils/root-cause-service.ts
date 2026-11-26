// 根因分析服务（M3（里程碑 3，整改闭环）工单 04，RCA-01、RCA-02、domain-001 第 4 条、domain-002 第 4 条、
// 义务⑥⑪、D1）：
// 口径唯一全列处＝.scratch/rect-m3/spec.md「根因分析与观察项处置（工单 04）」节，此处只摘服务侧行为：
// - 分析填报（RCA-01）：issue.root_analysis_json 存分析方法（5Why（五问法）/鱼骨图/自由分析——辅助方式与
//   指引，人工判断为准，不做画板）、过程、分析人员、证据依据说明；根因条目入 root_cause（描述、依据、
//   排序——一个问题多条，domain-001 第 4 条）；排序由保存时清单顺序落 sortOrder（服务端赋值，不信客户端序号）；
// - 编辑窗：仅 root_analysis 阶段且 root_approval_status 为 draft（草稿）或 returned（已退回）可保存——
//   提交后至审批办结前（submitted）与批准后（approved）一律拒改；
// - 整体审批（RCA-02、确认记录第 8 项）：整改责任人提交（rectify.execute 在接口层判）——root_approval_status
//   转 submitted、写 root_submitted_by/at；rectify_workflow 流程快照（配置标识、修订号、节点）记业务事件
//   （issue 无快照列——「字段撑不住」清单第 9 条）；单位领导（D1：持 rectify.approve，接口层判——同树校验
//   不做，沿工单 03 延期审批同款取舍：D2 的树校验规格明文只落在确认单核对/签认）通过（approved＋
//   root_approved_by/at）或退回（returned＋意见必填入 root_approval_comment）；退回可补充后重提，
//   历次提交与意见留业务事件；
// - 批准后锁定（domain-002 第 4 条、设计 10 节「批准后根因不增删改」）：root_analysis_json 与 root_cause
//   条目不得增删改——本服务全部写路径校验（批准后栏目的增/改/删各拒）；批准后 issue.status 转
//   action_planning（办理状态映射以规格「办理状态映射」表为准）；
// - 事件（义务⑩）：分析保存、提交、通过、退回各记业务事件，对象类型 issue、动作前缀 root_（台账详情的
//   办理时间线与根因区块共用同一份）；提交记 pending 待办，assignedTo＝按流程快照权限码＋同问题责任单位
//   树筛出的第一个在用用户（票面口径——沿用确认单先例）；退回给提交人留 pending 待办，重提/办结时置完成。
// 报错走共用映射口径：被拒绝 400（RootCauseRejected）、找不到 404（RootCauseNotFound）；原因放消息。
import { and, asc, eq, like } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { appUser, businessEvent, issue, rootCause } from '../db/schema'
import {
  observationDispositionStatusLabel, rootApprovalStatusLabel, rootCauseMethodLabel,
} from './issue-labels'
import { loadActiveWorkflowSetting, type WorkflowNodesSnapshot } from './setting-service'
import { usersWithPermission, type PlanActor } from './plan-service'
import { orgOfUser, sameTree } from './confirmation-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class RootCauseRejected extends Error {}
/** 目标问题不存在（接口层转 404） */
export class RootCauseNotFound extends Error {}

function reject(message: string): never {
  throw new RootCauseRejected(message)
}

// ---------- 分析内容（issue.root_analysis_json 的形状） ----------

/** 根因分析方法词表（RCA-01：三种辅助方式——指引在页面按方法展示，不存库） */
export type RootCauseMethod = 'five_why' | 'fishbone' | 'free'

const ROOT_CAUSE_METHODS: RootCauseMethod[] = ['five_why', 'fishbone', 'free']

/** 分析内容（root_analysis_json 的形状）：方法、过程、分析人员、证据依据说明＋保存事实 */
export interface RootAnalysisContent {
  method: RootCauseMethod
  /** 分析过程（文本——5Why（五问法）逐问、鱼骨图分类要点或自由叙述都记在这里） */
  process: string
  /** 分析人员（姓名——填报人可填实际参与分析的人员，不必是本人） */
  analyst: string
  /** 证据依据说明（可空——引用的记录、数据与访谈线索） */
  evidenceNote: string
  /** 最近一次保存的时刻（零时区时间串） */
  savedAt: string
  /** 最近一次保存人（业务事件快照同款的人员摘要） */
  savedBy: { id: number; account: string; displayName: string | null }
}

function safeParse(json: string | null): unknown {
  try {
    return json ? JSON.parse(json) : null
  } catch {
    return null
  }
}

/** 解析分析内容；空对象（默认值 '{}'——还没填报过）按 null 返回 */
function parseAnalysis(json: string): RootAnalysisContent | null {
  const parsed = safeParse(json) as Partial<RootAnalysisContent> | null
  if (!parsed || typeof parsed !== 'object' || !parsed.method) return null
  return {
    method: (ROOT_CAUSE_METHODS as string[]).includes(String(parsed.method)) ? parsed.method as RootCauseMethod : 'free',
    process: typeof parsed.process === 'string' ? parsed.process : '',
    analyst: typeof parsed.analyst === 'string' ? parsed.analyst : '',
    evidenceNote: typeof parsed.evidenceNote === 'string' ? parsed.evidenceNote : '',
    savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
    savedBy: parsed.savedBy && typeof parsed.savedBy === 'object'
      ? {
          id: Number((parsed.savedBy as { id?: unknown }).id) || 0,
          account: String((parsed.savedBy as { account?: unknown }).account ?? ''),
          displayName: (parsed.savedBy as { displayName?: unknown }).displayName as string | null,
        }
      : { id: 0, account: '', displayName: null },
  }
}

// ---------- 流程配置（义务⑪：rectify_workflow——与延期审批共用；快照记业务事件） ----------

/** 根因审批流程快照（记在业务事件里——issue 无快照列，「字段撑不住」清单第 9 条）；
 *  各流程配置的快照结构同构，类型收在 setting-service 的 WorkflowNodesSnapshot，这里是它的别名 */
export type RootCauseWorkflowSnapshot = WorkflowNodesSnapshot

/** 读当前生效的根因审批流程配置 rectify_workflow（与延期审批共用同一配置）：没有生效配置或缺少带权限的
 *  approve（审批）节点时给可读原因；装载走 setting-service 的共用件 */
export function loadActiveRectifyWorkflow(db: Dbx): { snapshot: RootCauseWorkflowSnapshot; permission: string } | { reason: string } {
  const loaded = loadActiveWorkflowSetting(db, {
    code: 'rectify_workflow',
    name: '根因与延期审批流程配置',
    purpose: '提交根因审批',
    expectedNodes: [{ code: 'approve', label: 'approve（审批）' }],
  })
  if ('reason' in loaded) return { reason: loaded.reason }
  return {
    snapshot: loaded.snapshot,
    permission: loaded.snapshot.nodes.find((n) => n?.code === 'approve')?.permission ?? 'rectify.approve',
  }
}

// ---------- 业务事件（对象类型 issue、动作前缀 root_——台账时间线与根因区块共用） ----------

/** 记一条根因侧的业务事件（对象类型 issue；提交记 pending、通过/保存记 completed、退回给提交人记 pending） */
function recordRootCauseEvent(db: Dbx, event: {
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
    objectType: 'issue',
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

/** 加载一条可办理根因的问题；不存在/标识不合法抛「找不到」，未入账、已撤销、已关闭给可读拒绝 */
function loadIssueOrThrow(db: Dbx, issueId: number): typeof issue.$inferSelect {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new RootCauseNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject('该问题还未入账（草稿由评估页管理），不能办理根因分析')
  if (row.ledgerStatus === 'withdrawn') reject('问题已受控撤销，根因分析不再可办理')
  if (row.status === 'closed') reject('问题已关闭，根因不可再办理')
  return row
}

/**
 * 编辑窗校验（RCA-02「提交后至审批办结前不可编辑」＋domain-002 第 4 条「批准后锁定」）：
 * 仅 root_analysis 阶段且审批状态为 draft（草稿）/returned（已退回）可保存分析内容与条目；
 * submitted（待审批）与 approved（已批准）各给可读拒绝——批准后的锁定由本服务的全部写路径把关。
 */
function assertEditable(row: typeof issue.$inferSelect): void {
  if (row.rootApprovalStatus === 'approved')
    reject('根因已批准（批准后锁定——domain-002 第 4 条）：分析内容与根因条目不得增删改')
  if (row.rootApprovalStatus === 'submitted')
    reject('根因已提交审批（提交后至审批办结前不可编辑）：等单位领导通过或退回后再改——退回后可补充重提')
  if (row.status !== 'root_analysis')
    reject(`问题当前是「${row.status}」办理阶段，根因填报只在根因分析阶段办理（确认单生效后进入）`)
}

// ---------- 填报（saveAnalysis：分析内容＋条目同步） ----------

/** 根因条目的入参形状（PUT body 的 causes 数组一项；id 缺省＝新增） */
export interface RootCauseEntryInput {
  id?: unknown
  description?: unknown
  basis?: unknown
}

/** 分析保存的入参（接口层透传 body；形状校验在这里） */
export interface RootAnalysisInput {
  method?: unknown
  process?: unknown
  analyst?: unknown
  evidenceNote?: unknown
  causes?: unknown
}

/**
 * 保存根因分析（工单 04 验收「分析填报」条；权限 rectify.execute 在接口层判）：
 * 分析内容整体写 root_analysis_json（方法/过程/分析人员/证据依据说明＋保存事实），条目按清单同步——
 * 带 id 的更新、不带 id 的新增、库里有而清单没有的删除；排序按清单顺序落 sortOrder（服务端赋值）。
 * 编辑窗＝root_analysis 阶段且 draft/returned（assertEditable——submitted 与 approved 都拒）；
 * 保存记 root_analysis_saved 业务事件（旧分析快照留事件）。
 */
export function saveAnalysis(db: Dbx, actor: PlanActor, issueId: number, input: RootAnalysisInput, now: string): RootCauseView {
  const row = loadIssueOrThrow(db, issueId)
  assertEditable(row)

  // 入参校验：方法在词表、过程与分析人员必填；条目清单须是数组且每条描述非空
  if (!(ROOT_CAUSE_METHODS as string[]).includes(String(input.method)))
    reject(`分析方法必须是词表里的编码（five_why（5Why（五问法））/fishbone（鱼骨图）/free（自由分析）），收到「${String(input.method)}」`)
  const process = typeof input.process === 'string' ? input.process.trim() : ''
  if (!process) reject('分析过程必填（5Why（五问法）逐问、鱼骨图分类要点或自由叙述记在这里）')
  const analyst = typeof input.analyst === 'string' ? input.analyst.trim() : ''
  if (!analyst) reject('分析人员必填（可填实际参与分析的人员姓名）')
  const evidenceNote = typeof input.evidenceNote === 'string' ? input.evidenceNote.trim() : ''
  if (!Array.isArray(input.causes)) reject('根因条目清单必须是数组（一个问题可有多条根因——domain-001 第 4 条；没有条目传空数组）')
  const entries: { id: number | null; description: string; basis: string }[] = []
  for (const [index, raw] of (input.causes as RootCauseEntryInput[]).entries()) {
    if (raw === null || typeof raw !== 'object') reject(`第 ${index + 1} 条根因条目必须是对象（description（描述）必填、basis（依据）可空）`)
    const description = typeof (raw as RootCauseEntryInput).description === 'string' ? ((raw as RootCauseEntryInput).description as string).trim() : ''
    if (!description) reject(`第 ${index + 1} 条根因条目的描述必填`)
    const basis = typeof (raw as RootCauseEntryInput).basis === 'string' ? ((raw as RootCauseEntryInput).basis as string).trim() : ''
    const idRaw = (raw as RootCauseEntryInput).id
    const id = idRaw === undefined || idRaw === null || idRaw === '' ? null : Number(idRaw)
    if (id !== null && (!Number.isInteger(id) || id <= 0)) reject(`第 ${index + 1} 条根因条目的标识必须是正整数（不带标识＝新增），收到「${String(idRaw)}」`)
    entries.push({ id, description, basis })
  }

  const analysis: RootAnalysisContent = {
    method: input.method as RootCauseMethod,
    process,
    analyst,
    evidenceNote,
    savedAt: now,
    savedBy: { id: actor.id, account: actor.account, displayName: actor.displayName ?? null },
  }

  return db.transaction((tx) => {
    const d = asDb(tx)
    // 乐观守卫：分析内容写回 issue 行（updated_revision 递增防并发覆盖）
    const updated = d.update(issue).set({
      rootAnalysisJson: JSON.stringify(analysis),
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(and(eq(issue.id, row.id), eq(issue.updatedRevision, row.updatedRevision))).run()
    if (updated.changes === 0) reject('问题的资料刚被他人改动，本次保存未生效，请刷新后重试')
    // 条目同步：带 id 更新／不带 id 新增／清单外的删除；排序按清单顺序（sortOrder 从 1 起）
    const existing = d.select().from(rootCause).where(eq(rootCause.issueId, row.id)).all()
    const existingById = new Map(existing.map((c) => [c.id, c]))
    const keptIds = new Set<number>()
    for (const [index, entry] of entries.entries()) {
      const sortOrder = index + 1
      if (entry.id !== null) {
        const current = existingById.get(entry.id)
        if (!current || current.issueId !== row.id)
          reject(`根因条目标识 ${entry.id} 不属于这个问题（刷新后重试；新条目不要带标识）`)
        d.update(rootCause).set({ description: entry.description, basis: entry.basis || null, sortOrder, updatedAt: now })
          .where(eq(rootCause.id, entry.id)).run()
        keptIds.add(entry.id)
      } else {
        const inserted = d.insert(rootCause).values({
          issueId: row.id, sortOrder, description: entry.description, basis: entry.basis || null,
          createdAt: now, updatedAt: now,
        }).run()
        keptIds.add(Number(inserted.lastInsertRowid))
      }
    }
    for (const current of existing) {
      if (!keptIds.has(current.id)) d.delete(rootCause).where(eq(rootCause.id, current.id)).run()
    }
    recordRootCauseEvent(d, {
      objectId: row.id,
      action: 'root_analysis_saved',
      actor,
      now,
      snapshot: {
        previousAnalysis: parseAnalysis(row.rootAnalysisJson),
        analysis,
        causes: entries.map((entry, index) => ({ sortOrder: index + 1, description: entry.description, basis: entry.basis || null })),
      },
    })
    return getRootCauseView(d, row.id)
  })
}

// ---------- 提交审批（转 submitted＋流程快照事件＋pending 待办） ----------

/**
 * 提交根因审批（工单 04 验收「整体审批」条；权限 rectify.execute 在接口层判）：
 * draft/returned 可提交（退回补充后重提沿用同一份内容）；提交前须已保存分析方法/过程/分析人员且至少
 * 有一条根因条目（空内容不给送审）。同一事务：root_approval_status 转 submitted、写 root_submitted_by/at，
 * rectify_workflow 流程快照（配置标识、修订号、节点）记在 pending 业务事件上（issue 无快照列——
 * 「字段撑不住」清单第 9 条）；assignedTo＝按流程权限码＋同问题责任单位树筛出的第一个在用用户
 * （票面口径——沿用确认单先例）。退回产生的填报侧待办随重提办结。
 */
export function submit(db: Dbx, actor: PlanActor, issueId: number, now: string): RootCauseView {
  const row = loadIssueOrThrow(db, issueId)
  assertEditable(row)
  const analysis = parseAnalysis(row.rootAnalysisJson)
  if (!analysis || !analysis.process || !analysis.analyst)
    reject('先保存分析内容（方法、过程与分析人员）再提交审批')
  const causes = db.select({ id: rootCause.id }).from(rootCause).where(eq(rootCause.issueId, row.id)).all()
  if (causes.length === 0) reject('至少要有一条根因条目才能提交审批（一个问题多条根因——domain-001 第 4 条）')

  const workflow = loadActiveRectifyWorkflow(db)
  if ('reason' in workflow) reject(workflow.reason)

  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = d.update(issue).set({
      rootApprovalStatus: 'submitted',
      rootSubmittedBy: actor.id,
      rootSubmittedAt: now,
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(and(
      eq(issue.id, row.id),
      eq(issue.rootApprovalStatus, row.rootApprovalStatus),
      eq(issue.updatedRevision, row.updatedRevision),
    )).run()
    if (updated.changes === 0) reject('根因审批状态刚被他人改动，请刷新后重试')
    // 退回产生的填报侧待办随重提办结
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'issue'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'root_returned'),
      eq(businessEvent.state, 'pending'),
    )).run()
    // 待办落点：流程权限码的持有人里，与问题责任单位同树的第一人（一个都没有时留空——待办仍可查）
    const candidates = usersWithPermission(d, workflow.permission, now)
      .filter((userId) => sameTree(d, orgOfUser(d, userId), row.departmentId))
    recordRootCauseEvent(d, {
      objectId: row.id,
      action: 'root_submitted',
      actor,
      now,
      state: 'pending',
      assignedTo: candidates[0] ?? null,
      workflowSettingId: workflow.snapshot.settingId,
      workflowSnapshotJson: JSON.stringify(workflow.snapshot),
      snapshot: {
        analysisMethod: analysis.method,
        causesCount: causes.length,
        approvePermission: workflow.permission,
        sameTreeCandidates: candidates.length,
      },
    })
    return getRootCauseView(d, row.id)
  })
}

// ---------- 审批（approve／return——D1：单位领导＝持 rectify.approve） ----------

/** 审批意见入参（通过可空、退回必填——各函数自行校验） */
export interface RootApprovalDecisionInput {
  comment?: unknown
}

/** 加载一条待审批根因的问题；审批状态不是 submitted 给可读拒绝 */
function loadSubmittedIssueOrThrow(db: Dbx, issueId: number): typeof issue.$inferSelect {
  const row = loadIssueOrThrow(db, issueId)
  if (row.rootApprovalStatus === 'draft') reject('根因还没提交审批（先由整改责任人填报并提交）')
  if (row.rootApprovalStatus === 'returned') reject('根因已被退回（等整改责任人补充后重提），当前没有待审批的内容')
  if (row.rootApprovalStatus === 'approved') reject('根因已批准（不能重复审批；批准后锁定）')
  return row
}

/**
 * 通过根因审批（工单 04 验收「整体审批」「批准后锁定」条；权限 rectify.approve 在接口层判——D1 单位领导）：
 * 仅 submitted 可办。同一事务：root_approval_status 转 approved、写 root_approved_by/at；issue.status 转
 * action_planning（办理状态映射——观察项处置也在此阶段）；提交待办置完成；意见可空（记事件）。
 * 批准后 root_analysis_json 与 root_cause 条目锁定（saveAnalysis 的 assertEditable 拦截——服务层校验）。
 */
export function approve(db: Dbx, actor: PlanActor, issueId: number, input: RootApprovalDecisionInput, now: string): RootCauseView {
  const row = loadSubmittedIssueOrThrow(db, issueId)
  const comment = typeof input.comment === 'string' ? input.comment.trim() : ''

  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = d.update(issue).set({
      rootApprovalStatus: 'approved',
      rootApprovedBy: actor.id,
      rootApprovedAt: now,
      status: 'action_planning',
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(and(
      eq(issue.id, row.id),
      eq(issue.rootApprovalStatus, 'submitted'),
      eq(issue.status, 'root_analysis'),
      eq(issue.updatedRevision, row.updatedRevision),
    )).run()
    if (updated.changes === 0) reject('根因审批状态刚被他人改动，请刷新后重试')
    // 提交待办置完成
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'issue'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'root_submitted'),
      eq(businessEvent.state, 'pending'),
    )).run()
    recordRootCauseEvent(d, {
      objectId: row.id,
      action: 'root_approved',
      actor,
      now,
      comment: comment || null,
      snapshot: {
        issueStatusAfter: 'action_planning',
        submittedBy: row.rootSubmittedBy,
        approvedBy: actor.id,
        approvedAt: now,
      },
    })
    return getRootCauseView(d, row.id)
  })
}

/**
 * 退回根因（工单 04 验收「整体审批」条；权限 rectify.approve 在接口层判）：仅 submitted 可办；
 * 意见必填入 root_approval_comment（退回意见落列——表有这一列，历次意见同时留业务事件）；
 * root_approval_status 转 returned，issue 停在 root_analysis（退回可补充后重提——重提沿用 submit）；
 * 提交待办置完成、给提交人留 pending 待办（沿确认单核对退回先例）。
 */
export function returnAnalysis(db: Dbx, actor: PlanActor, issueId: number, input: RootApprovalDecisionInput, now: string): RootCauseView {
  const row = loadSubmittedIssueOrThrow(db, issueId)
  const comment = typeof input.comment === 'string' ? input.comment.trim() : ''
  if (!comment) reject('退回必须填写审批意见（意见落 root_approval_comment 列并留业务事件）')

  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = d.update(issue).set({
      rootApprovalStatus: 'returned',
      rootApprovalComment: comment,
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(and(
      eq(issue.id, row.id),
      eq(issue.rootApprovalStatus, 'submitted'),
      eq(issue.updatedRevision, row.updatedRevision),
    )).run()
    if (updated.changes === 0) reject('根因审批状态刚被他人改动，请刷新后重试')
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'issue'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'root_submitted'),
      eq(businessEvent.state, 'pending'),
    )).run()
    recordRootCauseEvent(d, {
      objectId: row.id,
      action: 'root_returned',
      actor,
      now,
      comment,
      state: 'pending',
      assignedTo: row.rootSubmittedBy,
      snapshot: { reason: comment, submittedBy: row.rootSubmittedBy },
    })
    return getRootCauseView(d, row.id)
  })
}

// ---------- 视图（整改办理页根因区块、台账详情根因区块共用） ----------

/** 根因条目的一行 */
export interface RootCauseEntryView {
  id: number
  sortOrder: number
  description: string
  basis: string | null
}

/** 根因侧业务事件的一行（root_ 前缀动作的办理轨迹） */
export interface RootCauseEventRow {
  id: number
  action: string
  actorName: string
  occurredAt: string
  state: 'pending' | 'completed' | 'cancelled'
  assignedTo: number | null
  comment: string | null
  snapshot: unknown | null
}

/** 观察项处置事实（已处置时展示；办理在 closure-service——视图收拢在此处供两页共用） */
export interface ObservationDispositionFact {
  disposition: string
  dispositionLabel: string
  reason: string
  by: { id: number; name: string | null } | null
  at: string | null
}

/** 根因视图：审批状态、分析内容、条目、提交/审批事实、处置事实、事件与动作可用口径 */
export interface RootCauseView {
  issueId: number
  number: string
  status: string
  category: 'finding' | 'observation' | null
  originalCategory: 'finding' | 'observation' | null
  categoryUpgraded: boolean
  rootApprovalStatus: string
  rootApprovalStatusLabel: string
  analysis: RootAnalysisContent | null
  causes: RootCauseEntryView[]
  submittedBy: { id: number; name: string | null } | null
  submittedAt: string | null
  approvedBy: { id: number; name: string | null } | null
  approvedAt: string | null
  approvalComment: string | null
  observationDisposition: ObservationDispositionFact | null
  events: RootCauseEventRow[]
  /** 动作可用口径（页面按钮显隐共用；服务端校验不依赖显隐——权限码另在接口层判） */
  can: {
    /** 保存分析（root_analysis 阶段且 draft/returned） */
    edit: boolean
    /** 提交审批（同 edit；内容齐备与否服务端再校验） */
    submit: boolean
    /** 通过/退回（submitted） */
    approve: boolean
    /** 观察项处置（仅观察项且根因已批准且未处置且未关闭——D4 决定人在接口层判 ledger.manage） */
    disposeObservation: boolean
  }
}

function personBriefOf(db: Dbx, id: number | null): { id: number; name: string | null } | null {
  if (id === null) return null
  const [row] = db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()
  return { id, name: row?.name ?? null }
}

/** 组装根因视图（GET /api/issues/[id]/root-analysis 的数据源；台账详情根因区块摘要也从这里取） */
export function getRootCauseView(db: Dbx, issueId: number): RootCauseView {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new RootCauseNotFound(`问题 ${issueId} 不存在`)
  const causes = db.select().from(rootCause).where(eq(rootCause.issueId, row.id)).orderBy(asc(rootCause.sortOrder), asc(rootCause.id)).all()
  const events = db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, row.id), like(businessEvent.action, 'root_%')))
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
        action: event.action,
        actorName,
        occurredAt: event.occurredAt,
        state: event.state as RootCauseEventRow['state'],
        assignedTo: event.assignedTo,
        comment: event.comment,
        snapshot: safeParse(event.contentSnapshotJson),
      }
    })
  const editable = row.status === 'root_analysis' && (row.rootApprovalStatus === 'draft' || row.rootApprovalStatus === 'returned')
  return {
    issueId: row.id,
    number: row.number,
    status: row.status,
    category: row.category as 'finding' | 'observation' | null,
    originalCategory: row.originalCategory as 'finding' | 'observation' | null,
    categoryUpgraded: row.originalCategory !== null && row.category !== null && row.originalCategory !== row.category,
    rootApprovalStatus: row.rootApprovalStatus,
    rootApprovalStatusLabel: rootApprovalStatusLabel(row.rootApprovalStatus),
    analysis: parseAnalysis(row.rootAnalysisJson),
    causes: causes.map((c) => ({ id: c.id, sortOrder: c.sortOrder, description: c.description, basis: c.basis })),
    submittedBy: personBriefOf(db, row.rootSubmittedBy),
    submittedAt: row.rootSubmittedAt,
    approvedBy: personBriefOf(db, row.rootApprovedBy),
    approvedAt: row.rootApprovedAt,
    approvalComment: row.rootApprovalComment,
    observationDisposition: row.observationDisposition !== null
      ? {
          disposition: row.observationDisposition,
          dispositionLabel: observationDispositionStatusLabel(row.observationDisposition),
          reason: row.dispositionReason ?? '',
          by: personBriefOf(db, row.dispositionBy),
          at: row.dispositionAt,
        }
      : null,
    events,
    can: {
      edit: editable,
      submit: editable,
      approve: row.rootApprovalStatus === 'submitted',
      disposeObservation: row.category === 'observation' && row.rootApprovalStatus === 'approved'
        && row.observationDisposition === null && row.status !== 'closed' && row.ledgerStatus === 'registered',
    },
  }
}
