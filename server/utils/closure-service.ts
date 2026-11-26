// 观察项处置与关闭归档服务（M3（里程碑 3，整改闭环）工单 04，OBS-01、OBS-02、义务③⑤、ARCH-02、D4、
// domain-001 第 5 条、设计 7.3 与 10 节事务边界「验证关闭归档」、确认记录第 2 节第 7 与 20 项）：
// 口径唯一全列处＝.scratch/rect-m3/spec.md「根因分析与观察项处置（工单 04）」节，此处只摘服务侧行为：
// - 观察项处置（disposeObservation）：仅 category=observation 且根因已批准（root_approval_status=approved）
//   的已入账问题可办；决定人持 ledger.manage（D4——质量审计管理人员，权限在接口层判）。三路径：
//   no_action（不整改，理由必填）——同一事务复用关闭归档（可没有措施与验证单——domain-001 第 5 条）；
//   voluntary_action（自愿整改）——记录决定后转入措施执行、与发现项同流程（措施办理在工单 05，本票只记
//   决定与事件、不关单）；upgrade（升级为发现项）——category 翻 finding、original_category 保持观察项来源、
//   编号与问题身份不变、升级理由必填（OBS-02），升级后走完整闭环。处置决定人/理由/时间写
//   disposition_by/reason/at 并记业务事件；决定记录后不提供反改（重开属 ARCH-04 后续受控流程——票面不做）；
// - 关闭归档（closeAndArchive，本票建、工单 06 验证通过时复用）：同一事务写 closed_at、archived_at、
//   retention_until＝归档日加三个日历年（按日历年算、不固定当作一千零九十五天；闰年 2 月 29 日归档取
//   3 月 1 日——addCalendarYears）、archive_snapshot_json＝问题、确认单、根因、措施、验证与历次事件的
//   全程快照（ARCH-02）；问题经 file_link 链引用到的存档文件（确认单附件、措施证据、验证材料），
//   其 stored_file.retention_until 更新为「各引用要求的最晚保留期」——只延不缩（设计 7.3）；
//   到期不自动删除（确认记录第 20 项）。ck_issue_archive_complete 兜底（四列同事务齐写）。
// 报错走共用映射口径：被拒绝 400（ClosureRejected）、找不到 404（ClosureNotFound）；原因放消息。
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, businessEvent, correctiveAction, extensionRequest, fileLink, issue, problemConfirmation,
  problemVerification, rootCause, storedFile, verificationRecord,
} from '../db/schema'
import { observationDispositionStatusLabel } from './issue-labels'
import type { PlanActor } from './plan-service'
import { addCalendarYears, chinaDateOf } from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class ClosureRejected extends Error {}
/** 目标问题不存在（接口层转 404） */
export class ClosureNotFound extends Error {}

function reject(message: string): never {
  throw new ClosureRejected(message)
}

/** 归档保留年数：自关闭归档日起至少 3 年（确认记录第 20 项——到期不自动删除） */
const RETENTION_YEARS = 3

// ---------- 观察项处置（OBS-01、OBS-02、D4——决定人持 ledger.manage 在接口层判） ----------

/** 处置入参（接口层透传 body；形状校验在这里） */
export interface ObservationDispositionInput {
  decision?: unknown
  reason?: unknown
}

/** 处置结果：决定事实与处置后的问题状态（no_action 已关闭归档、其余继续办理） */
export interface ObservationDispositionOutcome {
  issueId: number
  number: string
  decision: 'no_action' | 'voluntary_action' | 'upgrade'
  decisionLabel: string
  reason: string
  dispositionBy: number
  dispositionAt: string
  /** 处置后的问题办理状态（no_action→closed；voluntary_action/upgrade→action_planning，措施办理在工单 05） */
  issueStatus: string
  /** no_action 路径随处置一并完成的归档事实（其余路径为 null） */
  archive: ArchiveOutcome | null
}

/**
 * 观察项处置（工单 04 验收「观察项处置」条；权限 ledger.manage 在接口层判——D4）：
 * - 阶段与类别校验：仅 category=observation、根因已批准、未处置过、未关闭未撤销的已入账问题可办
 *   （非观察项/根因未批准/已处置各给可读拒绝）；
 * - 三路径：no_action（不整改，理由必填）同一事务复用关闭归档直接关闭归档——可没有措施与验证单
 *   （domain-001 第 5 条）；voluntary_action（自愿整改）只记决定与事件、不关单（转入措施执行——工单 05）；
 *   upgrade（升级为发现项）category 翻 finding、original_category 保持观察项来源、编号与问题身份不变、
 *   升级理由必填（OBS-02）；
 * - disposition_by/reason/at 落列并记 observation_disposed 业务事件（对象类型 issue）；
 *   决定记录后不提供反改（重开属 ARCH-04 后续受控流程）。
 */
export function disposeObservation(db: Dbx, actor: PlanActor, issueId: number, input: ObservationDispositionInput, now: string): ObservationDispositionOutcome {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new ClosureNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject('该问题还未入账（草稿由评估页管理），不能办理观察项处置')
  if (row.ledgerStatus === 'withdrawn') reject('问题已受控撤销，观察项处置不再可办理')
  if (row.status === 'closed') reject('问题已关闭，不能再处置（重开属后续受控流程——ARCH-04）')
  if (row.category !== 'observation')
    reject(`只有观察项可以办理处置（OBS-01），这个问题是${row.category === 'finding' ? '发现项' : '未定类别'}`)
  if (row.rootApprovalStatus !== 'approved')
    reject('根因审批还没批准，不能处置观察项（先走根因填报、提交与单位领导审批）')
  if (row.observationDisposition !== null)
    reject(`这个观察项已处置过（${observationDispositionStatusLabel(row.observationDisposition)}），决定记录后不提供反改（重开属 ARCH-04 后续受控流程）`)

  const decision = input.decision
  if (decision !== 'no_action' && decision !== 'voluntary_action' && decision !== 'upgrade')
    reject('处置决定必须是 no_action（不整改关闭）、voluntary_action（自愿整改）或 upgrade（升级为发现项）之一')
  const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
  if (!reason) {
    const label = decision === 'no_action' ? '不整改理由' : decision === 'upgrade' ? '升级理由' : '处置理由'
    reject(`${label}必填（OBS-01：决定人/理由/时间落列并记业务事件）`)
  }

  return db.transaction((tx) => {
    const d = asDb(tx)
    const issuePatch: Partial<typeof issue.$inferInsert> = {
      observationDisposition: decision,
      dispositionReason: reason,
      dispositionBy: actor.id,
      dispositionAt: now,
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }
    if (decision === 'upgrade') {
      // OBS-02：类别翻发现项、original_category 保持观察项来源（已定格为 observation——入账即写齐）、编号与问题身份不变
      issuePatch.category = 'finding'
      issuePatch.originalCategory = row.originalCategory ?? 'observation'
    }
    // 乐观守卫带处置列：进入这里时处置列必为空（非空在上方先拒——isNull（为空判定）与读值形态一致，
    // 期间被他人处置则 updated_revision 也会变，双重拦）
    const updated = d.update(issue).set(issuePatch).where(and(
      eq(issue.id, row.id),
      isNull(issue.observationDisposition),
      eq(issue.updatedRevision, row.updatedRevision),
    )).run()
    if (updated.changes === 0) reject('问题的处置状态刚被他人改动，请刷新后重试')

    // 处置事件先落（observation_disposed 先于 closed_archived——时间线因果顺序，R12（第 12 轮）规格轴
    // 存疑②对调）；no_action 的关闭归档事实（状态与是否归档）由决定本身推出，不依赖归档执行结果
    const willArchive = decision === 'no_action'
    recordClosureEvent(d, {
      objectId: row.id,
      action: 'observation_disposed',
      actor,
      now,
      comment: reason,
      snapshot: {
        decision,
        reason,
        categoryBefore: row.category,
        categoryAfter: decision === 'upgrade' ? 'finding' : row.category,
        numberUnchanged: true,
        issueStatusAfter: willArchive ? 'closed' : row.status,
        archived: willArchive,
      },
    })

    // no_action：同一事务直接关闭归档（可没有措施与验证单——domain-001 第 5 条）
    let archive: ArchiveOutcome | null = null
    if (willArchive) archive = closeAndArchiveTx(d, actor, row.id, now, { kind: 'observation_no_action', reason })
    const [fresh] = d.select().from(issue).where(eq(issue.id, row.id)).limit(1).all()
    return {
      issueId: row.id,
      number: row.number,
      decision,
      decisionLabel: observationDispositionStatusLabel(decision),
      reason,
      dispositionBy: actor.id,
      dispositionAt: now,
      issueStatus: fresh!.status,
      archive,
    }
  })
}

// ---------- 关闭归档（ARCH-02、设计 7.3 与 10 节「验证关闭归档」；工单 06 复用） ----------

/** 业务事件（对象类型 issue；处置与关闭归档记这一份） */
function recordClosureEvent(db: Dbx, event: {
  objectId: number
  action: string
  actor: PlanActor
  now: string
  comment?: string | null
  snapshot?: unknown
}): void {
  db.insert(businessEvent).values({
    objectType: 'issue',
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

/** 关闭归档的结果：四列落值事实与存档文件保留期更新清单 */
export interface ArchiveOutcome {
  issueId: number
  number: string
  closedAt: string
  archivedAt: string
  /** 归档日（中国时区日历日——保留期从它起算） */
  archivedOn: string
  retentionUntil: string
  /** 存档文件保留期更新（from null＝原来没有保留期；只延不缩） */
  files: { fileId: number; originalName: string; from: string | null; to: string }[]
  /** 全程快照落库了哪些区块（ARCH-02 的完整性对照） */
  snapshotSections: string[]
}

/** 全程快照落库的区块清单（ARCH-02 的完整性对照——事件快照与返回值共用一份，R12（第 12 轮）判断题⑤
 *  收拢：原先同函数两写字面量数组） */
const ARCHIVE_SNAPSHOT_SECTIONS = [
  'issue', 'confirmation', 'rootCauses', 'correctiveActions', 'verification',
  'verificationRecords', 'extensionRequests', 'events',
]

/** 关闭归档的归因（记进事件快照——no_action 与工单 06 验证通过两处调用可区分） */
export interface ArchiveCause {
  kind: 'observation_no_action' | 'verification_pass'
  reason?: string
}

/**
 * 关闭归档（工单 04 验收「关闭归档服务」条）：自开事务执行（供工单 06 验证通过时复用）；
 * no_action 处置走 closeAndArchiveTx（同一处置事务）。同一事务写关闭归档四列＋全程快照＋存档文件
 * 保留期（只延不缩）——ck_issue_archive_complete 兜底。
 */
export function closeAndArchive(db: Dbx, actor: PlanActor, issueId: number, now: string, cause: ArchiveCause): ArchiveOutcome {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  return db.transaction((tx) => closeAndArchiveTx(asDb(tx), actor, issueId, now, cause))
}

/**
 * 关闭归档的事务内实现（供 disposeObservation 的 no_action 路径在同一事务里调用；工单 06 验证通过
 * 时也在其办理事务里调这一份）：同一事务完成——
 * - closed_at、archived_at（零时区时间串）与 retention_until＝归档日（中国时区日历日）加三个日历年
 *   （addCalendarYears——按日历年算；闰年 2 月 29 日归档取 3 月 1 日）、issue.status 转 closed；
 * - archive_snapshot_json＝问题、确认单、根因、措施、验证与历次事件的全程快照（ARCH-02——单据行原样
 *   收进快照，历次事件按问题归属对象全量收齐）；
 * - 问题经 file_link 链引用到的存档文件（确认单附件、措施证据、验证材料），stored_file.retention_until
 *   更新为「各引用要求的最晚保留期」——只延不缩（已有更晚保留期的文件不动）；
 * - 记 closed_archived 业务事件（对象类型 issue、快照带归因与文件更新清单）。
 */
export function closeAndArchiveTx(d: Dbx, actor: PlanActor, issueId: number, now: string, cause: ArchiveCause): ArchiveOutcome {
  const [row] = d.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new ClosureNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus !== 'registered') reject(row.ledgerStatus === 'withdrawn' ? '问题已受控撤销，不能关闭归档' : '该问题还未入账（草稿由评估页管理），不能关闭归档')
  if (row.status === 'closed' || row.archivedAt !== null)
    reject(`问题 ${row.number} 已关闭归档（${row.closedAt ?? ''}），不能重复关闭归档`)

  const archivedOn = chinaDateOf(now)
  const retentionUntil = addCalendarYears(archivedOn, RETENTION_YEARS)

  // 全程快照的材料（ARCH-02）：问题、确认单、根因、措施、验证与历次事件
  const [confirmation] = d.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, row.id)).limit(1).all()
  const causes = d.select().from(rootCause).where(eq(rootCause.issueId, row.id)).orderBy(asc(rootCause.sortOrder), asc(rootCause.id)).all()
  const causeIds = causes.map((c) => c.id)
  const actions = causeIds.length
    ? d.select().from(correctiveAction).where(inArray(correctiveAction.rootCauseId, causeIds)).orderBy(asc(correctiveAction.id)).all()
    : []
  const [verification] = d.select().from(problemVerification).where(eq(problemVerification.issueId, row.id)).limit(1).all()
  const records = verification
    ? d.select().from(verificationRecord).where(eq(verificationRecord.verificationId, verification.id)).orderBy(asc(verificationRecord.attemptNo)).all()
    : []
  const extensions = d.select().from(extensionRequest).where(eq(extensionRequest.issueId, row.id)).orderBy(asc(extensionRequest.id)).all()
  // 历次事件：问题名下各对象（issue 本身、确认单、措施、延期单、验证单与验证记录）的业务事件全量收齐
  // （对象类型并集——工单 05 起措施事件以 corrective_action 类型记账，并集补该条件，R12（第 12 轮）存疑①
  // 的定向对齐：根因侧事件记在 issue 名下（root-cause-service 的口径），已由 issue 条件覆盖）
  const eventConditions = [and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, row.id))]
  if (confirmation) eventConditions.push(and(eq(businessEvent.objectType, 'problem_confirmation'), eq(businessEvent.objectId, confirmation.id)))
  if (actions.length) eventConditions.push(and(eq(businessEvent.objectType, 'corrective_action'), inArray(businessEvent.objectId, actions.map((a) => a.id))))
  if (extensions.length) eventConditions.push(and(eq(businessEvent.objectType, 'extension_request'), inArray(businessEvent.objectId, extensions.map((e) => e.id))))
  if (verification) eventConditions.push(and(eq(businessEvent.objectType, 'problem_verification'), eq(businessEvent.objectId, verification.id)))
  if (records.length) eventConditions.push(and(eq(businessEvent.objectType, 'verification_record'), inArray(businessEvent.objectId, records.map((r) => r.id))))
  const events = d.select().from(businessEvent)
    .where(eventConditions.length === 1 ? eventConditions[0]! : or(...eventConditions)!)
    .orderBy(asc(businessEvent.id)).all()

  const snapshot = {
    archivedAt: now,
    archivedOn,
    retentionRule: `归档日加 ${RETENTION_YEARS} 个日历年（按日历年算；闰年 2 月 29 日归档取 3 月 1 日）——到期不自动删除`,
    cause,
    issue: row,
    confirmation: confirmation ?? null,
    rootCauses: causes,
    correctiveActions: actions,
    verification: verification ?? null,
    verificationRecords: records,
    extensionRequests: extensions,
    events,
  }

  // 存档文件保留期：问题经 file_link 链引用到的文件（确认单附件、措施证据、验证材料）——最晚保留期只延不缩
  const linkConditions = []
  if (confirmation) linkConditions.push(and(eq(fileLink.objectType, 'problem_confirmation'), eq(fileLink.objectId, confirmation.id)))
  if (actions.length) linkConditions.push(and(eq(fileLink.objectType, 'corrective_action'), inArray(fileLink.objectId, actions.map((a) => a.id))))
  if (verification) linkConditions.push(and(eq(fileLink.objectType, 'problem_verification'), eq(fileLink.objectId, verification.id)))
  const linkedFileIds = linkConditions.length
    ? [...new Set(d.select({ fileId: fileLink.fileId }).from(fileLink)
        .where(linkConditions.length === 1 ? linkConditions[0]! : or(...linkConditions)!)
        .all().map((l) => l.fileId))]
    : []
  const fileUpdates: { fileId: number; originalName: string; from: string | null; to: string }[] = []
  for (const fileId of linkedFileIds) {
    const [file] = d.select().from(storedFile).where(eq(storedFile.id, fileId)).limit(1).all()
    if (!file) continue
    // 只延不缩（设计 7.3）：已有保留期不早于本次要求的不动；为空或更早的延到本次保留期
    if (file.retentionUntil !== null && file.retentionUntil >= retentionUntil) continue
    d.update(storedFile).set({ retentionUntil }).where(eq(storedFile.id, fileId)).run()
    fileUpdates.push({ fileId, originalName: file.originalName, from: file.retentionUntil, to: retentionUntil })
  }

  const updated = d.update(issue).set({
    status: 'closed',
    closedAt: now,
    archivedAt: now,
    retentionUntil,
    archiveSnapshotJson: JSON.stringify(snapshot),
    updatedAt: now,
    updatedRevision: row.updatedRevision + 1,
  }).where(and(
    eq(issue.id, row.id),
    eq(issue.status, row.status),
    eq(issue.updatedRevision, row.updatedRevision),
  )).run()
  if (updated.changes === 0) reject('问题的办理状态刚被他人改动，关闭归档未生效，请刷新后重试')

  recordClosureEvent(d, {
    objectId: row.id,
    action: 'closed_archived',
    actor,
    now,
    snapshot: {
      cause,
      closedAt: now,
      archivedAt: now,
      archivedOn,
      retentionUntil,
      files: fileUpdates,
      snapshotSections: ARCHIVE_SNAPSHOT_SECTIONS,
    },
  })

  return {
    issueId: row.id,
    number: row.number,
    closedAt: now,
    archivedAt: now,
    archivedOn,
    retentionUntil,
    files: fileUpdates,
    snapshotSections: ARCHIVE_SNAPSHOT_SECTIONS,
  }
}
