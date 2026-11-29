// 计划执行跟踪的服务层测试（M2（里程碑 2，计划与执行）工单 09）。覆盖票面验收里服务层能验的各条：
// - 跟踪查询：年度、月份、单位、审计类型、组长五类筛选（含命中语义：年度切片与完成率同一套、月份按任务
//   起止区间重叠、无日期任务不进月份筛选）；任务行关联条目与批次信息、展开实例（检查单、版本、负责人、
//   计划执行日、状态、首次提交的中国时区日期）；每条筛选规则一个不合法 400 用例；
// - 完成率：总体数字与 completionRate 同一份函数相等；按条目口径与混合场景（已提交、退回重提、调减、专项）
//   的手工重算真值逐一比对；
// - 任务临期与逾期：固定日期推导——临期两级（taskDueRemindDays 的 3 日内、7 日内）、逾期天数、
//   无结束日期不参与；
// - 频次到期预警：单位×专业的上次审计日期、下次到期日（档位映射 D13）、临期与逾期（含
//   auditOverdueEscalationDays 升级档计数）；专项条目的实例不计入事实；与工单 01 预演共用同一推导模块；
// - 只读与推导：三个读函数跑前后全部业务表行数不变（义务③——推导不回写库）；
// - 催办：临期/逾期任务给组长＋未完成实例负责人写通知行（event_key 按任务＋日期去重）与业务事件；
//   同日重复催办不重复建通知（uq_notification_event 兜底）、跨日再催重建；不临期、无结束日期、
//   无可催办对象各一个被拒用例；逾期催办的通知分类与紧急度；对象不存在 404、标识不合法 400。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m2-tracking.db 与存档目录 data/test-m2-tracking-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据：发布真实 ORG（组织）分册并生成标准检查单（预挂来源，22 张全是 ORG（组织）分册）；
// 跨专业事实用直插的检查单与版本构造（票面允许构造事实）。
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
  appUser, assessment, auditPlanBatch, auditPlanEntry, auditTask, businessEvent, checklist,
  checklistExecution, checklistVersion, executionSubmission, issue, notification, organization, planChecklist,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  completionRate, completionRateByEntry,
} from '../server/utils/plan-derivation'
import {
  createBatch, publishPlanBatch, reviewBatch, reviewSpecialEntry, setPlanChecklists, submitBatch,
  submitSpecialEntry, upsertEntry,
} from '../server/utils/plan-service'
import { TaskNotFound, TaskRejected } from '../server/utils/task-dispatch-service'
import { frequencyDueBoard, listTracking, remindTask, taskDeadlineMarks } from '../server/utils/tracking-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m2-tracking.db'
const UPLOADS = 'data/test-m2-tracking-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m2-tracking）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m2-tracking')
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

// 操作人：种子里的演示管理员（质量审计管理人员，持 plan.write）；固定「现在」＝中国时区 2026-11-26 16:00
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const REVIEW_ACTOR = { name: '演示管理员', userId: adminId }
const NOW = '2026-11-26T08:00:00.000Z'
const NEXT_DAY = '2026-11-27T08:00:00.000Z'

// ---------- 公共小助手 ----------

const orgIdByCode = (code: string) => {
  const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
  if (!row) throw new Error(`组织 ${code} 不存在`)
  return row.id
}
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row.id
}
/** 标准检查单（编号如 ORG（组织）1.1）的标识与其当前生效版本标识 */
const stdChecklist = (code: string) => {
  const [cl] = db.select().from(checklist).where(eq(checklist.code, code)).limit(1).all()
  if (!cl) throw new Error(`检查单 ${code} 不存在`)
  const [ver] = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, cl.id), eq(checklistVersion.status, 'effective'))).limit(1).all()
  if (!ver) throw new Error(`检查单 ${code} 没有生效版本`)
  return { id: cl.id, versionId: ver.id }
}
const planRowsOf = (entryId: number) =>
  db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).all()
const notificationsOfTask = (taskId: number) =>
  db.select().from(notification).where(eq(notification.objectId, taskId)).all()
const eventsOfTask = (taskId: number) =>
  db.select().from(businessEvent)
    .where(eq(businessEvent.objectType, 'audit_task'), eq(businessEvent.objectId, taskId)).all()

/** 全部业务表行数快照（「推导不回写库」与「只读」的比对基准） */
function businessTableCounts() {
  return {
    batches: db.select().from(auditPlanBatch).all().length,
    entries: db.select().from(auditPlanEntry).all().length,
    planRows: db.select().from(planChecklist).all().length,
    tasks: db.select().from(auditTask).all().length,
    executions: db.select().from(checklistExecution).all().length,
    assessments: db.select().from(assessment).all().length,
    submissions: db.select().from(executionSubmission).all().length,
    issues: db.select().from(issue).all().length,
    events: db.select().from(businessEvent).all().length,
    notifications: db.select().from(notification).all().length,
  }
}

/** 直插一张指定专业的检查单与生效第 1 版（构造跨专业事实用——标准检查单只有 ORG（组织）分册） */
function insertChecklistWithScope(code: string, name: string, disciplines: string[]): { id: number; versionId: number } {
  const [cl] = db.insert(checklist).values({
    code, name, kind: 'custom_standard', status: 'active', createdBy: adminId, createdAt: NOW, updatedAt: NOW,
  }).returning({ id: checklist.id }).all()
  const [ver] = db.insert(checklistVersion).values({
    checklistId: cl!.id, revisionNo: 1, status: 'effective',
    applicableScopeJson: JSON.stringify({ disciplines }) , createdAt: NOW, effectiveAt: NOW,
  }).returning({ id: checklistVersion.id }).all()
  return { id: cl!.id, versionId: ver!.id }
}

/** 直建一条任务＋执行实例事实（跟踪与完成率的独立真值；一条计划安排一个任务，同一安排复用既有任务行） */
function fixtureExecution(input: {
  taskCode: string; planEntryId: number; leaderId?: number | null
  startDate?: string | null; endDate?: string | null; taskStatus?: string
  planChecklistId: number; checklistId: number; checklistVersionId: number
  owner: number; submittedAt?: string | null; status?: string; scheduledDate?: string | null
}): { taskId: number; executionId: number } {
  let taskId = db.select({ id: auditTask.id }).from(auditTask)
    .where(eq(auditTask.planEntryId, input.planEntryId)).limit(1).all()[0]?.id
  if (taskId === undefined) {
    const [task] = db.insert(auditTask).values({
      planEntryId: input.planEntryId, code: input.taskCode, name: `跟踪事实任务 ${input.taskCode}`,
      leaderId: input.leaderId ?? null, startDate: input.startDate ?? null, endDate: input.endDate ?? null,
      status: input.taskStatus ?? 'dispatched', createdAt: NOW,
    }).returning({ id: auditTask.id }).all()
    taskId = task!.id
  }
  const [execution] = db.insert(checklistExecution).values({
    taskId, planChecklistId: input.planChecklistId, checklistId: input.checklistId,
    checklistVersionId: input.checklistVersionId, ownerId: input.owner,
    scheduledDate: input.scheduledDate ?? null, originalScopeSnapshotJson: '{}',
    status: input.status ?? 'not_started', firstSubmittedAt: input.submittedAt ?? null,
    dispatchedAt: NOW,
  }).returning({ id: checklistExecution.id }).all()
  return { taskId, executionId: execution!.id }
}

// ---------- 数据准备：发布真实分册、生成标准检查单、构造固定日期的混合场景 ----------

const NJ = 'NJFGS' // 南京分公司
const YXKZ = 'YXKZ' // 运行控制中心
/** 场景对象：五个条目（四个年度＋一个专项）与五个任务、六条实例事实 */
let e1 = 0 // 南京 FA（全面审计）（ORG（组织）1.1 已提交、MNT（维修）未提交、ORG（组织）1.2 已调减）
let e2 = 0 // 南京 SA（系统审计）ORG（组织）（实例未提交；任务临期）
let e3 = 0 // 运控 SA（系统审计）MNT（维修）（实例已提交；任务逾期且无组长）
let e5 = 0 // 南京 FA（全面审计）（飞行事实；任务无起止日期）
let s1 = 0 // 南京专项 SP（专项审计）ORG（组织）（实例退回补充中——完成口径保留；任务逾期）
let t1 = 0
let t2 = 0
let t3 = 0
let t4 = 0
let t5 = 0
let shiId = 0
let zhangId = 0

beforeAll(async () => {
  // 发布真实 ORG（组织）分册并生成 22 张标准检查单（预挂来源）
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, REVIEW_ACTOR)
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  shiId = userIdByAccount('shiguoxiang')
  zhangId = userIdByAccount('zhangzhiming')
  const mnt = insertChecklistWithScope('CK-T-MNT', '跟踪用维修单', ['MNT'])
  const flt = insertChecklistWithScope('CK-T-FLT', '跟踪用飞行单', ['FLT'])
  const org11 = stdChecklist('ORG 1.1')
  const org12 = stdChecklist('ORG 1.2')

  // 批次 B1（2027，真实链路：提交→审批→发布）
  const b1 = createBatch(db, ACTOR, { planYear: 2027, name: '2027 跟踪场景批次' }, NOW).batchId
  e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId: b1, name: '南京全面审计（跟踪）', auditedUnitId: orgIdByCode(NJ),
    auditType: 'FA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-01', plannedMonthUntil: '2027-03',
    proposedLeaderId: shiId,
  }, NOW).entryId
  e2 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId: b1, name: '南京系统审计（组织）', auditedUnitId: orgIdByCode(NJ),
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-02', plannedMonthUntil: '2027-02',
  }, NOW).entryId
  e3 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId: b1, name: '运控系统审计（维修）', auditedUnitId: orgIdByCode(YXKZ),
    auditType: 'SA', disciplineCodes: ['MNT'], plannedMonthFrom: '2027-02', plannedMonthUntil: '2027-02',
  }, NOW).entryId
  e5 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId: b1, name: '南京全面审计（飞行事实）', auditedUnitId: orgIdByCode(NJ),
    auditType: 'FA', disciplineCodes: ['FLT'], plannedMonthFrom: '2027-01', plannedMonthUntil: '2027-01',
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1, [{ checklistId: org11.id }, { checklistId: org12.id }, { checklistId: mnt.id }], NOW)
  setPlanChecklists(db, ACTOR, e2, [{ checklistId: org11.id }], NOW)
  setPlanChecklists(db, ACTOR, e3, [{ checklistId: mnt.id }], NOW)
  setPlanChecklists(db, ACTOR, e5, [{ checklistId: flt.id }], NOW)
  submitBatch(db, ACTOR, b1, NOW)
  reviewBatch(db, ACTOR, b1, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, b1, NOW)
  // ORG（组织）1.2 行调减（直改行状态模拟工单 03 的审批结果）：退出完成率分母
  const org12Row = planRowsOf(e1).find((r) => r.checklistId === org12.id)!
  db.update(planChecklist).set({ status: 'reduced' }).where(eq(planChecklist.id, org12Row.id)).run()

  // 专项条目 S1（南京 SP（专项审计）ORG（组织），独立立项批准）
  s1 = upsertEntry(db, ACTOR, {
    sourceType: 'special', name: '南京专项核对（跟踪）', auditedUnitId: orgIdByCode(NJ), auditType: 'SP',
    disciplineCodes: ['ORG'], plannedMonthFrom: '2026-11', plannedMonthUntil: '2026-11',
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, s1, [{ checklistId: org11.id }], NOW)
  submitSpecialEntry(db, ACTOR, s1, NOW)
  reviewSpecialEntry(db, ACTOR, s1, { decision: 'approve' }, NOW)

  // 任务与实例事实（固定日期）：
  // T1（e1）2027-03 全月：不临期；ORG（组织）1.1 已提交（批准）、MNT（维修）未开始
  const rowsE1 = planRowsOf(e1)
  const rowOrg11OfE1 = rowsE1.find((r) => r.checklistId === org11.id)!
  const rowMntOfE1 = rowsE1.find((r) => r.checklistId === mnt.id)!
  t1 = fixtureExecution({
    taskCode: 'AP-2027-901', planEntryId: e1, leaderId: shiId,
    startDate: '2027-03-01', endDate: '2027-03-31',
    planChecklistId: rowOrg11OfE1.id, checklistId: org11.id, checklistVersionId: org11.versionId,
    owner: adminId, submittedAt: '2025-03-10T03:00:00.000Z', status: 'approved',
  }).taskId
  fixtureExecution({
    taskCode: 'AP-2027-901', planEntryId: e1,
    planChecklistId: rowMntOfE1.id, checklistId: mnt.id, checklistVersionId: mnt.versionId,
    owner: zhangId, submittedAt: null, status: 'not_started', scheduledDate: '2027-03-05',
  })
  // T2（e2）2026-11-20 至 11-28：距结束 2 天 → 3 日内临期档；实例填写中未提交
  const rowOfE2 = planRowsOf(e2)[0]!
  t2 = fixtureExecution({
    taskCode: 'AP-2027-902', planEntryId: e2, leaderId: shiId,
    startDate: '2026-11-20', endDate: '2026-11-28',
    planChecklistId: rowOfE2.id, checklistId: org11.id, checklistVersionId: org11.versionId,
    owner: zhangId, submittedAt: null, status: 'filling', scheduledDate: '2026-11-25',
  }).taskId
  // T3（s1 专项）2026-11-10 至 11-20：逾期 6 天；实例退回补充中（完成事实保留）
  const rowOfS1 = planRowsOf(s1)[0]!
  t3 = fixtureExecution({
    taskCode: 'AP-2027-903', planEntryId: s1, leaderId: shiId,
    startDate: '2026-11-10', endDate: '2026-11-20',
    planChecklistId: rowOfS1.id, checklistId: org11.id, checklistVersionId: org11.versionId,
    owner: adminId, submittedAt: '2025-09-01T00:00:00.000Z', status: 'returned',
  }).taskId
  // T4（e3）2026-11-01 至 11-15：逾期 11 天；无组长、实例已提交 → 无可催办对象
  const rowOfE3 = planRowsOf(e3)[0]!
  t4 = fixtureExecution({
    taskCode: 'AP-2027-904', planEntryId: e3, leaderId: null,
    startDate: '2026-11-01', endDate: '2026-11-15',
    planChecklistId: rowOfE3.id, checklistId: mnt.id, checklistVersionId: mnt.versionId,
    owner: adminId, submittedAt: '2025-05-20T01:00:00.000Z', status: 'submitted',
  }).taskId
  // T5（e5）无起止日期：不参与临期/逾期与月份筛选；飞行事实已提交
  const rowOfE5 = planRowsOf(e5)[0]!
  t5 = fixtureExecution({
    taskCode: 'AP-2027-905', planEntryId: e5, leaderId: null,
    planChecklistId: rowOfE5.id, checklistId: flt.id, checklistVersionId: flt.versionId,
    owner: adminId, submittedAt: '2025-01-10T00:00:00.000Z', status: 'approved',
  }).taskId
})

// ———————————————— 跟踪查询与完成率（验收第 1、2 条） ————————————————

describe('工单 09：跟踪查询、完成率与筛选', () => {
  it('无筛选全量：五任务按编号排序、行带条目与批次信息、实例明细完整；总体完成率与 completionRate 同一份函数相等', () => {
    const view = listTracking(db, {}, NOW)
    expect(view.today).toBe('2026-11-26')
    expect(view.tasks.map((t) => t.taskCode)).toEqual(['AP-2027-901', 'AP-2027-902', 'AP-2027-903', 'AP-2027-904', 'AP-2027-905'])
    const t1Row = view.tasks[0]!
    expect(t1Row).toMatchObject({
      entryCode: 'PE-2027-0001', entryName: '南京全面审计（跟踪）', sourceType: 'annual',
      unitName: '南京分公司', auditTypeLabel: '全面审计（FA）', leaderName: '史国向',
      startDate: '2027-03-01', endDate: '2027-03-31', taskStatusLabel: '已下发',
    })
    expect(t1Row.batchCode).toMatch(/^PB-2027-/)
    expect(t1Row.planYear).toBe(2027)
    // 实例明细：检查单、版本、负责人、计划执行日、状态、首次提交（中国时区日期）
    expect(t1Row.instances).toHaveLength(2)
    const submittedInstance = t1Row.instances.find((i) => i.firstSubmittedAt !== null)!
    expect(submittedInstance).toMatchObject({
      checklistCode: 'ORG 1.1', versionRevisionNo: 1, ownerName: '演示管理员',
      statusLabel: '已复核', firstSubmittedOn: '2025-03-10',
    })
    const pendingInstance = t1Row.instances.find((i) => i.firstSubmittedAt === null)!
    expect(pendingInstance).toMatchObject({ checklistCode: 'CK-T-MNT', ownerName: '张志明', scheduledDate: '2027-03-05', statusLabel: '未开始' })
    // 总体完成率（手工重算真值：分母 6＝e1 两行＋e2 一行＋e3 一行＋e5 一行＋专项一行，调减行退出；
    // 分子 4＝e1 ORG（组织）1.1＋e3＋e5＋专项的退回补充实例——退回不扣减）与同一份函数相等
    expect(view.completion).toEqual({ numerator: 4, denominator: 6, rate: 4 / 6 })
    expect(view.completion).toEqual(completionRate(db, {}, NOW))
  })

  it('按条目完成率：手工重算比对（调减行退出、退回不扣减、专项计入）；空分母给 null', () => {
    const byEntry = completionRateByEntry(db, {}, NOW)
    // 排序按条目编号（专项 PE（计划条目）-2026-0001 在前——编号年取计划开始月的年）
    expect(byEntry).toEqual([
      { entryId: s1, entryCode: 'PE-2026-0001', entryName: '南京专项核对（跟踪）', numerator: 1, denominator: 1, rate: 1 },
      { entryId: e1, entryCode: 'PE-2027-0001', entryName: '南京全面审计（跟踪）', numerator: 1, denominator: 2, rate: 0.5 },
      { entryId: e2, entryCode: 'PE-2027-0002', entryName: '南京系统审计（组织）', numerator: 0, denominator: 1, rate: 0 },
      { entryId: e3, entryCode: 'PE-2027-0003', entryName: '运控系统审计（维修）', numerator: 1, denominator: 1, rate: 1 },
      { entryId: e5, entryCode: 'PE-2027-0004', entryName: '南京全面审计（飞行事实）', numerator: 1, denominator: 1, rate: 1 },
    ])
    // 年度切片：专项条目不挂批次、不进年度切片（与总体完成率同一套切片规则）
    expect(completionRateByEntry(db, { planYear: 2027 }, NOW).map((r) => r.entryId)).toEqual([e1, e2, e3, e5])
    // 跟踪行上带的按条目完成率与上表一致
    const view = listTracking(db, {}, NOW)
    expect(view.tasks.find((t) => t.taskId === t1)!.completion).toEqual({ numerator: 1, denominator: 2, rate: 0.5 })
    expect(view.tasks.find((t) => t.taskId === t2)!.completion).toEqual({ numerator: 0, denominator: 1, rate: 0 })
    // 空分母：没有命中数据的年度切片
    expect(completionRate(db, { planYear: 2099 }, NOW).rate).toBeNull()
  })

  it('筛选：年度（与完成率同一语义——专项不进年度切片）、月份（任务起止区间重叠；无日期任务不进）、单位、类型、组长', () => {
    // 年度 2027：四个年度任务（专项任务 T3 除外）；总体完成率＝3/5（调减后年度切片分母 5、分子 3）
    const year2027 = listTracking(db, { year: 2027 }, NOW)
    expect(year2027.tasks.map((t) => t.taskId).sort()).toEqual([t1, t2, t4, t5].sort())
    expect(year2027.completion).toEqual({ numerator: 3, denominator: 5, rate: 3 / 5 })
    // 月份 2027-03：只有 T1（起止都在三月）；2026-11：T2、T3、T4（T5 无起止日期不参与）
    expect(listTracking(db, { month: '2027-03' }, NOW).tasks.map((t) => t.taskId)).toEqual([t1])
    expect(listTracking(db, { month: '2026-11' }, NOW).tasks.map((t) => t.taskId).sort()).toEqual([t2, t3, t4].sort())
    // 单位：运控只有 T4，完成率切片 1/1
    const yx = listTracking(db, { unitId: orgIdByCode(YXKZ) }, NOW)
    expect(yx.tasks.map((t) => t.taskId)).toEqual([t4])
    expect(yx.completion).toEqual({ numerator: 1, denominator: 1, rate: 1 })
    // 审计类型：SP（专项审计）只命中专项任务
    expect(listTracking(db, { auditType: 'SP' }, NOW).tasks.map((t) => t.taskId)).toEqual([t3])
    // 组长：史国向名下 T1、T2、T3
    expect(listTracking(db, { leaderId: shiId }, NOW).tasks.map((t) => t.taskId).sort()).toEqual([t1, t2, t3].sort())
    // 组合：年度＋单位
    expect(listTracking(db, { year: 2027, unitId: orgIdByCode(NJ) }, NOW).tasks.map((t) => t.taskId).sort()).toEqual([t1, t2, t5].sort())
  })

  it('筛选值不合法给可读的 400（每条筛选一个用例）', () => {
    expect(() => listTracking(db, { year: 'abc' }, NOW)).toThrow(TaskRejected)
    expect(() => listTracking(db, { year: 'abc' }, NOW)).toThrow(/年度/)
    expect(() => listTracking(db, { year: 1999 }, NOW)).toThrow(/2000—2100/)
    expect(() => listTracking(db, { month: '2027-13' }, NOW)).toThrow(/年-月/)
    expect(() => listTracking(db, { auditType: 'XX' }, NOW)).toThrow(/审计类型不合法/)
    expect(() => listTracking(db, { unitId: 999999 }, NOW)).toThrow(/不存在/)
    expect(() => listTracking(db, { unitId: 'abc' }, NOW)).toThrow(/正整数/)
    expect(() => listTracking(db, { leaderId: 999999 }, NOW)).toThrow(/不存在/)
  })

  it('只读与推导：三个读函数跑前后全部业务表行数不变（义务③——推导不回写库）', () => {
    const before = businessTableCounts()
    const view = listTracking(db, { year: 2027, month: '2027-03' }, NOW)
    expect(taskDeadlineMarks(db, NOW)).toHaveLength(3)
    expect(frequencyDueBoard(db, NOW)).toHaveLength(3)
    expect(view.tasks).toHaveLength(1)
    expect(businessTableCounts()).toEqual(before)
  })
})

// ———————————————— 任务临期与逾期（验收第 3 条） ————————————————

describe('工单 09：任务临期与逾期标记（固定日期）', () => {
  it('临期两级（taskDueRemindDays 两档：3 日内、7 日内）、逾期天数、无结束日期不参与', () => {
    const marks = taskDeadlineMarks(db, NOW)
    const byTask = new Map(marks.map((m) => [m.taskId, m]))
    // T2：结束 2026-11-28，今天 2026-11-26 → 剩 2 天 → 3 日内临期档（最小命中档）
    expect(byTask.get(t2)).toMatchObject({ taskCode: 'AP-2027-902', endDate: '2026-11-28', hint: 'due_soon', daysLeft: 2, windowDays: 3 })
    // T3：结束 2026-11-20 → 逾期 6 天
    expect(byTask.get(t3)).toMatchObject({ hint: 'overdue', daysLate: 6 })
    // T4：结束 2026-11-15 → 逾期 11 天
    expect(byTask.get(t4)).toMatchObject({ hint: 'overdue', daysLate: 11 })
    // T1（2027-03-31，剩 125 天）不临期；T5 无结束日期不参与
    expect(byTask.has(t1)).toBe(false)
    expect(byTask.has(t5)).toBe(false)
    // 「今天」可传参：同一天从 NEXT_DAY 看，T2 剩 1 天仍是 3 日内档
    const nextDayMark = new Map(taskDeadlineMarks(db, NEXT_DAY).map((m) => [m.taskId, m]))
    expect(nextDayMark.get(t2)).toMatchObject({ hint: 'due_soon', daysLeft: 1, windowDays: 3 })
  })

  it('已办结的任务不临期也不逾期（2026-11-30）：完成率满且实例全部复核通过才算办结；待复核、退回补充的照常逾期', () => {
    // T5 的实例已复核通过、条目完成率满：给它一个已过去的结束日期，仍不出逾期标记（此前会报逾期）
    db.update(auditTask).set({ startDate: '2026-10-01', endDate: '2026-10-10' }).where(eq(auditTask.id, t5)).run()
    const marks = new Map(taskDeadlineMarks(db, NOW).map((m) => [m.taskId, m]))
    expect(marks.has(t5)).toBe(false)
    expect(() => remindTask(db, ACTOR, t5, NOW)).toThrow(/尚未临期/)
    // T4 已提交待复核、T3 退回补充中：完成率都算满，但仍有事要办——照常逾期
    expect(marks.get(t4)).toMatchObject({ hint: 'overdue' })
    expect(marks.get(t3)).toMatchObject({ hint: 'overdue' })
    // 跟踪行的执行状态同一口径推导：T5 已完成、T3/T4 执行中、T2 填写中＝执行中
    const states = new Map(listTracking(db, {}, NOW).tasks.map((t) => [t.taskId, t.executionStateLabel]))
    expect([states.get(t5), states.get(t4), states.get(t3), states.get(t2)]).toEqual(['已完成', '执行中', '执行中', '执行中'])
    db.update(auditTask).set({ startDate: null, endDate: null }).where(eq(auditTask.id, t5)).run()
  })

  it('7 日内档：把 T2 的结束日期改到 5 天后 → 命中 7 日内档（次小档）', () => {
    db.update(auditTask).set({ endDate: '2026-12-01' }).where(eq(auditTask.id, t2)).run()
    const mark = new Map(taskDeadlineMarks(db, NOW).map((m) => [m.taskId, m])).get(t2)!
    expect(mark).toMatchObject({ hint: 'due_soon', daysLeft: 5, windowDays: 7 })
    db.update(auditTask).set({ endDate: '2026-11-28' }).where(eq(auditTask.id, t2)).run()
  })
})

// ———————————————— 频次到期预警（验收第 4 条） ————————————————

describe('工单 09：频次到期预警区（单位×专业推导）', () => {
  it('上次审计、下次到期（档位映射 D13）、临期与逾期升级档；专项实例不计入事实；排序逾期在前', () => {
    const board = frequencyDueBoard(db, NOW)
    expect(board).toHaveLength(3)
    // 逾期在前：运控×维修（SA（系统审计）年度档 12 个月：2025-05-20 → 2026-05-20，已逾期 190 天；升级线 [3,7] 全越 → 2 档）
    expect(board[0]).toMatchObject({
      unitName: '运行控制中心', discipline: 'MNT', disciplineName: '维修',
      lastAuditOn: '2025-05-20', nextDueOn: '2026-05-20', hint: 'overdue', daysLate: 190, escalationLevel: 2,
    })
    // 临期次之：南京×飞行（FA（全面审计）注册期档 24 个月：2025-01-10 → 2027-01-10，剩 45 天 ≤ 60 天窗口）
    expect(board[1]).toMatchObject({
      unitName: '南京分公司', discipline: 'FLT', lastAuditOn: '2025-01-10', nextDueOn: '2027-01-10',
      hint: 'dueSoon', daysLeft: 45,
    })
    // 正常最后：南京×组织（FA（全面审计）：2025-03-10 → 2027-03-10，剩 104 天 > 60 天窗口）
    expect(board[2]).toMatchObject({
      unitName: '南京分公司', discipline: 'ORG', lastAuditOn: '2025-03-10', nextDueOn: '2027-03-10',
      hint: 'ok', daysLeft: 104,
    })
    // 专项（SP（专项审计））条目的实例不计入事实：南京×组织的最近事实仍是年度条目 FA（全面审计）的 2025-03-10
    //（专项实例提交于 2025-09-01，若被计入会覆盖该行——D13）
    expect(board.find((r) => r.discipline === 'ORG')!.lastAuditOn).toBe('2025-03-10')
    // 只读：预警区跑前后业务表无变化（义务③）
    const before = businessTableCounts()
    frequencyDueBoard(db, NOW)
    expect(businessTableCounts()).toEqual(before)
  })
})

// ———————————————— 催办（验收第 5 条） ————————————————

describe('工单 09：催办（通知行＋事件，同日去重）', () => {
  it('对临期任务催办：组长＋未完成实例负责人各一行站内通知（event_key 按任务＋日期）＋一条业务事件', () => {
    const outcome = remindTask(db, ACTOR, t2, NOW)
    expect(outcome).toMatchObject({ taskId: t2, taskCode: 'AP-2027-902', hint: 'due_soon', endDate: '2026-11-28', notifiedCount: 2, skippedCount: 0 })
    // 收件人：组长史国向（leader）＋未完成实例负责人张志明（owner）
    expect(outcome.recipients.map((r) => [r.displayName, r.role])).toEqual([['史国向', 'leader'], ['张志明', 'owner']])
    const rows = notificationsOfTask(t2)
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.eventKey === `task.remind.${t2}.2026-11-26`)).toBe(true)
    expect(rows.every((r) => r.objectType === 'audit_task' && r.objectId === t2)).toBe(true)
    expect(rows.every((r) => r.category === '临期' && r.urgency === 'normal')).toBe(true)
    expect(rows.every((r) => r.title.includes('AP-2027-902') && r.content.includes('2026-11-28'))).toBe(true)
    // 一条催办业务事件（对象类型 audit_task、快照带收件人）
    const reminded = eventsOfTask(t2).filter((e) => e.action === 'reminded')
    expect(reminded).toHaveLength(1)
    expect(reminded[0]!.state).toBe('completed')
    expect(JSON.parse(reminded[0]!.contentSnapshotJson!)).toMatchObject({ notifiedCount: 2, skippedCount: 0, hint: 'due_soon' })
  })

  it('同日重复催办：通知不重复建（uq_notification_event 兜底）、调用仍成功、事件再记一条', () => {
    const outcome = remindTask(db, ACTOR, t2, NOW)
    expect(outcome).toMatchObject({ notifiedCount: 0, skippedCount: 2 })
    expect(notificationsOfTask(t2)).toHaveLength(2) // 仍是两行
    expect(eventsOfTask(t2).filter((e) => e.action === 'reminded')).toHaveLength(2)
  })

  it('跨日再催：event_key 的日期段变化，重新建通知', () => {
    const outcome = remindTask(db, ACTOR, t2, NEXT_DAY)
    expect(outcome).toMatchObject({ notifiedCount: 2, skippedCount: 0 })
    const keys = new Set(notificationsOfTask(t2).map((r) => r.eventKey))
    expect(keys).toEqual(new Set([`task.remind.${t2}.2026-11-26`, `task.remind.${t2}.2026-11-27`]))
  })

  it('对逾期任务催办：通知分类「逾期」、紧急度 high；实例都已完成时只催组长', () => {
    const outcome = remindTask(db, ACTOR, t3, NOW)
    expect(outcome).toMatchObject({ hint: 'overdue', notifiedCount: 1, skippedCount: 0 })
    expect(outcome.recipients.map((r) => [r.displayName, r.role])).toEqual([['史国向', 'leader']])
    const rows = notificationsOfTask(t3)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ category: '逾期', urgency: 'high', eventKey: `task.remind.${t3}.2026-11-26` })
    expect(rows[0]!.content).toContain('已逾期 6 天')
  })

  it('被拒用例：不临期、无结束日期、无可催办对象、对象不存在、标识不合法', () => {
    expect(() => remindTask(db, ACTOR, t1, NOW)).toThrow(/尚未临期/)
    expect(() => remindTask(db, ACTOR, t5, NOW)).toThrow(/没有结束日期/)
    expect(() => remindTask(db, ACTOR, t4, NOW)).toThrow(/没有可催办的对象/)
    expect(() => remindTask(db, ACTOR, 999999, NOW)).toThrow(TaskNotFound)
    expect(() => remindTask(db, ACTOR, 0, NOW)).toThrow(TaskRejected)
  })

  it('催办之外不写业务表：通知与事件只增（其余表行数不变），通知已读状态不影响业务', () => {
    // 前面用例共催办：T2 三次（2＋0＋2 通知）、T3 一次（1 通知）→ 通知 5 行、催办事件 4 条
    expect(db.select().from(notification).all()).toHaveLength(5)
    expect(db.select().from(businessEvent).where(eq(businessEvent.action, 'reminded')).all()).toHaveLength(4)
    // 通知的已读位只是通知自身状态：置已读不改变任何业务表（模拟消费方置已读后的只读断言）
    db.update(notification).set({ readAt: NOW }).where(eq(notification.objectId, t2)).run()
    const before = businessTableCounts()
    const view = listTracking(db, {}, NOW)
    expect(view.tasks).toHaveLength(5)
    expect(view.completion).toEqual({ numerator: 4, denominator: 6, rate: 4 / 6 })
    expect(businessTableCounts()).toEqual({ ...before, notifications: before.notifications })
  })
})
