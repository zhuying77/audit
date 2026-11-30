// 现场问题确认单服务（M3（里程碑 3，整改闭环）工单 02，CONFIRM-01—03、义务②⑥⑦⑨⑩⑪、D2、D3）：
// 口径（.scratch/rect-m3/spec.md「现场问题确认单（工单 02）」节为唯一全列处，此处只摘服务侧行为）：
// - 一对一（domain-001 第 3 条）：problem_confirmation.issue_id 唯一，一问题一份；重复建单由唯一索引兜底、
//   服务层先查先拒（可读原因）；编号在创建时按 CF（现场问题确认单）种类码分配（规则见规格「数据约定
//   （跨工单）」编号条——TYPE＝问题所属条目审计类型、SITE＝被审计单位编码，与问题编号同源取数）；
// - 流程（CONFIRM-02）：编制（draft）→ 提交核对（checking）→ 接口人核对：通过转 signing、退回转 returned
//   （意见必填，记事件不落列——「字段撑不住」清单第 1 条）→ 单位领导签认生效 effective
//   （signed_by/signed_at/effective_at/signer_snapshot_json 齐写，ck_confirmation_effective_complete 兜底）；
//   退回重提沿用同一单、content_revision 加一、历次内容留业务事件快照（设计 7.2）；不设审计组长审批节点；
// - 配置驱动（义务⑪）：首次提交把 confirmation_workflow 的配置标识、修订号、节点写进
//   workflow_snapshot_json，此后按快照办理（提交后改配置，旧单仍按快照——照 M1（里程碑 1，检查单）/
//   M2（里程碑 2，计划与执行）流程快照先例）；
// - 内容组装与受控补充（CONFIRM-01、设计 7.1）：content_snapshot_json 由服务端从 issue 现值组装
//   （事实、依据＝来源快照引用、类别、风险三值、责任部门与责任人）；受控补充事实/责任与风险调整写回
//   issue 行（签认前的受控写路径——本票新增），再按 issue 现值重组快照；类别与来源性质不可改
//   （RULE-05、RISK-04——服务不收这两个字段）；
// - 风险调整仅签认前（D3）：改严重度/可能性则乘积与自动等级按当时矩阵重算并更新矩阵快照（旧值留事件
//   快照——复用 M2（里程碑 2，计划与执行）派生所用 riskTripleOf，不另写一份），或设人工调整等级
//   （理由/人员/时间三列同写，ck_issue_risk_adjust_triple 兜底）；签认生效后冻结、不提供入口；
//   新矩阵不重算历史（RISK-03 同理）；
// - 同步来源（ISSUE-04「未确认内容可受控同步」的落点——R01 补位）：未生效确认单（draft/checking/returned）
//   可按 issue 现值重新组装（content_revision 递增、旧内容留事件快照）；signing 与 effective 不可同步、
//   走台账差异标记（工单 01）；
// - 签认绑定与冻结（CONFIRM-03、COMMON-02）：signer_snapshot_json 存签认时姓名、单位、持码角色与所签
//   内容版本；生效后确认单内容与问题的事实/风险冻结（本服务的全部写路径拒 effective）；核对人与签认人
//   可同一人也可不同人，均须持 confirmation.sign（接口层权限闸）且与问题责任单位同树（D2，服务层校验）；
//   不设回避（M1（里程碑 1，检查单）D6 先例）；
// - 生效事务（设计 10 节「确认生效及期限计算」）：签认、effective_at、期限计算（工单 03 接入——本票留
//   可注入的调用位并传生效时刻）与 issue.status 转 root_analysis（办理状态映射）在同一事务；
// - 依据附件（义务⑦⑩）：编制与重提时可上传——file_link 对象类型 problem_confirmation、用途 attachment
//   （附件）、content_revision 绑确认单内容版本；下载与预览需 evidence.download（接口层权限闸）并记
//   操作日志（动作沿用 evidence.download；不做任务成员范围校验——那是评估证据的口径）；
// - 待办与事件：提交核对记 pending 业务事件（assignedTo＝按流程快照 check 节点权限＋同树筛出的第一个
//   在用用户），核对办结/退回重提/问题撤销时置完成/办结（沿 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）先例）；每次内容修订的业务事件
//   带 content_revision 与旧内容快照。
// 报错走共用映射口径：被拒绝 400（ConfirmationRejected）、找不到 404（ConfirmationNotFound）、
// 非同树 403（ConfirmationDenied——D2 的树校验；权限码层面的 403 在接口层 requirePermission）。
// 存档落盘/落库与受控打开的机械段自 R14（第 14 轮）起走存档共用件 archive-file-service（三处复抄收拢）。
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, businessEvent, checklistExecution, fileLink, issue, organization,
  problemConfirmation, role, storedFile, userRole,
} from '../db/schema'
import {
  EVIDENCE_MEDIA_TYPES, checkArchiveUploadFile, mediaTypeExtension, openArchiveFile, saveArchiveFile,
} from './archive-file-service'
import { insertWithCodeRetry, nextDocumentNumber } from './numbering-service'
import { issueNumberSeedOf, loadRiskMatrix, riskTripleOf, type IssueSourceSnapshot } from './submission-service'
import { usersWithPermission, type PlanActor } from './plan-service'
import { activeRoleBindingConditions } from './role-binding'
import { recordOperation } from './operation-log-service'
import { confirmationStatusLabel } from './issue-labels'
import { applyOnEffective, DeadlineRejected } from './deadline-service'
import { loadActiveWorkflowSetting, type WorkflowNodesSnapshot } from './setting-service'
import { todayInChina } from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class ConfirmationRejected extends Error {}
/** 目标问题或确认单不存在（接口层转 404） */
export class ConfirmationNotFound extends Error {}
/** 非同树办理（D2：核对/签认人所属组织与问题责任单位不同树——接口层转 403） */
export class ConfirmationDenied extends Error {
  /** 被拒办的确认单标识（接口层写 permission.denied 日志的对象列用；装不出来时为空） */
  confirmationId?: number
}

function reject(message: string): never {
  throw new ConfirmationRejected(message)
}

// ---------- 内容快照（CONFIRM-01：由服务端从 issue 现值组装） ----------

/** 确认单内容快照（content_snapshot_json 的形状）：事实、依据＝来源快照引用、类别、风险三值、责任部门与责任人 */
export interface ConfirmationContentSnapshot {
  /** 内容版本（与行的 content_revision 同值，随快照一起留事件里可回溯） */
  revision: number
  /** 组装时刻（零时区时间串） */
  assembledAt: string
  fact: string | null
  /** 依据＝来源快照引用（CONFIRM-01「依据」：从问题的 source_snapshot_json 原样引用，不重抄结论） */
  basis: {
    sourceSnapshot: unknown
    displayNo: string | null
    itemKey: string | null
    checklistCode: string | null
    taskCode: string | null
    executionId: number | null
  }
  category: 'finding' | 'observation' | null
  originalCategory: 'finding' | 'observation' | null
  risk: {
    severity: number | null
    likelihood: number | null
    riskValue: number | null
    automaticRiskLevel: number | null
    adjustedRiskLevel: number | null
    /** 入账（或最近一次调整）时的矩阵与三值快照（解析后的 risk_rule_snapshot_json） */
    matrixSnapshot: unknown
  }
  responsibility: {
    departmentId: number | null
    departmentName: string | null
    responsiblePersonId: number | null
    responsiblePersonName: string | null
  }
}

/** 来源快照的宽松形状（M2（里程碑 2，计划与执行）写入的 IssueSourceSnapshot——这里只取确认单依据要用的定位字段） */
type SourceSnapshotLoose = Partial<IssueSourceSnapshot>

function parseSourceSnapshot(json: string): SourceSnapshotLoose | null {
  try {
    const parsed = JSON.parse(json) as SourceSnapshotLoose
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function safeParse(json: string | null): unknown {
  try {
    return json ? JSON.parse(json) : null
  } catch {
    return null
  }
}

/** 从 issue 现值组装内容快照（CONFIRM-01：服务端组装，不由客户端递交全文） */
function assembleContent(db: Dbx, row: typeof issue.$inferSelect, revision: number, now: string): ConfirmationContentSnapshot {
  const source = parseSourceSnapshot(row.sourceSnapshotJson)
  const [department] = row.departmentId !== null
    ? db.select({ name: organization.name }).from(organization).where(eq(organization.id, row.departmentId)).limit(1).all()
    : []
  const [person] = row.responsiblePersonId !== null
    ? db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, row.responsiblePersonId)).limit(1).all()
    : []
  return {
    revision,
    assembledAt: now,
    fact: row.fact,
    basis: {
      sourceSnapshot: source,
      displayNo: source?.displayNo ?? null,
      itemKey: source?.itemKey ?? null,
      checklistCode: source?.checklistCode ?? null,
      taskCode: source?.taskCode ?? null,
      executionId: source?.executionId ?? null,
    },
    category: row.category as 'finding' | 'observation' | null,
    originalCategory: row.originalCategory as 'finding' | 'observation' | null,
    risk: {
      severity: row.severity,
      likelihood: row.likelihood,
      riskValue: row.riskValue,
      automaticRiskLevel: row.automaticRiskLevel,
      adjustedRiskLevel: row.adjustedRiskLevel,
      matrixSnapshot: safeParse(row.riskRuleSnapshotJson),
    },
    responsibility: {
      departmentId: row.departmentId,
      departmentName: department?.name ?? null,
      responsiblePersonId: row.responsiblePersonId,
      responsiblePersonName: person?.name ?? null,
    },
  }
}

// ---------- 装载与共用校验 ----------

/** 加载一条可办理的问题；不存在/标识不合法抛「找不到」，未入账或已撤销给可读拒绝 */
function loadOperableIssueOrThrow(db: Dbx, issueId: number): typeof issue.$inferSelect {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new ConfirmationNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject('该问题还未入账（草稿由评估页管理），不能编制确认单')
  if (row.ledgerStatus === 'withdrawn') reject('问题已受控撤销，确认单不再可办理（未生效确认单行保留不动——ISSUE-05）')
  return row
}

/** 加载问题的确认单；问题没有确认单时抛「找不到」（页面据此展示「编制确认单」入口） */
function loadConfirmationOrThrow(db: Dbx, issueId: number): typeof problemConfirmation.$inferSelect {
  const [row] = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, issueId)).limit(1).all()
  if (!row) throw new ConfirmationNotFound(`问题 ${issueId} 还没有现场问题确认单（一对一——一问题一份，先编制再办理）`)
  return row
}

/** 各动作的状态闸：给「当前状态不能做这件事」一个可读原因（状态词表见 issue-labels.ts） */
function assertStatus(status: string, allowed: string[], doing: string): void {
  if (!allowed.includes(status)) {
    reject(`确认单当前是「${confirmationStatusLabel(status)}」，不能${doing}（流程：编制 → 提交核对 → 核对通过转签认/退回修改重提 → 签认生效）`)
  }
}

// ---------- 同树校验（D2：办理人所属组织与问题责任单位同树） ----------

/** 沿 parent 链走到树根（环守卫：超过 64 跳按取不到处理——组织表不该有环，防脏数据死循环） */
function rootOrgOf(db: Dbx, orgId: number): number | null {
  let current = orgId
  for (let hop = 0; hop < 64; hop++) {
    const [row] = db.select({ id: organization.id, parentId: organization.parentId }).from(organization)
      .where(eq(organization.id, current)).limit(1).all()
    if (!row) return null
    if (row.parentId === null) return row.id
    current = row.parentId
  }
  return null
}

/** 两个组织是否同一棵树（同一树根即同树——演示种子全公司一棵树；多树见于按分公司分建的场合）。
 *  M3（里程碑 3，整改闭环）工单 04 起导出：根因提交的 pending（待办）落点也要「按流程权限＋同问题
 *  责任单位树筛第一人」（票面口径——沿用确认单先例），树判定收在这一份，不另抄 */
export function sameTree(db: Dbx, a: number | null, b: number | null): boolean {
  if (a === null || b === null) return false
  const rootA = rootOrgOf(db, a)
  const rootB = rootOrgOf(db, b)
  return rootA !== null && rootA === rootB
}

/** D2 的同树校验：办理人（核对/签认）所属组织必须与问题责任单位同树；违反抛 403 形态的异常 */
function assertSameTree(db: Dbx, actorId: number, issueRow: typeof issue.$inferSelect): void {
  const [actor] = db.select({ organizationId: appUser.organizationId }).from(appUser).where(eq(appUser.id, actorId)).limit(1).all()
  const [department] = issueRow.departmentId !== null
    ? db.select({ name: organization.name }).from(organization).where(eq(organization.id, issueRow.departmentId)).limit(1).all()
    : []
  if (!actor || !sameTree(db, actor.organizationId, issueRow.departmentId)) {
    throw new ConfirmationDenied(
      `确认单核对与签认须由与问题责任单位同树的人员办理（D2）：问题责任部门是「${department?.name ?? issueRow.departmentId}」，你所属组织不在同一棵组织树`,
    )
  }
}

// ---------- 业务事件（对象类型 problem_confirmation；每次内容修订带 content_revision） ----------

/** 记一条确认单业务事件（对象类型 problem_confirmation——白名单见 rectification-object-types.ts） */
function recordConfirmationEvent(db: Dbx, event: {
  objectId: number
  action: string
  actor: PlanActor
  now: string
  contentRevision?: number | null
  snapshot?: unknown
  state?: 'pending' | 'completed' | 'cancelled'
  assignedTo?: number | null
  comment?: string | null
  workflowSettingId?: number | null
  workflowSnapshotJson?: string | null
}): void {
  db.insert(businessEvent).values({
    objectType: 'problem_confirmation',
    objectId: event.objectId,
    action: event.action,
    contentRevision: event.contentRevision ?? null,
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

// ---------- 流程配置（义务⑪：confirmation_workflow——装载走 setting-service 的共用件，R10 判断题②收拢） ----------

/** 确认单流程快照（workflow_snapshot_json 的形状，照 M2（里程碑 2，计划与执行）PlanWorkflowSnapshot 先例）；
 *  各流程配置的快照结构同构，类型收在 setting-service 的 WorkflowNodesSnapshot，这里是它的别名 */
export type ConfirmationWorkflowSnapshot = WorkflowNodesSnapshot

/** 读当前生效的确认单流程配置 confirmation_workflow：没有生效配置或节点不齐（check（核对）与 sign（签认））时给可读原因 */
function loadActiveConfirmationWorkflow(db: Dbx): { snapshot: ConfirmationWorkflowSnapshot; reason?: undefined } | { snapshot?: undefined; reason: string } {
  const loaded = loadActiveWorkflowSetting(db, {
    code: 'confirmation_workflow',
    name: '确认单流程配置',
    purpose: '提交核对',
    expectedNodes: [
      { code: 'check', label: 'check（核对）' },
      { code: 'sign', label: 'sign（签认）' },
    ],
  })
  return 'reason' in loaded ? { reason: loaded.reason } : { snapshot: loaded.snapshot }
}

/** 按快照办理：取某节点（check/sign）的权限码；快照坏了退回当前生效配置，再兜底 confirmation.sign */
function nodePermissionOf(db: Dbx, snapshotJson: string, code: 'check' | 'sign'): string {
  if (snapshotJson && snapshotJson !== '{}') {
    const snapshot = safeParse(snapshotJson) as ConfirmationWorkflowSnapshot | null
    const permission = snapshot?.nodes?.find((n) => n?.code === code)?.permission
    if (permission) return permission
  }
  const loaded = loadActiveConfirmationWorkflow(db)
  return loaded.snapshot?.nodes.find((n) => n?.code === code)?.permission ?? 'confirmation.sign'
}

// ---------- 视图（台账详情「确认单」区块与各动作的返回共用） ----------

/** 确认单业务事件的一行（版本历史与办理轨迹的数据源） */
export interface ConfirmationEventRow {
  id: number
  action: string
  actorName: string
  occurredAt: string
  state: 'pending' | 'completed' | 'cancelled'
  assignedTo: number | null
  comment: string | null
  contentRevision: number | null
  snapshot: unknown | null
}

/** 确认单依据附件的一行（file_link＋stored_file 的展示视图） */
export interface ConfirmationAttachmentView {
  /** stored_file 行标识（下载与预览用它） */
  fileId: number
  fileName: string
  mediaType: string
  mediaTypeLabel: string
  byteSize: number
  uploadedByName: string | null
  uploadedAt: string
  /** 关联时的内容版本（＝上传时确认单的 content_revision） */
  contentRevision: number
}

/** 确认单视图：单据事实、内容快照、流程快照、签认快照、附件与版本历史 */
export interface ConfirmationView {
  confirmationId: number
  number: string
  status: string
  statusLabel: string
  contentRevision: number
  content: ConfirmationContentSnapshot | null
  workflowSnapshot: unknown
  preparedBy: { id: number; name: string | null }
  preparedAt: string
  checkedBy: { id: number; name: string | null } | null
  checkedAt: string | null
  signedBy: { id: number; name: string | null } | null
  signedAt: string | null
  effectiveAt: string | null
  signerSnapshot: unknown
  attachments: ConfirmationAttachmentView[]
  events: ConfirmationEventRow[]
  /** 动作可用口径（页面按钮显隐共用；服务端校验不依赖显隐） */
  can: {
    /** 编制侧：受控补充/上传附件/提交核对（draft/returned） */
    edit: boolean
    /** 同步来源（draft/checking/returned——ISSUE-04） */
    syncSource: boolean
    /** 风险调整（仅签认前——D3；effective 冻结） */
    adjustRisk: boolean
    /** 核对（checking——须 confirmation.sign＋同树，权限在接口层） */
    check: boolean
    /** 签认（signing——须 confirmation.sign＋同树） */
    sign: boolean
  }
}

function personBriefOf(db: Dbx, id: number | null): { id: number; name: string | null } | null {
  if (id === null) return null
  const [row] = db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()
  return { id, name: row?.name ?? null }
}

/** 组装确认单视图（单行 + 事件 + 附件；台账详情与各动作返回共用） */
export function confirmationView(db: Dbx, row: typeof problemConfirmation.$inferSelect): ConfirmationView {
  const events = db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'problem_confirmation'), eq(businessEvent.objectId, row.id)))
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
        state: event.state as ConfirmationEventRow['state'],
        assignedTo: event.assignedTo,
        comment: event.comment,
        contentRevision: event.contentRevision,
        snapshot: safeParse(event.contentSnapshotJson),
      }
    })
  const attachmentRows = db.select({ link: fileLink, file: storedFile })
    .from(fileLink)
    .innerJoin(storedFile, eq(fileLink.fileId, storedFile.id))
    .where(and(
      eq(fileLink.objectType, 'problem_confirmation'),
      eq(fileLink.usage, 'attachment'),
      eq(fileLink.objectId, row.id),
    )).orderBy(asc(fileLink.id)).all()
  const uploaderIds = [...new Set(attachmentRows.map((r) => r.link.createdBy).filter((id): id is number => id !== null))]
  const names = new Map<number, string | null>(
    uploaderIds.length
      ? db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
          .where(inArray(appUser.id, uploaderIds)).all().map((u) => [u.id, u.displayName])
      : [],
  )
  const attachments: ConfirmationAttachmentView[] = attachmentRows.map((r) => ({
    fileId: r.file.id,
    fileName: r.file.originalName,
    mediaType: r.file.mediaType,
    mediaTypeLabel: EVIDENCE_MEDIA_TYPES[r.file.mediaType] ?? r.file.mediaType,
    byteSize: r.file.byteSize,
    uploadedByName: r.link.createdBy !== null ? names.get(r.link.createdBy) ?? null : null,
    uploadedAt: r.link.createdAt,
    contentRevision: r.link.contentRevision,
  }))
  return {
    confirmationId: row.id,
    number: row.number,
    status: row.status,
    statusLabel: confirmationStatusLabel(row.status),
    contentRevision: row.contentRevision,
    content: safeParse(row.contentSnapshotJson) as ConfirmationContentSnapshot | null,
    workflowSnapshot: row.workflowSnapshotJson && row.workflowSnapshotJson !== '{}' ? safeParse(row.workflowSnapshotJson) : null,
    preparedBy: personBriefOf(db, row.preparedBy)!,
    preparedAt: row.preparedAt,
    checkedBy: personBriefOf(db, row.checkedBy),
    checkedAt: row.checkedAt,
    signedBy: personBriefOf(db, row.signedBy),
    signedAt: row.signedAt,
    effectiveAt: row.effectiveAt,
    signerSnapshot: safeParse(row.signerSnapshotJson),
    attachments,
    events,
    can: {
      edit: row.status === 'draft' || row.status === 'returned',
      syncSource: row.status === 'draft' || row.status === 'checking' || row.status === 'returned',
      /** 风险调整（D3 仅签认前——从严：进入签认（signing）即冻结，改动走退回重提；与服务层 adjustRisk 同口径） */
      adjustRisk: row.status === 'draft' || row.status === 'checking' || row.status === 'returned',
      check: row.status === 'checking',
      sign: row.status === 'signing',
    },
  }
}

/** 读问题的确认单视图；没有确认单返回 null（台账详情据此显示「编制确认单」入口） */
export function getConfirmationView(db: Dbx, issueId: number): ConfirmationView | null {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, issueId)).limit(1).all()
  return row ? confirmationView(db, row) : null
}

// ---------- 创建（一对一＋CF（现场问题确认单）编号） ----------

/** 创建结果（视图由调用方按需再取；这里回单据标识与编号够用） */
export interface CreatedConfirmation {
  confirmationId: number
  number: string
}

/**
 * 编制确认单（工单 02 验收「一对一与编号」条；权限 confirmation.write 在接口层判）：
 * 一问题一份（issue_id 唯一——先查先拒给可读原因，唯一索引兜底并发）；只对已入账且仍在待确认阶段的问题建单；
 * 初始内容由服务端从 issue 现值组装（事实、依据＝来源快照引用、类别、风险三值、责任部门与责任人——CONFIRM-01）；
 * 编号按 CF（现场问题确认单）种类码分配（TYPE/SITE 与问题编号同源：评估→实例→任务→条目）。
 */
export function createConfirmation(db: Dbx, actor: PlanActor, issueId: number, now: string): CreatedConfirmation {
  const issueRow = loadOperableIssueOrThrow(db, issueId)
  if (issueRow.status !== 'awaiting_confirmation')
    reject(`问题已进入「${issueRow.status}」办理阶段，不能再编制确认单（确认单在待确认阶段一对一办理）`)
  const [existing] = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, issueRow.id)).limit(1).all()
  if (existing)
    reject(`这个问题已有一份确认单（一对一——一问题一份，domain-001 第 3 条）：${existing.number}（当前「${confirmationStatusLabel(existing.status)}」）`)
  // CF（现场问题确认单）编号与问题编号同源取数：来源快照的 executionId → 实例 → 任务 → 条目（审计类型与被审计单位）
  const source = parseSourceSnapshot(issueRow.sourceSnapshotJson)
  const executionId = source?.executionId
  if (!Number.isInteger(executionId)) reject('问题的来源快照里没有执行实例标识，取不到编号用的审计类型与单位（异常状态，请核对问题来源）')
  const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId as number)).limit(1).all()
  if (!execution) reject(`来源快照指向的执行实例 ${executionId} 不存在，取不到编号用的审计类型与单位（异常状态）`)
  const seed = issueNumberSeedOf(db, execution!)
  const content = assembleContent(db, issueRow, 1, now)

  return db.transaction((tx) => {
    const d = asDb(tx)
    const number = insertWithCodeRetry(
      (code) => d.insert(problemConfirmation).values({
        issueId: issueRow.id,
        number: code,
        contentSnapshotJson: JSON.stringify(content),
        contentRevision: 1,
        workflowSnapshotJson: '{}',
        status: 'draft',
        preparedBy: actor.id,
        preparedAt: now,
      }).run(),
      () => nextDocumentNumber(d, { ...seed, kind: 'CF' }, now),
    )
    const [created] = d.select({ id: problemConfirmation.id }).from(problemConfirmation)
      .where(eq(problemConfirmation.number, number)).limit(1).all()
    if (!created) throw new ConfirmationRejected('确认单写入后读不到（异常状态）')
    recordConfirmationEvent(d, {
      objectId: created.id,
      action: 'created',
      actor,
      now,
      contentRevision: 1,
      snapshot: { number, contentRevision: 1, issueNumber: issueRow.number, content },
    })
    return { confirmationId: created.id, number }
  })
}

// ---------- 受控补充事实/责任（CONFIRM-01：写回 issue 行，再按现值重组快照） ----------

/** 受控补充的入参（省略的键＝本次不动；类别与来源性质不可改——RULE-05、RISK-04，这里根本没有这两个键） */
export interface ConfirmationContentPatch {
  fact?: unknown
  departmentId?: unknown
  responsiblePersonId?: unknown
}

/** 受控补充：draft/returned 可改（checking/signing 只读、改动走退回重提；effective 冻结） */
export function updateContent(db: Dbx, actor: PlanActor, issueId: number, patch: ConfirmationContentPatch, now: string): ConfirmationView {
  const issueRow = loadOperableIssueOrThrow(db, issueId)
  const row = loadConfirmationOrThrow(db, issueRow.id)
  assertStatus(row.status, ['draft', 'returned'], '受控补充内容（已提交核对的等退回后修改重提；已生效的签认冻结）')

  const changes: Record<string, unknown> = {}
  const issuePatch: Partial<typeof issue.$inferInsert> = {}
  if (patch.fact !== undefined) {
    if (typeof patch.fact !== 'string' || !patch.fact.trim()) reject('事实补充必须是非空文本（本切片不提供清空事实的入口）')
    issuePatch.fact = patch.fact
    changes.fact = patch.fact
  }
  if (patch.departmentId !== undefined) {
    if (!Number.isInteger(patch.departmentId) || (patch.departmentId as number) <= 0)
      reject(`责任部门必须是正整数（组织标识），收到「${String(patch.departmentId)}」`)
    const [org] = db.select({ id: organization.id }).from(organization).where(eq(organization.id, patch.departmentId as number)).limit(1).all()
    if (!org) reject(`责任部门 ${String(patch.departmentId)} 不存在（组织标识）`)
    issuePatch.departmentId = patch.departmentId as number
    changes.departmentId = patch.departmentId
  }
  if (patch.responsiblePersonId !== undefined) {
    if (!Number.isInteger(patch.responsiblePersonId) || (patch.responsiblePersonId as number) <= 0)
      reject(`责任人必须是正整数（用户标识），收到「${String(patch.responsiblePersonId)}」`)
    const [user] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.id, patch.responsiblePersonId as number)).limit(1).all()
    if (!user) reject(`责任人 ${String(patch.responsiblePersonId)} 不存在（用户标识）`)
    issuePatch.responsiblePersonId = patch.responsiblePersonId as number
    changes.responsiblePersonId = patch.responsiblePersonId
  }
  if (Object.keys(issuePatch).length === 0) reject('没有要补充的内容（至少给一项：事实、责任部门、责任人）')

  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = applyRevision(d, issueRow, row, issuePatch, actor, now, {
      action: 'content_updated',
      snapshot: { changes },
    })
    return confirmationView(d, updated)
  })
}

/**
 * 同步来源（ISSUE-04「未确认内容可受控同步」的落点——R01 补位）：未生效确认单（draft/checking/returned）
 * 按 issue 现值重新组装 content_snapshot_json（content_revision 递增、旧内容留事件快照）；
 * signing（已进入签认）与 effective（已生效）不可同步——差异走台账差异标记（工单 01）。不写 issue 行。
 */
export function syncFromSource(db: Dbx, actor: PlanActor, issueId: number, now: string): ConfirmationView {
  const issueRow = loadOperableIssueOrThrow(db, issueId)
  const row = loadConfirmationOrThrow(db, issueRow.id)
  assertStatus(row.status, ['draft', 'checking', 'returned'], '同步来源（已进入签认或已生效的走台账差异标记——工单 01）')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = applyRevision(d, issueRow, row, {}, actor, now, { action: 'source_synced', snapshot: {} })
    return confirmationView(d, updated)
  })
}

/** 一次内容修订的共用落库：按 issue 现值重组快照、content_revision 递增、旧内容留事件快照（返回更新后的行） */
function applyRevision(
  d: Dbx,
  issueRow: typeof issue.$inferSelect,
  row: typeof problemConfirmation.$inferSelect,
  issuePatch: Partial<typeof issue.$inferInsert>,
  actor: PlanActor,
  now: string,
  event: { action: string; snapshot: Record<string, unknown> },
): typeof problemConfirmation.$inferSelect {
  const previousContent = safeParse(row.contentSnapshotJson)
  if (Object.keys(issuePatch).length > 0) {
    // 受控写回 issue 行（签认前的受控写路径——本票新增；乐观守卫按 updated_revision）
    const issueUpdate = d.update(issue).set({
      ...issuePatch,
      updatedAt: now,
      updatedRevision: issueRow.updatedRevision + 1,
    }).where(and(eq(issue.id, issueRow.id), eq(issue.updatedRevision, issueRow.updatedRevision))).run()
    if (issueUpdate.changes === 0) throw new ConfirmationRejected('问题的资料刚被他人改动，本次修订未生效，请刷新后重试')
  }
  const [freshIssue] = d.select().from(issue).where(eq(issue.id, issueRow.id)).limit(1).all()
  if (!freshIssue) throw new ConfirmationRejected('问题行更新后读不到（异常状态）')
  const nextRevision = row.contentRevision + 1
  const content = assembleContent(d, freshIssue, nextRevision, now)
  d.update(problemConfirmation).set({
    contentSnapshotJson: JSON.stringify(content),
    contentRevision: nextRevision,
  }).where(and(eq(problemConfirmation.id, row.id), eq(problemConfirmation.contentRevision, row.contentRevision))).run()
  recordConfirmationEvent(d, {
    objectId: row.id,
    action: event.action,
    actor,
    now,
    contentRevision: nextRevision,
    snapshot: {
      previousRevision: row.contentRevision,
      previousContent,
      ...event.snapshot,
      content,
    },
  })
  const [updated] = d.select().from(problemConfirmation).where(eq(problemConfirmation.id, row.id)).limit(1).all()
  if (!updated) throw new ConfirmationRejected('确认单更新后读不到（异常状态）')
  return updated
}

// ---------- 风险调整（D3：仅签认前；两条路径） ----------

/** 风险调整入参：改严重度/可能性（路径一）或设/清人工调整等级（路径二，reason 必填） */
export interface ConfirmationRiskPatch {
  severity?: unknown
  likelihood?: unknown
  /** 1—4 的人工调整等级；显式 null＝清掉人工调整（三列同清）；undefined＝不动 */
  adjustedRiskLevel?: unknown
  adjustmentReason?: unknown
}

/**
 * 风险调整（工单 02 验收「风险调整仅签认前」条；D3）：仅签认前（effective 冻结、不提供入口）。
 * - 路径一：改严重度/可能性——乘积与自动等级按当时矩阵重算并更新矩阵快照（复用 M2（里程碑 2，计划与执行）
 *   派生所用 riskTripleOf——domain-003：只提供入口不新增列）；旧值留业务事件快照；新矩阵不重算历史（RISK-03 同理）；
 * - 路径二：设人工调整等级——理由/人员/时间三列同写（ck_issue_risk_adjust_triple 兜底），显式 null 清掉三列。
 * 类别与来源性质不可改（RULE-05、RISK-04——本函数不收这两个字段）。
 */
export function adjustRisk(db: Dbx, actor: PlanActor, issueId: number, patch: ConfirmationRiskPatch, now: string): ConfirmationView {
  const issueRow = loadOperableIssueOrThrow(db, issueId)
  const row = loadConfirmationOrThrow(db, issueRow.id)
  if (row.status === 'effective')
    reject('确认单已生效（签认冻结——D3）：风险已随签认内容冻结，不提供调整入口；源问题后续变化走台账差异标记')
  if (row.status === 'signing')
    reject('确认单已核对通过、进入签认，风险调整请在核对前完成（先由接口人退回后再调整）')

  const before = {
    severity: issueRow.severity,
    likelihood: issueRow.likelihood,
    riskValue: issueRow.riskValue,
    automaticRiskLevel: issueRow.automaticRiskLevel,
    adjustedRiskLevel: issueRow.adjustedRiskLevel,
    riskRuleSnapshotJson: issueRow.riskRuleSnapshotJson,
  }
  const issuePatch: Partial<typeof issue.$inferInsert> = {}
  const changes: Record<string, unknown> = {}
  const hasTripleChange = patch.severity !== undefined || patch.likelihood !== undefined
  const hasAdjustedChange = patch.adjustedRiskLevel !== undefined

  if (hasTripleChange) {
    const severity = patch.severity !== undefined ? patch.severity : issueRow.severity
    const likelihood = patch.likelihood !== undefined ? patch.likelihood : issueRow.likelihood
    for (const [label, value] of [['严重度', severity], ['可能性', likelihood]] as const) {
      if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 5)
        reject(`${label}必须是 1—5 的整数，收到「${String(value)}」`)
    }
    const triple = riskTripleOf(severity as number, likelihood as number, loadRiskMatrix(db))
    if (triple.automaticRiskLevel === null)
      reject(`按当时的风险矩阵配置算不出自动等级（严重度 ${String(severity)} × 可能性 ${String(likelihood)}＝${(severity as number) * (likelihood as number)}，不在任何区间——等级不能编出来，请先修矩阵配置）`)
    issuePatch.severity = severity as number
    issuePatch.likelihood = likelihood as number
    issuePatch.riskValue = triple.riskValue
    issuePatch.automaticRiskLevel = triple.automaticRiskLevel
    issuePatch.riskRuleSnapshotJson = triple.riskRuleSnapshotJson
    changes.triple = { severity, likelihood, riskValue: triple.riskValue, automaticRiskLevel: triple.automaticRiskLevel }
  }

  if (hasAdjustedChange) {
    if (patch.adjustedRiskLevel === null) {
      issuePatch.adjustedRiskLevel = null
      issuePatch.riskAdjustmentReason = null
      issuePatch.riskAdjustedBy = null
      issuePatch.riskAdjustedAt = null
      changes.adjusted = null
    } else {
      if (!Number.isInteger(patch.adjustedRiskLevel) || (patch.adjustedRiskLevel as number) < 1 || (patch.adjustedRiskLevel as number) > 4)
        reject(`人工调整等级必须是 1—4 的整数或 null（清掉），收到「${String(patch.adjustedRiskLevel)}」`)
      const reason = typeof patch.adjustmentReason === 'string' ? patch.adjustmentReason.trim() : ''
      if (!reason) reject('设人工调整等级必须同时填写调整理由（RISK-02：理由/人员/时间三列同写）')
      issuePatch.adjustedRiskLevel = patch.adjustedRiskLevel as number
      issuePatch.riskAdjustmentReason = reason
      issuePatch.riskAdjustedBy = actor.id
      issuePatch.riskAdjustedAt = now
      changes.adjusted = { adjustedRiskLevel: patch.adjustedRiskLevel, reason, by: actor.id, at: now }
    }
  }

  if (!hasTripleChange && !hasAdjustedChange)
    reject('没有要调整的风险内容（至少给一项：严重度/可能性，或人工调整等级）')

  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = applyRevision(d, issueRow, row, issuePatch, actor, now, {
      action: 'risk_adjusted',
      snapshot: { before, changes },
    })
    return confirmationView(d, updated)
  })
}

// ---------- 提交核对（首次写流程快照、转 checking、pending 待办） ----------

/**
 * 提交核对（工单 02 验收「流程与状态」「配置驱动」条；权限 confirmation.write 在接口层判）：
 * draft/returned 可提交（退回重提沿用同一单、状态回 checking）；首次提交把 confirmation_workflow 的
 * 配置标识、修订号、节点写进 workflow_snapshot_json，此后按快照办理（提交后改配置，旧单仍按快照）；
 * 提交记 pending 业务事件（assignedTo＝按快照 check 节点权限码＋同树（D2）筛出的第一个在用用户，
 * 一个都没有时留空——待办仍可查）；退回产生的编制侧待办随重提办结。
 */
export function submitConfirmation(db: Dbx, actor: PlanActor, issueId: number, now: string): ConfirmationView {
  const issueRow = loadOperableIssueOrThrow(db, issueId)
  const row = loadConfirmationOrThrow(db, issueRow.id)
  assertStatus(row.status, ['draft', 'returned'], '提交核对')

  return db.transaction((tx) => {
    const d = asDb(tx)
    let snapshotJson = row.workflowSnapshotJson
    let settingId: number | null = null
    if (snapshotJson === '{}') {
      const loaded = loadActiveConfirmationWorkflow(d)
      if (loaded.reason) reject(loaded.reason)
      snapshotJson = JSON.stringify(loaded.snapshot!)
      settingId = loaded.snapshot!.settingId
    } else {
      // 此后按快照办理：流程快照已定格（提交后改配置不影响旧单）
      settingId = (safeParse(snapshotJson) as ConfirmationWorkflowSnapshot | null)?.settingId ?? null
    }
    const updated = d.update(problemConfirmation).set({ status: 'checking', workflowSnapshotJson: snapshotJson })
      .where(and(eq(problemConfirmation.id, row.id), eq(problemConfirmation.status, row.status))).run()
    if (updated.changes === 0) reject('确认单状态刚被他人改动，请刷新后重试')
    // 退回产生的编制侧待办随重提办结
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'problem_confirmation'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'checked_returned'),
      eq(businessEvent.state, 'pending'),
    )).run()
    // 待办落点：check（核对）节点权限码的持有人里，与问题责任单位同树（D2）的第一个
    const checkPermission = nodePermissionOf(d, snapshotJson, 'check')
    const candidates = usersWithPermission(d, checkPermission, now)
      .filter((userId) => sameTree(d, orgOfUser(d, userId), issueRow.departmentId))
    recordConfirmationEvent(d, {
      objectId: row.id,
      action: 'submitted',
      actor,
      now,
      state: 'pending',
      assignedTo: candidates[0] ?? null,
      contentRevision: row.contentRevision,
      workflowSettingId: settingId,
      workflowSnapshotJson: snapshotJson,
      snapshot: { contentRevision: row.contentRevision, checkPermission, sameTreeCandidates: candidates.length },
    })
    const [fresh] = d.select().from(problemConfirmation).where(eq(problemConfirmation.id, row.id)).limit(1).all()
    return confirmationView(d, fresh!)
  })
}

/** 用户的组织标识（工单 04 起导出：根因提交的待办落点筛同树候选人用，与 sameTree 一份） */
export function orgOfUser(db: Dbx, userId: number): number | null {
  const [row] = db.select({ organizationId: appUser.organizationId }).from(appUser).where(eq(appUser.id, userId)).limit(1).all()
  return row?.organizationId ?? null
}

// ---------- 核对（通过转 signing／退回转 returned，意见必填） ----------

/** 核对入参：decision=pass（通过转签认）或 return（退回，comment 必填） */
export interface ConfirmationCheckInput {
  decision?: unknown
  comment?: unknown
}

/**
 * 接口人核对（工单 02 验收「流程与状态」条；权限 confirmation.sign 在接口层判、同树在服务层判——D2）：
 * 仅 checking 态可办；通过转 signing、退回转 returned（意见必填——记事件不落列，「字段撑不住」清单第 1 条）；
 * 提交待办随核对办结；退回给编制人留 pending 待办（沿 M2（里程碑 2，计划与执行）复核退回先例）。
 */
export function checkConfirmation(db: Dbx, actor: PlanActor, issueId: number, input: ConfirmationCheckInput, now: string): ConfirmationView {
  const issueRow = loadOperableIssueOrThrow(db, issueId)
  const row = loadConfirmationOrThrow(db, issueRow.id)
  assertStatus(row.status, ['checking'], '核对（须先由编制人提交核对）')
  const decision = input.decision
  if (decision !== 'pass' && decision !== 'return') reject('核对决定必须是 pass（通过转签认）或 return（退回）')
  const comment = typeof input.comment === 'string' ? input.comment.trim() : ''
  if (decision === 'return' && !comment) reject('退回必须填写核对意见（意见记业务事件，不落单据列）')

  try {
    assertSameTree(db, actor.id, issueRow)
  } catch (e) {
    if (e instanceof ConfirmationDenied) e.confirmationId = row.id
    throw e
  }

  return db.transaction((tx) => {
    const d = asDb(tx)
    const nextStatus = decision === 'pass' ? 'signing' : 'returned'
    const updated = d.update(problemConfirmation).set({
      status: nextStatus,
      checkedBy: actor.id,
      checkedAt: now,
    }).where(and(eq(problemConfirmation.id, row.id), eq(problemConfirmation.status, 'checking'))).run()
    if (updated.changes === 0) reject('确认单状态刚被他人改动，请刷新后重试')
    // 提交待办办结
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'problem_confirmation'),
      eq(businessEvent.objectId, row.id),
      eq(businessEvent.action, 'submitted'),
      eq(businessEvent.state, 'pending'),
    )).run()
    recordConfirmationEvent(d, {
      objectId: row.id,
      action: decision === 'pass' ? 'checked_approved' : 'checked_returned',
      actor,
      now,
      contentRevision: row.contentRevision,
      comment: comment || null,
      ...(decision === 'return'
        ? { state: 'pending' as const, assignedTo: row.preparedBy }
        : { state: 'completed' as const, assignedTo: null }),
      snapshot: { decision, contentRevision: row.contentRevision },
    })
    const [fresh] = d.select().from(problemConfirmation).where(eq(problemConfirmation.id, row.id)).limit(1).all()
    return confirmationView(d, fresh!)
  })
}

// ---------- 签认生效（生效事务：签认四列＋issue.status 翻转＋期限调用位） ----------

/** 期限计算调用位（工单 02 预留、工单 03 已接入真实现 deadline-service 的 applyOnEffective）：在生效事务内调用，
 *  传生效时刻（零时区时间串，按中国时区取生效日的次一工作日起算，写 issue 期限三列与计算依据快照）；
 *  抛错则整个生效事务回滚（各步同成同败）。测试可注入替身（含抛错用例——回滚断言） */
export type ConfirmationDeadlineCalculator = (db: Dbx, issueId: number, effectiveAt: string) => void

/** 签认入参：comment 可选（记事件——「字段撑不住」清单第 1 条，签认意见不落列） */
export interface ConfirmationSignInput {
  comment?: unknown
}

/**
 * 单位领导签认生效（工单 02 验收「签认绑定与冻结」「生效事务」条；权限 confirmation.sign 在接口层判、
 * 同树在服务层判——D2；不设回避——M1（里程碑 1，检查单）D6 先例）：仅 signing 态可办。同一事务内：
 * - 写签认四列（signed_by/signed_at/effective_at/signer_snapshot_json——ck_confirmation_effective_complete 兜底）；
 *   signer_snapshot_json 存签认时姓名、单位、持码角色（授 confirmation.sign 的在用角色）与所签内容版本；
 * - issue.status 转 root_analysis（办理状态映射——以旧状态与乐观守卫条件更新防并发）；
 * - 调期限计算位（可注入，传生效时刻；默认调工单 03 的真实现 applyOnEffective——同一事务落 issue 期限三列
 *   与计算依据快照）；任一步抛错整个事务回滚（生效各步同成同败）。
 * 生效后确认单内容与问题的事实/风险冻结（本服务全部写路径拒 effective；源问题后续变化不改写已签认内容，
 * 差异走台账标记——工单 01）。
 */
export function signConfirmation(db: Dbx, actor: PlanActor, issueId: number, input: ConfirmationSignInput, now: string, calculateDeadline?: ConfirmationDeadlineCalculator): ConfirmationView {
  const issueRow = loadOperableIssueOrThrow(db, issueId)
  const row = loadConfirmationOrThrow(db, issueRow.id)
  assertStatus(row.status, ['signing'], '签认（须先由接口人核对通过）')
  const comment = typeof input.comment === 'string' ? input.comment.trim() : ''

  try {
    assertSameTree(db, actor.id, issueRow)
  } catch (e) {
    if (e instanceof ConfirmationDenied) e.confirmationId = row.id
    throw e
  }

  // 签认快照：姓名、单位、持码角色（授 confirmation.sign 的在用角色）与所签内容版本（CONFIRM-03）
  const [actorRow] = db.select({ displayName: appUser.displayName, organizationId: appUser.organizationId }).from(appUser)
    .where(eq(appUser.id, actor.id)).limit(1).all()
  const [actorOrg] = actorRow?.organizationId != null
    ? db.select({ id: organization.id, code: organization.code, name: organization.name }).from(organization)
        .where(eq(organization.id, actorRow.organizationId)).limit(1).all()
    : []
  const rolesWithPermission = db.select({ code: role.code, permissionsJson: role.permissionsJson })
    .from(userRole).innerJoin(role, eq(userRole.roleId, role.id))
    .where(and(
      eq(userRole.userId, actor.id),
      ...activeRoleBindingConditions(todayInChina(new Date(now))),
    )).all()
    .filter((r) => {
      try {
        return (JSON.parse(r.permissionsJson) as string[]).includes('confirmation.sign')
      } catch {
        return false
      }
    })
    .map((r) => r.code)
  const signerSnapshot = {
    signerId: actor.id,
    signerAccount: actor.account,
    signerName: actor.displayName ?? actorRow?.displayName ?? actor.account,
    organization: actorOrg ? { id: actorOrg.id, code: actorOrg.code, name: actorOrg.name } : null,
    /** 持码角色：授 confirmation.sign 的在用角色编码（演示里是被审计单位授权签认人员 unit_signer） */
    rolesWithPermission,
    permission: 'confirmation.sign',
    signedContentRevision: row.contentRevision,
    signedAt: now,
  }

  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = d.update(problemConfirmation).set({
      status: 'effective',
      signedBy: actor.id,
      signedAt: now,
      effectiveAt: now,
      signerSnapshotJson: JSON.stringify(signerSnapshot),
    }).where(and(eq(problemConfirmation.id, row.id), eq(problemConfirmation.status, 'signing'))).run()
    if (updated.changes === 0) reject('确认单状态刚被他人改动，请刷新后重试')
    // 办理状态映射：确认单生效 → issue.status 转 root_analysis（工单 03 在同一事务落期限三列）
    const flipped = d.update(issue).set({
      status: 'root_analysis',
      updatedAt: now,
      updatedRevision: issueRow.updatedRevision + 1,
    }).where(and(
      eq(issue.id, issueRow.id),
      eq(issue.ledgerStatus, 'registered'),
      eq(issue.status, 'awaiting_confirmation'),
      eq(issue.updatedRevision, issueRow.updatedRevision),
    )).run()
    if (flipped.changes === 0) reject('问题的办理状态刚被他人改动，签认未生效，请刷新后重试')
    // 期限计算调用位（工单 02 预留、工单 03 接入）：默认调真实现 applyOnEffective——同一事务写 issue 期限三列
    // 与计算依据快照（配置变化不静默重算历史）；配置缺失/取值不合法时给可读 400 并回滚整个生效事务
    try {
      ;(calculateDeadline ?? applyOnEffective)(d, issueRow.id, now)
    } catch (e) {
      if (e instanceof DeadlineRejected) reject(e.message)
      throw e
    }
    recordConfirmationEvent(d, {
      objectId: row.id,
      action: 'signed',
      actor,
      now,
      contentRevision: row.contentRevision,
      comment: comment || null,
      snapshot: { contentRevision: row.contentRevision, effectiveAt: now, signer: signerSnapshot, issueStatusAfter: 'root_analysis' },
    })
    const [fresh] = d.select().from(problemConfirmation).where(eq(problemConfirmation.id, row.id)).limit(1).all()
    return confirmationView(d, fresh!)
  })
}

// ---------- 依据附件（义务⑦⑩：file_link 对象类型 problem_confirmation、用途 attachment） ----------

/** 附件上传的入参（multipart（多部分表单）解析后由接口层拼好） */
export interface ConfirmationAttachmentInput {
  originalName: string
  mediaType?: string
  data: Buffer
}

/**
 * 上传依据附件（工单 02 验收「依据附件」条；权限 confirmation.write 在接口层判）：
 * 编制与重提（draft/returned）时可上传；文件入存档根目录下「对象＋日期」子目录
 * （confirmations/<确认单标识>/<年-月-日>/，ADR-0002（架构决策记录第 2 号）配套体系「附件存储」行——按对象+日期），
 * 元数据入 stored_file、关联入 file_link（对象类型 problem_confirmation、用途 attachment（附件）、
 * content_revision 绑确认单当前内容版本）；类型白名单与 20MB（兆字节）上限沿评估证据的同一份
 * （EVIDENCE_MEDIA_TYPES/EVIDENCE_MAX_BYTES——不另写一份）；记 attachment_uploaded 业务事件。
 * 落盘与落库（临时文件→二传守卫→事务→归位→失败撤销）自 R14（第 14 轮）起走存档共用件
 * saveArchiveFile（三处复抄收拢，行为不变；归位失败撤销库行——不留下「元数据在、文件不在」的中间态）。
 */
export function uploadConfirmationAttachment(db: Dbx, actor: PlanActor, issueId: number, file: ConfirmationAttachmentInput, now: string): ConfirmationAttachmentView {
  const issueRow = loadOperableIssueOrThrow(db, issueId)
  const row = loadConfirmationOrThrow(db, issueRow.id)
  assertStatus(row.status, ['draft', 'returned'], '上传依据附件（编制与重提时可上传；核对与签认阶段不传，生效后冻结）')

  // 五检（内容缺失/文件名/空文件/上限/白名单）走存档共用件（M3（里程碑 3，整改闭环）里程碑末清理——四份同构收拢，文案逐字不变）
  const { name, mediaType } = checkArchiveUploadFile(
    file, { contentNoun: '附件文件', fileNoun: '附件', typeNoun: '附件' }, ConfirmationRejected,
  )

  // 扩展段按媒体类型反查（R07 处置：走 evidence-service 的单一来源反查，不复抄映射表）；
  // 落盘与落库走存档共用件 saveArchiveFile（R14（第 14 轮）必改 3 收拢）
  const ext = mediaTypeExtension(mediaType) ?? ''
  const saved = saveArchiveFile(db, {
    rejected: ConfirmationRejected,
    dirKind: 'confirmations',
    dirObjectId: row.id,
    linkObjectType: 'problem_confirmation',
    linkObjectId: row.id,
    usage: 'attachment',
    contentRevision: row.contentRevision,
    objectNoun: '确认单',
    fileNoun: '附件',
    logTag: '[确认单]',
    actorId: actor.id,
    onInserted: (d, fileId) => {
      recordConfirmationEvent(d, {
        objectId: row.id,
        action: 'attachment_uploaded',
        actor,
        now,
        contentRevision: row.contentRevision,
        snapshot: { fileName: name, fileId, byteSize: file.data.length, mediaType, contentRevision: row.contentRevision },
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
    contentRevision: row.contentRevision,
  }
}

/**
 * 依据附件的受控预览与下载（工单 02 验收「依据附件」条）：按文件标识定位——只接受标识、不接受任何路径；
 * 存档路径由服务端从库里取并限定在存档根目录之内（路径越界与文件缺失都按「找不到」404）；
 * 数据范围＝仅权限码（evidence.download 在接口层 requirePermission 先判；不做任务成员范围校验——
 * 那是评估证据的口径）。发送在接口层；成功记操作日志（动作沿用 evidence.download、对象类型
 * problem_confirmation、对象为确认单标识——义务⑦「下载与预览记操作日志」）。
 */
export function openConfirmationAttachment(db: Dbx, actor: PlanActor, fileId: number, disposition: 'inline' | 'attachment' = 'attachment'): {
  absolutePath: string
  fileName: string
  mediaType: string
  byteSize: number
  confirmationId: number
  confirmationNumber: string
  contentRevision: number
} {
  // 定位与资源层受控（路径限定、存在性校验）走存档共用件 openArchiveFile（R14（第 14 轮）必改 3 收拢，行为不变）
  const opened = openArchiveFile(db, fileId, {
    missing: ConfirmationNotFound,
    fileNoun: '附件',
    linkObjectType: 'problem_confirmation',
    usage: 'attachment',
    linkMissingMessage: (id) => `附件文件 ${id} 没有确认单附件关联（不是确认单的依据附件）`,
  })
  const [confirmation] = db.select().from(problemConfirmation).where(eq(problemConfirmation.id, opened.link.objectId)).limit(1).all()
  if (!confirmation) throw new ConfirmationNotFound(`附件文件 ${fileId} 指向的确认单不存在`)

  // 下载与预览记操作日志（动作沿用 evidence.download——规格「操作日志」节；对象为确认单标识）
  recordOperation(db, {
    actorId: actor.id,
    actor: { account: actor.account, displayName: actor.displayName },
    action: 'evidence.download',
    objectType: 'problem_confirmation',
    objectId: confirmation.id,
    result: 'success',
    details: { fileName: opened.file.originalName, fileId, disposition, contentRevision: opened.link.contentRevision },
  })
  return {
    absolutePath: opened.absolutePath,
    fileName: opened.file.originalName,
    mediaType: opened.file.mediaType,
    byteSize: opened.file.byteSize,
    confirmationId: confirmation.id,
    confirmationNumber: confirmation.number,
    contentRevision: opened.link.contentRevision,
  }
}

// ---------- 接口层共用辅助（R07 必改 4：两接口的同款拒绝日志收拢到一处） ----------

/**
 * 跑一段确认单办理，抛 ConfirmationDenied（非同树——D2）时先记 permission.denied（权限拒绝）操作日志
 * （对象带确认单标识）再原样抛回（接口层经 domainResult 的 forbidden 选项转 403）——
 * check（核对）/sign（签认）两个接口共用这一份 try/catch，不再各自复抄；其余异常原样透传。
 */
export function withConfirmationDeniedLog<T>(db: Dbx, actor: PlanActor, run: () => T): T {
  try {
    return run()
  } catch (e) {
    if (e instanceof ConfirmationDenied) {
      recordOperation(db, {
        actorId: actor.id,
        actor: { account: actor.account, displayName: actor.displayName },
        action: 'permission.denied',
        objectType: e.confirmationId !== undefined ? 'problem_confirmation' : undefined,
        objectId: e.confirmationId,
        result: 'failure',
        details: { permission: 'confirmation.sign', scope: 'same_org_tree_as_responsible_department' },
      })
    }
    throw e
  }
}

// ---------- 确认单列表（原型 m5（整改闭环）「现场问题确认单」页签） ----------

/** 确认单列表的一行（一问题一单，按问题列出；办理仍在台账详情里） */
export interface ConfirmationListRow {
  confirmationId: number
  number: string
  status: string
  statusLabel: string
  contentRevision: number
  issueId: number
  issueNumber: string
  issueStatus: string
  category: string | null
  fact: string | null
  departmentId: number | null
  departmentName: string | null
  taskCode: string | null
  preparedByName: string | null
  preparedAt: string
  signedByName: string | null
  signedAt: string | null
}

export interface ConfirmationListFilter {
  status?: unknown
  departmentId?: unknown
  /** 确认单编号、问题编号或事实的包含匹配 */
  keyword?: unknown
}

/**
 * 确认单列表（只读，登录即可——与台账读口径一致）：按编制时间倒序；状态、责任单位、关键词三项筛选。
 * 不做跨问题组单（一个问题一份确认单的业务裁定）。
 */
export function listConfirmations(db: Dbx, filter: ConfirmationListFilter = {}): { total: number; items: ConfirmationListRow[] } {
  const status = typeof filter.status === 'string' && filter.status !== '' ? filter.status : null
  if (status !== null && !(status in CONFIRMATION_STATUS_KEYS))
    throw new ConfirmationRejected(`确认单状态必须是 ${Object.keys(CONFIRMATION_STATUS_KEYS).join('、')} 之一，收到「${status}」`)
  const departmentRaw = filter.departmentId
  const departmentId = departmentRaw === undefined || departmentRaw === null || departmentRaw === '' ? null : Number(departmentRaw)
  if (departmentId !== null && (!Number.isInteger(departmentId) || departmentId <= 0))
    throw new ConfirmationRejected(`责任单位标识必须是正整数，收到「${String(departmentRaw)}」`)
  const keyword = typeof filter.keyword === 'string' ? filter.keyword.trim().toLowerCase() : ''

  const rows = db.select({ c: problemConfirmation, i: issue }).from(problemConfirmation)
    .innerJoin(issue, eq(problemConfirmation.issueId, issue.id))
    .orderBy(asc(problemConfirmation.id)).all()
    .filter(({ c, i }) => (status === null || c.status === status) && (departmentId === null || i.departmentId === departmentId))
  const orgIds = [...new Set(rows.map((r) => r.i.departmentId).filter((v): v is number => v !== null))]
  const orgs = new Map(orgIds.length
    ? db.select({ id: organization.id, name: organization.name }).from(organization).where(inArray(organization.id, orgIds)).all().map((o) => [o.id, o.name])
    : [])
  const userIds = [...new Set(rows.flatMap((r) => [r.c.preparedBy, r.c.signedBy]).filter((v): v is number => v !== null))]
  const users = new Map(userIds.length
    ? db.select({ id: appUser.id, name: appUser.displayName }).from(appUser).where(inArray(appUser.id, userIds)).all().map((u) => [u.id, u.name])
    : [])
  const items = rows.map(({ c, i }) => {
    let taskCode: string | null = null
    try { taskCode = (JSON.parse(i.sourceSnapshotJson) as { taskCode?: string }).taskCode ?? null } catch { /* 快照坏了不猜 */ }
    return {
      confirmationId: c.id,
      number: c.number,
      status: c.status,
      statusLabel: confirmationStatusLabel(c.status),
      contentRevision: c.contentRevision,
      issueId: i.id,
      issueNumber: i.number,
      issueStatus: i.status,
      category: i.category,
      fact: i.fact,
      departmentId: i.departmentId,
      departmentName: i.departmentId !== null ? orgs.get(i.departmentId) ?? null : null,
      taskCode,
      preparedByName: users.get(c.preparedBy) ?? null,
      preparedAt: c.preparedAt,
      signedByName: c.signedBy !== null ? users.get(c.signedBy) ?? null : null,
      signedAt: c.signedAt,
    }
  }).filter((r) => !keyword || [r.number, r.issueNumber, r.fact ?? ''].some((t) => t.toLowerCase().includes(keyword)))
    .reverse()
  return { total: items.length, items }
}

/** 确认单状态词表的键（校验筛选用；中文标签在 issue-labels.ts） */
const CONFIRMATION_STATUS_KEYS: Record<string, true> = { draft: true, checking: true, signing: true, returned: true, effective: true }
