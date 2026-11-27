// 整改验证与关闭的服务层测试（M3（里程碑 3，整改闭环）工单 06）。
// 覆盖票面验收里服务层能验的各条（从措施已齐的问题起步——数据准备照工单 05 测试的写法：
// 发布真实分册→标准检查单→批次审批发布→任务/成员/负责人→下发→填写→提交入账为发现项，再走确认单
// 签认生效、根因批准与措施全部完成——问题停在 rectifying（整改中）且提交前提全齐）：
// - 一对一与编号（domain-001 第 5 条、义务⑨）：重复建单被拒（唯一索引兜底）、跨问题确认单被复合外键拒
//   （uq_confirmation_id_pair）、VR（整改验证单）编号按 numbering 配置模式分配；
// - 材料提交（D9）：前提缺项逐条报出被拒（确认单未生效、措施未齐）、重复提交被拒且 uq_verification_pending
//   兜底（同一验证单同时只有一条待验证记录）、首提成功（建验证单＋第 1 条验证记录、材料快照定格、
//   验证单与问题同事务转待验证、事件齐全）；
// - 材料附件（义务⑦⑩）：上传落 file_link（对象类型 problem_verification、用途 evidence）与存档
//   「对象＋日期」子目录、记 material_uploaded 事件；受控打开记 evidence.download 操作日志（对象类型
//   problem_verification——五类业务对象之一）；路径归属校验（借别的验证单标识打开被拒）；
// - 验证办理（VERIFY-01、D5）：方式限 onsite（现场验证）/document（文件审核）、结论限 pass/fail、
//   fail 意见必填、处理结果按结论配对（pass→close、fail→return）；持码者办理（审计员持 rectify.verify
//   可办——记录记实际办理人）、无权被拒（服务层兜底）；
// - 失败冻结与追加（VERIFY-03、domain-001 第 5 条）：失败退回（问题回整改中、验证单退回）、当次记录
//   冻结（办结后再办被拒、行不变）、再提追加（attempt_no（次数）递增、uq_verification_attempt 兜底）、
//   两次失败一次成功在同一验证单下全链回溯（各次结论、方式、意见与人员保留）；
// - 通过关闭（VERIFY-04、VERIFY-05、RULE-04）：同一事务关闭归档（closed_at/archived_at/retention_until/
//   archive_snapshot_json 四列同事务齐写、归档快照含验证与历次记录与事件、closed_archived 事件带
//   verification_pass 归因、存档文件保留期只延不缩）；关闭不改原评估、不改实际评估日期、不影响检查
//   完成数（评估行与提交行逐字节不变断言）；关闭后提交/办理/传材料只读。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m3-verification.db 与存档目录 data/test-m3-verification-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, businessEvent, checklist, checklistExecution, executionSubmission,
  fileLink, issue, operationLog, organization, planChecklist, problemConfirmation, problemVerification, rootCause,
  storedFile, verificationRecord,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { saveAssessment } from '../server/utils/execution-service'
import { submit } from '../server/utils/submission-service'
import {
  checkConfirmation, createConfirmation, signConfirmation, submitConfirmation,
} from '../server/utils/confirmation-service'
import { approveRootCause, saveAnalysis, submitRootCause } from '../server/utils/root-cause-service'
import {
  conclude, getVerificationSummary, getVerificationView, openMaterial, submitMaterials, uploadMaterial,
  VerificationDenied, VerificationNotFound, VerificationRejected,
} from '../server/utils/verification-service'
import {
  createAction, transitionAction, uploadActionEvidence,
} from '../server/utils/action-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m3-verification.db'
const UPLOADS = 'data/test-m3-verification-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m3-verification）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-verification')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL；存档目录同查（UPLOAD_DIR 也显式指向测试目录）
mkdirSync(join(repoRoot, 'data'), { recursive: true })
for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
  if (existsSync(f)) rmSync(f)
}
rmSync(UPLOADS, { recursive: true, force: true })
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = UPLOADS
const sqlite = new Database(TEST_DB)
sqlite.pragma('foreign_keys = ON')
migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
const db = useDb(TEST_DB)
seed(db, '2026-11-25T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})

// 操作人（种子账号）：演示管理员兼绑整改责任人（rectify.execute）与验证人员（rectify.verify）等角色；
// 审计员史国向持 rectify.verify（验证办理的正向办理人——默认验证人＝原发现审计员，D5）
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row
}
const admin = userIdByAccount('admin')
const ACTOR = { id: admin.id, account: 'admin', displayName: admin.displayName }
const shi = userIdByAccount('shiguoxiang')
const SHI = { id: shi.id, account: 'shiguoxiang', displayName: shi.displayName }
/** 主用时刻：中国时区 2026-11-26（周四） */
const NOW = '2026-11-26T08:00:00.000Z'
/** 验证通过关闭的时刻（中国时区 2026-12-05——保留期按它加三个日历年手算 2029-12-05） */
const PASS_AT = '2026-12-05T06:00:00.000Z'

const NJ = 'NJFGS' // 南京分公司（问题的责任单位——与演示管理员同属公司根组织树）

// ---------- 数据准备：ORG（组织）1.1 四个 S（强制标准）项全部入账为发现项 ----------

let findingIssues: (typeof issue.$inferSelect)[] = []

/** 把一条问题走完「编制→提交核对→核对通过→签认生效」（问题转 root_analysis（根因分析）、期限同事务落值） */
function effectiveConfirmation(issueId: number, now: string) {
  createConfirmation(db, ACTOR, issueId, now)
  submitConfirmation(db, ACTOR, issueId, now)
  checkConfirmation(db, ACTOR, issueId, { decision: 'pass' }, now)
  signConfirmation(db, ACTOR, issueId, {}, now)
}

/** 把一条问题走完「保存根因分析→提交审批→通过」（到 approved——措施制定的前提；两条根因） */
function approveRootCauseOf(issueId: number, now: string) {
  saveAnalysis(db, ACTOR, issueId, {
    method: 'five_why',
    process: '逐层追问：为什么手册更新未同步→发布流程无现场核对环节→发布清单缺少检查点→流程设计缺陷。',
    analyst: '史国向',
    evidenceNote: '发布记录与现场作业指导书版本比对。',
    causes: [
      { description: '手册发布流程缺少现场核对环节', basis: '发布清单' },
      { description: '作业指导书版本管理责任不明确', basis: '访谈记录' },
    ],
  }, now)
  submitRootCause(db, ACTOR, issueId, now)
  approveRootCause(db, ACTOR, issueId, {}, now)
}

/** 把一条问题从批准的根因走到「措施已齐」：每条根因挂一条纠正措施，全部完成（带执行说明）并各传一条证据 */
function makeReady(issueId: number, now: string) {
  const causes = db.select().from(rootCause).where(eq(rootCause.issueId, issueId)).orderBy(asc(rootCause.sortOrder)).all()
  for (const [index, cause] of causes.entries()) {
    const view = createAction(db, ACTOR, issueId, {
      rootCauseId: cause.id, actionType: 'corrective', description: `纠正措施 ${index + 1}：按根因落实整改。`,
    }, now)
    const row = view.groups.find((g) => g.rootCauseId === cause.id)!.actions[0]!
    transitionAction(db, ACTOR, row.id, { to: 'in_progress' }, now)
    transitionAction(db, ACTOR, row.id, { to: 'completed', executionNote: `执行说明 ${index + 1}：整改落实完毕，附核对记录。` }, now)
    uploadActionEvidence(db, ACTOR, row.id, {
      originalName: `执行证据-${row.id}.txt`, mediaType: 'text/plain',
      data: Buffer.from(`措施 ${row.id} 的执行证据。`, 'utf8'),
    }, now)
  }
}

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: admin.id })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  const checklistIdOf = (code: string) => {
    const [row] = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()
    if (!row) throw new Error(`检查单 ${code} 不存在`)
    return row.id
  }
  const [nj] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, NJ)).limit(1).all()
  if (!nj) throw new Error('组织 NJFGS 不存在')

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（整改验证）' }, NOW).batchId
  // 条目：ORG（组织）1.1（四个 S（强制标准）项——问题全为发现项）
  const entryId = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（整改验证）', auditedUnitId: nj.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, entryId, [{ checklistId: checklistIdOf('ORG 1.1') }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  // 任务/成员/负责人→排期与分工→下发→填写（全部定为不符合——发现项）→提交入账
  const taskId = ensureTask(db, ACTOR, entryId, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id], NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, entryId)).orderBy(asc(planChecklist.id)).all()
  const dates: Record<string, string> = {}
  for (const row of rows) dates[String(row.id)] = '2027-03-10'
  updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates }, NOW)
  for (const row of rows) assignOwner(db, ACTOR, taskId, row.id, SHI.id, NOW)
  expect(dispatch(db, ACTOR, taskId, rows.map((r) => r.id), NOW).dispatchedCount).toBe(rows.length)
  const registeredNumbers: string[] = []
  for (const row of rows) {
    const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, row.id)).limit(1).all()
    if (!execution) throw new Error('没有实例')
    const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
    expect(items.length).toBeGreaterThanOrEqual(1)
    for (const item of items) {
      saveAssessment(db, SHI, execution.id, item.itemKey, {
        updatedRevision: item.updatedRevision,
        checklistVersionId: execution.checklistVersionId,
        conclusion: 'documented_only',
        assessedOn: '2027-03-10',
        draftIssue: { fact: `整改验证测试（第 ${item.sortOrder} 项）：手册已更新但现场作业指导书未同步。`, severity: 2, likelihood: 3, departmentId: nj.id, responsiblePersonId: SHI.id },
      }, NOW)
    }
    const submitted = submit(db, SHI, execution.id, NOW)
    registeredNumbers.push(...submitted.registeredIssues.map((r) => r.number))
  }
  const registered = db.select().from(issue).where(inArray(issue.number, registeredNumbers)).all()
  expect(registered.length).toBe(registeredNumbers.length)
  findingIssues = registered.filter((r) => r.category === 'finding').sort((a, b) => a.id - b.id)
  expect(findingIssues.length).toBe(4) // ORG（组织）1.1 四项全部入账为发现项

  // 主链问题（第一条发现项）在 beforeAll 走到「措施已齐」——各用例从待提交状态起步
  effectiveConfirmation(findingIssues[0]!.id, NOW)
  approveRootCauseOf(findingIssues[0]!.id, NOW)
  makeReady(findingIssues[0]!.id, NOW)
  expect(reloadIssue(findingIssues[0]!.id).status).toBe('rectifying')
}, 600_000)

const reloadIssue = (id: number) => {
  const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
  if (!row) throw new Error(`问题 ${id} 不存在`)
  return row
}
const verificationRowOf = (issueId: number) => {
  const [row] = db.select().from(problemVerification).where(eq(problemVerification.issueId, issueId)).limit(1).all()
  if (!row) throw new Error(`问题 ${issueId} 没有验证单`)
  return row
}
const recordRowsOf = (verificationId: number) =>
  db.select().from(verificationRecord).where(eq(verificationRecord.verificationId, verificationId)).orderBy(asc(verificationRecord.attemptNo)).all()
const verificationEventsOf = (objectType: 'problem_verification' | 'verification_record', objectId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId)))
    .orderBy(asc(businessEvent.id)).all()

// ———————————————— 一对一验证单与材料提交（submitMaterials） ————————————————

describe('工单 06：一对一验证单与材料提交（submitMaterials——前提缺项逐条报出、编号、快照、状态翻转）', () => {
  it('前提缺项逐条报出被拒：确认单未生效与没有措施同报（确认单生效是建验证单的前提）——不落数据', () => {
    const target = findingIssues[3]!.id // 第四条发现项全新（没有确认单、没有根因与措施）
    expect(() => submitMaterials(db, ACTOR, target, NOW))
      .toThrow(/提交验证材料的前提未满足（缺 2 项，逐条补齐后再提交）[\s\S]*确认单未生效[\s\S]*还没有制定任何措施/)
    expect(() => submitMaterials(db, ACTOR, target, NOW)).toThrow(VerificationRejected)
    expect(db.select({ id: problemVerification.id }).from(problemVerification)
      .where(eq(problemVerification.issueId, target)).all()).toEqual([])
    expect(() => submitMaterials(db, ACTOR, 0, NOW)).toThrow(/正整数/)
    expect(() => submitMaterials(db, ACTOR, 999999, NOW)).toThrow(VerificationNotFound)
  })

  it('措施未齐被拒：已批准根因下有一条待执行措施——缺项按措施描述定位（D9 逐条报出）', () => {
    const target = findingIssues[1]!.id
    effectiveConfirmation(target, NOW)
    approveRootCauseOf(target, NOW)
    createAction(db, ACTOR, target, { rootCauseId: db.select().from(rootCause).where(eq(rootCause.issueId, target)).all()[0]!.id, actionType: 'corrective', description: '验证前提缺项用：更新作业指导书。' }, NOW)
    expect(() => submitMaterials(db, ACTOR, target, NOW))
      .toThrow(/验证前提缺项用：更新作业指导书[\s\S]*还未完成/)
    // 问题停在措施计划阶段、没有验证单（提交被拒不落数据——首条措施还没转执行中，不触发整改中联动）
    expect(reloadIssue(target).status).toBe('action_planning')
    expect(db.select({ id: problemVerification.id }).from(problemVerification)
      .where(eq(problemVerification.issueId, target)).all()).toEqual([])
  })

  it('首提成功：VR（整改验证单）编号按配置模式分配、建验证单与第 1 条验证记录、材料快照定格、验证单与问题同事务转待验证、事件齐全', () => {
    const target = findingIssues[0]!.id
    const before = reloadIssue(target)
    expect(before.status).toBe('rectifying')
    const view = submitMaterials(db, ACTOR, target, NOW)
    // 验证单与问题状态翻转（办理状态映射：验证材料首提 → awaiting_verification）
    expect(view.issueStatus).toBe('awaiting_verification')
    expect(view.verification).not.toBeNull()
    expect(view.verification!.status).toBe('awaiting_verification')
    expect(view.verification!.statusLabel).toBe('待验证')
    expect(view.verification!.number).toMatch(/^202611-SA-VR-NJFGS-\d{3}$/) // {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}
    // 默认验证人＝原发现审计员（issue.discovered_by——M2（里程碑 2，计划与执行）落点；D5）
    expect(view.defaultVerifier).toEqual({ id: SHI.id, name: SHI.displayName })
    // 第 1 条验证记录：attempt_no=1、提交人、材料快照（根因/措施/证据/期限）
    expect(view.records).toHaveLength(1)
    expect(view.records[0]).toMatchObject({ attemptNo: 1, conclusion: null, submittedBy: { id: ACTOR.id } })
    const snapshot = view.records[0]!.materialsSnapshot as { attemptNo: number; deadline: { dueOn: string | null }; rootCauses: unknown[]; actions: { evidence: unknown[] }[] }
    expect(snapshot.attemptNo).toBe(1)
    expect(snapshot.deadline.dueOn).toBe('2026-12-10') // 确认单生效事务算出的当前期限（工单 03 真实现）
    expect(snapshot.rootCauses.length).toBe(2)
    expect(snapshot.actions.length).toBe(2)
    expect(snapshot.actions.every((a) => a.evidence.length >= 1)).toBe(true)
    expect(view.can).toEqual({ submit: false, upload: true, verify: true })
    // 行级断言：验证单钉住本问题自己的确认单（复合外键引用同属一问题）
    const row = verificationRowOf(target)
    const [confirmation] = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, target)).limit(1).all()
    expect(row).toMatchObject({ issueId: target, status: 'awaiting_verification', createdBy: ACTOR.id })
    expect(row.confirmationId).toBe(confirmation!.id)
    const [record] = recordRowsOf(row.id)
    expect(record).toMatchObject({ attemptNo: 1, submittedBy: ACTOR.id, conclusion: null })
    // 事件：首提记 created（对象类型 problem_verification）＋materials_submitted（对象类型 verification_record）
    expect(verificationEventsOf('problem_verification', row.id).map((e) => e.action)).toEqual(['created'])
    const recordEvents = verificationEventsOf('verification_record', record.id)
    expect(recordEvents.map((e) => e.action)).toEqual(['materials_submitted'])
    const submittedSnapshot = JSON.parse(recordEvents[0]!.contentSnapshotJson!) as { attemptNo: number; issueStatusAfter: string }
    expect(submittedSnapshot).toMatchObject({ attemptNo: 1, issueStatusAfter: 'awaiting_verification' })
    // 问题行：状态转待验证、修订号递增一次
    const after = reloadIssue(target)
    expect(after.status).toBe('awaiting_verification')
    expect(after.updatedRevision).toBe(before.updatedRevision + 1)
  })

  it('重复提交被拒（同一验证单同时只有一条待验证记录——服务层先拒）且 uq_verification_pending 兜底（直接插第二条待验证记录撞唯一部分索引）', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    expect(() => submitMaterials(db, ACTOR, findingIssues[0]!.id, NOW))
      .toThrow(/待验证的记录|还没有办结|待验证/)
    // uq_verification_pending 兜底：绕过服务层直插第二条 conclusion 为空的记录（attempt_no=99 不撞
    // 次数唯一索引）——唯一部分索引拒（消息报索引首列 verification_record.verification_id）
    expect(() => db.insert(verificationRecord).values({
      verificationId: row.id, attemptNo: 99, materialsSnapshotJson: '{}',
      submittedBy: ACTOR.id, submittedAt: NOW,
    }).run()).toThrow(/UNIQUE constraint failed: verification_record\./)
    expect(recordRowsOf(row.id)).toHaveLength(1)
  })

  it('一对一唯一索引兜底与复合外键：同问题重复建单被唯一索引拒、跨问题确认单被复合外键拒（uq_confirmation_id_pair 生效用例）', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    // 一对一（domain-001 第 5 条）：issue_id 唯一与 confirmation_id 唯一两道索引共同钉住一问题一份——
    // 同问题再建一份只能复用同一份确认单，confirmation_id 唯一先撞（消息报 problem_verification.confirmation_id）
    expect(() => db.insert(problemVerification).values({
      issueId: findingIssues[0]!.id, confirmationId: row.confirmationId, number: '202611-SA-VR-NJFGS-901',
      status: 'awaiting_verification', createdBy: ACTOR.id, createdAt: NOW,
    }).run()).toThrow(/UNIQUE constraint failed: problem_verification\./)
    // 复合外键（uq_confirmation_id_pair）：验证单引用别的问题的确认单——（confirmation_id, issue_id）
    // 配对在确认单表不存在，外键拒（第三条问题还没有验证单、第二条问题的确认单没被任何验证单引用——
    // 两道唯一索引都不拦，唯有复合外键拦得住）
    const otherConfirmation = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, findingIssues[1]!.id)).limit(1).all()[0]!
    expect(otherConfirmation.issueId).toBe(findingIssues[1]!.id)
    expect(() => db.insert(problemVerification).values({
      issueId: findingIssues[2]!.id, confirmationId: otherConfirmation.id, number: '202611-SA-VR-NJFGS-902',
      status: 'awaiting_verification', createdBy: ACTOR.id, createdAt: NOW,
    }).run()).toThrow(/FOREIGN KEY/)
    expect(db.select({ id: problemVerification.id }).from(problemVerification).all()).toHaveLength(1)
  })

  it('无权被拒（服务层兜底——D5、D9 的「持码者可办理」）：无绑定的账号提交与办理各被拒、审计员（无 rectify.execute）提交被拒', () => {
    // 造一个没有任何角色绑定的账号（隔离库内的测试数据——不动种子行）
    const [nj] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, NJ)).limit(1).all()
    const inserted = db.insert(appUser).values({
      organizationId: nj!.id, account: 'nobody-binding-test', displayName: '无绑定测试账号',
      createdAt: NOW, updatedAt: NOW,
    }).run()
    const nobody = { id: Number(inserted.lastInsertRowid), account: 'nobody-binding-test', displayName: '无绑定测试账号' }
    expect(() => submitMaterials(db, nobody, findingIssues[1]!.id, NOW)).toThrow(VerificationDenied)
    expect(() => submitMaterials(db, nobody, findingIssues[1]!.id, NOW)).toThrow(/rectify\.execute/)
    const row = verificationRowOf(findingIssues[0]!.id)
    expect(() => conclude(db, nobody, row.id, 1, { method: 'document', conclusion: 'pass' }, NOW)).toThrow(VerificationDenied)
    expect(() => conclude(db, nobody, row.id, 1, { method: 'document', conclusion: 'pass' }, NOW)).toThrow(/rectify\.verify/)
    // 审计员持 rectify.verify 但不持 rectify.execute——提交被拒、办理不被这一层拦（正向办理在后续用例）
    expect(() => submitMaterials(db, SHI, findingIssues[0]!.id, NOW)).toThrow(VerificationDenied)
    expect(() => submitMaterials(db, SHI, findingIssues[0]!.id, NOW)).toThrow(/rectify\.execute/)
  })
})

// ———————————————— 验证材料附件（uploadMaterial／openMaterial） ————————————————

describe('工单 06：验证材料附件（uploadMaterial／openMaterial——另附材料、上传与受控下载）', () => {
  /** 主链验证单名下上传的材料文件标识（下载与归属校验用例共用） */
  let MATERIAL_FILE_ID = 0

  it('上传校验：空文件与非白名单类型被拒（不落数据）', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    const linksBefore = db.select({ id: fileLink.id }).from(fileLink)
      .where(and(eq(fileLink.objectType, 'problem_verification'), eq(fileLink.objectId, row.id))).all()
    expect(() => uploadMaterial(db, ACTOR, row.id, { originalName: '空.txt', mediaType: 'text/plain', data: Buffer.alloc(0) }, NOW))
      .toThrow(/不能上传空文件/)
    expect(() => uploadMaterial(db, ACTOR, row.id, { originalName: '程序.exe', mediaType: 'application/x-msdownload', data: Buffer.from('MZ') }, NOW))
      .toThrow(/不支持的证据类型/)
    expect(() => uploadMaterial(db, ACTOR, row.id, { originalName: '   ', mediaType: 'text/plain', data: Buffer.from('x') }, NOW))
      .toThrow(/文件名必填/)
    expect(db.select({ id: fileLink.id }).from(fileLink)
      .where(and(eq(fileLink.objectType, 'problem_verification'), eq(fileLink.objectId, row.id))).all())
      .toEqual(linksBefore)
  })

  it('上传落库与落盘：file_link（对象类型 problem_verification、用途 evidence）、stored_file（哈希与路径）、文件在存档「对象＋日期」子目录、记 material_uploaded 事件', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    const uploaded = uploadMaterial(db, ACTOR, row.id, {
      originalName: '补充验证材料.txt', mediaType: 'text/plain',
      data: Buffer.from('验证材料：整改后现场照片清单与签署补齐记录。', 'utf8'),
    }, NOW)
    expect(uploaded.fileId).toBeGreaterThan(0)
    expect(uploaded.uploadedByName).toBe(ACTOR.displayName)
    MATERIAL_FILE_ID = uploaded.fileId
    const [link] = db.select().from(fileLink).where(eq(fileLink.fileId, uploaded.fileId)).limit(1).all()
    expect(link).toMatchObject({ objectType: 'problem_verification', objectId: row.id, usage: 'evidence', contentRevision: 1 })
    const [file] = db.select().from(storedFile).where(eq(storedFile.id, uploaded.fileId)).limit(1).all()
    expect(file!.storagePath.startsWith(`verifications/${row.id}/2026-11-26/`)).toBe(true) // NOW 的中国时区日历日
    expect(existsSync(join(repoRoot, UPLOADS, file!.storagePath))).toBe(true)
    const events = verificationEventsOf('problem_verification', row.id)
    expect(events.some((e) => e.action === 'material_uploaded')).toBe(true)
  })

  it('受控打开：返回受控路径与归属（绝对路径在存档根限定之内）', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    const [file] = db.select().from(storedFile).where(eq(storedFile.id, MATERIAL_FILE_ID)).limit(1).all()
    expect(file).toBeDefined()
    const opened = openMaterial(db, ACTOR, row.id, file!.id, 'attachment')
    expect(opened.verificationId).toBe(row.id)
    expect(opened.issueId).toBe(findingIssues[0]!.id)
    expect(opened.absolutePath).toBe(resolve(repoRoot, UPLOADS, file!.storagePath)) // 存档根限定内的受控路径
    expect(opened.fileName).toBe('补充验证材料.txt')
  })

  it('下载记 evidence.download 操作日志（对象类型 problem_verification、对象为验证单标识——发送前已落）', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    // 再打开一次确保日志在（服务层 openMaterial 每次成功打开都记一行——上一用例 attachment 已记一次）
    openMaterial(db, ACTOR, row.id, MATERIAL_FILE_ID, 'inline')
    const logs = db.select().from(operationLog)
      .where(and(
        eq(operationLog.action, 'evidence.download'),
        eq(operationLog.objectType, 'problem_verification'),
        eq(operationLog.objectId, row.id),
      )).orderBy(asc(operationLog.id)).all()
    expect(logs.length).toBeGreaterThanOrEqual(2)
    expect(logs[logs.length - 1]!.result).toBe('success')
    expect((JSON.parse(logs[logs.length - 1]!.detailsJson) as { disposition: string }).disposition).toBe('inline')
  })

  it('找不到与路径归属校验：不存在的文件、借别的验证单标识打开都按找不到拒', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    expect(() => openMaterial(db, ACTOR, row.id, 999999)).toThrow(VerificationNotFound)
    expect(() => openMaterial(db, ACTOR, row.id, 0)).toThrow(/正整数/)
    expect(() => openMaterial(db, ACTOR, row.id + 1, MATERIAL_FILE_ID)).toThrow(VerificationNotFound)
    expect(() => openMaterial(db, ACTOR, row.id + 1, MATERIAL_FILE_ID)).toThrow(/不属于验证单/)
  })
})

// ———————————————— 验证办理形态（conclude 校验） ————————————————

describe('工单 06：验证办理形态（conclude——方式/结论词表、fail 意见必填、配对由结论推出）', () => {
  it('方式枚举外被拒：方式限 onsite（现场验证）/document（文件审核）', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    expect(() => conclude(db, ACTOR, row.id, 1, { method: 'phone', conclusion: 'pass' }, NOW))
      .toThrow(/onsite（现场验证）或 document（文件审核）/)
    expect(() => conclude(db, ACTOR, row.id, 1, { method: 'onsite', conclusion: 'partial' }, NOW))
      .toThrow(/pass（通过）或 fail（不通过）/)
  })

  it('fail 意见必填（ck_verification_fail_comment 兜底的业务侧）与不存在的次数按找不到拒', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    expect(() => conclude(db, ACTOR, row.id, 1, { method: 'document', conclusion: 'fail', comment: '   ' }, NOW))
      .toThrow(/意见必填/)
    expect(() => conclude(db, ACTOR, row.id, 99, { method: 'document', conclusion: 'pass' }, NOW)).toThrow(VerificationNotFound)
    expect(() => conclude(db, ACTOR, row.id, 0, { method: 'document', conclusion: 'pass' }, NOW)).toThrow(/正整数/)
  })

  it('拒绝形态不落数据——终局状态复查（前例被拒后当次记录逐字节不变——反向断言）', () => {
    const [record] = recordRowsOf(verificationRowOf(findingIssues[0]!.id).id)
    const before = { ...record }
    expect(record.conclusion).toBeNull()
    expect(reloadIssue(findingIssues[0]!.id).status).toBe('awaiting_verification')
    expect({ ...recordRowsOf(verificationRowOf(findingIssues[0]!.id).id)[0]! }).toEqual(before)
  })
})

// ———————————————— 失败冻结与追加（两次失败一次成功全链） ————————————————

describe('工单 06：失败冻结与追加（VERIFY-03、domain-001 第 5 条——两次失败一次成功在同一验证单下全链回溯）', () => {
  it('第一次不通过：审计员（默认验证人＝原发现审计员）办理——记录记实际办理人、验证单转退回、问题回整改中、当次记录冻结', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    const before = reloadIssue(findingIssues[0]!.id)
    const view = conclude(db, SHI, row.id, 1, {
      method: 'document', conclusion: 'fail', comment: '现场核对：作业指导书仍有旧版流转，整改不到位。',
    }, NOW)
    expect(view.issueStatus).toBe('rectifying') // 办理状态映射：验证失败 → rectifying（整改中）
    expect(view.verification!.status).toBe('returned')
    expect(view.verification!.statusLabel).toBe('已退回')
    expect(view.records[0]).toMatchObject({
      attemptNo: 1, method: 'document', conclusion: 'fail',
      comment: '现场核对：作业指导书仍有旧版流转，整改不到位。',
      verifiedBy: { id: SHI.id, name: SHI.displayName }, // 记录记实际办理人（D5）
    })
    const [record] = recordRowsOf(row.id)
    expect(record).toMatchObject({ conclusion: 'fail', processingResult: 'return', verifiedBy: SHI.id, verifiedAt: NOW })
    const [verification] = db.select().from(problemVerification).where(eq(problemVerification.id, row.id)).limit(1).all()
    expect(verification!.status).toBe('returned')
    const after = reloadIssue(findingIssues[0]!.id)
    expect(after.status).toBe('rectifying')
    expect(after.updatedRevision).toBe(before.updatedRevision + 1)
    // 结论事件（对象类型 verification_record、快照带方式/结论/配对处理结果）
    const events = verificationEventsOf('verification_record', record.id)
    expect(events.map((e) => e.action)).toEqual(['materials_submitted', 'verification_concluded'])
    const snapshot = JSON.parse(events[1]!.contentSnapshotJson!) as { method: string; conclusion: string; processingResult: string }
    expect(snapshot).toMatchObject({ method: 'document', conclusion: 'fail', processingResult: 'return' })
    expect(view.can.verify).toBe(false)
  })

  it('当次记录冻结（VERIFY-03 不能清空失败历史）：已办结的次数再办被拒、历次记录行逐字节不变', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    const before = { ...recordRowsOf(row.id)[0]! }
    expect(() => conclude(db, ACTOR, row.id, 1, { method: 'onsite', conclusion: 'pass' }, NOW))
      .toThrow(/已办结（结论已记录）/)
    expect({ ...recordRowsOf(row.id)[0]! }).toEqual(before)
  })

  it('再提追加第 2 条（失败退回后重新整改再提）：attempt_no 递增、验证单与问题转回待验证、uq_verification_attempt 兜底', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    expect(reloadIssue(findingIssues[0]!.id).status).toBe('rectifying')
    const view = submitMaterials(db, ACTOR, findingIssues[0]!.id, NOW)
    expect(view.issueStatus).toBe('awaiting_verification')
    expect(view.verification!.status).toBe('awaiting_verification')
    expect(view.records).toHaveLength(2)
    expect(view.records.map((r) => r.attemptNo)).toEqual([1, 2])
    expect(view.records[0]!.conclusion).toBe('fail') // 上一次结论保留
    expect(view.records[1]!.conclusion).toBeNull()
    const snapshot = view.records[1]!.materialsSnapshot as { attemptNo: number }
    expect(snapshot.attemptNo).toBe(2)
    // uq_verification_attempt 兜底：同验证单同次数直插撞（verification_id, attempt_no）唯一索引——
    // 探针行带结论（pass），不落在「待验证」部分索引上，拦它的只有次数唯一索引（消息报索引首列）
    expect(() => db.insert(verificationRecord).values({
      verificationId: row.id, attemptNo: 2, materialsSnapshotJson: '{}',
      submittedBy: ACTOR.id, submittedAt: NOW, conclusion: 'pass', processingResult: 'close',
      verifiedBy: ACTOR.id, verifiedAt: NOW, method: 'onsite',
    }).run()).toThrow(/UNIQUE constraint failed: verification_record\./)
  })

  it('第二次不通过（现场验证方式、演示管理员代验——持码者可办理、记录记实际办理人）', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    const view = conclude(db, ACTOR, row.id, 2, {
      method: 'onsite', conclusion: 'fail', comment: '现场复核：预防性检查点尚未落到发布流程，退回补充。',
    }, NOW)
    expect(view.issueStatus).toBe('rectifying')
    expect(view.records[1]).toMatchObject({
      attemptNo: 2, method: 'onsite', conclusion: 'fail', processingResult: 'return',
      verifiedBy: { id: ACTOR.id },
    })
    expect(view.records.map((r) => r.conclusion)).toEqual(['fail', 'fail'])
  })

  it('第三次提交后验证通过（VERIFY-04）：同一事务关闭归档四列齐写、归档快照含验证与历次记录与事件、closed_archived 带 verification_pass 归因、存档文件保留期只延不缩', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    submitMaterials(db, ACTOR, findingIssues[0]!.id, NOW)
    expect(recordRowsOf(row.id)).toHaveLength(3)
    // ——关闭前基线（VERIFY-05、RULE-04 的不变量）：评估行、提交行、问题的来源与风险落点——
    const assessmentBefore = db.select().from(assessment).where(eq(assessment.id, reloadIssue(findingIssues[0]!.id).assessmentId)).all()
    const submissionsBefore = db.select().from(executionSubmission).orderBy(asc(executionSubmission.id)).all()
    const issueBefore = reloadIssue(findingIssues[0]!.id)
    expect(issueBefore.status).toBe('awaiting_verification')

    const view = conclude(db, SHI, row.id, 3, { method: 'document', conclusion: 'pass', comment: '' }, PASS_AT)
    expect(view.issueStatus).toBe('closed')
    expect(view.verification!.status).toBe('passed')
    expect(view.records[2]).toMatchObject({
      attemptNo: 3, method: 'document', conclusion: 'pass', processingResult: 'close',
      verifiedBy: { id: SHI.id }, verifiedAt: PASS_AT,
    })
    // 关闭归档四列（同一事务齐写——ck_issue_archive_complete 兜底）：保留期手算＝归档日加三个日历年
    const after = reloadIssue(findingIssues[0]!.id)
    expect(after.status).toBe('closed')
    expect(after.closedAt).toBe(PASS_AT)
    expect(after.archivedAt).toBe(PASS_AT)
    expect(after.retentionUntil).toBe('2029-12-05') // 中国时区归档日 2026-12-05＋3 个日历年
    // VERIFY-05、RULE-04：关闭只改问题状态——原评估行、提交行（检查完成数的分子来源）与来源/风险落点逐字节不变
    const assessmentAfter = db.select().from(assessment).where(eq(assessment.id, after.assessmentId)).all()
    expect(assessmentAfter).toEqual(assessmentBefore)
    expect(db.select().from(executionSubmission).orderBy(asc(executionSubmission.id)).all()).toEqual(submissionsBefore)
    expect(after.assessmentId).toBe(issueBefore.assessmentId)
    expect(after.discoveredBy).toBe(issueBefore.discoveredBy)
    expect(after.discoveredOn).toBe(issueBefore.discoveredOn)
    expect(after.sourceSnapshotJson).toBe(issueBefore.sourceSnapshotJson)
    expect(after.riskValue).toBe(issueBefore.riskValue)
    // 归档快照：验证单、三条验证记录与历次事件全量收齐；closed_archived 事件带 verification_pass 归因
    const snap = JSON.parse(after.archiveSnapshotJson!) as {
      verification: { id: number; number: string; status: string }
      verificationRecords: { attemptNo: number; conclusion: string | null }[]
      events: { objectType: string; action: string }[]
      cause: { kind: string }
    }
    expect(snap.verification.status).toBe('passed')
    expect(snap.verificationRecords.map((r) => r.conclusion)).toEqual(['fail', 'fail', 'pass'])
    expect(snap.cause).toMatchObject({ kind: 'verification_pass' })
    expect(snap.events.filter((e) => e.objectType === 'verification_record' && e.action === 'materials_submitted')).toHaveLength(3)
    expect(snap.events.filter((e) => e.objectType === 'verification_record' && e.action === 'verification_concluded')).toHaveLength(3)
    // closed_archived 事件在快照落库之后记录（快照定格的是截至关闭前的历次事件——工单 04 的既有口径），
    // 它在 issue 名下的业务事件里（下方 issueEvents 断言）
    // 存档文件保留期只延不缩：措施证据与验证材料的 stored_file.retention_until 延到本次保留期
    const fileRows = db.select().from(storedFile).all()
    expect(fileRows.some((f) => f.retentionUntil === '2029-12-05')).toBe(true)
    // 关闭归档事件（对象类型 issue）
    const issueEvents = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, findingIssues[0]!.id)))
      .orderBy(asc(businessEvent.id)).all()
    expect(issueEvents[issueEvents.length - 1]!.action).toBe('closed_archived')
  })

  it('关闭后只读：提交、办理、传材料各被拒（可读原因）；无权与找不到形态不变', () => {
    const row = verificationRowOf(findingIssues[0]!.id)
    expect(() => submitMaterials(db, ACTOR, findingIssues[0]!.id, NOW)).toThrow(/已关闭归档/)
    expect(() => conclude(db, SHI, row.id, 3, { method: 'document', conclusion: 'pass' }, NOW)).toThrow(/问题已关闭归档/)
    expect(() => uploadMaterial(db, ACTOR, row.id, { originalName: 'x.txt', mediaType: 'text/plain', data: Buffer.from('x') }, NOW))
      .toThrow(/已关闭归档/)
    expect(getVerificationView(db, findingIssues[0]!.id).can).toEqual({ submit: false, upload: false, verify: false })
  })

  it('全链回溯（listRecords 语义）：两次失败一次成功的历次结论、方式、意见与人员全保留；台账摘要与材料清单一致', () => {
    const view = getVerificationView(db, findingIssues[0]!.id)
    expect(view.records.map((r) => [r.attemptNo, r.method, r.conclusion])).toEqual([
      [1, 'document', 'fail'], [2, 'onsite', 'fail'], [3, 'document', 'pass'],
    ])
    expect(view.records[0]!.comment).toBe('现场核对：作业指导书仍有旧版流转，整改不到位。')
    expect(view.records[1]!.comment).toBe('现场复核：预防性检查点尚未落到发布流程，退回补充。')
    expect(view.records.map((r) => r.verifiedBy?.id)).toEqual([SHI.id, ACTOR.id, SHI.id]) // 人员逐次保留（D5 记实际办理人）
    expect(view.records.every((r) => r.submittedBy.id === ACTOR.id)).toBe(true)
    expect(view.materials.length).toBeGreaterThanOrEqual(1) // 另附材料随验证单保留
    // 台账详情摘要（issue-ledger-service 的验证区块数据源）与视图一致
    const summary = getVerificationSummary(db, findingIssues[0]!.id)
    expect(summary).not.toBeNull()
    expect(summary!.records.map((r) => r.conclusionLabel)).toEqual(['不通过', '不通过', '通过'])
    expect(summary!.materialCount).toBe(view.materials.length)
    expect(summary!.defaultVerifierName).toBe(SHI.displayName)
  })

  it('台账空态：还没有验证单的问题摘摘要为 null（页面据此显示空态提示）', () => {
    expect(getVerificationSummary(db, findingIssues[2]!.id)).toBeNull()
    expect(() => getVerificationSummary(db, 999999)).toThrow(VerificationNotFound)
  })
})
