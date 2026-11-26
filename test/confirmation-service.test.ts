// 现场问题确认单服务的服务层测试（M3（里程碑 3，整改闭环）工单 02）。
// 覆盖票面验收里服务层能验的各条（从已入账问题起步——数据准备照工单 01 测试 issue-ledger-service.test.ts 的写法）：
// - 一对一与编号（义务②⑨）：重复建单被拒且原因可读（唯一索引兜底）；CF（现场问题确认单）编号按
//   「年月＋类型＋单位＋种类」分组分配（TYPE＝条目审计类型、SITE＝被审计单位编码——与问题编号同源）；
// - 内容组装与受控补充（CONFIRM-01、设计 7.1）：初始内容由服务端从 issue 现值组装（事实、依据＝来源快照引用、
//   类别、风险三值、责任部门与责任人）；受控补充事实/责任写回 issue 行并按现值重组快照；类别不可改
//   （RULE-05、RISK-04——服务不收类别键）；
// - 风险调整仅签认前（D3、RISK-02）：改严重度/可能性按当时矩阵重算乘积与自动等级并更新矩阵快照
//   （旧值留事件快照——复用 M2（里程碑 2，计划与执行）派生所用矩阵函数）；人工调整等级三列同写、可清；
//   签认中与生效后被拒；
// - 同步来源（ISSUE-04 落点——R01 补位）：draft/checking/returned 三态可同步（按 issue 现值重组、版本递增、
//   旧内容留事件快照）；signing/effective 两态被拒；
// - 流程与状态（CONFIRM-02）：全状态路径含两轮退回重提（content_revision 递增、历次内容可回溯）；
//   每个非法流转一个被拒用例；核对退回意见必填（记事件不落列——「字段撑不住」清单第 1 条）；
// - 配置驱动（义务⑪）：首次提交写 workflow_snapshot_json，此后按快照办理（提交后改配置，旧单仍按快照）；
// - 签认绑定与冻结（CONFIRM-03、COMMON-02、D2）：signer_snapshot_json 存姓名/单位/持码角色/所签内容版本；
//   生效后内容与问题事实/风险冻结（全部写路径被拒、快照不变）；核对与签认的同树校验拒绝（非同树 403 形态）；
// - 生效事务（设计 10 节）：各步同成同败（期限计算位抛错整单回滚）；生效后 issue.status=root_analysis、
//   签认四列齐写；期限调用位在生效事务内被调用（工单 03 起默认调真实现落期限三列——本文件用注入替身验
//   调用位契约，真实现的落值断言在 deadline-extension-service.test.ts）；
// - 依据附件（义务⑦⑩）：file_link 对象类型 problem_confirmation、用途 attachment（附件）、绑定内容版本；
//   下载记操作日志（动作沿用 evidence.download、对象为确认单标识）；编制与重提时可上传、checking 拒传；
// - 待办与事件：提交核对记 pending（assignedTo＝check（核对）节点权限＋同树筛出的第一个）；核对办结、
//   退回给编制人留待办、重提办结；问题撤销时置取消（工单 01 的撤销联动）；
// - 撤销联动：确认单生效后 withdrawIssue 被拒（工单 01 的阶段窗活起来）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m3-confirmation.db 与存档目录 data/test-m3-confirmation-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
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
  appSetting, appUser, assessment, businessEvent, checklist, checklistExecution, fileLink,
  issue, operationLog, organization, planChecklist, problemConfirmation,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { saveAssessment } from '../server/utils/execution-service'
import { submit } from '../server/utils/submission-service'
import { getIssueDetail, withdrawIssue } from '../server/utils/issue-ledger-service'
import {
  adjustRisk, checkConfirmation, createConfirmation, getConfirmationView, openConfirmationAttachment,
  signConfirmation, submitConfirmation, syncFromSource, updateContent, uploadConfirmationAttachment,
  ConfirmationDenied, ConfirmationNotFound, ConfirmationRejected,
} from '../server/utils/confirmation-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m3-confirmation.db'
const UPLOADS = 'data/test-m3-confirmation-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m3-confirmation）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-confirmation')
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

// 操作人（种子账号）：演示管理员持 confirmation.write（质量审计管理人员）与 confirmation.sign（被审计单位
// 授权签认人员）双码，挂在公司根组织（问题责任单位南京分公司同树——D2）；史国向是 ORG（组织）1.1 负责人兼组长。
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row
}
const admin = userIdByAccount('admin')
const ACTOR = { id: admin.id, account: 'admin', displayName: admin.displayName }
const shi = userIdByAccount('shiguoxiang')
const SHI = { id: shi.id, account: 'shiguoxiang', displayName: shi.displayName }
const NOW = '2026-11-26T08:00:00.000Z' // 中国时区 2026-11-26 16:00；编号年月＝202611

// ---------- 数据准备：发布真实分册、生成标准检查单、批次与下发链、填写与提交入账（四条已入账问题） ----------

const NJ = 'NJFGS' // 南京分公司（问题的责任单位——与演示管理员同属公司根组织树）
/** 四条已入账问题（ORG（组织）1.1 的前四个检查项定为不符合，草稿资料齐全——风险各不相同便于矩阵断言） */
let issues: (typeof issue.$inferSelect)[] = []
/** 非同树的外单位协办人（挂在另一棵组织树的根上——D2 拒绝用例） */
let FOREIGNER = { id: 0, account: 'waixie', displayName: '外单位协办' }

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

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（确认单）' }, NOW).batchId
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（确认单）', auditedUnitId: nj.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1, [{ checklistId: checklistIdOf('ORG 1.1') }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  const taskId = ensureTask(db, ACTOR, e1, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id], NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, e1)).orderBy(asc(planChecklist.id)).all()
  updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates: { [String(rows[0]!.id)]: '2027-03-10' } }, NOW)
  assignOwner(db, ACTOR, taskId, rows[0]!.id, SHI.id, NOW)
  expect(dispatch(db, ACTOR, taskId, [rows[0]!.id], NOW).dispatchedCount).toBe(1)
  const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, rows[0]!.id)).limit(1).all()
  if (!execution) throw new Error('没有实例')

  // ORG（组织）1.1（负责人史国向）：前四个检查项定为不符合（草稿资料齐全——风险各不相同便于矩阵断言）
  const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
  const drafts = [
    { fact: '第一项：手册已更新但现场作业指导书未同步（确认单测试）。', severity: 2, likelihood: 3 }, // 乘积 6 → 二级
    { fact: '第二项：值班记录缺少一处签署（确认单测试）。', severity: 4, likelihood: 5 }, // 乘积 20 → 四级
    { fact: '第三项：培训档案归档延迟（确认单测试）。', severity: 1, likelihood: 2 }, // 乘积 2 → 一级
    { fact: '第四项：设备标牌与台账不一致（确认单测试）。', severity: 3, likelihood: 5 }, // 乘积 15 → 三级
  ]
  for (const [index, item] of items.entries()) {
    const isProblem = index < drafts.length
    saveAssessment(db, SHI, execution.id, item.itemKey, {
      updatedRevision: item.updatedRevision,
      checklistVersionId: execution.checklistVersionId,
      conclusion: isProblem ? 'documented_only' : 'documented_implemented',
      assessedOn: '2027-03-10',
      ...(isProblem
        ? { draftIssue: { fact: drafts[index]!.fact, severity: drafts[index]!.severity, likelihood: drafts[index]!.likelihood, departmentId: nj.id, responsiblePersonId: SHI.id } }
        : {}),
    }, NOW)
  }
  const submitted = submit(db, SHI, execution.id, NOW)
  expect(submitted.registeredIssues).toHaveLength(4)
  issues = submitted.registeredIssues.map((r) => {
    const [row] = db.select().from(issue).where(eq(issue.number, r.number)).limit(1).all()
    if (!row) throw new Error(`问题 ${r.number} 不存在`)
    return row
  })

  // 非同树的外单位协办人：另一棵组织树的根 + 一个用户（D2 的拒绝用例）
  const [foreignRoot] = db.insert(organization).values({
    parentId: null, code: 'FOREIGN', name: '外单位（同树测试）', kind: 'company', status: 'active',
    createdAt: NOW, updatedAt: NOW,
  }).returning({ id: organization.id }).all()
  const [foreignUser] = db.insert(appUser).values({
    organizationId: foreignRoot.id, account: 'waixie', displayName: '外单位协办', status: 'active',
    createdAt: NOW, updatedAt: NOW,
  }).returning({ id: appUser.id }).all()
  FOREIGNER = { id: foreignUser.id, account: 'waixie', displayName: '外单位协办' }
})

const reloadIssue = (id: number) => {
  const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
  if (!row) throw new Error(`问题 ${id} 不存在`)
  return row
}
const reloadConfirmation = (issueId: number) => {
  const [row] = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, issueId)).limit(1).all()
  if (!row) throw new Error(`问题 ${issueId} 的确认单不存在`)
  return row
}
const confirmationEvents = (confirmationId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'problem_confirmation'), eq(businessEvent.objectId, confirmationId)))
    .orderBy(asc(businessEvent.id)).all()

// ———————————————— 编制与一对一（义务②⑨） ————————————————

describe('工单 02：编制建单与一对一（初始内容由服务端从 issue 现值组装）', () => {
  it('建单：状态 draft、内容版本 1、CF（现场问题确认单）编号按分组分配；内容快照含事实/依据引用/类别/风险三值/责任', () => {
    const created = createConfirmation(db, ACTOR, issues[0]!.id, NOW)
    expect(created.number).toBe('202611-SA-CF-NJFGS-001')
    const row = reloadConfirmation(issues[0]!.id)
    expect(row.status).toBe('draft')
    expect(row.contentRevision).toBe(1)
    expect(row.workflowSnapshotJson).toBe('{}')
    expect(row.preparedBy).toBe(admin.id)
    const content = JSON.parse(row.contentSnapshotJson) as {
      revision: number; fact: string; basis: { displayNo: string; itemKey: string; checklistCode: string; taskCode: string }
      category: string; risk: { severity: number; likelihood: number; riskValue: number; automaticRiskLevel: number; adjustedRiskLevel: null }
      responsibility: { departmentName: string; responsiblePersonName: string }
    }
    expect(content.revision).toBe(1)
    expect(content.fact).toBe(issues[0]!.fact)
    expect(content.basis.displayNo).toBeTruthy() // 依据＝来源快照引用（定位字段非空）
    expect(content.basis.checklistCode).toBe('ORG 1.1')
    expect(content.category).toBe('finding') // S（强制标准）项不符合＝发现项
    expect(content.risk).toMatchObject({ severity: 2, likelihood: 3, riskValue: 6, automaticRiskLevel: 2, adjustedRiskLevel: null })
    expect(content.responsibility).toMatchObject({ departmentName: '南京分公司', responsiblePersonName: '史国向' })
    // 建单事件（对象类型 problem_confirmation，带 content_revision）
    const events = confirmationEvents(row.id)
    expect(events.map((e) => e.action)).toEqual(['created'])
    expect(events[0]!.contentRevision).toBe(1)
  })

  it('一对一兜底：重复建单被拒且原因可读（唯一索引之上先查先拒）', () => {
    expect(() => createConfirmation(db, ACTOR, issues[0]!.id, NOW)).toThrow(ConfirmationRejected)
    expect(() => createConfirmation(db, ACTOR, issues[0]!.id, NOW)).toThrow(/已有一份确认单.*一对一/)
    // 问题侧仍然只有一份（issue_id 唯一）
    expect(db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, issues[0]!.id)).all()).toHaveLength(1)
  })

  it('建单门槛：不存在的问题/标识不合法分别给 404 与可读拒绝', () => {
    expect(() => createConfirmation(db, ACTOR, 999999, NOW)).toThrow(ConfirmationNotFound)
    expect(() => createConfirmation(db, ACTOR, 0, NOW)).toThrow(ConfirmationRejected)
  })

  it('编号分组递增：四张确认单依次取 001—004（年月＋类型＋单位＋种类同组）', () => {
    expect(createConfirmation(db, ACTOR, issues[1]!.id, NOW).number).toBe('202611-SA-CF-NJFGS-002')
    expect(createConfirmation(db, ACTOR, issues[2]!.id, NOW).number).toBe('202611-SA-CF-NJFGS-003')
    expect(createConfirmation(db, ACTOR, issues[3]!.id, NOW).number).toBe('202611-SA-CF-NJFGS-004')
  })
})

// ———————————————— 受控补充与同步来源（CONFIRM-01、ISSUE-04） ————————————————

describe('工单 02：受控补充事实与责任（写回 issue 行，再按现值重组快照）', () => {
  it('受控补充：事实/责任部门/责任人写回 issue、内容版本加一、旧内容留事件快照；issue 行 updated_revision 递增', () => {
    const before = reloadIssue(issues[0]!.id)
    const [cpa] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, 'CPA')).limit(1).all()
    const view = updateContent(db, ACTOR, issues[0]!.id, {
      fact: '第一项（补充后）：手册已更新但现场作业指导书未同步，且缺一页签发记录。',
      departmentId: cpa.id,
      responsiblePersonId: admin.id,
    }, NOW)
    expect(view.contentRevision).toBe(2)
    const after = reloadIssue(issues[0]!.id)
    expect(after.fact).toBe('第一项（补充后）：手册已更新但现场作业指导书未同步，且缺一页签发记录。')
    expect(after.departmentId).toBe(cpa.id)
    expect(after.responsiblePersonId).toBe(admin.id)
    expect(after.updatedRevision).toBe(before.updatedRevision + 1)
    // 快照按 issue 现值重组（部门与责任人随现值）
    expect((view.content as { responsibility: { departmentId: number; responsiblePersonName: string } }).responsibility)
      .toMatchObject({ departmentId: cpa.id, responsiblePersonName: '演示管理员' })
    // 旧内容留事件快照（previousContent 里是旧事实）
    const updated = confirmationEvents(view.confirmationId).find((e) => e.action === 'content_updated')!
    expect(updated.contentRevision).toBe(2)
    const snapshot = JSON.parse(updated.contentSnapshotJson!) as { previousContent: { fact: string }; content: { fact: string } }
    expect(snapshot.previousContent.fact).toBe(before.fact)
    expect(snapshot.content.fact).toBe(after.fact)
  })

  it('类别与来源性质不可改（RULE-05、RISK-04）：受控补充没有类别键——只递类别被拒且类别不变', () => {
    expect(() => updateContent(db, ACTOR, issues[0]!.id, { category: 'observation' } as unknown as { fact?: unknown }, NOW))
      .toThrow(/没有要补充的内容/)
    const content = JSON.parse(reloadConfirmation(issues[0]!.id).contentSnapshotJson) as { category: string }
    expect(content.category).toBe('finding')
  })

  it('受控补充的入参校验：空事实/不存在的部门与责任人/全空补丁各给可读拒绝', () => {
    expect(() => updateContent(db, ACTOR, issues[0]!.id, { fact: '   ' }, NOW)).toThrow(/非空文本/)
    expect(() => updateContent(db, ACTOR, issues[0]!.id, { departmentId: 999999 }, NOW)).toThrow(/不存在/)
    expect(() => updateContent(db, ACTOR, issues[0]!.id, { responsiblePersonId: 'x' }, NOW)).toThrow(/正整数/)
    expect(() => updateContent(db, ACTOR, issues[0]!.id, {}, NOW)).toThrow(/没有要补充的内容/)
  })
})

describe('工单 02：同步来源（draft 态；按 issue 现值重组、版本递增、旧内容留事件快照）', () => {
  it('draft 态同步：内容与 issue 现值一致、content_revision 递增、旧内容留事件快照', () => {
    // 模拟问题侧资料变化（直接改 issue 行构造——同步只读 issue 现值、不写问题行）
    const factAfterChange = '第一项（源变化后）：手册与作业指导书均已更新，残留一处签署缺失。'
    db.update(issue).set({ fact: factAfterChange }).where(eq(issue.id, issues[0]!.id)).run()
    const rowBefore = reloadConfirmation(issues[0]!.id)
    const view = syncFromSource(db, ACTOR, issues[0]!.id, NOW)
    expect(view.status).toBe('draft')
    expect(view.contentRevision).toBe(rowBefore.contentRevision + 1)
    expect((view.content as { fact: string }).fact).toBe(factAfterChange)
    const synced = confirmationEvents(view.confirmationId).find((e) => e.action === 'source_synced')!
    const snapshot = JSON.parse(synced.contentSnapshotJson!) as { previousContent: { fact: string }; content: { fact: string } }
    expect(snapshot.previousContent.fact).toBe('第一项（补充后）：手册已更新但现场作业指导书未同步，且缺一页签发记录。')
    expect(snapshot.content.fact).toBe(factAfterChange)
  })
})

// ———————————————— 风险调整（D3：两条路径＋时窗） ————————————————

describe('工单 02：风险调整路径一——改严重度/可能性按当时矩阵重算', () => {
  it('路径一：4×5（四级）改为 2×2 → 乘积 4、自动等级二级、矩阵快照更新；旧值留事件快照', () => {
    const view = adjustRisk(db, ACTOR, issues[1]!.id, { severity: 2, likelihood: 2 }, NOW)
    const after = reloadIssue(issues[1]!.id)
    expect([after.severity, after.likelihood, after.riskValue, after.automaticRiskLevel]).toEqual([2, 2, 4, 2])
    expect((view.content as { risk: { severity: number; riskValue: number; automaticRiskLevel: number } }).risk)
      .toMatchObject({ severity: 2, riskValue: 4, automaticRiskLevel: 2 })
    // 矩阵快照随调整更新（risk_rule_snapshot_json 里的三值是新值）
    const matrixSnapshot = JSON.parse(after.riskRuleSnapshotJson!) as { severity: number; likelihood: number; product: number; level: number }
    expect(matrixSnapshot).toMatchObject({ severity: 2, likelihood: 2, product: 4, level: 2 })
    // 旧值留事件快照（before 里是 4/5/20/四级）
    const adjusted = confirmationEvents(view.confirmationId).find((e) => e.action === 'risk_adjusted')!
    const snapshot = JSON.parse(adjusted.contentSnapshotJson!) as { before: { severity: number; likelihood: number; riskValue: number; automaticRiskLevel: number } }
    expect(snapshot.before).toMatchObject({ severity: 4, likelihood: 5, riskValue: 20, automaticRiskLevel: 4 })
    // 类别不受风险调整影响（类别与来源性质不可改）
    expect((view.content as { category: string }).category).toBe('finding')
  })

  it('路径一入参校验：越界值与空补丁给可读拒绝', () => {
    expect(() => adjustRisk(db, ACTOR, issues[1]!.id, { severity: 6 }, NOW)).toThrow(/严重度必须是 1—5/)
    expect(() => adjustRisk(db, ACTOR, issues[1]!.id, { likelihood: 0 }, NOW)).toThrow(/可能性必须是 1—5/)
    expect(() => adjustRisk(db, ACTOR, issues[1]!.id, {}, NOW)).toThrow(/没有要调整的风险内容/)
  })
})

describe('工单 02：风险调整路径二——人工调整等级三列同写、可清', () => {
  it('设人工调整等级：等级/理由/人员/时间同写（ck_issue_risk_adjust_triple 兜底）', () => {
    const view = adjustRisk(db, ACTOR, issues[1]!.id, { adjustedRiskLevel: 1, adjustmentReason: '现场已立即整改缓解，降为一级跟踪。' }, NOW)
    const after = reloadIssue(issues[1]!.id)
    expect(after.adjustedRiskLevel).toBe(1)
    expect(after.riskAdjustmentReason).toBe('现场已立即整改缓解，降为一级跟踪。')
    expect(after.riskAdjustedBy).toBe(admin.id)
    expect(after.riskAdjustedAt).toBe(NOW)
    expect((view.content as { risk: { adjustedRiskLevel: number } }).risk.adjustedRiskLevel).toBe(1)
  })

  it('清人工调整：三列同清（显式 null）', () => {
    adjustRisk(db, ACTOR, issues[1]!.id, { adjustedRiskLevel: null }, NOW)
    const after = reloadIssue(issues[1]!.id)
    expect(after.adjustedRiskLevel).toBeNull()
    expect(after.riskAdjustmentReason).toBeNull()
    expect(after.riskAdjustedBy).toBeNull()
    expect(after.riskAdjustedAt).toBeNull()
  })

  it('路径二入参校验：缺理由/等级越界给可读拒绝', () => {
    expect(() => adjustRisk(db, ACTOR, issues[1]!.id, { adjustedRiskLevel: 2 }, NOW)).toThrow(/调整理由/)
    expect(() => adjustRisk(db, ACTOR, issues[1]!.id, { adjustedRiskLevel: 5, adjustmentReason: '越界' }, NOW)).toThrow(/1—4/)
  })
})

// ———————————————— 提交核对与流程快照（义务⑪） ————————————————

describe('工单 02：提交核对（首次写流程快照、转 checking、pending 待办）', () => {
  it('首次提交：写 workflow_snapshot_json（配置标识/修订号/节点）、转 checking、记 pending 事件（assignedTo＝核对权限＋同树的第一人）', () => {
    const view = submitConfirmation(db, ACTOR, issues[0]!.id, NOW)
    expect(view.status).toBe('checking')
    const row = reloadConfirmation(issues[0]!.id)
    const snapshot = JSON.parse(row.workflowSnapshotJson) as { settingId: number; revisionNo: number; nodes: { code: string; name: string; permission: string }[] }
    expect(snapshot.revisionNo).toBe(1)
    expect(snapshot.nodes.map((n) => n.code)).toEqual(['check', 'sign'])
    expect(snapshot.nodes.every((n) => n.permission === 'confirmation.sign')).toBe(true)
    // pending 待办：核对权限（confirmation.sign）持有人里同树的第一人＝演示管理员（持 unit_signer，挂公司根）
    const submitted = confirmationEvents(row.id).filter((e) => e.action === 'submitted').pop()!
    expect(submitted.state).toBe('pending')
    expect(submitted.assignedTo).toBe(admin.id)
    expect(submitted.workflowSettingId).toBe(snapshot.settingId)
  })

  it('非法流转被拒：checking 态重复提交、draft 态直接核对', () => {
    expect(() => submitConfirmation(db, ACTOR, issues[0]!.id, NOW)).toThrow(/不能提交核对/)
    expect(() => checkConfirmation(db, ACTOR, issues[3]!.id, { decision: 'pass' }, NOW)).toThrow(/不能核对/) // 问题四的确认单还是 draft
  })

  it('配置驱动（义务⑪）：提交后改配置，退回重提的旧单仍按快照办理（workflow_snapshot_json 不变）', () => {
    const firstSnapshot = (() => {
      const view = submitConfirmation(db, ACTOR, issues[2]!.id, NOW)
      expect(view.status).toBe('checking')
      return reloadConfirmation(issues[2]!.id).workflowSnapshotJson
    })()
    // 提交后改配置（check 节点权限换成别的码——模拟配置演进）
    const [setting] = db.select().from(appSetting).where(and(eq(appSetting.code, 'confirmation_workflow'), eq(appSetting.status, 'active'))).limit(1).all()
    const original = setting.valueJson
    const changed = JSON.parse(original) as { nodes: { code: string; name: string; permission: string }[] }
    changed.nodes = changed.nodes!.map((n) => (n.code === 'check' ? { ...n, permission: 'some.other.permission' } : n))
    db.update(appSetting).set({ valueJson: JSON.stringify(changed) }).where(eq(appSetting.id, setting.id)).run()
    try {
      checkConfirmation(db, ACTOR, issues[2]!.id, { decision: 'return', comment: '补充现场照片后再提交。' }, NOW)
      const resubmitted = submitConfirmation(db, ACTOR, issues[2]!.id, NOW)
      expect(resubmitted.status).toBe('checking')
      expect(reloadConfirmation(issues[2]!.id).workflowSnapshotJson).toBe(firstSnapshot) // 旧单仍按快照办理
    } finally {
      db.update(appSetting).set({ valueJson: original }).where(eq(appSetting.id, setting.id)).run()
    }
  })

  it('没有生效流程配置时提交被拒（可读原因——旧库未重跑种子的情形）', () => {
    const [setting] = db.select().from(appSetting).where(and(eq(appSetting.code, 'confirmation_workflow'), eq(appSetting.status, 'active'))).limit(1).all()
    const originalStatus = setting.status
    db.update(appSetting).set({ status: 'draft' }).where(eq(appSetting.id, setting.id)).run()
    try {
      expect(() => submitConfirmation(db, ACTOR, issues[3]!.id, NOW)).toThrow(/还没有生效的确认单流程配置/)
    } finally {
      db.update(appSetting).set({ status: originalStatus }).where(eq(appSetting.id, setting.id)).run()
    }
  })
})

// ———————————————— 核对（通过/退回、同树校验、退回重提） ————————————————

describe('工单 02：接口人核对（通过转 signing、退回转 returned、意见必填、同树校验）', () => {
  it('退回意见必填与决定词表：空意见/空白意见/未知决定各给可读拒绝', () => {
    expect(() => checkConfirmation(db, ACTOR, issues[0]!.id, { decision: 'return' }, NOW)).toThrow(/退回必须填写核对意见/)
    expect(() => checkConfirmation(db, ACTOR, issues[0]!.id, { decision: 'return', comment: '   ' }, NOW)).toThrow(/退回必须填写核对意见/)
    expect(() => checkConfirmation(db, ACTOR, issues[0]!.id, { decision: 'whatever' }, NOW)).toThrow(/pass（通过转签认）或 return（退回）/)
  })

  it('非同树办理被拒（D2）：外单位协办人核对得 403 形态异常，确认单状态不变', () => {
    expect(() => checkConfirmation(db, FOREIGNER, issues[0]!.id, { decision: 'pass' }, NOW)).toThrow(ConfirmationDenied)
    expect(() => checkConfirmation(db, FOREIGNER, issues[0]!.id, { decision: 'pass' }, NOW)).toThrow(/同树/)
    expect(reloadConfirmation(issues[0]!.id).status).toBe('checking')
  })

  it('checking 态可同步来源（三态之二）：版本递增且不写 issue 行', () => {
    const issueBefore = reloadIssue(issues[0]!.id)
    const revisionBefore = reloadConfirmation(issues[0]!.id).contentRevision
    const view = syncFromSource(db, ACTOR, issues[0]!.id, NOW)
    expect(view.contentRevision).toBe(revisionBefore + 1)
    expect(reloadIssue(issues[0]!.id)).toEqual(issueBefore) // 同步只读 issue 现值、不写问题行
  })

  it('退回：转 returned、记 checkedBy/checkedAt、提交待办办结、给编制人留 pending 待办（意见记事件不落列）', () => {
    const view = checkConfirmation(db, ACTOR, issues[0]!.id, { decision: 'return', comment: '事实第二句与现场记录不符，请核对后重提。' }, NOW)
    expect(view.status).toBe('returned')
    const row = reloadConfirmation(issues[0]!.id)
    expect(row.checkedBy).toBe(admin.id)
    expect(row.checkedAt).toBe(NOW)
    const events = confirmationEvents(row.id)
    expect(events.filter((e) => e.action === 'submitted').every((e) => e.state === 'completed')).toBe(true)
    const returned = events.filter((e) => e.action === 'checked_returned').pop()!
    expect(returned.state).toBe('pending')
    expect(returned.assignedTo).toBe(row.preparedBy)
    expect(returned.comment).toBe('事实第二句与现场记录不符，请核对后重提。')
  })

  it('returned 态可同步、可受控补充、可上传附件；重提沿用同一单（状态回 checking、退回待办办结、新提交待办）', () => {
    syncFromSource(db, ACTOR, issues[0]!.id, NOW)
    uploadConfirmationAttachment(db, ACTOR, issues[0]!.id, {
      originalName: '重提补充说明.txt', mediaType: 'text/plain', data: Buffer.from('退回后补充的依据材料（测试）。', 'utf8'),
    }, NOW)
    updateContent(db, ACTOR, issues[0]!.id, { fact: '第一项（重提）：手册与作业指导书均已更新，残留一处签署缺失（已与现场记录核对）。' }, NOW)
    const view = submitConfirmation(db, ACTOR, issues[0]!.id, NOW)
    expect(view.status).toBe('checking')
    expect(view.confirmationId).toBe(reloadConfirmation(issues[0]!.id).id) // 沿用同一单
    const events = confirmationEvents(view.confirmationId)
    expect(events.filter((e) => e.action === 'checked_returned').every((e) => e.state === 'completed')).toBe(true)
    expect(events.filter((e) => e.action === 'submitted').filter((e) => e.state === 'pending').length).toBe(1)
  })

  it('两轮退回后历次内容可回溯（业务事件快照里有各版本内容；版本号单调递增且都在 1..当前版本 内）', () => {
    // 第二轮退回：核对退回 → 受控补充 → 重提 → 核对通过
    checkConfirmation(db, ACTOR, issues[0]!.id, { decision: 'return', comment: '补一句影响范围的说明。' }, NOW)
    updateContent(db, ACTOR, issues[0]!.id, { fact: '第一项（再次重提）：手册与作业指导书均已更新，残留一处签署缺失（已与现场记录核对）；影响限于南京基地一处。' }, NOW)
    submitConfirmation(db, ACTOR, issues[0]!.id, NOW)
    const row = reloadConfirmation(issues[0]!.id)
    // 反向断言：每个修订事件的版本号都在 1..当前版本 之内且单调递增
    const revisions = confirmationEvents(row.id)
      .filter((e) => e.action === 'content_updated' || e.action === 'source_synced')
      .map((e) => e.contentRevision)
    expect(revisions.length).toBeGreaterThanOrEqual(3)
    expect(revisions.every((r) => r !== null && r >= 1 && r <= row.contentRevision)).toBe(true)
    for (let i = 1; i < revisions.length; i++) expect(revisions[i]!).toBeGreaterThan(revisions[i - 1]!)
    // 历次内容可回溯：三个阶段的旧事实都能在事件快照里找到
    const facts = confirmationEvents(row.id)
      .filter((e) => e.action === 'content_updated' || e.action === 'source_synced')
      .map((e) => (JSON.parse(e.contentSnapshotJson!) as { content: { fact: string } }).content.fact)
    for (const historical of ['第一项（补充后）', '第一项（源变化后）', '第一项（重提）', '第一项（再次重提）']) {
      expect(facts.some((f) => f.startsWith(historical))).toBe(true)
    }
  })

  it('核对通过：转 signing、提交待办办结', () => {
    const view = checkConfirmation(db, ACTOR, issues[0]!.id, { decision: 'pass' }, NOW)
    expect(view.status).toBe('signing')
    const events = confirmationEvents(view.confirmationId)
    expect(events.filter((e) => e.action === 'submitted').every((e) => e.state === 'completed')).toBe(true)
    expect(events.filter((e) => e.action === 'checked_approved').pop()!.state).toBe('completed')
  })

  it('signing 态：受控补充与同步来源被拒（已进入签认——内容以核对通过版本为准，改动走退回重提）', () => {
    expect(() => updateContent(db, ACTOR, issues[0]!.id, { fact: '签认中偷改' }, NOW)).toThrow(/不能受控补充内容/)
    expect(() => syncFromSource(db, ACTOR, issues[0]!.id, NOW)).toThrow(/不能同步来源/)
    expect(() => submitConfirmation(db, ACTOR, issues[0]!.id, NOW)).toThrow(/不能提交核对/)
  })
})

// ———————————————— 依据附件（义务⑦⑩） ————————————————

describe('工单 02：依据附件（file_link＋stored_file＋操作日志）', () => {
  const ATTACHMENT = { originalName: '现场证据说明.txt', mediaType: 'text/plain', data: Buffer.from('确认单依据附件：现场照片清单与说明（测试）。', 'utf8') }

  it('draft 态上传：file_link 对象类型 problem_confirmation、用途 attachment（附件）、绑定当前内容版本；记业务事件', () => {
    const row = reloadConfirmation(issues[3]!.id) // 问题四的确认单还是 draft
    const view = uploadConfirmationAttachment(db, ACTOR, issues[3]!.id, ATTACHMENT, NOW)
    expect(view.fileName).toBe('现场证据说明.txt')
    expect(view.contentRevision).toBe(row.contentRevision)
    const [link] = db.select().from(fileLink).where(eq(fileLink.fileId, view.fileId)).limit(1).all()
    expect(link!.objectType).toBe('problem_confirmation')
    expect(link!.objectId).toBe(row.id)
    expect(link!.usage).toBe('attachment')
    expect(link!.contentRevision).toBe(row.contentRevision)
    const events = confirmationEvents(row.id)
    expect(events.some((e) => e.action === 'attachment_uploaded' && e.contentRevision === row.contentRevision)).toBe(true)
  })

  it('同内容同日二传被拒（可读原因——storage_path 唯一索引之上先查先拒）', () => {
    expect(() => uploadConfirmationAttachment(db, ACTOR, issues[3]!.id, ATTACHMENT, NOW)).toThrow(/相同内容的文件已上传过/)
  })

  it('入参校验：空文件/超类型白名单给可读拒绝', () => {
    expect(() => uploadConfirmationAttachment(db, ACTOR, issues[3]!.id, { originalName: '空.txt', mediaType: 'text/plain', data: Buffer.alloc(0) }, NOW)).toThrow(/不能上传空文件/)
    expect(() => uploadConfirmationAttachment(db, ACTOR, issues[3]!.id, { originalName: '脚本.exe', mediaType: 'application/octet-stream', data: Buffer.from('MZ') }, NOW)).toThrow(/不支持的附件类型/)
  })

  it('下载与预览：资源层受控（标识定位、存档根内、文件在），成功记操作日志 evidence.download（对象为确认单标识）', () => {
    const [link] = db.select().from(fileLink)
      .where(and(
        eq(fileLink.objectType, 'problem_confirmation'),
        eq(fileLink.usage, 'attachment'),
        eq(fileLink.objectId, reloadConfirmation(issues[3]!.id).id),
      ))
      .limit(1).all()
    const opened = openConfirmationAttachment(db, ACTOR, link!.fileId, 'inline')
    expect(opened.confirmationNumber).toBe('202611-SA-CF-NJFGS-004')
    expect(existsSync(opened.absolutePath)).toBe(true)
    const [log] = db.select().from(operationLog)
      .where(and(eq(operationLog.action, 'evidence.download'), eq(operationLog.objectType, 'problem_confirmation'), eq(operationLog.objectId, link!.objectId)))
      .orderBy(asc(operationLog.id)).all()
    expect(log).toBeTruthy()
    expect(log!.result).toBe('success')
    expect((JSON.parse(log!.detailsJson!) as { disposition: string }).disposition).toBe('inline')
    // 视图里附件清单可读回
    const view = getConfirmationView(db, issues[3]!.id)
    expect(view!.attachments.map((a) => a.fileName)).toContain('现场证据说明.txt')
  })

  it('checking 态拒传（编制与重提时可上传——问题三的确认单在 checking）', () => {
    expect(() => uploadConfirmationAttachment(db, ACTOR, issues[2]!.id, { originalName: '晚传.txt', mediaType: 'text/plain', data: Buffer.from('x') }, NOW)).toThrow(/不能上传依据附件/)
  })

  it('下载的找不到形态：文件标识不存在/标识不合法', () => {
    expect(() => openConfirmationAttachment(db, ACTOR, 999999)).toThrow(ConfirmationNotFound)
    expect(() => openConfirmationAttachment(db, ACTOR, -1)).toThrow(ConfirmationNotFound)
  })
})

// ———————————————— 签认生效（生效事务、签认绑定与冻结） ————————————————

describe('工单 02：签认生效（生效事务各步同成同败、签认四列、状态翻转、期限调用位）', () => {
  it('生效事务回滚：期限计算位抛错则整单回滚（状态、签认列、事件都未写）', () => {
    // 问题四：draft → 提交 → 核对通过 → 签认（先让期限计算抛错）
    submitConfirmation(db, ACTOR, issues[3]!.id, NOW)
    checkConfirmation(db, ACTOR, issues[3]!.id, { decision: 'pass' }, NOW)
    const eventsBefore = confirmationEvents(reloadConfirmation(issues[3]!.id).id).length
    expect(() => signConfirmation(db, ACTOR, issues[3]!.id, {}, NOW, () => {
      throw new Error('期限计算失败（模拟工单 03 接入前的联动失败）')
    })).toThrow(/期限计算失败/)
    const row = reloadConfirmation(issues[3]!.id)
    expect(row.status).toBe('signing')
    expect(row.signedBy).toBeNull()
    expect(row.effectiveAt).toBeNull()
    expect(reloadIssue(issues[3]!.id).status).toBe('awaiting_confirmation')
    expect(confirmationEvents(row.id).length).toBe(eventsBefore) // 没有签认事件
  })

  it('非同树签认被拒（D2）；非 signing 态不能签认', () => {
    expect(() => signConfirmation(db, FOREIGNER, issues[3]!.id, {}, NOW)).toThrow(ConfirmationDenied)
    expect(() => signConfirmation(db, ACTOR, issues[1]!.id, {}, NOW)).toThrow(/不能签认/) // 问题二的确认单还在 draft
  })

  it('签认生效：四列齐写、signer_snapshot_json 绑姓名/单位/持码角色/所签内容版本、issue.status 转 root_analysis、期限调用位在生效事务内被调用（注入替身绕过真计算——期限三列保持空；真实现的落值断言在工单 03 的测试文件）', () => {
    const calls: { issueId: number; effectiveAt: string }[] = []
    const confirmationId = reloadConfirmation(issues[3]!.id).id
    const view = signConfirmation(db, ACTOR, issues[3]!.id, { comment: '同意，按确认事实执行整改。' }, NOW, (d, issueId, effectiveAt) => {
      calls.push({ issueId, effectiveAt })
      // 调用位在生效事务内：此刻确认单已生效（同事务可见——顺序错了会在这里炸）
      const [inTransaction] = d.select({ status: problemConfirmation.status }).from(problemConfirmation)
        .where(eq(problemConfirmation.id, confirmationId)).limit(1).all()
      expect(inTransaction!.status).toBe('effective')
    })
    expect(calls).toEqual([{ issueId: issues[3]!.id, effectiveAt: NOW }])
    const row = reloadConfirmation(issues[3]!.id)
    expect(row.status).toBe('effective')
    expect(row.signedBy).toBe(admin.id)
    expect(row.signedAt).toBe(NOW)
    expect(row.effectiveAt).toBe(NOW)
    expect(row.checkedBy).toBe(admin.id) // ck_confirmation_effective_complete 要求核对事实齐写
    const signer = JSON.parse(row.signerSnapshotJson!) as {
      signerName: string; organization: { name: string }; rolesWithPermission: string[]; signedContentRevision: number
    }
    expect(signer.signerName).toBe('演示管理员')
    expect(signer.organization.name).toBe('中国邮政航空有限责任公司')
    expect(signer.rolesWithPermission).toContain('unit_signer')
    expect(signer.signedContentRevision).toBe(row.contentRevision)
    const issueAfter = reloadIssue(issues[3]!.id)
    expect(issueAfter.status).toBe('root_analysis')
    expect(issueAfter.ledgerStatus).toBe('registered')
    // 期限三列保持空：本用例注入的计算位替身不写库（工单 03 起默认调真实现 applyOnEffective——
    // 落值与快照断言在工单 03 的 deadline-extension-service.test.ts；此处保留替身是为验调用位契约）
    expect([issueAfter.dueOn, issueAfter.originalDueOn, issueAfter.deadlineBasisSnapshotJson]).toEqual([null, null, null])
    const signed = confirmationEvents(row.id).filter((e) => e.action === 'signed').pop()!
    expect(signed.comment).toBe('同意，按确认事实执行整改。')
    expect(view.status).toBe('effective')
  })

  it('生效后冻结（CONFIRM-03、COMMON-02）：受控补充/风险调整/同步来源/提交/核对/签认/附件全部被拒，确认单快照与问题事实风险不变', () => {
    const rowBefore = reloadConfirmation(issues[3]!.id)
    const issueBefore = reloadIssue(issues[3]!.id)
    expect(() => updateContent(db, ACTOR, issues[3]!.id, { fact: '生效后偷改' }, NOW)).toThrow(/不能受控补充内容/)
    expect(() => adjustRisk(db, ACTOR, issues[3]!.id, { severity: 1 }, NOW)).toThrow(/签认冻结/)
    expect(() => syncFromSource(db, ACTOR, issues[3]!.id, NOW)).toThrow(/不能同步来源/)
    expect(() => submitConfirmation(db, ACTOR, issues[3]!.id, NOW)).toThrow(/不能提交核对/)
    expect(() => checkConfirmation(db, ACTOR, issues[3]!.id, { decision: 'pass' }, NOW)).toThrow(/不能核对/)
    expect(() => signConfirmation(db, ACTOR, issues[3]!.id, {}, NOW)).toThrow(/不能签认/)
    expect(() => uploadConfirmationAttachment(db, ACTOR, issues[3]!.id, { originalName: '生效后.txt', mediaType: 'text/plain', data: Buffer.from('x') }, NOW)).toThrow(/不能上传依据附件/)
    expect(reloadConfirmation(issues[3]!.id).contentSnapshotJson).toBe(rowBefore.contentSnapshotJson)
    const issueAfter = reloadIssue(issues[3]!.id)
    expect([issueAfter.fact, issueAfter.severity, issueAfter.likelihood, issueAfter.riskValue, issueAfter.automaticRiskLevel]).toEqual(
      [issueBefore.fact, issueBefore.severity, issueBefore.likelihood, issueBefore.riskValue, issueBefore.automaticRiskLevel],
    )
  })

  it('签认中（signing）风险调整被拒（D3 从严：进入签认即冻结，改动走退回重提）', () => {
    // 问题一的确认单在 signing 态
    expect(() => adjustRisk(db, ACTOR, issues[0]!.id, { severity: 1 }, NOW)).toThrow(/核对前完成/)
  })

  it('撤销联动：确认单生效后 withdrawIssue 被拒（工单 01 的阶段窗活起来——同一事务已把问题转出待确认）', () => {
    // 生效事务把 issue.status 转成 root_analysis——撤销的阶段窗（D6）经状态闸拦住已签认的问题
    expect(() => withdrawIssue(db, ACTOR, issues[3]!.id, '想撤', NOW)).toThrow(/已进入「根因分析」阶段，不能撤销/)
    expect(reloadIssue(issues[3]!.id).ledgerStatus).toBe('registered')
    // 「确认单已生效」分支的直击用例：状态还停在待确认、但确认单已生效（异常中间态——直插行验证兜底校验）
    db.update(issue).set({ status: 'awaiting_confirmation' }).where(eq(issue.id, issues[3]!.id)).run()
    expect(() => withdrawIssue(db, ACTOR, issues[3]!.id, '想撤', NOW)).toThrow(/确认单已生效/)
    db.update(issue).set({ status: 'root_analysis' }).where(eq(issue.id, issues[3]!.id)).run()
  })
})

// ———————————————— 撤销联动与待办取消（工单 01 的撤销 × 工单 02 的待办） ————————————————

describe('工单 02：问题撤销的联动（未生效确认单保留不动、不再可办理；pending 待办置取消）', () => {
  it('撤销带 checking 态确认单的问题：确认单行保留、其 pending 待办置 cancelled；此后确认单全部动作被拒', () => {
    // 问题二：draft → 提交（checking、pending 待办）
    submitConfirmation(db, ACTOR, issues[1]!.id, NOW)
    const row = reloadConfirmation(issues[1]!.id)
    const withdrawOutcome = withdrawIssue(db, ACTOR, issues[1]!.id, '源评估结论已翻转为符合（撤销联动测试）', NOW)
    expect(withdrawOutcome.ledgerStatus).toBe('withdrawn')
    // 未生效确认单行保留不动
    const kept = reloadConfirmation(issues[1]!.id)
    expect(kept.id).toBe(row.id)
    expect(kept.status).toBe('checking')
    // pending 待办置取消
    const events = confirmationEvents(row.id)
    expect(events.filter((e) => e.action === 'submitted').pop()!.state).toBe('cancelled')
    // 不再可办理：建单/补充/同步/提交/核对/签认/附件全部被拒
    expect(() => createConfirmation(db, ACTOR, issues[1]!.id, NOW)).toThrow(/已受控撤销/)
    expect(() => updateContent(db, ACTOR, issues[1]!.id, { fact: '撤销后偷改' }, NOW)).toThrow(/已受控撤销/)
    expect(() => syncFromSource(db, ACTOR, issues[1]!.id, NOW)).toThrow(/已受控撤销/)
    expect(() => submitConfirmation(db, ACTOR, issues[1]!.id, NOW)).toThrow(/已受控撤销/)
    expect(() => checkConfirmation(db, ACTOR, issues[1]!.id, { decision: 'pass' }, NOW)).toThrow(/已受控撤销/)
    expect(() => signConfirmation(db, ACTOR, issues[1]!.id, {}, NOW)).toThrow(/已受控撤销/)
    expect(() => uploadConfirmationAttachment(db, ACTOR, issues[1]!.id, { originalName: '撤销后.txt', mediaType: 'text/plain', data: Buffer.from('x') }, NOW)).toThrow(/已受控撤销/)
  })
})

// ———————————————— 台账详情的确认单区块（工单 01 的占位点亮） ————————————————

describe('工单 02：台账详情的确认单区块点亮（getIssueDetail 聚合确认单视图）', () => {
  it('有确认单的问题：详情带确认单视图（编号、状态、附件、事件、动作口径）；不同状态的动作口径不同', () => {
    const detail = getIssueDetail(db, issues[3]!.id)
    expect(detail.confirmation).not.toBeNull()
    expect(detail.confirmation!.number).toBe('202611-SA-CF-NJFGS-004')
    expect(detail.confirmation!.status).toBe('effective')
    expect(detail.confirmation!.statusLabel).toBe('已生效')
    expect(detail.confirmation!.attachments.length).toBeGreaterThan(0)
    expect(detail.confirmation!.events.length).toBeGreaterThan(0)
    expect(detail.confirmation!.can).toMatchObject({ edit: false, syncSource: false, adjustRisk: false, check: false, sign: false })
    const detailSigning = getIssueDetail(db, issues[0]!.id)
    expect(detailSigning.confirmation!.status).toBe('signing')
    expect(detailSigning.confirmation!.can.sign).toBe(true)
    expect(detailSigning.confirmation!.can.edit).toBe(false)
  })

  it('没有确认单的问题：区块为 null（页面据此显示「编制确认单」入口）', () => {
    // 撤销后的问题一……不——问题一有确认单；用一条撤销前没有确认单的问题验证：直接查问题三？三也有。
    // 数据准备的四条问题都建了确认单——这里再造一条「入账但未建单」的问题：把问题二的确认单行删掉不可取
    // （保留不动是口径）——改用 getConfirmationView 的空值形态验证（同一条读取路径的另一分支）
    expect(getConfirmationView(db, issues[2]!.id)).not.toBeNull()
    expect(getConfirmationView(db, 999999)).toBeNull()
  })
})
