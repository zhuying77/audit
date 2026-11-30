// AR（审计报告）任务审计报告的服务层测试（M4（里程碑 4，报告）工单 05）。覆盖票面验收里服务层各条：
// - 创建与编号（义务⑧）：任务限 in_progress（进行中）/completed（已完成）、模板限 task（任务）且
//   published（已发布）、语言缺省 zh（中文）；编号按规格「数据约定」编号条取号写 name 列——分组递增
//   （同任务第二份＝同组 002）、跨任务同月同单位不串号（任务二接 003）、不同类型/单位独立分组
//   （FA＋FJWX 自己的 001）；ck_report_type_anchor 库层钉住任务报告不挂注册期／注册期报告不挂任务；
//   同任务新修订递增（uq_report_task_revision）；
// - 自动预填（AR-01）：任务与条目信息、已实施范围（各实例与状态）、检查统计（完成率与 M2〔里程碑 2，
//   计划与执行〕推导函数 completionRateByEntry 直连结果一致——不另写第二套口径）、关联问题（registered
//   〔已入账〕问题的编号/条款/类别/风险/办理状态按当前状态快照）；采用行 entry_key＝评估标识——同条款
//   两执行位置（标准单 ORG 1.1 与引用同条款的自制单）两行并存，不按条款去重；
// - 未实施范围（AR-02 后半句）：部分实施任务的未实施清单单独列示（未提交的计划行＋实例状态），
//   不并入已完成统计（分子分母如实）；
// - 四章正文（AR-01）：保存与乐观锁冲突拒、超长拒；
// - 流程（AR-02、义务⑩）：draft（草稿）→提交审核（under_review＋workflow_snapshot_json〔report_workflow
//   配置标识、修订号、节点〕＋pending〔待办〕业务事件〔assigned_to 空〕＋给持 report.review 的用户写
//   站内通知行〔对象类型 audit_report〕）→审核：无权者被拒（按快照权限——403 形态的服务层对应）、
//   退回无意见被拒、有意见转 returned＋给起草人留 pending 待办→修改重提（回 under_review、通知按轮次）
//   →通过即办结（final＋finalized_by/at＋签署留痕事件快照）；审核中/退回件不可新建修订；已办结再办结
//   被拒、编辑与重新汇总只读；已办结后新修订＝递增草稿、新修订办结后原 final（有效）转历史（内容除
//   状态列外逐字节不变）；已办结源变化经指纹比对提示（详情现算 changed＝true、行内容不动）；
// - 重新汇总（AR-03）：源变化（补提交一张实例）后差异预览正确（统计、新增执行位置、未实施清单退出）
//   且不写行→确认应用后采用行重建、body_json（四章正文）逐字节原样、既有审批事件（提交/退回）不丢；
// - 权限（D6）：任务组长判定（组长标识与成员角色 leader 两路）——接口层「先判任务角色再查码」取这
//   一份；审核办理无 report.review 的审计员被拒（ArReportDenied）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m4-ar.db 与存档目录 data/test-m4-ar-uploads（先清旁文件
// 再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），不触碰真实开发库
// data/audit.db 一族文件与真实存档 data/uploads；结束时比对前后状态（真实数据守卫）。
// 数据准备复用 test/helpers/report-test-chain.ts 的建链助手（R11〔第 11 轮〕判断题2 收拢件）＋任务侧
// 扩展：发布真实 ORG（组织）分册→生成标准检查单→自制单引用同条款（同条款两执行位置用）→年度批次
// 预挂→审批发布→任务/成员/负责人→下发→评估→提交→复核通过。任务进入 in_progress/completed 的状态
// 迁移当前没有生产写路径（M2〔里程碑 2，计划与执行〕只到 dispatched〔已下发〕）——直改构造（取舍记
// 工单 Comments）。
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
  auditItem, auditReport, auditTask, businessEvent, checklist, issue, notification, planChecklist,
  reportAssessment, standardVersion, taskMember,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry,
} from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers } from '../server/utils/task-dispatch-service'
import { review, submit } from '../server/utils/submission-service'
import { createRegistrationPeriod } from '../server/utils/registration-period-service'
import { createReportTemplate, publishReportTemplate } from '../server/utils/report-template-service'
import { createChecklist, reviewVersion, saveDraftVersion, submitVersion } from '../server/utils/custom-checklist-service'
import { completionRateByEntry } from '../server/utils/plan-derivation'
import {
  applyArRefresh, ArReportDenied, ArReportNotFound, ArReportRejected, createArDraft,
  getArReportDetail, isArTaskLeader, listArDraftableTasks, listArReports, refreshArDiffPreview,
  reviewAr, submitArReview, taskReportStageOf, updateArBody,
} from '../server/utils/ar-report-service'
import { createTestIsolation } from './helpers/test-isolation'
import { caughtReason, createReportTestChain } from './helpers/report-test-chain'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m4-ar.db'
const UPLOADS = 'data/test-m4-ar-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'

// 测试隔离辅助（白名单前缀 data/test-m4-ar）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-ar')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)
const realDbWalBefore = fileStamp(`${REAL_DB}-wal`)
const realDbShmBefore = fileStamp(`${REAL_DB}-shm`)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL
mkdirSync(join(repoRoot, 'data'), { recursive: true })
for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
  if (existsSync(join(repoRoot, f))) rmSync(join(repoRoot, f))
}
rmSync(UPLOADS, { recursive: true, force: true })
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = UPLOADS
const sqlite = new Database(join(repoRoot, TEST_DB))
sqlite.pragma('foreign_keys = ON')
migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
const db = useDb(TEST_DB)
seed(db, '2026-11-28T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  // 测试期间真实存档目录与开发库一族三个文件不应被创建、删除或改写（真实数据守卫）
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
  expect(fileStamp(`${REAL_DB}-wal`)).toBe(realDbWalBefore)
  expect(fileStamp(`${REAL_DB}-shm`)).toBe(realDbShmBefore)
})

// ---------- 公共小助手（test/helpers/report-test-chain.ts 的一份——R11〔第 11 轮〕判断题2 收拢件） ----------

const NOW = '2027-03-01T08:00:00.000Z' // 建链动作的通用时刻
const CREATE_NOW = '2027-07-01T08:00:00.000Z' // 起草时刻（编号年月＝202707）
const REVIEW_NOW = '2027-07-05T08:00:00.000Z' // 审核与办结时刻
const REFRESH_NOW = '2027-07-08T08:00:00.000Z' // 重新汇总时刻
const LATER_NOW = '2027-07-15T08:00:00.000Z' // 源变化后打开已办结报告的现算时刻
// 操作人：演示管理员（持全部报告侧权限码——起草与审核）＋两名审计员（史国向＝各任务组长、张志明＝成员）
const {
  adminId, ACTOR, SHI, ZHANG, unitNJ, itemRow, executionOfRow, activeStandardKeys, issueOf, fillExecution,
} = createReportTestChain(db, { now: NOW, siteCode: 'NJFGS' })

const orgIdByCode = (code: string) => {
  const row = sqlite.prepare('select id from organization where code = ?').get(code) as { id: number }
  return row.id
}
const unitWX = orgIdByCode('FJWX') // 飞机维修部——不同单位分组用

// ---------- 数据准备：真实分册、四条任务链（A 主链＋同条款自制单、B 部分实施、C 异组、D 未到起草态） ----------

const ids = {
  templateTask: 0, templateCr: 0, templateDraft: 0, periodForAnchor: 0,
  tA: 0, tB: 0, tC: 0, tD: 0,
  exA11: 0, exA15: 0, exACustom: 0, exB31: 0, exB32: 0, exC31: 0,
  issueA151: 0,
  arA1: 0, arA2: 0, arA3: 0, arB1: 0, arC1: 0,
}

beforeAll(async () => {
  // 1) 发布真实 ORG（组织）分册 → 77 条款 → 22 张标准检查单
  const out = await importDocx('ism-org-en.docx', readFileSync(join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)
  const [ed18] = db.select().from(standardVersion).where(eq(standardVersion.code, 'Ed18R1')).limit(1).all()

  // 2) 自制检查单引用 ORG 1.1.1（与标准单 ORG 1.1 同条款——「同条款两执行位置两行并存」的第二位置）：
  //    建单→保存草稿→提交审批→审批通过（生效版本），走 M1（里程碑 1，检查单）真实链
  const libItemId = (code: string) => {
    const [row] = db.select({ id: auditItem.id }).from(auditItem)
      .where(and(eq(auditItem.code, code), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
    if (!row) throw new Error(`条款 ${code} 不存在`)
    return row.id
  }
  const custom = createChecklist(db, ACTOR, { name: 'AR 同条款用自制单' }, NOW)
  saveDraftVersion(db, ACTOR, custom.checklistId, 1, {
    name: 'AR 同条款用自制单',
    items: [{ sourceType: 'standard', standardItemId: libItemId('ORG 1.1.1'), checkInstruction: '对照手册原文。' }],
  }, NOW)
  submitVersion(db, ACTOR, custom.checklistId, 1, NOW)
  expect(reviewVersion(db, ACTOR, custom.checklistId, 1, { decision: 'approve' }, NOW).status).toBe('effective')
  const [customCl] = db.select().from(checklist).where(eq(checklist.id, custom.checklistId)).limit(1).all()

  // 3) 年度批次四条目：A（南京 SA，标准 1.1＋1.5＋自制单）、B（南京 SA，3.1＋3.2——部分实施）、
  //    C（机务工程部？否——飞机维修部 FA，异组编号）、D（南京 SA，1.1——保持 dispatched 不到起草态）
  const [org11cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 1.1')).limit(1).all()
  const [org15cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 1.5')).limit(1).all()
  const [org31cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 3.1')).limit(1).all()
  const [org32cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 3.2')).limit(1).all()
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（AR 用例）' }, NOW).batchId
  const entryOf = (seq: number, unitId: number, auditType: string, checklists: { checklistId: number }[]) => {
    const entry = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId, name: `2027 审计（AR 用例 ${seq}）`, auditedUnitId: unitId,
      auditType, disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
      proposedLeaderId: SHI.id, background: `计划背景（AR 用例 ${seq}）：年度例行安排。`,
    }, NOW)
    setPlanChecklists(db, ACTOR, entry.entryId, checklists, NOW)
    return entry.entryId
  }
  const entryA = entryOf(1, unitNJ, 'SA', [{ checklistId: org11cl!.id }, { checklistId: org15cl!.id }, { checklistId: customCl!.id }])
  const entryB = entryOf(2, unitNJ, 'SA', [{ checklistId: org31cl!.id }, { checklistId: org32cl!.id }])
  const entryC = entryOf(3, unitWX, 'FA', [{ checklistId: org31cl!.id }])
  const entryD = entryOf(4, unitNJ, 'SA', [{ checklistId: org11cl!.id }])
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  // 4) 建任务链：成员（组长＝史国向，roles_json 自动写 leader）、负责人、下发
  const rowsOf = (entryId: number) =>
    db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(planChecklist.id).all()
  const buildTask = (entryId: number) => {
    const taskId = ensureTask(db, ACTOR, entryId, NOW).taskId
    setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
    for (const row of rowsOf(entryId)) assignOwner(db, ACTOR, taskId, row.id, SHI.id, NOW)
    dispatch(db, ACTOR, taskId, rowsOf(entryId).map((r) => r.id), NOW)
    return { taskId, rows: rowsOf(entryId) }
  }

  // 5) 任务 A（全部三张实例 2027-03-10 已批准；1.5.1 不符合＋草稿问题→提交正式入账）
  const taskA = buildTask(entryA)
  ids.tA = taskA.taskId
  ids.exA11 = executionOfRow(taskA.rows[0]!.id).id
  ids.exA15 = executionOfRow(taskA.rows[1]!.id).id
  ids.exACustom = executionOfRow(taskA.rows[2]!.id).id
  expect(activeStandardKeys(ids.exA11)).toHaveLength(4)
  expect(activeStandardKeys(ids.exA15)).toHaveLength(7)
  expect(activeStandardKeys(ids.exACustom)).toHaveLength(1) // 自制单只引一条标准条款
  fillExecution(ids.exA11, SHI, { defaultDate: '2027-03-10', perKey: { 'S:ORG 1.1.2': { conclusion: 'not_applicable' } } })
  fillExecution(ids.exA15, SHI, {
    defaultDate: '2027-03-10',
    perKey: { 'S:ORG 1.5.1': { conclusion: 'neither', draft: true }, 'S:ORG 1.5.2': { conclusion: 'not_applicable' } },
  })
  fillExecution(ids.exACustom, SHI, { defaultDate: '2027-03-11', perKey: { 'S:ORG 1.1.1': { refs: ['自制单对照记录（第二执行位置）'] } } })
  for (const ex of [ids.exA11, ids.exA15, ids.exACustom]) {
    submit(db, SHI, ex, '2027-03-20T09:00:00.000Z')
    review(db, SHI, ex, { decision: 'approve' }, '2027-03-21T06:00:00.000Z')
  }
  ids.issueA151 = issueOf(itemRow(ids.exA15, 'S:ORG 1.5.1').id).id

  // 6) 任务 B（部分实施：3.1 已批准、3.2 下发未填——未实施范围用）；
  //    任务 C（飞机维修部 FA，3.1 已批准——异组编号用）；任务 D（仅下发——不到起草态用）
  const taskB = buildTask(entryB)
  ids.tB = taskB.taskId
  ids.exB31 = executionOfRow(taskB.rows[0]!.id).id
  ids.exB32 = executionOfRow(taskB.rows[1]!.id).id
  fillExecution(ids.exB31, SHI, { defaultDate: '2027-03-12' })
  submit(db, SHI, ids.exB31, '2027-03-22T09:00:00.000Z')
  review(db, SHI, ids.exB31, { decision: 'approve' }, '2027-03-23T06:00:00.000Z')
  const taskC = buildTask(entryC)
  ids.tC = taskC.taskId
  ids.exC31 = executionOfRow(taskC.rows[0]!.id).id
  fillExecution(ids.exC31, SHI, { defaultDate: '2027-03-12' })
  submit(db, SHI, ids.exC31, '2027-03-22T09:00:00.000Z')
  review(db, SHI, ids.exC31, { decision: 'approve' }, '2027-03-23T06:00:00.000Z')
  ids.tD = buildTask(entryD).taskId

  // 7) 任务状态直改构造（当前没有生产写路径到 in_progress/completed——取舍记工单 Comments）：
  //    A/B 转 in_progress（进行中）、C 转 completed（已完成）、D 保持 dispatched（已下发——拒绝形态用）
  sqlite.prepare("update audit_task set status = 'in_progress' where id in (?, ?)").run(ids.tA, ids.tB)
  sqlite.prepare("update audit_task set status = 'completed' where id = ?").run(ids.tC)

  // 8) 模板：task（任务）已发布（起草用）、conformance（符合性报告）已发布（拒绝用）、task 草稿（拒绝用）
  const taskTpl = createReportTemplate(db, ACTOR, { reportType: 'task', name: 'AR 演示模板（任务报告）' }, NOW)
  publishReportTemplate(db, ACTOR, taskTpl.templateId, NOW)
  ids.templateTask = taskTpl.templateId
  const crTpl = createReportTemplate(db, ACTOR, { reportType: 'conformance', name: 'CR 模板（AR 拒绝用）' }, NOW)
  publishReportTemplate(db, ACTOR, crTpl.templateId, NOW)
  ids.templateCr = crTpl.templateId
  ids.templateDraft = createReportTemplate(db, ACTOR, { reportType: 'task', name: 'AR 草稿模板（未发布）' }, NOW).templateId

  // 9) 注册期一行（ck_report_type_anchor 直插用例要真实存在的外键）
  ids.periodForAnchor = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2027-AR', name: '2027 AR 用例注册期（锚定约束用）',
    startsOn: '2027-01-01', endsOn: '2027-12-31', standardVersionId: ed18!.id,
  }, NOW).periodId
}, 300_000)

// 起草与编号断言里的编号前缀（CREATE_NOW 的中国时区年月＝202707）
const PREFIX_NJ_SA = '202707-SA-AR-NJFGS-'
const PREFIX_WX_FA = '202707-FA-AR-FJWX-'

// ---------- 断言小助手 ----------

const reportRow = (reportId: number) => {
  const [row] = db.select().from(auditReport).where(eq(auditReport.id, reportId)).limit(1).all()
  if (!row) throw new Error(`报告 ${reportId} 不存在`)
  return row
}
const eventsOf = (reportId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'audit_report'), eq(businessEvent.objectId, reportId))).all()
const entryRowsOf = (reportId: number) =>
  db.select().from(reportAssessment).where(eq(reportAssessment.reportId, reportId)).all()

// ———————————————— 创建与编号（义务⑧） ————————————————

describe('创建与编号：任务门槛、模板门槛、取号写 name、分组递增', () => {
  it('首次起草：语言缺省 zh（中文）、编号取号写 name 列（202707-SA-AR-NJFGS-001）、预填即建采用行、记 created 事件', () => {
    const created = createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateTask }, CREATE_NOW)
    ids.arA1 = created.reportId
    expect(created.revisionNo).toBe(1)
    expect(created.number).toBe(`${PREFIX_NJ_SA}001`)
    expect(reportRow(ids.arA1).name).toBe(`${PREFIX_NJ_SA}001`) // 编号写 name 列（无独立编号列）
    expect(reportRow(ids.arA1).language).toBe('zh')
    expect(created.entryCount).toBe(12) // 4（1.1）＋7（1.5）＋1（自制单）——三张实例都已提交
    expect(created.issueCount).toBe(1)
    expect(eventsOf(ids.arA1).map((e) => e.action)).toContain('created')
  })

  it('同任务第二份＝同组 002、修订号递增（uq_report_task_revision）；原草稿保留为已废弃历史不覆盖', () => {
    const second = createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateTask }, CREATE_NOW)
    ids.arA2 = second.reportId
    expect(second.number).toBe(`${PREFIX_NJ_SA}002`)
    expect(second.revisionNo).toBe(2)
    expect(entryRowsOf(ids.arA1).length).toBeGreaterThan(0) // 第一份采用行原样保留（已废弃只读）
    const listed = listArReports(db)
    expect(listed.find((r) => r.id === ids.arA1)?.statusLabel).toBe('已废弃草稿（历史保留）')
    expect(listed.find((r) => r.id === ids.arA2)?.isCurrentDraft).toBe(true)
  })

  it('跨任务同月同单位不串号：任务二（同类型同单位）接 003；不同类型＋单位独立分组：任务三＝202707-FA-AR-FJWX-001', () => {
    const createdB = createArDraft(db, ACTOR, { taskId: ids.tB, templateId: ids.templateTask }, CREATE_NOW)
    ids.arB1 = createdB.reportId
    expect(createdB.number).toBe(`${PREFIX_NJ_SA}003`)
    const createdC = createArDraft(db, SHI, { taskId: ids.tC, templateId: ids.templateTask }, CREATE_NOW)
    ids.arC1 = createdC.reportId
    expect(createdC.number).toBe(`${PREFIX_WX_FA}001`)
  })

  it('入参被拒可读：非 in_progress/completed 任务、conformance 模板、未发布模板、坏语言、坏任务标识；不存在 404 形态', () => {
    expect(() => createArDraft(db, ACTOR, { taskId: ids.tD, templateId: ids.templateTask }, CREATE_NOW))
      .toThrow(/还没有开始实施/)
    expect(() => createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateCr }, CREATE_NOW))
      .toThrow(/只能选 task（任务报告）模板/)
    expect(() => createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateDraft }, CREATE_NOW))
      .toThrow(/起草只能选已发布（published）模板/)
    expect(() => createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateTask, language: 'fr' }, CREATE_NOW))
      .toThrow(/报告语言必须是 zh（中文）或 en（英文）/)
    expect(() => createArDraft(db, ACTOR, { taskId: 0, templateId: ids.templateTask }, CREATE_NOW))
      .toThrow(/任务标识必须是正整数/)
    expect(() => createArDraft(db, ACTOR, { taskId: 999999, templateId: ids.templateTask }, CREATE_NOW))
      .toThrow(ArReportNotFound)
  })

  it('ck_report_type_anchor 库层钉住：任务报告挂注册期被拒、注册期报告挂任务被拒（直插构造）', () => {
    expect(() => sqlite.prepare(`insert into audit_report (
      report_type, registration_period_id, task_id, revision_no, name, language, template_id,
      template_snapshot_json, assessment_cutoff_on, issue_state_captured_at, selection_parameters_json,
      status, created_by, created_at
    ) values ('task', ?, ?, 1, '锚定约束用（任务挂注册期）', 'zh', ?, '{}', '2027-07-01', ?, '{}', 'draft', ?, ?)`)
      .run(ids.periodForAnchor, ids.tA, ids.templateTask, CREATE_NOW, ACTOR.id, CREATE_NOW)).toThrow(/CHECK|constraint/)
    expect(() => sqlite.prepare(`insert into audit_report (
      report_type, registration_period_id, task_id, revision_no, name, language, template_id,
      template_snapshot_json, assessment_cutoff_on, issue_state_captured_at, selection_parameters_json,
      status, created_by, created_at
    ) values ('conformance', ?, ?, 1, '锚定约束用（注册期挂任务）', 'zh', ?, '{}', '2027-07-01', ?, '{}', 'draft', ?, ?)`)
      .run(ids.periodForAnchor, ids.tA, ids.templateCr, CREATE_NOW, ACTOR.id, CREATE_NOW)).toThrow(/CHECK|constraint/)
  })
})

// ———————————————— 自动预填（AR-01/02） ————————————————

describe('自动预填：任务与条目信息、已实施范围、检查统计（M2（里程碑 2，计划与执行）直连）、关联问题', () => {
  it('任务与条目信息齐：计划背景、被审计单位、审计类型、专业范围（任务→条目同源取数）', () => {
    const detail = getArReportDetail(db, ids.arA1)
    expect(detail.prefill.task).toMatchObject({ taskId: ids.tA, statusLabel: '进行中', leaderName: '史国向' })
    expect(detail.prefill.entry).toMatchObject({
      unitCode: 'NJFGS', unitName: '南京分公司', auditType: 'SA',
      background: '计划背景（AR 用例 1）：年度例行安排。',
    })
    expect(detail.prefill.entry.disciplines).toEqual(['ORG'])
    expect(detail.prefill.entry.disciplineNames).toEqual(['组织与管理'])
  })

  it('已实施范围（各实例与状态）：三张实例全列、状态如实（已复核）、负责人与计划执行日齐', () => {
    const detail = getArReportDetail(db, ids.arA1)
    expect(detail.prefill.executions).toHaveLength(3)
    expect(detail.prefill.executions.every((e) => e.statusLabel === '已复核' && e.ownerName === '史国向')).toBe(true)
    expect(detail.prefill.executions.map((e) => e.checklistCode)).toContain('ORG 1.1')
  })

  it('检查统计与 M2（里程碑 2，计划与执行）推导函数直连结果一致（completionRateByEntry 该条目行——不另写第二套口径）', () => {
    const detail = getArReportDetail(db, ids.arA1)
    const direct = completionRateByEntry(db, {}, CREATE_NOW).find((r) => r.entryCode === detail.prefill.entry.entryCode)!
    expect(detail.prefill.stats).toEqual({ numerator: direct.numerator, denominator: direct.denominator, rateLabel: '100%' })
    expect(direct.denominator).toBe(3) // A 条目三张有效计划检查单全提交
  })

  it('关联问题（registered 当前状态快照）：编号、条款、类别、风险、办理状态；采用行带同源问题快照', () => {
    const detail = getArReportDetail(db, ids.arA1)
    expect(detail.prefill.issues).toHaveLength(1)
    const issueRow = issueOf(itemRow(ids.exA15, 'S:ORG 1.5.1').id)
    expect(detail.prefill.issues[0]).toMatchObject({
      issueId: ids.issueA151, number: issueRow.number, displayNo: 'ORG 1.5.1',
      category: 'finding', categoryLabel: '发现项', statusLabel: '待确认',
    })
    expect(detail.prefill.issues[0]!.riskLevel).toBe(issueRow.automaticRiskLevel)
    const entry = detail.entries.find((e) => e.assessmentId === itemRow(ids.exA15, 'S:ORG 1.5.1').id)!
    expect(entry.relatedIssues).toHaveLength(1)
    expect(entry.relatedIssues[0]).toMatchObject({ issueId: ids.issueA151, number: issueRow.number })
  })

  it('同条款两执行位置两行并存（entry_key＝评估标识，不按条款去重）：标准单与自制单的 ORG 1.1.1 各一行', () => {
    const detail = getArReportDetail(db, ids.arA1)
    const rows = detail.entries.filter((e) => e.source.displayNo === 'ORG 1.1.1')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.entryKey).not.toBe(rows[1]!.entryKey) // 条目键＝评估标识——两行并存
    expect(new Set(detail.entries.map((e) => e.entryKey)).size).toBe(detail.entries.length) // uq_report_assessment_entry 口径
    for (const row of rows) {
      expect(row.assessmentId).not.toBeNull() // 评估＋提交成对（ck_report_assessment_pair）
      expect(row.submissionId).not.toBeNull()
      expect(row.source.conclusionLabel).toBe('已文件化且已实施')
    }
    // 两行分属两张实例（第一执行位置＝标准单 ORG 1.1、第二执行位置＝自制单）
    expect(new Set(rows.map((r) => r.source.executionId))).toEqual(new Set([ids.exA11, ids.exACustom]))
  })

  it('未实施范围（AR-02）：部分实施任务单独列示未提交计划行（实例状态如实）、不并入已完成统计', () => {
    const detail = getArReportDetail(db, ids.arB1)
    // 任务 B：3.1 已批准（计入分子）、3.2 下发未填（未实施）
    expect(detail.prefill.stats).toEqual({ numerator: 1, denominator: 2, rateLabel: '50%' })
    expect(detail.prefill.unimplemented).toHaveLength(1)
    expect(detail.prefill.unimplemented[0]).toMatchObject({
      checklistCode: 'ORG 3.2', executionStatus: 'not_started', executionStatusLabel: '未开始',
    })
    expect(detail.entries.length).toBe(activeStandardKeys(ids.exB31).length) // 采用行只含已提交实例的评估
  })
})

// ———————————————— 四章正文（AR-01）：保存与乐观锁 ————————————————

describe('四章正文：保存、乐观锁冲突拒、超长拒', () => {
  it('四章正文保存后逐章可读；乐观锁拿旧版本号被拒可读；超长被拒', () => {
    const before = getArReportDetail(db, ids.arA2)
    const saved = updateArBody(db, ACTOR, ids.arA2, {
      updatedRevision: before.report.updatedRevision,
      overviewText: '审计概况：本次审计按年度计划实施。',
      qualityText: '质量评价：体系运行总体平稳。',
      executionText: '执行情况：三张检查单全部完成复核。',
      followUpText: '后续关注事项：关注问题整改进展。',
    }, CREATE_NOW)
    expect(saved.updatedRevision).toBe(before.report.updatedRevision + 1)
    const after = getArReportDetail(db, ids.arA2)
    expect(after.body.overviewText).toContain('审计概况')
    expect(after.body.followUpText).toContain('后续关注')
    try {
      updateArBody(db, ACTOR, ids.arA2, { updatedRevision: before.report.updatedRevision, overviewText: 'x' }, CREATE_NOW)
      expect.unreachable('乐观锁冲突应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(ArReportRejected)
      expect(caughtReason(e)).toContain('已被他人更新')
    }
    expect(() => updateArBody(db, ACTOR, ids.arA2, {
      updatedRevision: getArReportDetail(db, ids.arA2).report.updatedRevision,
      qualityText: '长'.repeat(5001),
    }, CREATE_NOW)).toThrow(/不能超过 5000 字/)
  })
})

// ———————————————— 流程全链（AR-02/03、义务⑩） ————————————————

describe('流程全链：提交审核→退回（无意见被拒）→修改重提→办结；新修订与历史', () => {
  it('提交审核：under_review＋流程快照（report_workflow 配置标识、修订号、节点）＋pending 事件（assigned_to 空）＋持 report.review 通知行', () => {
    const outcome = submitArReview(db, ACTOR, ids.arA2, CREATE_NOW)
    expect(outcome.status).toBe('under_review')
    const row = reportRow(ids.arA2)
    expect(row.status).toBe('under_review')
    const snapshot = JSON.parse(row.workflowSnapshotJson) as { settingId: number; revisionNo: number; nodes: { code: string; permission: string }[] }
    expect(snapshot.settingId).toBeGreaterThan(0)
    expect(snapshot.revisionNo).toBeGreaterThanOrEqual(1)
    expect(snapshot.nodes).toEqual([{ code: 'review', name: '审核', permission: 'report.review' }])
    // pending（待办）业务事件：assigned_to 空、state=pending（角色待办——工单 07 按持码消费）
    const pending = eventsOf(ids.arA2).filter((e) => e.action === 'submitted' && e.state === 'pending')
    expect(pending).toHaveLength(1)
    expect(pending[0]!.assignedTo).toBeNull()
    // 站内通知行：持 report.review 的用户（演示管理员＝qa_manager）收到一行，对象类型 audit_report
    const notices = db.select().from(notification).where(and(eq(notification.objectType, 'audit_report'), eq(notification.objectId, ids.arA2))).all()
    expect(notices).toHaveLength(1)
    expect(notices[0]!.recipientId).toBe(adminId)
    expect(notices[0]!.title).toContain(`${PREFIX_NJ_SA}002`)
  })

  it('审核办理按快照权限：无 report.review 的审计员被拒（ArReportDenied——403 形态的服务层对应）', () => {
    try {
      reviewAr(db, SHI, ids.arA2, { decision: 'pass' }, REVIEW_NOW)
      expect.unreachable('无审核权应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(ArReportDenied)
      expect(caughtReason(e)).toContain('report.review')
      expect(caughtReason(e)).toContain('流程快照')
    }
  })

  it('审核中不可新建修订、不可编辑正文；退回：无意见被拒、有意见转 returned＋事件快照＋给起草人留 pending 待办', () => {
    expect(() => createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateTask }, REVIEW_NOW))
      .toThrow(/审核中——待审核办结或退回后再新建修订/)
    try {
      updateArBody(db, ACTOR, ids.arA2, { updatedRevision: reportRow(ids.arA2).updatedRevision, overviewText: 'x' }, REVIEW_NOW)
      expect.unreachable('审核中编辑应被拒')
    } catch (e) {
      expect(caughtReason(e)).toContain('审核中')
    }
    try {
      reviewAr(db, ACTOR, ids.arA2, { decision: 'return' }, REVIEW_NOW)
      expect.unreachable('退回无意见应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(ArReportRejected)
      expect(caughtReason(e)).toContain('退回必须填写审核意见')
    }
    const outcome = reviewAr(db, ACTOR, ids.arA2, { decision: 'return', comment: '补充质量评价与执行情况两章正文。' }, REVIEW_NOW)
    expect(outcome.status).toBe('returned')
    expect(reportRow(ids.arA2).status).toBe('returned')
    const returned = eventsOf(ids.arA2).filter((e) => e.action === 'returned')
    expect(returned).toHaveLength(1)
    expect(returned[0]!.comment).toBe('补充质量评价与执行情况两章正文。') // 意见记业务事件不落列
    expect(returned[0]!.state).toBe('pending')
    expect(returned[0]!.assignedTo).toBe(reportRow(ids.arA2).createdBy) // 退回给起草人留待办
    const pendingSubmitted = eventsOf(ids.arA2).filter((e) => e.action === 'submitted' && e.state === 'pending')
    expect(pendingSubmitted).toHaveLength(0) // 提交待办随办理置完成
  })

  it('退回件不可新建修订（沿同一修订修改重提）；修改正文→重提回 under_review、新一次审核事件与通知（第二轮）', () => {
    expect(() => createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateTask }, REVIEW_NOW))
      .toThrow(/已退回待修改——退回件沿同一修订修改重提，不另建修订/)
    updateArBody(db, ACTOR, ids.arA2, {
      updatedRevision: reportRow(ids.arA2).updatedRevision,
      qualityText: '质量评价：体系运行总体平稳，重点关注问题整改。',
    }, REVIEW_NOW)
    const outcome = submitArReview(db, ACTOR, ids.arA2, REVIEW_NOW)
    expect(outcome.status).toBe('under_review')
    // 重提办结退回待办、再记一次 pending 提交事件；通知按轮次再写一行（事件键含轮次）
    expect(eventsOf(ids.arA2).filter((e) => e.action === 'returned' && e.state === 'pending')).toHaveLength(0)
    expect(eventsOf(ids.arA2).filter((e) => e.action === 'submitted' && e.state === 'pending')).toHaveLength(1)
    const notices = db.select().from(notification).where(and(eq(notification.objectType, 'audit_report'), eq(notification.objectId, ids.arA2))).all()
    expect(notices).toHaveLength(2) // 第一轮＋第二轮（重提）各一行
  })

  it('通过即办结：final＋finalized_by/at＋签署留痕事件快照（办结人、时间、所签内容修订）；每任务一份有效', () => {
    const outcome = reviewAr(db, ACTOR, ids.arA2, { decision: 'pass' }, REVIEW_NOW)
    expect(outcome.status).toBe('final')
    expect(outcome.previousFinalRevisionNo).toBeNull() // 任务 A 首次办结
    const row = reportRow(ids.arA2)
    expect(row.status).toBe('final')
    expect(row.finalizedBy).toBe(ACTOR.id)
    expect(row.finalizedAt).toBe(REVIEW_NOW)
    // 签署留痕：办结人、时间、所签内容修订记业务事件快照（电子签认＝业务层绑定人/时间/内容版本）
    expect(outcome.signedSnapshot).toMatchObject({
      finalizedBy: { id: ACTOR.id, account: 'admin' },
      finalizedAt: REVIEW_NOW,
      signedRevisionNo: 2,
    })
    expect(outcome.signedSnapshot!.signedBodyHash).toBeTruthy()
    const finalized = eventsOf(ids.arA2).filter((e) => e.action === 'finalized')
    expect(finalized).toHaveLength(1)
    expect(JSON.parse(finalized[0]!.contentSnapshotJson!)).toMatchObject({ signedRevisionNo: 2, decision: 'pass' })
    // 每任务一份有效（uq_report_task_final 库层兜底）：任务 A 此时只有第 2 修订一份 final
    expect(db.select().from(auditReport)
      .where(and(eq(auditReport.taskId, ids.tA), eq(auditReport.status, 'final'))).all()).toHaveLength(1)
    // 提交待办随办结置完成
    expect(eventsOf(ids.arA2).filter((e) => e.action === 'submitted' && e.state === 'pending')).toHaveLength(0)
  })

  it('已办结再办结被拒（状态闸）；已办结编辑与重新汇总只读（AR-03 办结冻结）', () => {
    try {
      reviewAr(db, ACTOR, ids.arA2, { decision: 'pass' }, REVIEW_NOW)
      expect.unreachable('已办结再办结应被拒')
    } catch (e) {
      expect(caughtReason(e)).toContain('只有审核中（under_review）的报告可以办理审核')
    }
    try {
      updateArBody(db, ACTOR, ids.arA2, { updatedRevision: reportRow(ids.arA2).updatedRevision, overviewText: 'x' }, REVIEW_NOW)
      expect.unreachable('已办结编辑应被拒')
    } catch (e) {
      expect(caughtReason(e)).toContain('已办结')
    }
    expect(() => applyArRefresh(db, ACTOR, ids.arA2, REVIEW_NOW)).toThrow(/已办结/)
  })

  it('已办结后新修订＝递增草稿（004）；新修订办结后原 final（有效）转历史、内容除状态列外逐字节不变', () => {
    const third = createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateTask }, REVIEW_NOW)
    ids.arA3 = third.reportId
    expect(third.revisionNo).toBe(3)
    expect(third.number).toBe(`${PREFIX_NJ_SA}004`) // 003 已被任务 B 取走——分组序号跨任务续排
    const d2Before = JSON.stringify(sqlite.prepare('select * from audit_report where id = ?').get(ids.arA2) as Record<string, unknown> & { status: string, updated_revision: number })
    const d2EntriesBefore = JSON.stringify(sqlite.prepare('select * from report_assessment where report_id = ? order by id').all(ids.arA2))
    submitArReview(db, ACTOR, ids.arA3, REVIEW_NOW)
    const outcome = reviewAr(db, ACTOR, ids.arA3, { decision: 'pass' }, REVIEW_NOW)
    expect(outcome.previousFinalRevisionNo).toBe(2) // 本次办结把第 2 修订从 final（有效）转历史
    expect(reportRow(ids.arA2).status).toBe('historical')
    expect(reportRow(ids.arA3).status).toBe('final')
    // 原办结行内容不覆盖：除状态列（降级的预期动作）外整行与采用行逐字节不变
    const d2After = sqlite.prepare('select * from audit_report where id = ?').get(ids.arA2) as Record<string, unknown> & { status: string }
    const before = JSON.parse(d2Before) as Record<string, unknown> & { status: string }
    delete (d2After as Record<string, unknown>).status
    const beforeNoStatus = { ...before }
    delete beforeNoStatus.status
    expect(d2After).toEqual(beforeNoStatus)
    expect(JSON.stringify(sqlite.prepare('select * from report_assessment where report_id = ? order by id').all(ids.arA2))).toBe(d2EntriesBefore)
    // 每任务仍只有一份有效
    expect(db.select().from(auditReport)
      .where(and(eq(auditReport.taskId, ids.tA), eq(auditReport.status, 'final'))).all()).toHaveLength(1)
  })

  it('已办结源变化经指纹比对提示：关闭关联问题后详情现算 changed＝true、报告行与采用行逐字节不动', () => {
    const rowBefore = JSON.stringify(sqlite.prepare('select * from audit_report where id = ?').get(ids.arA3))
    const entriesBefore = JSON.stringify(sqlite.prepare('select * from report_assessment where report_id = ? order by id').all(ids.arA3))
    // 源变化（构造直改——问题关闭链路在 M3〔里程碑 3，整改闭环〕）：registered 问题的办理状态进入指纹
    db.update(issue).set({ status: 'closed', closedAt: '2027-07-10' }).where(eq(issue.id, ids.issueA151)).run()
    const detail = getArReportDetail(db, ids.arA3, LATER_NOW)
    expect(detail.report.sourceChange?.changed).toBe(true)
    expect(detail.report.sourceChange?.note).toContain('源数据已变化')
    expect(detail.report.sourceChange?.stored).toBe(detail.report.sourceFingerprint)
    expect(detail.report.sourceChange?.current).not.toBe(detail.report.sourceFingerprint)
    // 已办结内容不自动改写（AR-03 字面）
    expect(JSON.stringify(sqlite.prepare('select * from audit_report where id = ?').get(ids.arA3))).toBe(rowBefore)
    expect(JSON.stringify(sqlite.prepare('select * from report_assessment where report_id = ? order by id').all(ids.arA3))).toBe(entriesBefore)
    // 列表提示条同步现算
    const listed = listArReports(db, LATER_NOW)
    expect(listed.find((r) => r.id === ids.arA3)?.sourceChanged).toBe(true)
  })

  it('台账与可起草任务：任务维度列表齐列、可起草清单只含 in_progress/completed 任务并带报告现状', () => {
    const listed = listArReports(db, LATER_NOW)
    const rowA3 = listed.find((r) => r.id === ids.arA3)!
    expect(rowA3).toMatchObject({ taskId: ids.tA, revisionNo: 3, number: `${PREFIX_NJ_SA}004`, statusLabel: '已办结（有效）' })
    expect(rowA3.finalizedByName).toBe('演示管理员')
    // 办结人不是任何报告的起草人时也要显示姓名（原先只取起草人姓名，办结人栏为空——2026-11-30 走查）
    const outsider = sqlite.prepare("select id, display_name as name from app_user where account = 'liwenbin'").get() as { id: number; name: string }
    const rowId = rowA3.id
    const before = (sqlite.prepare('select finalized_by as f from audit_report where id = ?').get(rowId) as { f: number }).f
    try {
      sqlite.prepare('update audit_report set finalized_by = ? where id = ?').run(outsider.id, rowId)
      expect(listArReports(db).find((r) => r.id === rowId)!.finalizedByName).toBe(outsider.name)
    } finally {
      sqlite.prepare('update audit_report set finalized_by = ? where id = ?').run(before, rowId)
    }
    const draftable = listArDraftableTasks(db)
    expect(draftable.map((t) => t.taskId).sort()).toEqual([ids.tA, ids.tB, ids.tC].sort())
    const taskA = draftable.find((t) => t.taskId === ids.tA)!
    expect(taskA.reportCount).toBe(3)
    expect(taskA.latestStatus).toBe('final')
    expect(draftable.find((t) => t.taskId === ids.tD)).toBeUndefined() // dispatched（已下发）不可起草
  })

  it('已下发任务按实例进展推导阶段（任务状态列下发后不推进）：未动手不可起草；有检查单开始填写＝实施中；全部复核通过＝已完成', () => {
    const task = () => db.select().from(auditTask).where(eq(auditTask.id, ids.tD)).all()[0]!
    expect(task().status).toBe('dispatched')
    expect(taskReportStageOf(db, task())).toBeNull()
    const exIds = (sqlite.prepare('select id from checklist_execution where task_id = ?').all(ids.tD) as { id: number }[]).map((r) => r.id)
    expect(exIds.length).toBeGreaterThan(0)
    try {
      sqlite.prepare("update checklist_execution set status = 'filling' where id = ?").run(exIds[0])
      expect(taskReportStageOf(db, task())).toBe('in_progress')
      expect(listArDraftableTasks(db).find((t) => t.taskId === ids.tD)).toMatchObject({ status: 'in_progress', statusLabel: '进行中' })
      sqlite.prepare(`update checklist_execution set status = 'approved' where id in (${exIds.map(() => '?').join(',')})`).run(...exIds)
      expect(taskReportStageOf(db, task())).toBe('completed')
      expect(listArDraftableTasks(db).find((t) => t.taskId === ids.tD)).toMatchObject({ status: 'completed', statusLabel: '已完成' })
    } finally {
      sqlite.prepare(`update checklist_execution set status = 'not_started' where id in (${exIds.map(() => '?').join(',')})`).run(...exIds)
    }
    expect(taskReportStageOf(db, task())).toBeNull()
  })
})

// ———————————————— 重新汇总（AR-03：差异预览 → 确认应用） ————————————————

describe('重新汇总（AR-03）：差异预览不写行、确认应用后正文原样与审批事件不丢', () => {
  it('任务 B 草稿走一轮审核（提交→退回）后源变化（补提交 3.2）：预览正确且不写行', () => {
    // B 草稿先提交→退回（制造审批事件；退回件仍可编辑与重新汇总）
    submitArReview(db, ACTOR, ids.arB1, REFRESH_NOW)
    reviewAr(db, ACTOR, ids.arB1, { decision: 'return', comment: '补齐 3.2 的实施情况后再报。' }, REFRESH_NOW)
    updateArBody(db, ACTOR, ids.arB1, {
      updatedRevision: reportRow(ids.arB1).updatedRevision,
      overviewText: '审计概况（B 任务正文——重新汇总后应原样保留）。',
    }, REFRESH_NOW)
    // 源变化：补填 3.2 并提交复核通过（此前未实施→已实施）
    fillExecution(ids.exB32, SHI, { defaultDate: '2027-07-06' })
    submit(db, SHI, ids.exB32, '2027-07-06T09:00:00.000Z')
    review(db, SHI, ids.exB32, { decision: 'approve' }, '2027-07-07T06:00:00.000Z')

    const entriesBefore = entryRowsOf(ids.arB1).length
    const diff = refreshArDiffPreview(db, ids.arB1, REFRESH_NOW)
    expect(diff.stats.before).toEqual({ numerator: 1, denominator: 2, rateLabel: '50%' })
    expect(diff.stats.after).toEqual({ numerator: 2, denominator: 2, rateLabel: '100%' })
    expect(diff.addedExecutions).toEqual([ids.exB32]) // 3.2 从未实施→已实施（新进采用行）
    expect(diff.unimplementedChanges.removed).toHaveLength(1) // 3.2 退出未实施清单
    expect(diff.unimplementedChanges.added).toEqual([])
    expect(diff.entryChanges.after.total).toBe(diff.entryChanges.before.total + activeStandardKeys(ids.exB32).length)
    expect(diff.conclusionChanges).toEqual([]) // 既有评估无改判
    expect(diff.sourceFingerprint.after).not.toBe(diff.sourceFingerprint.current)
    // 预览不写行（差异现算展示不入库）
    expect(entryRowsOf(ids.arB1)).toHaveLength(entriesBefore)
    expect(reportRow(ids.arB1).issueStateCapturedAt).not.toBe(REFRESH_NOW)
  })

  it('确认应用：采用行重建（3.2 的评估进入）、统计与指纹更新；body_json 逐字节原样、审批事件（提交/退回）不丢', () => {
    const bodyJsonBefore = (sqlite.prepare('select body_json from audit_report where id = ?').get(ids.arB1) as { body_json: string }).body_json
    const eventsBefore = eventsOf(ids.arB1).map((e) => e.action)
    const applied = applyArRefresh(db, ACTOR, ids.arB1, REFRESH_NOW)
    expect(applied.updatedRevision).toBe(reportRow(ids.arB1).updatedRevision)
    const detail = getArReportDetail(db, ids.arB1)
    expect(detail.prefill.stats.rateLabel).toBe('100%')
    expect(detail.prefill.unimplemented).toEqual([]) // 全部实施后未实施清单清空
    expect(detail.entries).toHaveLength(activeStandardKeys(ids.exB31).length + activeStandardKeys(ids.exB32).length)
    expect(detail.entries.some((e) => e.source.executionId === ids.exB32)).toBe(true)
    // 正文逐字节原样（AR-03：重新汇总保留正文编辑）
    expect((sqlite.prepare('select body_json from audit_report where id = ?').get(ids.arB1) as { body_json: string }).body_json).toBe(bodyJsonBefore)
    // 审批历史不丢：既有事件全在，另加 refreshed
    const actionsAfter = eventsOf(ids.arB1).map((e) => e.action)
    expect(actionsAfter).toEqual([...eventsBefore, 'refreshed'])
    expect(detail.events.map((e) => e.actionLabel)).toContain('审核退回')
  })
})

// ———————————————— 权限（D6）：任务组长判定两路 ————————————————

describe('任务组长判定（D6：起草与提交开放任务组长——接口层先判角色再查码）', () => {
  it('组长标识（leader_id）与成员角色 leader 两路都放行、非成员不放行', () => {
    expect(isArTaskLeader(db, ids.tA, SHI.id)).toBe(true) // leader_id＝史国向（拟派组长）
    // 成员角色 leader：把张志明在任务 C 的既有成员行（roles＝member）改为 leader（构造——判定两路中的成员侧）
    db.update(taskMember).set({ rolesJson: JSON.stringify(['leader']) })
      .where(and(eq(taskMember.taskId, ids.tC), eq(taskMember.userId, ZHANG.id))).run()
    expect(isArTaskLeader(db, ids.tC, ZHANG.id)).toBe(true) // 成员角色 leader
    expect(isArTaskLeader(db, ids.tA, ZHANG.id)).toBe(false) // 任务 A 的普通成员（roles＝member）不是组长
    expect(isArTaskLeader(db, ids.tA, adminId)).toBe(false) // 非成员（演示管理员）不放行——接口层转查权限码的路
  })

  it('组长（无报告侧权限码）可直接起草：服务层不查码（码在接口层），张志明以成员角色组长起草任务 C 的报告成立', () => {
    const created = createArDraft(db, ZHANG, { taskId: ids.tC, templateId: ids.templateTask }, LATER_NOW)
    expect(created.number).toBe(`${PREFIX_WX_FA}002`) // C 任务第二份——同组续排
    // isArTaskLeader 是接口层闸的判定函数（见上一用例）；服务层不重复查码——审计员 403 形态由
    // 接口层 requireArWriteActor（report-http.ts）承载，e2e（工单 09）覆盖 401/403 形态
    expect(isArTaskLeader(db, ids.tC, ZHANG.id)).toBe(true) // 张志明经成员角色 leader——接口层直接放行（无需权限码）
    expect(isArTaskLeader(db, ids.tB, ZHANG.id)).toBe(false) // 任务 B 的普通成员——接口层此路会转查 report.write
  })
})
