// 整改验证与关闭服务（M3（里程碑 3，整改闭环）工单 06，VERIFY-01、VERIFY-03—05、义务②③⑥⑦⑨⑩、
// D5、D9、domain-001 第 5 条、domain-002 第 8 条、确认记录第 2 节第 6、9、21 项）：
// 口径唯一全列处＝.scratch/rect-m3/spec.md「整改验证与关闭（工单 06）」节，此处只摘服务侧行为：
// - 一对一（domain-001 第 5 条）：problem_verification.issue_id 唯一，一问题一份；编号创建时按
//   VR（整改验证单）种类码分配（规则见规格「数据约定（跨工单）」编号条——TYPE＝问题所属条目审计类型、
//   SITE＝被审计单位编码，与问题编号同源取数）；confirmation_id 走复合外键——验证单引用的确认单必须
//   属于同一问题（uq_confirmation_id_pair＋复合外键兜底，服务层建单只取本问题自己的确认单）；确认单生效
//   是建验证单的前提（提交前提校验的第一项缺项）；
// - 材料提交（submitMaterials，D9）：整改责任人持 rectify.execute——前提校验复用工单 05 的
//   validateReadyForVerification（全部措施 completed（已完成）、每条有执行说明、每条至少一条证据附件，
//   且确认单已生效；缺项逐条报出——签名稳定后不回改）；materials_snapshot_json 存本次采用的根因/措施/
//   证据/期限快照；另附材料走 file_link（对象类型 problem_verification、用途 evidence（证据）——义务⑩
//   使用侧，上传另走 uploadMaterial）；首提建验证单与第 1 条验证记录（attempt_no=1）、验证单转
//   awaiting_verification（待验证）、issue.status 转 awaiting_verification（办理状态以规格「办理状态映射」
//   表为准）；同一验证单同时只有一条待验证记录（uq_verification_pending 兜底——上一次有结论才能再提；
//   服务层先查先拒给可读原因）；
// - 验证办理（conclude，VERIFY-01、VERIFY-04、D5）：验证人默认带出原发现审计员（issue.discovered_by——
//   M2（里程碑 2，计划与执行）落点，视图带出供页面展示）；办理须持 rectify.verify（接口层 requirePermission
//   先判；服务层按同一权限码兜底再判一道——高风险票终局动作的纵深防御，两层都是同一口径：持码者可办理、
//   记录记实际办理人，不提供系统内改派）；方式限 onsite（现场验证）/document（文件审核）；结论 pass/fail
//   针对问题整体（不逐措施——domain-002 第 8 条）；fail 意见必填（ck_verification_fail_comment 兜底）；
//   结论与处理结果配对（ck_verification_result_pair：pass→close（关闭）、fail→return（退回）——服务端按
//   结论推处理结果，不收客户端的配对值）；
// - 通过（pass）：验证单转 passed，问题在同一事务关闭并归档（复用工单 04 的 closeAndArchiveTx——不加
//   独立验证审批，VERIFY-04、确认记录第 9 项）；关闭只改问题状态，不改原评估、不改实际评估日期、不影响
//   检查完成数（VERIFY-05、RULE-04——closeAndArchiveTx 只写 issue 关闭归档四列与存档文件保留期）；
// - 失败（fail）：验证单转 returned（退回）、问题回 rectifying（整改中）；当次记录与材料冻结（只读——
//   VERIFY-03「不能清空失败历史」：本服务不提供任何改写历次记录的入口，办结守卫按「结论为空」条件更新）；
//   重新整改后追加下一条记录（attempt_no 递增、uq_verification_attempt 唯一索引兜底），在同一验证单下
//   保留各次结论、材料与人员（「字段撑不住」清单第 3 条：有效性评价由 conclusion＋comment 承载）；
// - 材料附件（义务⑦⑩）：上传照存档共用件 saveArchiveFile（verifications/<验证单标识>/<年-月-日>/ 子目录、
//   file_link 对象类型 problem_verification、用途 evidence（证据）；类型白名单与 20MB（兆字节）上限沿
//   评估证据的同一份）；下载与预览走受控打开 openArchiveFile＋路径归属校验（文件必须属于路径中的验证单
//   标识——照措施证据的 R14（第 14 轮）口径）并记操作日志（动作沿用 evidence.download、对象类型
//   problem_verification——登记后连同既有对象共五类业务对象）。
// 报错走共用映射口径：被拒绝 400（VerificationRejected）、找不到 404（VerificationNotFound）、
// 无权 403（VerificationDenied——服务层兜底权限码校验；接口层 requirePermission 的 403＋permission.denied
// 日志在先，本类在直接调用服务的场合兜底）。
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, businessEvent, checklistExecution, correctiveAction, fileLink, issue, problemConfirmation,
  problemVerification, rootCause, storedFile, verificationRecord,
} from '../db/schema'
import { openArchiveFile, saveArchiveFile } from './archive-file-service'
import {
  actionTypeLabel, issueStatusLabel, verificationStatusLabel, verificationMethodLabel, verificationConclusionLabel,
} from './issue-labels'
import { EVIDENCE_MAX_BYTES, EVIDENCE_MEDIA_TYPES, effectiveMediaType, mediaTypeExtension } from './evidence-service'
import { recordOperation } from './operation-log-service'
import { insertWithCodeRetry, nextDocumentNumber } from './numbering-service'
import { issueNumberSeedOf } from './submission-service'
import { permissionsOf } from './permission-service'
import { validateReadyForVerification, type VerifyReadiness } from './action-service'
import { closeAndArchiveTx } from './closure-service'
import type { PlanActor } from './plan-service'
import { todayInChina } from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class VerificationRejected extends Error {}
/** 目标问题或验证单不存在（接口层转 404） */
export class VerificationNotFound extends Error {}
/** 无权办理（服务层兜底权限码校验——接口层转 403；requirePermission 的 403 与拒绝日志在先） */
export class VerificationDenied extends Error {}

function reject(message: string): never {
  throw new VerificationRejected(message)
}

// ---------- 装载与共用校验 ----------

/** 加载一条可办理验证的问题；不存在/标识不合法抛「找不到」，未入账、已撤销给可读拒绝（关闭后只读） */
function loadIssueOrThrow(db: Dbx, issueId: number): typeof issue.$inferSelect {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new VerificationNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject('该问题还未入账（草稿由评估页管理），不能办理整改验证')
  if (row.ledgerStatus === 'withdrawn') reject('问题已受控撤销，整改验证不再可办理')
  if (row.status === 'closed') reject('问题已关闭归档，整改验证只读（关闭只改问题状态，不改原评估——VERIFY-05）')
  return row
}

/** 加载一份验证单；不存在/标识不合法抛「找不到」 */
function loadVerificationOrThrow(db: Dbx, verificationId: number): typeof problemVerification.$inferSelect {
  if (!Number.isInteger(verificationId) || verificationId <= 0)
    throw new VerificationNotFound(`验证单标识必须是正整数，收到「${String(verificationId)}」`)
  const [row] = db.select().from(problemVerification).where(eq(problemVerification.id, verificationId)).limit(1).all()
  if (!row) throw new VerificationNotFound(`验证单 ${verificationId} 不存在`)
  return row
}

/**
 * 服务层兜底的权限码校验（D5、D9——「持码者可办理」的纵深防御）：接口层 requirePermission 是第一闸
 * （403＋permission.denied 日志、先于取 body/表单）；这里按同一权限码再判一道，直接调用服务的场合
 * （测试、后续复用）也被拦。不合法的调用方拿可读 403（VerificationDenied）。
 * 「今天」随服务的 now 传入（可传参固定日期——shared/utils/china-date.ts 的口径）。
 */
function assertActorPermission(db: Dbx, actor: PlanActor, code: 'rectify.execute' | 'rectify.verify', doing: string, now: string): void {
  const { permissions } = permissionsOf(db, actor.id, todayInChina(new Date(now)))
  if (!permissions.includes(code))
    throw new VerificationDenied(`没有「${doing}」权限（权限码 ${code}）——整改验证的这一步须由持码者办理（记录记实际办理人）`)
}

/** 验证侧业务事件（对象类型 problem_verification / verification_record——规格「数据约定」白名单） */
function recordVerificationEvent(db: Dbx, event: {
  objectType: 'problem_verification' | 'verification_record'
  objectId: number
  action: string
  actor: PlanActor
  now: string
  comment?: string | null
  snapshot?: unknown
}): void {
  db.insert(businessEvent).values({
    objectType: event.objectType,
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

// ---------- 材料快照（materials_snapshot_json：本次采用的根因/措施/证据/期限快照） ----------

/** 一次提交采用的材料快照（提交时刻的只读定格——后续整改与材料变化不改写已提交的快照） */
export interface MaterialsSnapshot {
  /** 快照组装时刻（零时区时间串） */
  assembledAt: string
  /** 本次提交的验证次数（与验证记录的 attempt_no 同值） */
  attemptNo: number
  issue: { number: string; status: string }
  /** 期限快照（措施无独立期限——责任部门与完成日期继承问题，提交时的问题当前期限一并定格） */
  deadline: { dueOn: string | null; originalDueOn: string | null }
  rootCauses: { id: number; sortOrder: number; description: string; basis: string | null }[]
  actions: {
    id: number
    actionType: string
    actionTypeLabel: string
    description: string
    executionStatus: string
    executionNote: string | null
    completedAt: string | null
    evidence: { fileId: number; fileName: string; mediaType: string; byteSize: number }[]
  }[]
  /** 提交时的前提校验结果（快照里恒为 ready——缺项在提交前就被拒） */
  readiness: VerifyReadiness
}

/** 按问题现值组装本次采用的材料快照（服务端组装，不由客户端递交全文——照确认单内容快照的口径） */
function assembleMaterials(db: Dbx, row: typeof issue.$inferSelect, attemptNo: number, readiness: VerifyReadiness, now: string): MaterialsSnapshot {
  const causes = db.select().from(rootCause).where(eq(rootCause.issueId, row.id))
    .orderBy(asc(rootCause.sortOrder), asc(rootCause.id)).all()
  const actions = causes.length
    ? db.select().from(correctiveAction).where(inArray(correctiveAction.rootCauseId, causes.map((c) => c.id)))
        .orderBy(asc(correctiveAction.sortOrder), asc(correctiveAction.id)).all()
    : []
  const evidenceRows = actions.length
    ? db.select({ link: fileLink, file: storedFile })
        .from(fileLink)
        .innerJoin(storedFile, eq(fileLink.fileId, storedFile.id))
        .where(and(
          eq(fileLink.objectType, 'corrective_action'),
          eq(fileLink.usage, 'evidence'),
          inArray(fileLink.objectId, actions.map((a) => a.id)),
        ))
        .orderBy(asc(fileLink.id)).all()
    : []
  return {
    assembledAt: now,
    attemptNo,
    issue: { number: row.number, status: row.status },
    deadline: { dueOn: row.dueOn, originalDueOn: row.originalDueOn },
    rootCauses: causes.map((c) => ({ id: c.id, sortOrder: c.sortOrder, description: c.description, basis: c.basis })),
    actions: actions.map((a) => ({
      id: a.id,
      actionType: a.actionType,
      actionTypeLabel: actionTypeLabel(a.actionType),
      description: a.description,
      executionStatus: a.executionStatus,
      executionNote: a.executionNote,
      completedAt: a.completedAt,
      evidence: evidenceRows
        .filter((r) => r.link.objectId === a.id)
        .map((r) => ({ fileId: r.file.id, fileName: r.file.originalName, mediaType: r.file.mediaType, byteSize: r.file.byteSize })),
    })),
    readiness,
  }
}

// ---------- 材料提交（submitMaterials：前提校验＋建单/追加记录＋快照＋状态翻转） ----------

/**
 * 提交验证材料（工单 06 验收「材料提交」条；权限 rectify.execute——接口层先判、服务层兜底）：
 * - 前提校验复用工单 05 的 validateReadyForVerification（D9）：全部措施 completed（已完成）、每条有执行
 *   说明、每条至少一条证据附件，且确认单已生效——缺项逐条报出（不落数据）；
 * - 办理阶段闸：仅整改中（rectifying）可提交——首提（首条措施转执行中已联动）与失败退回后的再提都在
 *   这一阶段；待验证（上一次提交还没办结）按「同一验证单同时只有一条待验证记录」拒（uq_verification_pending
 *   兜底——服务层先查先拒给可读原因）；
 * - 首提建验证单（一对一——issue_id 唯一，服务层先查先拒；VR（整改验证单）编号经 nextDocumentNumber，
 *   与问题编号同源取数：来源快照的执行实例→条目审计类型与被审计单位；插入撞唯一索引由 insertWithCodeRetry
 *   重算一次）与第 1 条验证记录（attempt_no=1）；再提在同一验证单下追加记录（attempt_no 递增）；
 * - 同一事务：验证单转 awaiting_verification（待验证）、issue.status 转 awaiting_verification（办理状态
 *   映射——乐观守卫带旧状态与修订号）；材料快照落当次记录的 materials_snapshot_json；
 * - 事件：首提记 created（对象类型 problem_verification）＋materials_submitted（对象类型
 *   verification_record）；再提记 materials_submitted。
 */
export function submitMaterials(db: Dbx, actor: PlanActor, issueId: number, now: string): VerificationIssueView {
  assertActorPermission(db, actor, 'rectify.execute', '提交验证材料', now)
  const row = loadIssueOrThrow(db, issueId)
  // 前提校验先于阶段闸（D9：缺项逐条报出——问题还在前置阶段时，缺项清单同样成立且更能指路）
  const readiness = validateReadyForVerification(db, row.id)
  if (!readiness.ready)
    reject(`提交验证材料的前提未满足（缺 ${readiness.missing.length} 项，逐条补齐后再提交）：${readiness.missing.map((m, i) => `${i + 1}. ${m}`).join(' ')}`)
  if (row.status !== 'rectifying')
    reject(row.status === 'awaiting_verification'
      ? '上一次提交的验证还没办结（同一验证单同时只有一条待验证记录——上一次有结论才能再提）'
      : `问题当前是「${row.status}」办理阶段，不能提交验证材料（材料提交在整改中阶段办理——全部措施完成之后）`)

  const [existing] = db.select().from(problemVerification).where(eq(problemVerification.issueId, row.id)).limit(1).all()
  if (existing) {
    const pending = db.select({ id: verificationRecord.id }).from(verificationRecord)
      .where(and(eq(verificationRecord.verificationId, existing.id), isNull(verificationRecord.conclusion)))
      .limit(1).all()
    if (pending.length > 0)
      reject(`验证单 ${existing.number} 还有待验证的记录（同一验证单同时只有一条待验证记录——上一次有结论才能再提）`)
    if (existing.status !== 'returned')
      reject(`验证单 ${existing.number} 当前是「${verificationStatusLabel(existing.status)}」，不能追加验证记录（失败退回后重新整改才能再提）`)
  }

  // VR（整改验证单）编号与问题编号同源取数：来源快照的 executionId → 执行实例 → 条目审计类型与被审计单位
  const seedSource = (() => {
    let snapshot: { executionId?: unknown } = {}
    try {
      snapshot = JSON.parse(row.sourceSnapshotJson ?? '{}') as { executionId?: unknown }
    } catch {
      snapshot = {}
    }
    return snapshot
  })()
  const executionId = seedSource.executionId
  if (!Number.isInteger(executionId)) reject('问题的来源快照里没有执行实例标识，取不到验证单编号用的审计类型与单位（异常状态，请核对问题来源）')
  const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId as number)).limit(1).all()
  if (!execution) reject(`来源快照指向的执行实例 ${String(executionId)} 不存在，取不到验证单编号用的审计类型与单位（异常状态）`)
  const seed = issueNumberSeedOf(db, execution!)

  return db.transaction((tx) => {
    const d = asDb(tx)
    let verificationId: number
    let verificationNumber: string
    let createdEvent = false
    if (existing) {
      verificationId = existing.id
      verificationNumber = existing.number
    } else {
      const number = insertWithCodeRetry(
        (code) => d.insert(problemVerification).values({
          issueId: row.id,
          confirmationId: (() => {
            // 复合外键（uq_confirmation_id_pair）钉住验证单引用的确认单同属一问题——建单只取本问题自己的确认单
            const [confirmation] = d.select({ id: problemConfirmation.id }).from(problemConfirmation)
              .where(eq(problemConfirmation.issueId, row.id)).limit(1).all()
            if (!confirmation) reject('现场问题确认单不存在（确认单生效是建验证单的前提——一对一，先走确认单流程）')
            return confirmation!.id
          })(),
          number: code,
          status: 'awaiting_verification',
          createdBy: actor.id,
          createdAt: now,
        }).run(),
        () => nextDocumentNumber(d, { ...seed, kind: 'VR' }, now),
      )
      const [created] = d.select().from(problemVerification).where(eq(problemVerification.number, number)).limit(1).all()
      if (!created) throw new VerificationRejected('验证单写入后读不到（异常状态）')
      verificationId = created.id
      verificationNumber = number
      createdEvent = true
    }
    const attemptNo = (d.select({ attemptNo: verificationRecord.attemptNo }).from(verificationRecord)
      .where(eq(verificationRecord.verificationId, verificationId))
      .orderBy(desc(verificationRecord.attemptNo)).limit(1).all()[0]?.attemptNo ?? 0) + 1
    const snapshot = assembleMaterials(d, row, attemptNo, readiness, now)
    const inserted = d.insert(verificationRecord).values({
      verificationId,
      attemptNo,
      materialsSnapshotJson: JSON.stringify(snapshot),
      submittedBy: actor.id,
      submittedAt: now,
    }).run()
    const recordId = Number(inserted.lastInsertRowid)
    if (createdEvent) {
      recordVerificationEvent(d, {
        objectType: 'problem_verification',
        objectId: verificationId,
        action: 'created',
        actor,
        now,
        snapshot: { number: verificationNumber, issueNumber: row.number, attemptNo },
      })
    }
    recordVerificationEvent(d, {
      objectType: 'verification_record',
      objectId: recordId,
      action: 'materials_submitted',
      actor,
      now,
      snapshot: {
        attemptNo,
        verificationNumber,
        issueNumber: row.number,
        submittedByName: actor.displayName ?? actor.account,
        summary: {
          rootCauseCount: snapshot.rootCauses.length,
          actionCount: snapshot.actions.length,
          evidenceCount: snapshot.actions.reduce((n, a) => n + a.evidence.length, 0),
        },
        issueStatusAfter: 'awaiting_verification',
      },
    })
    if (existing) {
      // 再提：验证单从已退回转回待验证（乐观守卫带旧状态——并发下被人先动则拒）
      const flipped = d.update(problemVerification).set({ status: 'awaiting_verification' })
        .where(and(eq(problemVerification.id, verificationId), eq(problemVerification.status, existing.status))).run()
      if (flipped.changes === 0) reject('验证单刚被他人改动，本次提交未生效，请刷新后重试')
    }
    const issueUpdated = d.update(issue).set({
      status: 'awaiting_verification',
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(and(
      eq(issue.id, row.id),
      eq(issue.status, row.status),
      eq(issue.updatedRevision, row.updatedRevision),
    )).run()
    if (issueUpdated.changes === 0) reject('问题的办理状态刚被他人改动，本次提交未生效，请刷新后重试')
    return getVerificationView(d, row.id)
  })
}

// ---------- 验证办理（conclude：配对校验、pass 走关闭归档、fail 回整改） ----------

/** 验证办理的入参（接口层透传 body；形状校验在这里——处理结果由结论推出，不收客户端的配对值） */
export interface VerificationConcludeInput {
  method?: unknown
  conclusion?: unknown
  comment?: unknown
}

/**
 * 验证办理（工单 06 验收「验证办理」「通过」「失败」三条；权限 rectify.verify——D5，持码者可办理、
 * 记录记实际办理人，不提供系统内改派）：
 * - 仅验证单在待验证（awaiting_verification）且当次记录还没有结论时可办（办结守卫按「结论为空」条件
 *   更新——VERIFY-03 冻结：已办结的历次记录不提供任何改写入口）；
 * - 方式限 onsite（现场验证）/document（文件审核）；结论 pass/fail 针对问题整体（不逐措施——domain-002
 *   第 8 条）；fail 意见必填（ck_verification_fail_comment 兜底）；处理结果按结论配对（pass→close、
 *   fail→return——ck_verification_result_pair 兜底）；
 * - pass：验证单转 passed，问题在同一事务关闭并归档（复用工单 04 的 closeAndArchiveTx——不加独立验证
 *   审批；关闭只改问题状态，不改原评估、不改实际评估日期、不影响检查完成数——VERIFY-05、RULE-04）；
 * - fail：验证单转 returned、问题回 rectifying（整改中）——重新整改后再提追加下一条记录（attempt_no 递增）；
 * - 结论事件记 verification_concluded（对象类型 verification_record，快照带方式/结论/配对处理结果/意见）。
 */
export function conclude(db: Dbx, actor: PlanActor, verificationId: number, attemptNo: number, input: VerificationConcludeInput, now: string): VerificationIssueView {
  assertActorPermission(db, actor, 'rectify.verify', '验证办理', now)
  const verification = loadVerificationOrThrow(db, verificationId)
  const row = loadIssueOrThrow(db, verification.issueId)
  if (verification.status === 'passed')
    reject(`验证单 ${verification.number} 已通过（问题已关闭归档），不能再办理`)
  if (!Number.isInteger(attemptNo) || (attemptNo as number) <= 0)
    reject(`验证次数必须是正整数，收到「${String(attemptNo)}」`)
  const [record] = db.select().from(verificationRecord)
    .where(and(eq(verificationRecord.verificationId, verification.id), eq(verificationRecord.attemptNo, attemptNo)))
    .limit(1).all()
  if (!record) throw new VerificationNotFound(`验证单 ${verification.number} 下没有第 ${String(attemptNo)} 次验证记录`)
  // 冻结闸（VERIFY-03）先于阶段闸：已办结的历次记录无论验证单当下什么状态都不可再改（不能清空失败历史）
  if (record.conclusion !== null)
    reject(`第 ${record.attemptNo} 次验证已办结（结论已记录）——历次记录与材料冻结只读（不能清空失败历史——VERIFY-03）`)
  if (verification.status === 'returned')
    reject(`验证单 ${verification.number} 上一次验证已退回——整改责任人重新提交验证材料后才能再办验证`)
  if (verification.status !== 'awaiting_verification')
    reject(`验证单 ${verification.number} 当前是「${verificationStatusLabel(verification.status)}」，不能办理验证`)

  const method = input.method
  if (method !== 'onsite' && method !== 'document')
    reject('验证方式必须是 onsite（现场验证）或 document（文件审核）之一')
  const conclusion = input.conclusion
  if (conclusion !== 'pass' && conclusion !== 'fail')
    reject('验证结论必须是 pass（通过）或 fail（不通过）之一——结论针对问题整体，不逐措施（问题整体验证）')
  const comment = typeof input.comment === 'string' ? input.comment.trim() : ''
  if (conclusion === 'fail' && !comment)
    reject('验证结论不通过时意见必填（写明退回整改的原因——ck_verification_fail_comment 兜底）')
  // 结论与处理结果配对（ck_verification_result_pair）：pass→close（关闭）、fail→return（退回）——服务端按结论推出
  const processingResult = conclusion === 'pass' ? 'close' : 'return'

  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = d.update(verificationRecord).set({
      verifiedBy: actor.id,
      verifiedAt: now,
      method,
      conclusion,
      comment: comment || null,
      processingResult,
    }).where(and(
      eq(verificationRecord.id, record.id),
      isNull(verificationRecord.conclusion),
    )).run()
    if (updated.changes === 0) reject('这次验证刚被他人办结，本次办理未生效，请刷新后重试')
    const verificationUpdated = d.update(problemVerification).set({ status: conclusion === 'pass' ? 'passed' : 'returned' })
      .where(and(eq(problemVerification.id, verification.id), eq(problemVerification.status, verification.status))).run()
    if (verificationUpdated.changes === 0) reject('验证单刚被他人改动，本次办理未生效，请刷新后重试')
    recordVerificationEvent(d, {
      objectType: 'verification_record',
      objectId: record.id,
      action: 'verification_concluded',
      actor,
      now,
      comment: comment || null,
      snapshot: {
        attemptNo: record.attemptNo,
        verificationNumber: verification.number,
        issueNumber: row.number,
        verifiedByName: actor.displayName ?? actor.account,
        method,
        conclusion,
        processingResult,
        issueStatusAfter: conclusion === 'pass' ? 'closed' : 'rectifying',
      },
    })
    if (conclusion === 'pass') {
      // 通过：同一事务关闭归档（复用工单 04 的服务——不加独立验证审批；关闭只改问题状态，不改原评估、
      // 不改实际评估日期、不影响检查完成数——VERIFY-05、RULE-04）
      closeAndArchiveTx(d, actor, row.id, now, {
        kind: 'verification_pass',
        reason: comment || undefined,
      })
    } else {
      // 失败：问题回整改中（办理状态映射；乐观守卫带旧状态——期间被人先动则拒）
      const issueUpdated = d.update(issue).set({
        status: 'rectifying',
        updatedAt: now,
        updatedRevision: row.updatedRevision + 1,
      }).where(and(
        eq(issue.id, row.id),
        eq(issue.status, row.status),
        eq(issue.updatedRevision, row.updatedRevision),
      )).run()
      if (issueUpdated.changes === 0) reject('问题的办理状态刚被他人改动，本次办理未生效，请刷新后重试')
    }
    return getVerificationView(d, row.id)
  })
}

// ---------- 材料附件（义务⑦⑩：file_link 对象类型 problem_verification、用途 evidence） ----------

/** 材料上传的入参（multipart（多部分表单）解析后由接口层拼好） */
export interface VerificationMaterialInput {
  originalName: string
  mediaType?: string
  data: Buffer
}

/** 一条验证材料的展示视图 */
export interface VerificationMaterialView {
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
 * 上传验证材料（工单 06 验收「材料提交」条的另附材料侧；权限 rectify.execute 在接口层判、服务层兜底）：
 * 文件入存档「对象＋日期」子目录（verifications/<验证单标识>/<年-月-日>/），元数据入 stored_file、
 * 关联入 file_link（对象类型 problem_verification、用途 evidence（证据）——content_revision 对验证单无
 * 版本可绑，固定 1）；类型白名单与 20MB（兆字节）上限沿评估证据的同一份（EVIDENCE_MEDIA_TYPES/
 * EVIDENCE_MAX_BYTES——不另写一份）；验证单存在且问题未关闭可传（通过关闭后只读）；记 material_uploaded
 * 业务事件（对象类型 problem_verification）。落盘与落库走存档共用件 saveArchiveFile。
 */
export function uploadMaterial(db: Dbx, actor: PlanActor, verificationId: number, file: VerificationMaterialInput, now: string): VerificationMaterialView {
  assertActorPermission(db, actor, 'rectify.execute', '上传验证材料', now)
  const verification = loadVerificationOrThrow(db, verificationId)
  const row = loadIssueOrThrow(db, verification.issueId)
  if (row.status !== 'rectifying' && row.status !== 'awaiting_verification')
    reject(`问题当前是「${row.status}」办理阶段，不能再上传验证材料（验证通过关闭后材料只读）`)

  if (!file || !Buffer.isBuffer(file.data)) reject('材料文件内容缺失')
  const name = typeof file.originalName === 'string' ? file.originalName.trim() : ''
  if (!name) reject('材料文件的文件名必填')
  if (file.data.length === 0) reject('不能上传空文件')
  if (file.data.length > EVIDENCE_MAX_BYTES)
    reject(`材料文件超过 20MB（兆字节）上限（收到 ${Math.ceil(file.data.length / 1024 / 1024)}MB）`)
  const mediaType = effectiveMediaType(file.mediaType, name)
  if (!(mediaType in EVIDENCE_MEDIA_TYPES))
    reject(`不支持的证据类型「${mediaType}」：只收常见图片（PNG（便携式网络图形）、JPG（联合图像专家组格式）等）与文档（PDF（便携文档格式）、Office（办公软件格式）文档等）`)

  const ext = mediaTypeExtension(mediaType) ?? ''
  const saved = saveArchiveFile(db, {
    rejected: VerificationRejected,
    dirKind: 'verifications',
    dirObjectId: verification.id,
    linkObjectType: 'problem_verification',
    linkObjectId: verification.id,
    usage: 'evidence',
    contentRevision: 1,
    objectNoun: '验证单',
    fileNoun: '材料',
    logTag: '[验证材料]',
    actorId: actor.id,
    onInserted: (d, fileId) => {
      recordVerificationEvent(d, {
        objectType: 'problem_verification',
        objectId: verification.id,
        action: 'material_uploaded',
        actor,
        now,
        snapshot: { fileName: name, fileId, byteSize: file.data.length, mediaType, attemptFrozen: false },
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
 * 验证材料的受控预览与下载（工单 06 验收「材料下载」条——义务⑦）：按文件标识定位——只接受标识、不接受
 * 任何路径；存档路径由服务端从库里取并限定在存档根目录之内（路径越界与文件缺失都按「找不到」404）；
 * 路径归属校验（照措施证据的 R14（第 14 轮）口径）：文件所属验证单必须就是路径中的验证单标识——不属于
 * 按「找不到」404 拒（可读原因）。数据范围＝仅权限码（evidence.download 在接口层 requirePermission 先判；
 * 不做任务成员范围校验——那是评估证据的口径）。发送在接口层；成功记操作日志（动作沿用 evidence.download、
 * 对象类型 problem_verification、对象为验证单标识——发送前已落）。
 */
export function openMaterial(db: Dbx, actor: PlanActor, verificationId: number, fileId: number, disposition: 'inline' | 'attachment' = 'attachment'): {
  absolutePath: string
  fileName: string
  mediaType: string
  byteSize: number
  verificationId: number
  issueId: number
} {
  const opened = openArchiveFile(db, fileId, {
    missing: VerificationNotFound,
    fileNoun: '材料',
    linkObjectType: 'problem_verification',
    usage: 'evidence',
    linkMissingMessage: (id) => `材料文件 ${id} 没有验证材料关联（不是验证单的验证材料）`,
  })
  // 路径归属校验：fileId 所属对象＝路径中的验证单标识（不属于则 404——可读原因）
  if (!Number.isInteger(verificationId) || verificationId !== opened.link.objectId)
    throw new VerificationNotFound(`材料文件 ${fileId} 不属于验证单 ${String(verificationId)}（下载路径与文件归属不一致，请从验证单自己的材料清单打开）`)
  const [verification] = db.select().from(problemVerification).where(eq(problemVerification.id, opened.link.objectId)).limit(1).all()
  if (!verification) throw new VerificationNotFound(`材料文件 ${fileId} 指向的验证单不存在`)

  // 下载与预览记操作日志（动作沿用 evidence.download——规格「操作日志」节；对象为验证单标识）
  recordOperation(db, {
    actorId: actor.id,
    actor: { account: actor.account, displayName: actor.displayName },
    action: 'evidence.download',
    objectType: 'problem_verification',
    objectId: verification.id,
    result: 'success',
    details: { fileName: opened.file.originalName, fileId, disposition },
  })
  return {
    absolutePath: opened.absolutePath,
    fileName: opened.file.originalName,
    mediaType: opened.file.mediaType,
    byteSize: opened.file.byteSize,
    verificationId: verification.id,
    issueId: verification.issueId,
  }
}

// ---------- 视图（整改验证页与台账详情验证区块共用） ----------

/** 一条历次验证记录的展示行（快照解析为对象——坏快照为 null，如实展示不猜） */
export interface VerificationRecordView {
  id: number
  attemptNo: number
  submittedBy: { id: number; name: string | null }
  submittedAt: string
  verifiedBy: { id: number; name: string | null } | null
  verifiedAt: string | null
  method: string | null
  methodLabel: string
  conclusion: string | null
  conclusionLabel: string
  /** 处理结果（与结论按 ck_verification_result_pair 配对：pass→close、fail→return；空＝待验证） */
  processingResult: string | null
  comment: string | null
  materialsSnapshot: unknown
}

/** 验证视图：问题侧口径（办理状态、默认验证人）＋验证单与历次记录＋材料＋动作可用口径 */
export interface VerificationIssueView {
  issueId: number
  issueNumber: string
  issueStatus: string
  issueStatusLabel: string
  /** 验证单事实（还没有验证单为 null——页面据此提示「从整改办理页提交验证材料」） */
  verification: { id: number; number: string; status: string; statusLabel: string; createdAt: string } | null
  /** 默认验证人＝原发现审计员（issue.discovered_by——D5；页面默认带出展示，持码者可代验、记录记实际办理人） */
  defaultVerifier: { id: number; name: string | null } | null
  records: VerificationRecordView[]
  materials: VerificationMaterialView[]
  /** 动作可用口径（页面按钮显隐共用；服务端校验不依赖显隐——权限码另在接口层判） */
  can: {
    /** 提交验证材料（整改中阶段且前提由提交时校验——权限 rectify.execute 在接口层判） */
    submit: boolean
    /** 上传验证材料（验证单已存在且问题未关闭） */
    upload: boolean
    /** 验证办理（验证单待验证——权限 rectify.verify 在接口层判） */
    verify: boolean
  }
}

const personNameOf = (db: Dbx, id: number | null): string | null => id !== null
  ? db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()[0]?.name ?? null
  : null

/** 组装验证视图（GET /api/issues/[id]/verification 的数据源；listRecords 语义——历次记录与材料聚合） */
export function getVerificationView(db: Dbx, issueId: number): VerificationIssueView {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new VerificationNotFound(`问题 ${issueId} 不存在`)
  const [verification] = db.select().from(problemVerification).where(eq(problemVerification.issueId, row.id)).limit(1).all()
  const records = verification
    ? db.select().from(verificationRecord).where(eq(verificationRecord.verificationId, verification.id))
        .orderBy(asc(verificationRecord.attemptNo)).all()
    : []
  const materials = verification
    ? db.select({ link: fileLink, file: storedFile })
        .from(fileLink)
        .innerJoin(storedFile, eq(fileLink.fileId, storedFile.id))
        .where(and(
          eq(fileLink.objectType, 'problem_verification'),
          eq(fileLink.usage, 'evidence'),
          eq(fileLink.objectId, verification.id),
        ))
        .orderBy(asc(fileLink.id)).all()
    : []
  const submitable = row.ledgerStatus === 'registered' && row.status === 'rectifying'
  return {
    issueId: row.id,
    issueNumber: row.number,
    issueStatus: row.status,
    issueStatusLabel: issueStatusLabel(row.status),
    verification: verification
      ? {
          id: verification.id,
          number: verification.number,
          status: verification.status,
          statusLabel: verificationStatusLabel(verification.status),
          createdAt: verification.createdAt,
        }
      : null,
    defaultVerifier: { id: row.discoveredBy, name: personNameOf(db, row.discoveredBy) },
    records: records.map((r) => ({
      id: r.id,
      attemptNo: r.attemptNo,
      submittedBy: { id: r.submittedBy, name: personNameOf(db, r.submittedBy) },
      submittedAt: r.submittedAt,
      verifiedBy: r.verifiedBy !== null ? { id: r.verifiedBy, name: personNameOf(db, r.verifiedBy) } : null,
      verifiedAt: r.verifiedAt,
      method: r.method,
      methodLabel: verificationMethodLabel(r.method),
      conclusion: r.conclusion,
      conclusionLabel: verificationConclusionLabel(r.conclusion),
      processingResult: r.processingResult,
      comment: r.comment,
      materialsSnapshot: (() => {
        try {
          return r.materialsSnapshotJson ? JSON.parse(r.materialsSnapshotJson) : null
        } catch {
          return null
        }
      })(),
    })),
    materials: materials.map((r) => ({
      fileId: r.file.id,
      fileName: r.file.originalName,
      mediaType: r.file.mediaType,
      mediaTypeLabel: EVIDENCE_MEDIA_TYPES[r.file.mediaType] ?? r.file.mediaType,
      byteSize: r.file.byteSize,
      uploadedByName: r.link.createdBy !== null ? personNameOf(db, r.link.createdBy) : null,
      uploadedAt: r.link.createdAt,
    })),
    can: {
      submit: submitable,
      upload: verification !== null && (row.status === 'rectifying' || row.status === 'awaiting_verification'),
      verify: verification?.status === 'awaiting_verification',
    },
  }
}

// ---------- 台账详情摘要（issue-ledger-service 的验证区块——只读，办理入口在整改验证页） ----------

/** 台账详情验证区块的一行历次记录摘要（轻量——不带材料快照全文） */
export interface VerificationRecordSummaryRow {
  attemptNo: number
  submittedAt: string
  submittedByName: string | null
  verifiedAt: string | null
  verifiedByName: string | null
  method: string | null
  methodLabel: string
  conclusion: string | null
  conclusionLabel: string
  comment: string | null
}

/** 台账详情验证区块摘要（还没有验证单为 null——页面显示空态提示） */
export interface VerificationSummary {
  issueId: number
  verificationId: number
  number: string
  status: string
  statusLabel: string
  /** 默认验证人＝原发现审计员（D5——台账详情同样带出） */
  defaultVerifierId: number | null
  defaultVerifierName: string | null
  records: VerificationRecordSummaryRow[]
  materialCount: number
}

/** 台账详情验证区块的数据源（getVerificationView 的轻量摘取；没有验证单返回 null） */
export function getVerificationSummary(db: Dbx, issueId: number): VerificationSummary | null {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new VerificationNotFound(`问题 ${issueId} 不存在`)
  const [verification] = db.select().from(problemVerification).where(eq(problemVerification.issueId, row.id)).limit(1).all()
  if (!verification) return null
  const records = db.select().from(verificationRecord).where(eq(verificationRecord.verificationId, verification.id))
    .orderBy(asc(verificationRecord.attemptNo)).all()
  const materialCount = db.select({ id: fileLink.id }).from(fileLink)
    .where(and(
      eq(fileLink.objectType, 'problem_verification'),
      eq(fileLink.usage, 'evidence'),
      eq(fileLink.objectId, verification.id),
    )).all().length
  return {
    issueId: row.id,
    verificationId: verification.id,
    number: verification.number,
    status: verification.status,
    statusLabel: verificationStatusLabel(verification.status),
    defaultVerifierId: row.discoveredBy,
    defaultVerifierName: personNameOf(db, row.discoveredBy),
    records: records.map((r) => ({
      attemptNo: r.attemptNo,
      submittedAt: r.submittedAt,
      submittedByName: personNameOf(db, r.submittedBy),
      verifiedAt: r.verifiedAt,
      verifiedByName: personNameOf(db, r.verifiedBy),
      method: r.method,
      methodLabel: verificationMethodLabel(r.method),
      conclusion: r.conclusion,
      conclusionLabel: verificationConclusionLabel(r.conclusion),
      comment: r.comment,
    })),
    materialCount,
  }
}
