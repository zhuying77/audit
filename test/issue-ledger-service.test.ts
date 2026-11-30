// 不符合项台账与受控撤销服务的服务层测试（M3（里程碑 3，整改闭环）工单 01）。
// 覆盖票面验收里服务层能验的各条：
// - 台账列表（ISSUE-01）：只展示已入账问题（撤销的保留展示、草稿不入台账）；八项筛选（责任单位、任务、
//   条款编号按来源快照检索、类别、风险等级、办理状态、发现日期区间、关闭日期区间）；不合法筛选值 400；
// - 详情抽屉数据源（ISSUE-01、ISSUE-03、ARCH-03）：事实、风险三值与矩阵快照、来源追溯区块、
//   按 issue 读业务事件的办理时间线；四个占位区块（确认单/根因/措施/验证）本票恒空；
// - 来源差异标记（ISSUE-04、M2（里程碑 2，计划与执行）D21 问题侧）：构造结论翻转场景——服务端现算
//   「源评估已变化」并展示两边结论；推导不写库（跑前后 issue 行逐列不变）；
// - 受控撤销（ISSUE-04、ISSUE-05、D6）：阶段窗校验（已进入整改、确认单已生效、已撤销、草稿、缺原因、
//   不存在各一个拒绝用例）＋成功路径（双状态同转、业务事件带原因与受影响单据标识、未生效确认单行保留不动、
//   不释放 assessment_id）＋撤销后重复同步不建账（ISSUE-02）；
// - issue 各空位列跑前后不变（义务①：due_on/original_due_on/deadline_basis_snapshot_json、root_* 与
//   observation_disposition、closed_at/archived_at/retention_until/archive_snapshot_json 不在本票写）；
// - 编号服务扩展（义务⑨）：CF（现场问题确认单）/VR（整改验证单）两类各取一号、序号按
//   「年月＋类型＋单位＋种类」分组递增、种类未登记时报可读原因；
// - 对象类型登记处（义务⑩）：业务事件白名单十七个（新增六个）、file_link 新增三对象类型与用途、
//   notification 加 issue、integration_record 取值 SMS（安全管理体系）/issue。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m3-ledger.db 与存档目录 data/test-m3-ledger-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据照 M2（里程碑 2，计划与执行）端到端与服务层测试的步骤写法：发布真实 ORG（组织）分册并生成
// 标准检查单（22 张）→ 建批次（预挂 ORG（组织）1.1 与 1.2）走完审批发布 → 任务、成员、负责人 →
// 下发两行得两个实例 → 1.1 填写全部检查项（一项不符合）并提交——问题正式入账；1.2 只保存一项不符合
// （草稿问题，不入台账）。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appSetting, appUser, assessment, businessEvent, checklist, checklistExecution, issue,
  organization, planChecklist, problemConfirmation, problemVerification,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { saveAssessment } from '../server/utils/execution-service'
import { ensureDraftIssue, submit } from '../server/utils/submission-service'
import {
  getIssueDetail, IssueLedgerNotFound, IssueLedgerRejected, listIssues, retainUntilOf, withdrawIssue,
} from '../server/utils/issue-ledger-service'
import { ConfirmationRejected, listConfirmations } from '../server/utils/confirmation-service'
import { riskOverview } from '../server/utils/risk-overview-service'
import { listUnitPeople, RosterRejected } from '../server/utils/user-service'
import { nextDocumentNumber } from '../server/utils/numbering-service'
import {
  BUSINESS_EVENT_OBJECT_TYPES, FILE_LINK_RECTIFICATION_USAGES, INTEGRATION_ISSUE_OBJECT_TYPE,
  INTEGRATION_SYSTEM_CODES, NOTIFICATION_OBJECT_TYPES, RECTIFICATION_EVENT_OBJECT_TYPES,
} from '../server/utils/rectification-object-types'
import type { OperationObjectType } from '../server/utils/operation-log-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m3-ledger.db'
const UPLOADS = 'data/test-m3-ledger-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m3-ledger）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-ledger')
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

// 操作人（种子账号）：演示管理员持 ledger.manage（质量审计管理人员）——撤销动作用它；
// 史国向是 ORG（组织）1.1 负责人兼组长（提交入账用它）；张志明管 ORG（组织）1.2（草稿问题用）。
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row.id
}
const actorOf = (account: string): { id: number; account: string; displayName: string } => {
  const id = userIdByAccount(account)
  const [row] = db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()
  return { id, account, displayName: row?.displayName ?? account }
}
const SHI = actorOf('shiguoxiang')
const ZHANG = actorOf('zhangzhiming')
const NOW = '2026-11-26T08:00:00.000Z' // 中国时区 2026-11-26 16:00；编号年月＝202611

// ---------- 数据准备：发布真实分册、生成标准检查单、批次与下发链、填写与提交入账 ----------

const NJ = 'NJFGS' // 南京分公司
let ex11 = 0
let ex12 = 0
let taskId = 0
/** 正式入账的问题（ORG（组织）1.1 的不符合项） */
let registeredIssue: typeof issue.$inferSelect | undefined
/** 草稿问题（ORG（组织）1.2 只保存未提交） */
let draftIssueRow: typeof issue.$inferSelect | undefined
/** 入账问题的空位列快照（义务①：跑前后不变） */
let emptyColumnsBefore: Record<string, unknown> | null = null

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  const checklistIdOf = (code: string) => {
    const [row] = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()
    if (!row) throw new Error(`检查单 ${code} 不存在`)
    return row.id
  }
  const [nj] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, NJ)).limit(1).all()
  if (!nj) throw new Error('组织 NJFGS 不存在')

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（台账）' }, NOW).batchId
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（台账）', auditedUnitId: nj.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1, [
    { checklistId: checklistIdOf('ORG 1.1') },
    { checklistId: checklistIdOf('ORG 1.2') },
  ], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  taskId = ensureTask(db, ACTOR, e1, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, e1)).orderBy(asc(planChecklist.id)).all()
  updateSchedule(db, ACTOR, taskId, {
    leaderId: SHI.id,
    dates: { [String(rows[0]!.id)]: '2027-03-10', [String(rows[1]!.id)]: '2027-03-11' },
  }, NOW)
  assignOwner(db, ACTOR, taskId, rows[0]!.id, SHI.id, NOW)
  assignOwner(db, ACTOR, taskId, rows[1]!.id, ZHANG.id, NOW)
  expect(dispatch(db, ACTOR, taskId, [rows[0]!.id, rows[1]!.id], NOW).dispatchedCount).toBe(2)
  const executionOfRow = (planChecklistId: number) => {
    const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, planChecklistId)).limit(1).all()
    if (!row) throw new Error(`计划行 ${planChecklistId} 没有实例`)
    return row
  }
  ex11 = executionOfRow(rows[0]!.id).id
  ex12 = executionOfRow(rows[1]!.id).id

  // ORG（组织）1.1（负责人史国向）：全部检查项给结论与实际评估日期，第一项定为不符合（草稿资料齐全）
  const saveAll = (executionId: number, actor: typeof SHI, assessedOn: string, problemOnFirst: boolean) => {
    const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
    const items = db.select().from(assessment).where(eq(assessment.executionId, executionId)).orderBy(asc(assessment.sortOrder)).all()
    for (const [index, item] of items.entries()) {
      const isProblem = problemOnFirst && index === 0
      saveAssessment(db, actor, executionId, item.itemKey, {
        updatedRevision: item.updatedRevision,
        checklistVersionId: execution.checklistVersionId,
        conclusion: isProblem ? 'documented_only' : 'documented_implemented',
        assessedOn,
        ...(isProblem
          ? { draftIssue: { fact: '手册已更新但现场作业指导书未同步（台账测试）。', severity: 2, likelihood: 3, departmentId: nj.id, responsiblePersonId: ZHANG.id } }
          : {}),
      }, NOW)
    }
  }
  saveAll(ex11, SHI, '2027-03-10', true)
  const outcome = submit(db, SHI, ex11, NOW)
  expect(outcome.registeredIssues).toHaveLength(1)
  const [registered] = db.select().from(issue).where(eq(issue.number, outcome.registeredIssues[0]!.number)).limit(1).all()
  registeredIssue = registered
  expect(registered!.ledgerStatus).toBe('registered')
  expect(registered!.category).toBe('finding') // S（强制标准）项不符合＝发现项
  expect(registered!.status).toBe('awaiting_confirmation')
  emptyColumnsBefore = {
    dueOn: registered!.dueOn,
    originalDueOn: registered!.originalDueOn,
    deadlineBasisSnapshotJson: registered!.deadlineBasisSnapshotJson,
    rootAnalysisJson: registered!.rootAnalysisJson,
    rootApprovalStatus: registered!.rootApprovalStatus,
    rootSubmittedBy: registered!.rootSubmittedBy,
    rootSubmittedAt: registered!.rootSubmittedAt,
    rootApprovedBy: registered!.rootApprovedBy,
    rootApprovedAt: registered!.rootApprovedAt,
    rootApprovalComment: registered!.rootApprovalComment,
    observationDisposition: registered!.observationDisposition,
    dispositionReason: registered!.dispositionReason,
    dispositionBy: registered!.dispositionBy,
    dispositionAt: registered!.dispositionAt,
    closedAt: registered!.closedAt,
    archivedAt: registered!.archivedAt,
    retentionUntil: registered!.retentionUntil,
    archiveSnapshotJson: registered!.archiveSnapshotJson,
  }

  // ORG（组织）1.2（负责人张志明）：只保存第一项为不符合——产生草稿问题，不提交（不入台账）
  saveAll(ex12, ZHANG, '2027-03-11', true)
  const drafts = db.select().from(issue).where(eq(issue.ledgerStatus, 'draft')).all()
  expect(drafts).toHaveLength(1)
  draftIssueRow = drafts[0]
})

const reloadIssue = (id: number) => {
  const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
  if (!row) throw new Error(`问题 ${id} 不存在`)
  return row
}
const eventsOfIssue = (id: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, id)))
    .orderBy(asc(businessEvent.id)).all()

// ———————————————— 台账列表（工单 01 验收「台账列表」条） ————————————————

describe('工单 01：台账列表（只展示已入账、八项筛选、400 形态）', () => {
  it('只展示已入账问题：入账的在册、草稿不入台账（草稿由评估页管理）', () => {
    const view = listIssues(db)
    expect(view.total).toBe(1)
    const row = view.items[0]!
    expect(row).toMatchObject({
      issueId: registeredIssue!.id,
      number: registeredIssue!.number,
      ledgerStatus: 'registered',
      status: 'awaiting_confirmation',
      statusLabel: '待确认',
      category: 'finding',
      categoryLabel: '发现项',
      categoryUpgraded: false,
      severity: 2,
      likelihood: 3,
      riskValue: 6,
      riskLevel: 2,
      riskLevelLabel: '二级',
      departmentName: '南京分公司',
      responsiblePersonName: '张志明',
      discoveredByName: '史国向',
      discoveredOn: '2027-03-10',
      dueOn: null,
      divergence: null,
      canWithdraw: true,
    })
    expect(row.number).toMatch(/^202611-SA-FO-NJFGS-\d{3}$/)
    expect(view.items.map((r) => r.number)).not.toContain(draftIssueRow!.number)
  })

  it('八项筛选：责任单位、任务、条款编号（来源快照检索）、类别、风险等级、办理状态、发现日期区间、关闭日期区间', () => {
    const [nj] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, NJ)).limit(1).all()
    const snapshotOf = JSON.parse(registeredIssue!.sourceSnapshotJson) as { displayNo: string }
    expect(listIssues(db, { departmentId: nj.id }).total).toBe(1)
    expect(listIssues(db, { departmentId: 999999 }).total).toBe(0)
    expect(listIssues(db, { taskId }).total).toBe(1)
    expect(listIssues(db, { taskId: 999999 }).total).toBe(0)
    expect(listIssues(db, { clauseNo: snapshotOf.displayNo }).total).toBe(1)
    expect(listIssues(db, { clauseNo: 'ORG 9.9.9' }).total).toBe(0)
    expect(listIssues(db, { category: 'finding' }).total).toBe(1)
    expect(listIssues(db, { category: 'observation' }).total).toBe(0)
    expect(listIssues(db, { riskLevel: 2 }).total).toBe(1) // 严重度 2 × 可能性 3 ＝ 6 → 二级
    expect(listIssues(db, { riskLevel: 1 }).total).toBe(0)
    expect(listIssues(db, { status: 'awaiting_confirmation' }).total).toBe(1)
    expect(listIssues(db, { status: 'closed' }).total).toBe(0)
    expect(listIssues(db, { discoveredFrom: '2027-03-01', discoveredTo: '2027-03-31' }).total).toBe(1)
    expect(listIssues(db, { discoveredFrom: '2027-04-01', discoveredTo: '2027-04-30' }).total).toBe(0)
    // 关闭日期区间：给了区间时空关闭日期的问题排除（本票 closed_at 恒空——工单 06 落值）
    expect(listIssues(db, { closedFrom: '2027-01-01', closedTo: '2027-12-31' }).total).toBe(0)
  })

  it('不合法筛选值被拒（400 形态的服务层异常）：类别、风险等级、办理状态、日期、标识', () => {
    expect(() => listIssues(db, { category: 'x' })).toThrow(IssueLedgerRejected)
    expect(() => listIssues(db, { riskLevel: 9 })).toThrow(/风险等级必须是 1—4/)
    expect(() => listIssues(db, { status: 'x' })).toThrow(/办理状态必须是词表/)
    expect(() => listIssues(db, { discoveredFrom: '2027/03/01' })).toThrow(/年-月-日/)
    expect(() => listIssues(db, { departmentId: 'abc' })).toThrow(/正整数/)
  })

  it('条款编号筛选锚定 displayNo 字段且转义 LIKE（模糊查询）通配符（R04（第 4 轮）回归）：不误中快照里 itemKey（检查项键）/checklistCode（检查单编码）/taskCode（任务号）等他字段；% 与 _ 按字面匹配', () => {
    // 这条已入账问题的来源快照里，displayNo=ORG 1.1.1，而 itemKey=S:ORG 1.1.1、checklistCode=ORG 1.1、
    // taskCode=AP-2026-001——旧实现对整份 JSON（JavaScript 对象表示法）做未转义包含匹配，这些他字段全会误中
    const snapshot = JSON.parse(registeredIssue!.sourceSnapshotJson) as { displayNo: string; itemKey: string; checklistCode: string; taskCode: string }
    expect(snapshot.itemKey).toBe(`S:${snapshot.displayNo}`) // 前置：快照确实带着与条款号相近的他字段内容

    // 正向：精确条款号与前缀（子项检索）都命中，且反向断言——每个命中的 displayNo 都以检索词开头（不靠碰巧）
    const exact = listIssues(db, { clauseNo: snapshot.displayNo })
    expect(exact.total).toBe(1)
    expect(exact.items.every((r) => r.sourceClauseNo === snapshot.displayNo)).toBe(true)
    expect(listIssues(db, { clauseNo: 'ORG 1.1' }).total).toBe(1) // 前缀语义：ORG（组织）1.1 命中 ORG（组织）1.1.1

    // 反向：快照里与条款号相近的他字段值不再误中（itemKey 整值、检查单编码加尾字符、任务号）
    expect(listIssues(db, { clauseNo: snapshot.itemKey }).total).toBe(0)
    expect(listIssues(db, { clauseNo: `${snapshot.checklistCode}X` }).total).toBe(0) // ORG（组织）1.1X：不是任何 displayNo 的前缀
    expect(listIssues(db, { clauseNo: snapshot.taskCode }).total).toBe(0)
    // 通配符按字面转义：% 与 _ 不再全表命中（旧实现 % 会命中全部行）
    expect(listIssues(db, { clauseNo: '%' }).total).toBe(0)
    expect(listIssues(db, { clauseNo: '_' }).total).toBe(0)
    expect(listIssues(db, { clauseNo: 'ORG 1.1_' }).total).toBe(0)
  })
})

// ———————————————— 详情（事实、风险、来源追溯、时间线） ————————————————

describe('工单 01：详情（事实、风险三值与矩阵快照、来源追溯、时间线、占位区块）', () => {
  it('详情聚合：风险三值与矩阵快照、来源追溯区块（评估→实例→任务→条目）、按 issue 的业务事件时间线', () => {
    const detail = getIssueDetail(db, registeredIssue!.id)
    expect(detail.number).toBe(registeredIssue!.number)
    expect(detail.risk).toMatchObject({ severity: 2, likelihood: 3, riskValue: 6, automaticRiskLevel: 2, adjustedRiskLevel: null, currentLevel: 2, currentLevelLabel: '二级' })
    expect((detail.risk.matrixSnapshot as { matrix?: unknown }).matrix).toBeTruthy() // 矩阵快照随入账定格
    expect(detail.responsibility).toMatchObject({ departmentName: '南京分公司', responsiblePersonName: '张志明' })
    expect(detail.deadline).toMatchObject({ dueOn: null, originalDueOn: null, basisSnapshot: null })
    const source = JSON.parse(registeredIssue!.sourceSnapshotJson) as { executionId: number; taskCode: string; displayNo: string; itemKey: string }
    expect(detail.source).toMatchObject({
      assessmentId: registeredIssue!.assessmentId,
      executionId: source.executionId,
      taskId,
      taskCode: source.taskCode,
      displayNo: source.displayNo,
      itemKey: source.itemKey,
      sourceType: 'standard',
    })
    expect(detail.timeline.map((e) => e.action)).toEqual(['registered']) // M2（里程碑 2，计划与执行）入账事件
    expect(detail.timeline[0]).toMatchObject({ actorName: '史国向', state: 'completed' })
    // 四个占位区块（随工单 02—06 逐张点亮；本票恒空）
    expect(detail.confirmation).toBeNull()
    expect(detail.rootCauseAnalysis).toBeNull()
    expect(detail.actions).toEqual([])
    expect(detail.verification).toBeNull()
    expect(detail.canWithdraw).toBe(true)
  })

  it('不存在的问题 404（服务层异常）；标识不合法被拒', () => {
    expect(() => getIssueDetail(db, 999999)).toThrow(IssueLedgerNotFound)
    expect(() => getIssueDetail(db, -1)).toThrow(IssueLedgerRejected)
  })
})

// ———————————————— 来源差异标记（ISSUE-04、D21 问题侧；现算不写库） ————————————————

describe('工单 01：来源差异现算（构造结论翻转场景）', () => {
  it('评估结论翻转为符合后：台账行与详情标「源评估已变化」并展示两边结论；推导不写库（issue 行逐列不变）', () => {
    const before = reloadIssue(registeredIssue!.id)
    // 模拟 M2（里程碑 2，计划与执行）D21 的退回补充场景：评估结论离开不符合（这里直改评估行构造翻转）
    db.update(assessment).set({ conclusion: 'documented_implemented' })
      .where(eq(assessment.id, registeredIssue!.assessmentId)).run()
    const view = listIssues(db)
    const row = view.items[0]!
    expect(row.divergence).toMatchObject({
      currentConclusion: 'documented_implemented',
      currentConclusionLabel: '已文件化且已实施',
      registeredConclusionLabel: '不符合（入账时）',
    })
    const detail = getIssueDetail(db, registeredIssue!.id)
    expect(detail.divergence).toMatchObject({ currentConclusionLabel: '已文件化且已实施' })
    // 未签认（确认单不存在）的差异问题仍可受控撤销（D6：处置两选——撤销或带差异办完闭环）
    expect(row.canWithdraw).toBe(true)
    // 推导不写库：issue 行逐列不变（含 updated_revision）
    expect(reloadIssue(registeredIssue!.id)).toEqual(before)
    // 保留翻转后的结论（后续撤销用例沿「源评估已变化且未签认」的场景走）
  })
})

// ———————————————— 受控撤销（ISSUE-04、ISSUE-05、D6） ————————————————

describe('工单 01：受控撤销的拒绝形态（每个拒绝形态一个用例）', () => {
  it('撤销原因必填：空串、空白、非字符串都拒绝', () => {
    expect(() => withdrawIssue(db, ACTOR, registeredIssue!.id, '', NOW)).toThrow(/撤销原因必填/)
    expect(() => withdrawIssue(db, ACTOR, registeredIssue!.id, '   ', NOW)).toThrow(/撤销原因必填/)
    expect(() => withdrawIssue(db, ACTOR, registeredIssue!.id, null, NOW)).toThrow(/撤销原因必填/)
  })

  it('问题不存在 404；标识不合法被拒', () => {
    expect(() => withdrawIssue(db, ACTOR, 999999, '误登', NOW)).toThrow(IssueLedgerNotFound)
    expect(() => withdrawIssue(db, ACTOR, 0, '误登', NOW)).toThrow(IssueLedgerRejected)
  })

  it('草稿问题不能在台账撤销（draft 不入台账，草稿由评估页管理）', () => {
    expect(() => withdrawIssue(db, ACTOR, draftIssueRow!.id, '误登', NOW)).toThrow(/还未入账/)
  })

  it('已进入整改阶段（issue.status 离开待确认）不提供撤销——COMMON-05 从严', () => {
    db.update(issue).set({ status: 'root_analysis' }).where(eq(issue.id, registeredIssue!.id)).run()
    expect(() => withdrawIssue(db, ACTOR, registeredIssue!.id, '想撤', NOW)).toThrow(/已进入「根因分析」阶段，不能撤销/)
    db.update(issue).set({ status: 'awaiting_confirmation' }).where(eq(issue.id, registeredIssue!.id)).run()
  })

  it('确认单已生效不提供撤销（本票确认单还不存在——按「无确认单行」现状写校验，此处直插生效行验证接入位）', () => {
    db.insert(problemConfirmation).values({
      issueId: registeredIssue!.id,
      number: 'CF-EFFECTIVE-TEST',
      contentSnapshotJson: '{}',
      contentRevision: 1,
      workflowSnapshotJson: '{}',
      status: 'effective',
      preparedBy: adminId,
      preparedAt: NOW,
      // ck_confirmation_effective_complete 要求生效行核对与签认事实齐写（工单 02 的生效事务落这些列）
      checkedBy: adminId,
      checkedAt: NOW,
      signedBy: adminId,
      signedAt: NOW,
      effectiveAt: NOW,
      signerSnapshotJson: '{}',
    }).run()
    expect(() => withdrawIssue(db, ACTOR, registeredIssue!.id, '想撤', NOW)).toThrow(/确认单已生效/)
    db.delete(problemConfirmation).where(eq(problemConfirmation.issueId, registeredIssue!.id)).run()
  })
})

describe('工单 01：受控撤销成功路径（双状态同转、事件、受影响单据、唯一键不释放）', () => {
  /** 未生效确认单行（撤销时应保留不动、不再可办理——ISSUE-05） */
  const confirmationNumber = 'CF-PENDING-TEST'

  function insertPendingConfirmation() {
    db.insert(problemConfirmation).values({
      issueId: registeredIssue!.id,
      number: confirmationNumber,
      contentSnapshotJson: '{}',
      contentRevision: 1,
      workflowSnapshotJson: '{}',
      status: 'draft',
      preparedBy: adminId,
      preparedAt: NOW,
    }).run()
  }

  it('撤销：双状态同转 withdrawn、记业务事件（原因、操作者、时间、受影响单据标识）、未生效确认单行保留不动、不释放 assessment_id', () => {
    insertPendingConfirmation()
    const revisionBefore = reloadIssue(registeredIssue!.id).updatedRevision
    const outcome = withdrawIssue(db, ACTOR, registeredIssue!.id, '源评估结论已翻转为符合，误登撤销（台账测试）', NOW)
    expect(outcome).toMatchObject({ issueId: registeredIssue!.id, ledgerStatus: 'withdrawn', status: 'withdrawn' })
    const after = reloadIssue(registeredIssue!.id)
    expect([after.ledgerStatus, after.status]).toEqual(['withdrawn', 'withdrawn'])
    expect(after.updatedRevision).toBe(revisionBefore + 1)
    expect(after.assessmentId).toBe(registeredIssue!.assessmentId) // 不释放派生唯一键（ISSUE-02）
    // 业务事件：原因、操作者、时间、受影响单据标识（未生效确认单行保留不动）
    const events = eventsOfIssue(registeredIssue!.id)
    const withdrawnEvent = events.find((e) => e.action === 'withdrawn')
    expect(withdrawnEvent).toBeTruthy()
    expect(withdrawnEvent!.occurredAt).toBe(NOW)
    expect((JSON.parse(withdrawnEvent!.actorSnapshotJson) as { displayName?: string }).displayName).toBe('演示管理员')
    const snapshot = JSON.parse(withdrawnEvent!.contentSnapshotJson) as {
      reason: string; withdrawnAt: string; affectedDocuments: { objectType: string; number: string; status: string; kept: boolean }[]
    }
    expect(snapshot.reason).toBe('源评估结论已翻转为符合，误登撤销（台账测试）')
    expect(snapshot.withdrawnAt).toBe(NOW)
    expect(snapshot.affectedDocuments).toEqual([{ objectType: 'problem_confirmation', number: confirmationNumber, status: 'draft', kept: true }])
    // 未生效确认单行保留不动（只转问题的双状态）
    const [confirmation] = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, registeredIssue!.id)).limit(1).all()
    expect(confirmation?.status).toBe('draft')
  })

  it('撤销后台账保留展示（ISSUE-05）：行标「已撤销」、不可再撤销；详情读回撤销事实（原因、操作者、时间）', () => {
    const view = listIssues(db)
    expect(view.total).toBe(1) // 撤销的保留展示，不消失
    const row = view.items[0]!
    expect(row).toMatchObject({ ledgerStatus: 'withdrawn', ledgerStatusLabel: '已撤销', status: 'withdrawn', canWithdraw: false })
    expect(row.divergence).not.toBeNull() // 差异标记仍在（两边结论展示）
    expect(() => withdrawIssue(db, ACTOR, registeredIssue!.id, '再撤一次', NOW)).toThrow(/已撤销，不能重复撤销/)
    const detail = getIssueDetail(db, registeredIssue!.id)
    expect(detail.withdrawal).toMatchObject({ reason: '源评估结论已翻转为符合，误登撤销（台账测试）', at: NOW, byName: '演示管理员' })
    expect(detail.timeline.map((e) => e.action)).toEqual(['registered', 'withdrawn'])
  })

  it('撤销后重复同步不建账（ISSUE-02）：ensureDraftIssue 对非草稿问题不再派生、问题总数不变', () => {
    const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.id, ex11)).limit(1).all()
    const [row] = db.select().from(assessment).where(eq(assessment.id, registeredIssue!.assessmentId)).limit(1).all()
    const countBefore = db.select().from(issue).all().length
    const derived = ensureDraftIssue(db, ACTOR, execution, row, { fact: '再次保存的不符合事实。', severity: 3, likelihood: 3, departmentId: row.assigneeId, responsiblePersonId: row.assigneeId }, NOW)
    expect(derived).toBeNull()
    expect(db.select().from(issue).all().length).toBe(countBefore)
    // 已撤销的问题行原样保留（不被复活为草稿、不被删除）
    expect(reloadIssue(registeredIssue!.id).ledgerStatus).toBe('withdrawn')
  })

  it('issue 各空位列跑前后不变（义务①：期限、根因、观察项处置、关闭归档各列不在本票写）', () => {
    const after = reloadIssue(registeredIssue!.id)
    expect({
      dueOn: after.dueOn,
      originalDueOn: after.originalDueOn,
      deadlineBasisSnapshotJson: after.deadlineBasisSnapshotJson,
      rootAnalysisJson: after.rootAnalysisJson,
      rootApprovalStatus: after.rootApprovalStatus,
      rootSubmittedBy: after.rootSubmittedBy,
      rootSubmittedAt: after.rootSubmittedAt,
      rootApprovedBy: after.rootApprovedBy,
      rootApprovedAt: after.rootApprovedAt,
      rootApprovalComment: after.rootApprovalComment,
      observationDisposition: after.observationDisposition,
      dispositionReason: after.dispositionReason,
      dispositionBy: after.dispositionBy,
      dispositionAt: after.dispositionAt,
      closedAt: after.closedAt,
      archivedAt: after.archivedAt,
      retentionUntil: after.retentionUntil,
      archiveSnapshotJson: after.archiveSnapshotJson,
    }).toEqual(emptyColumnsBefore)
  })
})

// ———————————————— 编号服务扩展（义务⑨：CF（现场问题确认单）/VR（整改验证单）取号） ————————————————

describe('工单 01：编号服务扩展（CF（现场问题确认单）/VR（整改验证单））', () => {
  it('两类各取一号：模式与问题编号同一套，序号宽度取配置 sequenceWidth（三位）', () => {
    expect(nextDocumentNumber(db, { auditType: 'SA', siteCode: NJ, kind: 'CF' }, NOW)).toBe('202611-SA-CF-NJFGS-001')
    expect(nextDocumentNumber(db, { auditType: 'SA', siteCode: NJ, kind: 'VR' }, NOW)).toBe('202611-SA-VR-NJFGS-001')
  })

  it('序号按「年月＋类型＋单位＋种类」分组递增：同组加一、异组独立；按单据表已有最大序号加一', () => {
    // CF（现场问题确认单）组已有一号（模拟工单 02 建单落库；确认单一问题一行，挂在草稿问题上）→ 同组下一号 002；VR（整改验证单）组不受 CF（现场问题确认单）组影响
    db.insert(problemConfirmation).values({
      issueId: draftIssueRow!.id,
      number: '202611-SA-CF-NJFGS-001',
      contentSnapshotJson: '{}', contentRevision: 1, workflowSnapshotJson: '{}',
      status: 'draft', preparedBy: adminId, preparedAt: NOW,
    }).run()
    expect(nextDocumentNumber(db, { auditType: 'SA', siteCode: NJ, kind: 'CF' }, NOW)).toBe('202611-SA-CF-NJFGS-002')
    expect(nextDocumentNumber(db, { auditType: 'SA', siteCode: NJ, kind: 'VR' }, NOW)).toBe('202611-SA-VR-NJFGS-001')
    // 类型不同（分组键含类型）独立递增
    expect(nextDocumentNumber(db, { auditType: 'FA', siteCode: NJ, kind: 'CF' }, NOW)).toBe('202611-FA-CF-NJFGS-001')
    // VR（整改验证单）组已有 001（模拟工单 06 建单落库；复合外键要求验证单与确认单同属一问题）→ 下一号 002
    const [confirmationOfDraft] = db.select({ id: problemConfirmation.id }).from(problemConfirmation)
      .where(eq(problemConfirmation.issueId, draftIssueRow!.id)).limit(1).all()
    db.insert(problemVerification).values({
      issueId: draftIssueRow!.id,
      confirmationId: confirmationOfDraft!.id,
      number: '202611-SA-VR-NJFGS-001',
      status: 'draft', createdBy: adminId, createdAt: NOW,
    }).run()
    expect(nextDocumentNumber(db, { auditType: 'SA', siteCode: NJ, kind: 'VR' }, NOW)).toBe('202611-SA-VR-NJFGS-002')
  })

  it('种类未登记时报可读原因（旧库未重跑种子的情形——编号不能编出来，不伪造）', () => {
    const [setting] = db.select().from(appSetting)
      .where(and(eq(appSetting.code, 'numbering'), eq(appSetting.revisionNo, 1))).limit(1).all()
    const original = setting.valueJson
    const withoutCf = JSON.parse(original) as { kinds: Record<string, string> }
    delete withoutCf.kinds.CF
    db.update(appSetting).set({ valueJson: JSON.stringify(withoutCf) }).where(eq(appSetting.id, setting.id)).run()
    expect(() => nextDocumentNumber(db, { auditType: 'SA', siteCode: NJ, kind: 'CF' }, NOW)).toThrow(/没有种类码「CF」.*重跑种子/)
    db.update(appSetting).set({ valueJson: original }).where(eq(appSetting.id, setting.id)).run()
  })
})

// ———————————————— 对象类型登记处（义务⑩：登记处测试） ————————————————

describe('工单 01：对象类型登记处（业务事件白名单二十、file_link 三类、notification 加 issue 与 audit_report、集成取值）', () => {
  it('业务事件对象类型白名单二十个：M1（里程碑 1，检查单）三个＋M2（里程碑 2，计划与执行）八个＋M3（里程碑 3，整改闭环）六个＋M4（里程碑 4，报告）工单 01 三个', () => {
    expect(BUSINESS_EVENT_OBJECT_TYPES).toHaveLength(20)
    expect(new Set(BUSINESS_EVENT_OBJECT_TYPES).size).toBe(20) // 无重复
    expect(RECTIFICATION_EVENT_OBJECT_TYPES).toEqual([
      'problem_confirmation', 'root_cause', 'corrective_action', 'problem_verification',
      'verification_record', 'extension_request',
    ])
    for (const type of RECTIFICATION_EVENT_OBJECT_TYPES) {
      expect(BUSINESS_EVENT_OBJECT_TYPES).toContain(type)
    }
    // M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）的十一个原样保留
    for (const legacy of ['checklist', 'checklist_version', 'checklist_template', 'audit_plan_batch', 'audit_plan_entry', 'plan_change', 'audit_task', 'checklist_execution', 'execution_submission', 'issue', 'offline_transfer']) {
      expect(BUSINESS_EVENT_OBJECT_TYPES).toContain(legacy)
    }
  })

  it('file_link 新增三个对象类型与各自用途；notification 加 issue；integration_record 取值 SMS（安全管理体系）/issue', () => {
    expect(FILE_LINK_RECTIFICATION_USAGES).toEqual({
      problem_confirmation: 'attachment',
      corrective_action: 'evidence',
      problem_verification: 'evidence',
    })
    expect(NOTIFICATION_OBJECT_TYPES).toEqual(['audit_task', 'issue', 'audit_report'])
    expect(INTEGRATION_SYSTEM_CODES).toEqual({ SMS: '安全管理体系' })
    expect(INTEGRATION_ISSUE_OBJECT_TYPE).toBe('issue')
  })

  it('操作日志对象类型新增三个（problem_confirmation、corrective_action、problem_verification）——类型收拢由编译把守', () => {
    // 编译期断言：三个新值必须在 OperationObjectType 联合类型里（写错编码类型检查会拦）
    const operationTypes: OperationObjectType[] = ['import_batch', 'checklist_template', 'assessment', 'offline_transfer', 'problem_confirmation', 'corrective_action', 'problem_verification']
    expect(operationTypes).toHaveLength(7)
  })
})

// ———————————————— 2026-11-30 整改闭环页签对齐原型 m5（整改闭环）：台账新字段与筛选、确认单列表、风险总览、责任人候选 ————————————————

describe('页签对齐：台账关键词与根因审批状态筛选、行上的派生字段', () => {
  it('关键词按编号或事实包含匹配（LIKE（模糊查询）通配符按字面）；根因审批状态按词表筛选，非法值被拒', () => {
    const number = registeredIssue!.number
    expect(listIssues(db, { keyword: number.slice(-7) }).items.map((r) => r.number)).toContain(number)
    expect(listIssues(db, { keyword: '不存在的关键词' }).total).toBe(0)
    expect(listIssues(db, { keyword: '%' }).total).toBe(0) // % 按字面，不是全表命中
    expect(listIssues(db, { rootApprovalStatus: 'draft' }).items.map((r) => r.number)).toContain(number)
    expect(listIssues(db, { rootApprovalStatus: 'submitted' }).total).toBe(0)
    expect(() => listIssues(db, { rootApprovalStatus: 'x' })).toThrow(/根因审批状态必须是/)
  })

  it('行上带根因审批状态、确认单状态、观察项待处置标记与档案日期（未关闭为空）', () => {
    const row = listIssues(db).items.find((r) => r.number === registeredIssue!.number)!
    expect(row).toMatchObject({
      rootApprovalStatus: 'draft', rootApprovalStatusLabel: expect.any(String),
      awaitingObservationDisposition: false, closedOn: null, retainUntil: null,
    })
  })

  it('档案保存至＝关闭日＋3 年（ARCH-02）；2 月 29 日落到平年取 2 月 28 日', () => {
    expect(retainUntilOf('2026-11-18')).toBe('2029-11-18')
    expect(retainUntilOf('2028-02-29')).toBe('2031-02-28')
  })
})

describe('页签对齐：现场问题确认单列表（一问题一单，逐单列出）', () => {
  it('列表与筛选：状态、责任单位、关键词；非法状态被拒', () => {
    const all = listConfirmations(db)
    const rows = db.select().from(problemConfirmation).all()
    expect(all.total).toBe(rows.length)
    for (const r of all.items) {
      expect(r.issueNumber).toMatch(/^\d{6}-/)
      expect(r.statusLabel).toBeTruthy()
    }
    if (rows.length) {
      const first = all.items[0]!
      expect(listConfirmations(db, { status: first.status }).items.map((r) => r.number)).toContain(first.number)
      expect(listConfirmations(db, { keyword: first.issueNumber }).items.map((r) => r.number)).toContain(first.number)
    }
    expect(listConfirmations(db, { keyword: '不存在的关键词' }).total).toBe(0)
    expect(() => listConfirmations(db, { status: 'x' })).toThrow(ConfirmationRejected)
    expect(() => listConfirmations(db, { departmentId: 'abc' })).toThrow(/正整数/)
  })
})

describe('页签对齐：风险等级评估总览（只读推导）', () => {
  it('矩阵 5×5 按生效配置逐格定级（与入账同一份计算）；版本含当前生效；分布按当前等级计数', () => {
    const view = riskOverview(db)
    expect(view.matrix).not.toBeNull()
    const cells = view.matrix!.rows.flat()
    expect(view.matrix!.rows).toHaveLength(5)
    expect(cells).toHaveLength(25)
    expect(view.matrix!.rows[0]![0]).toMatchObject({ severity: 5, likelihood: 1, value: 5, level: 2 })
    expect(cells.find((c) => c.severity === 5 && c.likelihood === 5)!.level).toBe(4)
    expect(cells.find((c) => c.severity === 1 && c.likelihood === 3)!.level).toBe(1)
    expect(cells.find((c) => c.severity === 4 && c.likelihood === 4)!.level).toBe(3)
    expect(view.versions.some((v) => v.status === 'active')).toBe(true)
    const registered = db.select().from(issue).where(eq(issue.ledgerStatus, 'registered')).all().length
    expect(view.distribution.reduce((n, d) => n + d.count, 0)).toBe(registered)
    for (const a of view.adjustments) expect(a.reason).toBeTruthy()
  })
})

describe('页签对齐：整改责任人候选（责任部门含下级的在用账号）', () => {
  it('部门还没有账号返回空数组（页面退回审计员名册）；公司根节点含全部在用账号；组织不存在被拒', () => {
    const [nj] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, NJ)).limit(1).all()
    expect(listUnitPeople(nj!.id, db)).toEqual([])
    const root = db.select({ id: organization.id, parentId: organization.parentId }).from(organization).all().find((o) => o.parentId === null)
    const active = db.select().from(appUser).where(eq(appUser.status, 'active')).all().length
    expect(listUnitPeople(root!.id, db).length).toBe(active)
    expect(() => listUnitPeople(999999, db)).toThrow(RosterRejected)
  })
})
