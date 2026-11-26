// 提交复核与完成口径服务的服务层测试（M2（里程碑 2，计划与执行）工单 07）。
// 覆盖票面验收里服务层能验的各条：
// - 草稿问题派生（EXEC-15、EXEC-16，domain-002 第 6 条）：保存不符合结论自动派生唯一草稿（assessment_id 唯一）、
//   派生即分配编号（numbering 配置模式 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}）、发现人与来源快照非空、
//   派生要求该次保存已含实际评估日期（未填不派生、补齐后下一次保存派生）、重复保存不重复建账；
//   四种来源各一个用例——标准 S（强制标准）＝发现项、标准 RP（建议措施）＝观察项、内部项按 risk_matrix 映射
//   （一级＝观察项、二级及以上＝发现项）、临时项同映射；
// - 风险计算：严重度×可能性→乘积→自动等级＋矩阵快照；三值由服务层同写（单操作数不落中间态）；
//   ck_issue_risk_product 直改乘积不符被库拦；
// - 结论翻转的草稿处理：未入账翻转删草稿并记事件（空号被下一次派生复用——R09 处置先例）；已入账不受影响
//   （D21：退回补充阶段翻转保留入账身份，差异在快照里）；
// - 提交校验（EXEC-09、D10）：全部在范围检查项有结论、逐项有实际评估日期、不符合项草稿资料齐全
//   （对齐 ck_issue_registered_complete），缺项逐条列出并可定位；
// - 提交与快照：submission_no 递增、快照含采用范围与各条评估修订、实例转 submitted、首次提交写
//   first_submitted_at、重复提交被状态条件挡住；正式入账沿用派生编号、registered_at 与 original_category 定格、
//   discovered_on＝该检查项实际评估日期、discovered_by＝分工人；
// - 复核（EXEC-20）：组长办理（非组长 403）、退回意见必填、退回后可补充重提（新提交记录、first_submitted_at
//   不变）、通过锁定（评估只读）；同一实例仅一份 pending、一份 approved（库唯一索引兜底）；
// - 完成口径（PLAN-22、RULE-04）：推导与工单 01 的 completionRate 同一份——提交→退回→重提→通过全链的
//   分子分母手工重算比对（分母＝有效计划行 4 行、提交即计完成、退回不扣减、重提不重复）；
// - 提交历史与对比（EXEC-14）：历次提交清单与冻结快照读取。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m2-submit.db 与存档目录 data/test-m2-submit-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据照工单 04 的下发链构造：发布真实 ORG（组织）分册并生成标准检查单（22 张）→ 批次预挂 4 行
//（ORG（组织）1.1 / ORG（组织）1.2 / ORG（组织）1.5〔含 RP（建议措施）条款〕/ 内部项模板）→ 任务、成员、负责人 → 模板转单审批
// 生效 → 下发 4 行得 4 个实例（exA＝ORG（组织）1.1 史国向；exB＝ORG（组织）1.2、exC＝ORG（组织）1.5、exD＝自制检查单均为张志明）。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, businessEvent, checklist, checklistExecution, checklistVersion,
  executionSubmission, issue, organization, planChecklist,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createTemplate, publishTemplate, saveTemplateDraft } from '../server/utils/checklist-template-service'
import { reviewVersion, submitVersion } from '../server/utils/custom-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, instantiatePlanTemplate, setMembers } from '../server/utils/task-dispatch-service'
import { appendTemporaryItem, getExecutionDetail, saveAssessment } from '../server/utils/execution-service'
import {
  ExecutionDenied, ExecutionNotFound, ExecutionRejected, getSubmissionSnapshot,
  listSubmissions, review, submit, validateSubmission,
} from '../server/utils/submission-service'
import { completionRate } from '../server/utils/plan-derivation'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m2-submit.db'
const UPLOADS = 'data/test-m2-submit-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m2-submit）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m2-submit')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL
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
const SHI = actorOf('shiguoxiang') // 组长兼 ORG（组织）1.1 负责人
const ZHANG = actorOf('zhangzhiming') // ORG（组织）1.2 / 1.5 / 自制检查单负责人
const NOW = '2026-11-26T08:00:00.000Z' // 中国时区 2026-11-26 16:00；「今天」＝2026-11-26
const SITE = 'NJFGS' // 南京分公司编码（问题编号的 SITE 段）
const NUMBER_PREFIX = '202611-SA-FO-NJFGS-' // 编号模式 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}（TYPE＝SA（系统审计）、KIND＝FO（问题编号，发现项与观察项））

// ---------- 公共小助手 ----------

const orgIdByCode = (code: string) => {
  const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
  if (!row) throw new Error(`组织 ${code} 不存在`)
  return row.id
}
const stdChecklist = (code: string) => {
  const [cl] = db.select().from(checklist).where(eq(checklist.code, code)).limit(1).all()
  if (!cl) throw new Error(`检查单 ${code} 不存在`)
  const [ver] = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, cl.id), eq(checklistVersion.status, 'effective'))).limit(1).all()
  if (!ver) throw new Error(`检查单 ${code} 没有生效版本`)
  return { id: cl.id, versionId: ver.id, revisionNo: ver.revisionNo }
}
const executionOfRow = (planChecklistId: number) => {
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, planChecklistId)).limit(1).all()
  if (!row) throw new Error(`计划行 ${planChecklistId} 没有实例`)
  return row
}
const reloadExecution = (executionId: number) => {
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 不存在`)
  return row
}
const activeSorted = (executionId: number, sourceType?: 'standard' | 'internal' | 'temporary') =>
  db.select().from(assessment).where(eq(assessment.executionId, executionId)).all()
    .filter((r) => r.isActive && (sourceType === undefined || r.sourceType === sourceType))
    .sort((a, b) => a.sortOrder - b.sortOrder)
const itemRow = (executionId: number, itemKey: string) => {
  const [row] = db.select().from(assessment)
    .where(and(eq(assessment.executionId, executionId), eq(assessment.itemKey, itemKey))).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 没有检查项 ${itemKey}`)
  return row
}
const draftOf = (assessmentId: number) =>
  db.select().from(issue).where(eq(issue.assessmentId, assessmentId)).all()
const eventsOf = (objectType: string, objectId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId)))
    .orderBy(businessEvent.id).all()
/** 把一张实例除 skipKey 外的全部标准项填上「已文件化且已实施」＋实际评估日期（提交校验的前置） */
function fillStandardItems(executionId: number, actor: { id: number; account: string; displayName: string }, skipKeys: string[] = [], assessedOn = '2027-03-10') {
  for (const row of activeSorted(executionId, 'standard')) {
    if (skipKeys.includes(row.itemKey)) continue
    saveAssessment(db, actor, executionId, row.itemKey, {
      updatedRevision: itemRow(executionId, row.itemKey).updatedRevision,
      checklistVersionId: reloadExecution(executionId).checklistVersionId,
      conclusion: 'documented_implemented', assessedOn,
    }, NOW)
  }
}

// ---------- 数据准备：发布真实分册、生成标准检查单、批次与下发链 ----------

let exA = 0 // ORG（组织）1.1（史国向）——提交→退回→翻转→重提→通过全链
let exB = 0 // ORG（组织）1.2（张志明）——临时项观察项派生与提交
let exC = 0 // ORG（组织）1.5（张志明）——RP（建议措施）观察项派生
let exD = 0 // 自制检查单（张志明）——内部项发现项派生

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  const tpl = createTemplate(db, ACTOR, { name: '提交链内部项模板' }, NOW)
  saveTemplateDraft(db, ACTOR, tpl.templateId, {
    name: '提交链内部项模板',
    items: [{ sourceType: 'internal', requirementText: '提交链用内部检查项：核对演示链路。' }],
  }, NOW)
  publishTemplate(db, ACTOR, tpl.templateId, NOW)

  // 批次预挂 4 行：ORG（组织）1.1 / ORG（组织）1.2 / ORG（组织）1.5（含 RP（建议措施）条款）/ 内部项模板
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（提交）' }, NOW).batchId
  const e1Id = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（提交）', auditedUnitId: orgIdByCode(SITE),
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1Id, [
    { checklistId: stdChecklist('ORG 1.1').id },
    { checklistId: stdChecklist('ORG 1.2').id },
    { checklistId: stdChecklist('ORG 1.5').id },
    { templateId: tpl.templateId },
  ], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)
  const rows = db.select().from(planChecklist).where(eq(planChecklist.planEntryId, e1Id)).orderBy(planChecklist.id).all()
  const [rowA, rowB, rowC, rowTpl] = rows as typeof rows

  const taskId = ensureTask(db, ACTOR, e1Id, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
  assignOwner(db, ACTOR, taskId, rowA!.id, SHI.id, NOW)
  assignOwner(db, ACTOR, taskId, rowB!.id, ZHANG.id, NOW)
  assignOwner(db, ACTOR, taskId, rowC!.id, ZHANG.id, NOW)
  assignOwner(db, ACTOR, taskId, rowTpl!.id, ZHANG.id, NOW)
  expect(dispatch(db, ACTOR, taskId, [rowA!.id, rowB!.id, rowC!.id], NOW).dispatchedCount).toBe(3)
  exA = executionOfRow(rowA!.id).id
  exB = executionOfRow(rowB!.id).id
  exC = executionOfRow(rowC!.id).id
  const converted = instantiatePlanTemplate(db, ACTOR, taskId, rowTpl!.id, undefined, NOW)
  submitVersion(db, ACTOR, converted.checklistId, 1, NOW)
  reviewVersion(db, ACTOR, converted.checklistId, 1, { decision: 'approve' }, NOW)
  expect(dispatch(db, ACTOR, taskId, [rowTpl!.id], NOW).dispatchedCount).toBe(1)
  exD = executionOfRow(rowTpl!.id).id
})

// ———————————————— 草稿派生（验收第 1 条；四种来源各一个用例） ————————————————

describe('工单 07：草稿问题派生（门槛、编号、唯一性）', () => {
  it('标准 S（强制标准）项：未填实际评估日期不派生；补齐后的下一次保存派生（编号在派生时分配、类别自动判定＝发现项）', () => {
    const key = activeSorted(exA, 'standard')[0]!.itemKey
    // 第一次：结论不符合但没有实际评估日期——不派生（实例被这次实质保存锁版）
    saveAssessment(db, SHI, exA, key, {
      updatedRevision: itemRow(exA, key).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      conclusion: 'neither',
    }, NOW)
    expect(draftOf(itemRow(exA, key).id)).toHaveLength(0)
    // 第二次：补上实际评估日期——派生（编号、发现人＝分工人、来源快照非空、类别＝发现项）
    const saved = saveAssessment(db, SHI, exA, key, {
      updatedRevision: itemRow(exA, key).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      conclusion: 'neither', assessedOn: '2027-03-10',
      comment: '手册已更新但现场作业指导书未同步。',
    }, NOW)
    expect(saved.draftIssue).not.toBeNull()
    expect(saved.draftIssue!.number).toBe(`${NUMBER_PREFIX}001`)
    expect(saved.draftIssue!.ledgerStatus).toBe('draft')
    expect(saved.draftIssue!.category).toBe('finding') // S（强制标准）不符合＝发现项
    const row = itemRow(exA, key)
    const [draft] = draftOf(row.id)
    expect(draft).toBeDefined()
    expect(draft!.discoveredOn).toBe('2027-03-10') // discovered_on＝该检查项实际评估日期
    expect(draft!.discoveredBy).toBe(SHI.id) // 发现人＝分工人
    expect(draft!.severity).toBeNull() // 风险尚未补齐
    expect(draft!.riskValue).toBeNull()
    const source = JSON.parse(draft!.sourceSnapshotJson) as { itemKey: string; displayNo: string; sourceType: string; checklistCode: string }
    expect(source.itemKey).toBe(key)
    expect(source.displayNo).toBe('ORG 1.1.1')
    expect(source.checklistCode).toBe('ORG 1.1')
    expect(source.sourceType).toBe('standard')
  })

  it('重复保存不重复建账（assessment_id 唯一；编号沿用）', () => {
    const key = activeSorted(exA, 'standard')[0]!.itemKey
    const saved = saveAssessment(db, SHI, exA, key, {
      updatedRevision: itemRow(exA, key).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      conclusion: 'neither', assessedOn: '2027-03-10',
      comment: '手册已更新但现场作业指导书未同步。（重复保存）',
    }, NOW)
    expect(saved.draftIssue!.number).toBe(`${NUMBER_PREFIX}001`)
    expect(draftOf(itemRow(exA, key).id)).toHaveLength(1)
  })
})

describe('工单 07：风险计算（三值同写、矩阵快照）', () => {
  const key = () => activeSorted(exA, 'standard')[0]!.itemKey
  const draft = () => draftOf(itemRow(exA, key()).id)[0]!

  it('只给严重度（可能性缺）不落中间态：三值全空', () => {
    saveAssessment(db, SHI, exA, key(), {
      updatedRevision: itemRow(exA, key()).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      conclusion: 'neither', assessedOn: '2027-03-10',
      draftIssue: { severity: 2 },
    }, NOW)
    const current = draft()
    expect(current.severity).toBe(2)
    expect(current.likelihood).toBeNull()
    expect(current.riskValue).toBeNull()
    expect(current.automaticRiskLevel).toBeNull()
    expect(current.riskRuleSnapshotJson).toBeNull()
  })

  it('严重度×可能性齐了才算：乘积 6→二级（矩阵快照存当时生效版）；类别仍是标准项的性质判定', () => {
    saveAssessment(db, SHI, exA, key(), {
      updatedRevision: itemRow(exA, key()).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      conclusion: 'neither', assessedOn: '2027-03-10',
      draftIssue: { severity: 2, likelihood: 3 },
    }, NOW)
    const current = draft()
    expect(current.riskValue).toBe(6)
    expect(current.automaticRiskLevel).toBe(2)
    expect(current.riskRuleSnapshotJson).not.toBeNull()
    const rule = JSON.parse(current.riskRuleSnapshotJson!) as { severity: number; likelihood: number; product: number; level: number; matrix: { levels: { level: number; min: number; max: number }[] } }
    expect(rule).toMatchObject({ severity: 2, likelihood: 3, product: 6, level: 2 })
    expect(rule.matrix.levels).toHaveLength(4) // 种子的四档矩阵
  })

  it('ck_issue_risk_product 兜底：直改乘积与两操作数不符被库拒绝（三值由服务层同写、不同步的中间态不落库）', () => {
    const current = draft()
    expect(() => db.update(issue).set({ riskValue: 99 }).where(eq(issue.id, current.id)).run())
      .toThrow(/CHECK|constraint/)
  })
})

describe('工单 07：临时项与内部项、RP（建议措施）项的派生（四种来源用例的后三种）', () => {
  it('临时项：一级风险（1×1＝1）映射为观察项；翻转清理未入账草稿并记事件；空号被下一次派生复用（R09 处置先例）', () => {
    const temp = appendTemporaryItem(db, ZHANG, exB, { requirementText: '临时核对项（提交链）。', appendReason: '现场补充核对' }, NOW)
    // 不符合＋日期＋一级风险：观察项（risk_matrix 的 internalAndTemporaryCategory：一级＝观察项）
    const saved = saveAssessment(db, ZHANG, exB, temp.itemKey, {
      updatedRevision: itemRow(exB, temp.itemKey).updatedRevision,
      checklistVersionId: reloadExecution(exB).checklistVersionId,
      conclusion: 'nonconforming', assessedOn: '2027-03-11',
      draftIssue: { severity: 1, likelihood: 1 },
    }, NOW)
    expect(saved.draftIssue).not.toBeNull()
    expect(saved.draftIssue!.number).toBe(`${NUMBER_PREFIX}002`)
    expect(saved.draftIssue!.category).toBe('observation')
    expect(saved.draftIssue!.riskValue).toBe(1)
    expect(saved.draftIssue!.automaticRiskLevel).toBe(1)
    // 翻转为符合：未入账草稿删除并记 draft_discarded 事件
    const draftId = itemRow(exB, temp.itemKey).id
    const issueId = draftOf(draftId)[0]!.id
    const eventsBefore = eventsOf('issue', issueId).length
    saveAssessment(db, ZHANG, exB, temp.itemKey, {
      updatedRevision: itemRow(exB, temp.itemKey).updatedRevision,
      checklistVersionId: reloadExecution(exB).checklistVersionId,
      conclusion: 'conforming', assessedOn: '2027-03-11',
    }, NOW)
    expect(draftOf(draftId)).toHaveLength(0)
    const discardEvents = eventsOf('issue', issueId)
    expect(discardEvents).toHaveLength(eventsBefore + 1)
    expect(discardEvents.at(-1)!.action).toBe('draft_discarded')
    // 再改回不符合：重新派生，空号 002 被复用（编号扫描按现存行取最大序号——与计划编号同一先例）
    const again = saveAssessment(db, ZHANG, exB, temp.itemKey, {
      updatedRevision: itemRow(exB, temp.itemKey).updatedRevision,
      checklistVersionId: reloadExecution(exB).checklistVersionId,
      conclusion: 'nonconforming', assessedOn: '2027-03-11',
      draftIssue: { severity: 1, likelihood: 1 },
    }, NOW)
    expect(again.draftIssue!.number).toBe(`${NUMBER_PREFIX}002`)
  })

  it('内部项：二级风险（2×3＝6）映射为发现项；事实与责任随保存逐步补齐', () => {
    const key = 'C:1'
    const saved = saveAssessment(db, ZHANG, exD, key, {
      updatedRevision: itemRow(exD, key).updatedRevision,
      checklistVersionId: reloadExecution(exD).checklistVersionId,
      conclusion: 'nonconforming', assessedOn: '2027-03-13',
      draftIssue: { severity: 2, likelihood: 3, fact: '备用链路核对发现记录缺失。' },
    }, NOW)
    expect(saved.draftIssue!.number).toBe(`${NUMBER_PREFIX}003`)
    expect(saved.draftIssue!.category).toBe('finding') // 二级及以上＝发现项
    expect(saved.draftIssue!.fact).toBe('备用链路核对发现记录缺失。')
  })

  it('标准 RP（建议措施）项：不符合＝观察项（性质判定，不走风险映射）', () => {
    const rpRow = activeSorted(exC, 'standard').find((r) => (JSON.parse(r.sourceSnapshotJson) as { nature?: string }).nature === 'RP')
    expect(rpRow).toBeDefined() // ORG（组织）1.5 有 RP（建议措施）条款（1.5.6 等）
    const saved = saveAssessment(db, ZHANG, exC, rpRow!.itemKey, {
      updatedRevision: itemRow(exC, rpRow!.itemKey).updatedRevision,
      checklistVersionId: reloadExecution(exC).checklistVersionId,
      conclusion: 'neither', assessedOn: '2027-03-11',
    }, NOW)
    expect(saved.draftIssue!.category).toBe('observation') // RP（建议措施）不符合＝观察项
    expect(saved.draftIssue!.number).toBe(`${NUMBER_PREFIX}004`)
  })

  it('派生在编号配置不可用时给可读的 400（编号不能编出来——不伪造；派生与保存同一事务，评估内容一并回滚）', () => {
    // 直改配置状态让 numbering 没有生效行，派生应给可读原因；用一条全新的不符合项触发（ORG（组织）1.5 的另一个标准项）
    const target = activeSorted(exC, 'standard').find((r) => (JSON.parse(r.sourceSnapshotJson) as { nature?: string }).nature === 'S'
      && r.conclusion === null)!
    const revisionBefore = target.updatedRevision
    const lockBefore = reloadExecution(exC).firstFilledAt
    // 用直接 SQL 把配置转历史（没有 active 行）再恢复（服务层没有配置写入口）
    sqlite.exec("update app_setting set status = 'historical' where code = 'numbering'")
    try {
      expect(() => saveAssessment(db, ZHANG, exC, target.itemKey, {
        updatedRevision: revisionBefore,
        checklistVersionId: reloadExecution(exC).checklistVersionId,
        conclusion: 'neither', assessedOn: '2027-03-11',
      }, NOW)).toThrow(/编号配置（numbering）|numbering/)
    } finally {
      sqlite.exec("update app_setting set status = 'active' where code = 'numbering'")
    }
    // 原子性：派生失败连带评估内容回滚——结论仍是空、修订号与锁版状态不变（不出现「存了结论没派生」的中间态）
    const after = itemRow(exC, target.itemKey)
    expect(after.conclusion).toBeNull()
    expect(after.updatedRevision).toBe(revisionBefore)
    expect(reloadExecution(exC).firstFilledAt).toBe(lockBefore)
  })
})

// ———————————————— 提交校验（验收第 4 条；D10 门槛） ————————————————

describe('工单 07：提交校验（缺项逐条列出并可定位）', () => {
  const nonconformingKey = () => activeSorted(exA, 'standard')[0]!.itemKey

  it('实例未填完：缺项清单含「未填写结论」与「未填实际评估日期」，可定位到检查项', () => {
    // 现场造一个「有结论没日期」的检查项（第二项：只给结论）
    const secondKey = activeSorted(exA, 'standard')[1]!.itemKey
    saveAssessment(db, SHI, exA, secondKey, {
      updatedRevision: itemRow(exA, secondKey).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      conclusion: 'documented_implemented',
    }, NOW)
    const check = validateSubmission(db, exA)
    expect(check.instanceProblem).toBeNull() // filling 态可以提交
    const problems = check.gaps.map((g) => g.problem)
    expect(problems).toContain('未填写结论')
    expect(problems).toContain('未填实际评估日期')
    // 不符合项的草稿资料缺项逐条列出（事实/责任部门/责任人——严重度与可能性已补）
    expect(problems.some((p) => p.includes('未填事实'))).toBe(true)
    expect(problems.some((p) => p.includes('未填责任部门'))).toBe(true)
    expect(problems.some((p) => p.includes('未填责任人'))).toBe(true)
    expect(check.ready).toBe(false)
    // 缺项带定位信息（itemKey＋显示编号）
    const conclusionGap = check.gaps.find((g) => g.problem === '未填写结论')!
    expect(conclusionGap.itemKey).toMatch(/^S:ORG /)
    expect(conclusionGap.displayNo).toMatch(/^ORG /)
  })

  it('补齐其余检查项后只剩草稿缺项；草稿资料补齐后 ready（对齐 ck_issue_registered_complete 的完整性）', () => {
    fillStandardItems(exA, SHI, [nonconformingKey()])
    let check = validateSubmission(db, exA)
    expect(check.gaps.every((g) => g.problem.includes('问题草稿'))).toBe(true)
    expect(check.gaps.some((g) => g.problem === '未填写结论')).toBe(false)
    // 补齐草稿：事实＋责任部门＋责任人（严重度与可能性已在风险用例补过）
    const [org] = db.select().from(organization).where(eq(organization.code, SITE)).limit(1).all()
    saveAssessment(db, SHI, exA, nonconformingKey(), {
      updatedRevision: itemRow(exA, nonconformingKey()).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      conclusion: 'neither', assessedOn: '2027-03-10',
      draftIssue: { fact: '手册已更新但现场作业指导书未同步，现场记录缺失。', departmentId: org!.id, responsiblePersonId: SHI.id },
    }, NOW)
    check = validateSubmission(db, exA)
    expect(check.gaps).toEqual([])
    expect(check.ready).toBe(true)
  })

  it('草稿四类缺项逐条列出（R13（第 13 轮）补）：未填严重度、未填可能性、风险等级未生成、类别未判定（临时项无风险则类别不判）', () => {
    // exD（自制检查单，张志明）新追加一个临时项构造全新空草稿——C:1 的草稿已被风险用例填过值，合并语义会保留
    appendTemporaryItem(db, ZHANG, exD, { requirementText: '四类缺项用例的临时项。', appendReason: 'R13（第 13 轮）用例构造' }, NOW)
    saveAssessment(db, ZHANG, exD, 'T:1', {
      updatedRevision: itemRow(exD, 'T:1').updatedRevision,
      checklistVersionId: reloadExecution(exD).checklistVersionId,
      conclusion: 'nonconforming', assessedOn: '2027-03-12', comment: '四类缺项用例。',
    }, NOW)
    const check = validateSubmission(db, exD)
    expect(check.ready).toBe(false)
    const problems = check.gaps.map((g) => g.problem)
    expect(problems.some((p) => p.includes('未填严重度'))).toBe(true)
    expect(problems.some((p) => p.includes('未填可能性'))).toBe(true)
    expect(problems.some((p) => p.includes('风险等级未生成'))).toBe(true)
    expect(problems.some((p) => p.includes('类别未判定'))).toBe(true)
    expect(problems.some((p) => p.includes('未填事实'))).toBe(true)
    // 定位信息齐（itemKey＋显示编号）
    const gap = check.gaps.find((g) => g.problem.includes('未填严重度'))!
    expect(gap.itemKey).toBe('T:1')
    expect(gap.displayNo).toMatch(/^TMP-/)
  })

  it('uq_submission_pending 直测（R13（第 13 轮）补）：同一实例直插第二份 pending 被库拒绝', () => {
    // exC 从未提交——直插两份 pending 提交记录，第二份应撞唯一索引；用完清掉，不留状态污染
    const insertPending = (no: number) => db.insert(executionSubmission).values({
      executionId: exC, submissionNo: no, contentSnapshotJson: '{}',
      submittedBy: ZHANG.id, submittedAt: NOW,
    }).returning({ id: executionSubmission.id }).all()
    expect(insertPending(1)).toHaveLength(1) // 第一份 pending 落库
    expect(() => insertPending(2)).toThrow(/UNIQUE/) // 第二份撞 uq_submission_pending（部分唯一索引）
    db.delete(executionSubmission).where(eq(executionSubmission.executionId, exC)).run() // 清掉，不留状态污染
  })

  it('状态不符的实例级拦阻：已提交待复核与已复核锁定的实例在预检里给出实例级问题', () => {
    // 现场把 exC 推到 submitted 态只做预检口径验证（不实际提交——避免多生成问题）
    db.update(checklistExecution).set({ status: 'submitted', firstSubmittedAt: '2026-11-26T03:00:00.000Z' })
      .where(eq(checklistExecution.id, exC)).run()
    let check = validateSubmission(db, exC)
    expect(check.instanceProblem).toBe('实例已提交待复核，不能重复提交')
    expect(check.ready).toBe(false)
    db.update(checklistExecution).set({ status: 'approved' }).where(eq(checklistExecution.id, exC)).run()
    check = validateSubmission(db, exC)
    expect(check.instanceProblem).toBe('实例已复核锁定，不能提交')
    db.update(checklistExecution).set({ status: 'not_started', firstSubmittedAt: null })
      .where(eq(checklistExecution.id, exC)).run()
  })
})

// ———————————————— 提交与正式入账（验收第 5—7 条） ————————————————

describe('工单 07：提交、正式入账与提交权限', () => {
  it('完成率（提交前）：分母＝4 张有效计划行，分子＝0（口径与工单 01 的 completionRate 同一份）', () => {
    expect(completionRate(db, { planYear: 2027 }, NOW)).toEqual({ numerator: 0, denominator: 4, rate: 0 })
  })

  it('提交：只有负责人可以（其他成员与持 plan.write 者非负责人 403）；提交事务内入账、建快照、写首次提交事实', () => {
    expect(() => submit(db, ZHANG, exA, NOW)).toThrow(ExecutionDenied) // 张志明不是 ORG（组织）1.1 的负责人
    expect(() => submit(db, ACTOR, exA, NOW)).toThrow(ExecutionDenied) // 持 plan.write 但不是负责人也不行
    const nonconformingKey = activeSorted(exA, 'standard')[0]!.itemKey
    const outcome = submit(db, SHI, exA, NOW)
    expect(outcome).toMatchObject({ executionId: exA, submissionNo: 1, status: 'submitted', firstSubmission: true })
    expect(outcome.registeredIssues).toHaveLength(1)
    expect(outcome.registeredIssues[0]).toMatchObject({ number: `${NUMBER_PREFIX}001`, itemKey: nonconformingKey })
    const execution = reloadExecution(exA)
    expect(execution).toMatchObject({ status: 'submitted', firstSubmittedAt: NOW })
    // 问题正式入账：沿用派生编号、registered_at、original_category 定格、discovered_on＝实际评估日期
    const [registered] = draftOf(itemRow(exA, nonconformingKey).id)
    expect(registered!.ledgerStatus).toBe('registered')
    expect(registered!.number).toBe(`${NUMBER_PREFIX}001`)
    expect(registered!.registeredAt).toBe(NOW)
    expect(registered!.originalCategory).toBe('finding')
    expect(registered!.discoveredOn).toBe('2027-03-10')
    // 事件：问题入账一条、提交待办一条（assignedTo＝组长——史国向兼任组长）
    expect(eventsOf('issue', registered!.id).some((e) => e.action === 'registered')).toBe(true)
    const [submissionRow] = db.select().from(executionSubmission)
      .where(and(eq(executionSubmission.executionId, exA), eq(executionSubmission.submissionNo, 1))).limit(1).all()
    const submittedEvent = eventsOf('execution_submission', submissionRow!.id).find((e) => e.action === 'submitted')!
    expect(submittedEvent).toMatchObject({ state: 'pending', assignedTo: SHI.id })
    // 完成率：提交即计完成 → 1/4
    expect(completionRate(db, { planYear: 2027 }, NOW)).toEqual({ numerator: 1, denominator: 4, rate: 0.25 })
  })

  it('重复提交被状态条件挡住（已提交待复核 400）', () => {
    expect(() => submit(db, SHI, exA, NOW)).toThrow(ExecutionRejected)
    expect(() => submit(db, SHI, exA, NOW)).toThrow(/已提交待复核/)
  })

  it('提交快照冻结：采用范围、各条评估修订、人员与内容全文、入账问题清单', () => {
    const snapshot = getSubmissionSnapshot(db, exA, 1) as {
      submissionNo: number; submittedAt: string; submittedBy: { name: string }
      items: { itemKey: string; conclusion: string | null; assessedOn: string | null; updatedRevision: number }[]
      registeredIssues: { number: string }[]
    }
    expect(snapshot.submissionNo).toBe(1)
    expect(snapshot.submittedBy.name).toBe('史国向')
    expect(snapshot.items).toHaveLength(activeSorted(exA).length)
    expect(snapshot.items.every((i) => i.conclusion !== null && i.assessedOn !== null)).toBe(true)
    expect(snapshot.registeredIssues.map((r) => r.number)).toEqual([`${NUMBER_PREFIX}001`])
  })
})

// ———————————————— 组长复核（验收第 8 条；EXEC-20） ————————————————

describe('工单 07：复核（退回→D21 翻转→重提→通过）', () => {
  it('非组长复核 403；退回必须写意见；退回后实例转退回补充、提交记录转 returned、待办转给负责人', () => {
    expect(() => review(db, ZHANG, exA, { decision: 'approve' }, NOW)).toThrow(ExecutionDenied) // 张志明不是组长
    expect(() => review(db, ACTOR, exA, { decision: 'approve' }, NOW)).toThrow(ExecutionDenied) // 管理员不是任务组长
    expect(() => review(db, SHI, exA, { decision: 'return' }, NOW)).toThrow(/退回必须填写复核意见/)
    const outcome = review(db, SHI, exA, { decision: 'return', comment: '不符合项的取证材料请补充后再交' }, NOW)
    expect(outcome).toMatchObject({ executionId: exA, submissionNo: 1, reviewStatus: 'returned', executionStatus: 'returned' })
    expect(reloadExecution(exA).status).toBe('returned')
    expect(reloadExecution(exA).firstSubmittedAt).toBe(NOW) // 首次提交事实不变（退回不扣完成数）
    const submissions = listSubmissions(db, exA)
    expect(submissions[0]).toMatchObject({ submissionNo: 1, reviewStatus: 'returned', reviewComment: '不符合项的取证材料请补充后再交' })
    // 退回待办：review_returned 事件 state pending、assignedTo＝负责人（史国向）
    const [submissionRow] = db.select().from(executionSubmission)
      .where(and(eq(executionSubmission.executionId, exA), eq(executionSubmission.submissionNo, 1))).limit(1).all()
    const returnEvent = eventsOf('execution_submission', submissionRow!.id).find((e) => e.action === 'review_returned')!
    expect(returnEvent).toMatchObject({ state: 'pending', assignedTo: SHI.id, comment: '不符合项的取证材料请补充后再交' })
    // 提交待办办结：submitted 事件已转 completed
    const submittedEvent = eventsOf('execution_submission', submissionRow!.id).find((e) => e.action === 'submitted')!
    expect(submittedEvent.state).toBe('completed')
  })

  it('D21：退回补充阶段把结论翻转为符合——已入账问题不自动撤销（保留入账身份），差异在提交快照里', () => {
    const key = activeSorted(exA, 'standard')[0]!.itemKey
    const [registered] = draftOf(itemRow(exA, key).id)
    const eventsBefore = eventsOf('issue', registered!.id).length
    saveAssessment(db, SHI, exA, key, {
      updatedRevision: itemRow(exA, key).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      conclusion: 'documented_implemented', assessedOn: '2027-03-10',
    }, NOW)
    const [after] = draftOf(itemRow(exA, key).id)
    expect(after!.ledgerStatus).toBe('registered') // 已入账的不受影响（不删）
    expect(eventsOf('issue', registered!.id)).toHaveLength(eventsBefore) // 没有 draft_discarded
  })

  it('退回后可重提：新提交记录（第 2 次）、first_submitted_at 不变、本次没有不符合项不重复入账', () => {
    const outcome = submit(db, SHI, exA, NOW)
    expect(outcome).toMatchObject({ submissionNo: 2, firstSubmission: false })
    expect(outcome.registeredIssues).toHaveLength(0) // 结论已翻转，本次没有不符合项
    expect(reloadExecution(exA).firstSubmittedAt).toBe(NOW)
    expect(listSubmissions(db, exA)).toHaveLength(2)
    expect(completionRate(db, { planYear: 2027 }, NOW)).toEqual({ numerator: 1, denominator: 4, rate: 0.25 }) // 重提不重复计数
  })

  it('通过：提交与实例转 approved、评估锁定（再保存得 400）；同一实例仅一份 approved 提交（库唯一索引兜底）', () => {
    const outcome = review(db, SHI, exA, { decision: 'approve', comment: '同意' }, NOW)
    expect(outcome).toMatchObject({ submissionNo: 2, reviewStatus: 'approved', executionStatus: 'approved' })
    expect(reloadExecution(exA).status).toBe('approved')
    expect(listSubmissions(db, exA)[0]).toMatchObject({ submissionNo: 2, reviewStatus: 'approved' })
    // 评估锁定：复核通过不许更正（domain-002 第 7 条）
    const key = activeSorted(exA, 'standard')[0]!.itemKey
    expect(() => saveAssessment(db, SHI, exA, key, {
      updatedRevision: itemRow(exA, key).updatedRevision,
      checklistVersionId: reloadExecution(exA).checklistVersionId,
      comment: '锁定后的修改',
    }, NOW)).toThrow(/只读/)
    // 已复核的实例重复提交与重复复核都被状态条件挡住
    expect(() => submit(db, SHI, exA, NOW)).toThrow(/已复核锁定/)
    expect(() => review(db, SHI, exA, { decision: 'approve' }, NOW)).toThrow(/只有已提交待复核的实例可以复核/)
    // 直插第二份 approved 提交被库的唯一索引拒绝（uq_submission_approved）
    expect(() => sqlite.exec(`insert into execution_submission (execution_id, submission_no, content_snapshot_json, submitted_by, submitted_at, review_status)
      values (${exA}, 3, '{}', ${SHI.id}, '${NOW}', 'approved')`)).toThrow(/UNIQUE constraint failed/)
    expect(completionRate(db, { planYear: 2027 }, NOW)).toEqual({ numerator: 1, denominator: 4, rate: 0.25 }) // 通过不重复计数
  })
})

// ———————————————— 第二张单提交（临时项观察项入账）与提交历史 ————————————————

describe('工单 07：第二张单提交、完成率与提交历史读取', () => {
  it('exB 提交：临时项的观察项问题入账（沿用派生编号 002）；完成率 2/4', () => {
    fillStandardItems(exB, ZHANG)
    const tempKey = activeSorted(exB, 'temporary')[0]!.itemKey
    const [org] = db.select().from(organization).where(eq(organization.code, SITE)).limit(1).all()
    saveAssessment(db, ZHANG, exB, tempKey, {
      updatedRevision: itemRow(exB, tempKey).updatedRevision,
      checklistVersionId: reloadExecution(exB).checklistVersionId,
      conclusion: 'nonconforming', assessedOn: '2027-03-11',
      draftIssue: { fact: '临时核对发现应急演练记录缺失一份。', severity: 1, likelihood: 1, departmentId: org!.id, responsiblePersonId: ZHANG.id },
    }, NOW)
    expect(validateSubmission(db, exB).ready).toBe(true)
    const outcome = submit(db, ZHANG, exB, NOW)
    expect(outcome.submissionNo).toBe(1)
    expect(outcome.registeredIssues).toHaveLength(1)
    expect(outcome.registeredIssues[0]!.number).toBe(`${NUMBER_PREFIX}002`)
    const [registered] = draftOf(itemRow(exB, tempKey).id)
    expect(registered!.category).toBe('observation')
    expect(registered!.ledgerStatus).toBe('registered')
    expect(completionRate(db, { planYear: 2027 }, NOW)).toEqual({ numerator: 2, denominator: 4, rate: 0.5 })
  })

  it('提交历史与快照读取（EXEC-14）：历次清单倒序、无此提交 404、实例不存在 404', () => {
    const rows = listSubmissions(db, exA)
    expect(rows.map((r) => r.submissionNo)).toEqual([2, 1]) // 最新在前
    expect(rows[1]).toMatchObject({ reviewStatus: 'returned', submittedByName: '史国向' })
    const snapshot2 = getSubmissionSnapshot(db, exA, 2) as { items: { conclusion: string | null }[]; registeredIssues: unknown[] }
    expect(snapshot2.items[0]!.conclusion).toBe('documented_implemented') // D21：翻转后的结论定格在第 2 次快照里
    expect(snapshot2.registeredIssues).toHaveLength(0)
    expect(() => getSubmissionSnapshot(db, exA, 3)).toThrow(ExecutionNotFound)
    expect(() => listSubmissions(db, 999999)).toThrow(ExecutionNotFound)
  })

  it('全量口径与年度筛选（completionRate 的两处消费形态；退回不扣减、重提不重复的分母口径不变）', () => {
    expect(completionRate(db, {}, NOW)).toEqual({ numerator: 2, denominator: 4, rate: 0.5 })
    expect(completionRate(db, { planYear: 2026 }, NOW)).toEqual({ numerator: 0, denominator: 0, rate: null }) // 空分母显示「—」
  })

  it('详情读模型的提交历史行数与复核入口（工单 05 的查看位在工单 07 点亮）', () => {
    const detail = getExecutionDetail(db, exA, { refreshVersion: false }, SHI, NOW)
    expect(detail.submissionCount).toBe(2)
    expect(detail.viewer.canReview).toBe(false) // 已通过（不是 submitted 态）
    expect(detail.items.every((i) => i.draftIssue === null || i.draftIssue.registered)).toBe(true)
  })
})
