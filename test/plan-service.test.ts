// 计划服务的服务层测试（M2（里程碑 2，计划与执行）工单 01 年度计划编制＋工单 02 审批与发布＋工单 03 计划变更·调减）。
// 覆盖票面验收里服务层能验的各条：
// - 编号服务四类编号（PB（计划批次）/PE（计划条目）/AP（审计项目）/问题编号），问题编号按 numbering 配置按「年月＋类型＋单位」分组递增；唯一冲突重算一次；
// - 批次创建：编号 PB（计划批次）-年-三位序号系统生成不可改、同年递增、年份必填、草稿状态、记 created 业务事件；
// - 条目校验（每条规则一个被拒用例）：在用组织、五枚举、FA（全面审计）联动七专业、SA（系统审计）限单专业、
//   月份区间上不早于下、拟派组长须在用、专业非空且不含客舱（CAB）、专项条目独立立项不挂批次（来源互斥）；
// - 预挂：检查单行钉当前生效版本、模板行须已发布修订、original_selection_json 写当时的选择、同一条目同一检查单只挂一次、
//   整组替换、复制条目预挂照搬、删除条目与整批删除；
// - 覆盖预演：上次审计日期（构造的执行事实 first_submitted_at）、下次到期日（档位映射 D13）、本批是否已安排、
//   缺项与逾期提示、拟派组长月份冲突、专项条目的实例不计入事实；推导不回写库（前后库无变化）；完成率口径手工重算比对；
// - 工单 02：提交（流程快照、pending 待办、assignedTo）、审批（通过保持 under_review、退回意见必填、幂等由待办办结拦住）、
//   发布（事务内冻结整批快照与条目发布范围快照、original_selection_json 定格）、快照保护（发布后来源检查单出新版，
//   快照与钉版不变）、已发布/审批中不可编辑删除、专项独立提交与批准、引用更新提示与一键更新（只对草稿批次生效）；
// - 工单 03：调减申请的校验（仅生效条目、至少一张、行属条目、混有已填写实例整单拒绝）、草稿可改可删、
//   提交（流程快照、待办、重复提交被状态条件挡）、审批（通过即同事务应用——行转 reduced、未填写实例退出实施队列、
//   条目全部调减时转 reduced、写 approvedBy/approvedAt/appliedAt；退回意见必填；重复审批被拒）、
//   完成率分母排除（三行构造手工重算：一行已提交、一行已填写不可调、一行未实施被调）、不物理删除、
//   库约束 ck_execution_reduce_guard 兜底、变更业务事件四条（created/submitted/approved/applied，对象类型 plan_change）、
//   变更历史追溯时间线（条目＋变更单＋任务＋实例事件聚合，动作中文标签与摘要）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m2-plan.db 与存档目录 data/test-m2-plan-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据：发布真实 ORG（组织）分册并生成标准检查单（预挂来源，22 张全是 ORG（组织）分册）；
// 预演用的跨专业执行事实以直插的检查单与版本构造（票面允许构造事实）。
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
  appSetting, appUser, auditItem, auditPlanBatch, auditPlanEntry, assessment, auditTask, businessEvent,
  checklist, checklistExecution, checklistVersion, issue, organization, planChange, planChecklist,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  createChecklist, deleteChecklist, saveDraftVersion, setChecklistStatus, submitVersion, reviewVersion, createRevision,
} from '../server/utils/custom-checklist-service'
import { createTemplate, publishTemplate } from '../server/utils/checklist-template-service'
import { nextBatchCode, nextEntryCode, nextIssueNumber, nextTaskCode, insertWithCodeRetry } from '../server/utils/numbering-service'
import {
  addMonths, completionRate, completionRateByEntry, coveragePreview, dueHint, lastAuditFacts, loadAuditFrequency,
  nextDueDate, tierCodeOfAuditType,
} from '../server/utils/plan-derivation'
import { chinaDateOf } from '#shared/utils/china-date'
import {
  createBatch, copyEntry, createReduction, deleteBatch, deleteEntry, deleteReduction, entryChangeHistory,
  getBatchDetail, listBatches, listChanges, listSpecialEntries, listStaleReferences, PlanNotFound, PlanRejected,
  publishPlanBatch, refreshReferences, reviewBatch, reviewReduction, reviewSpecialEntry, setPlanChecklists,
  submitBatch, submitReduction, submitSpecialEntry, updateReduction, upsertEntry,
} from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { listQueue, saveAssessment } from '../server/utils/execution-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m2-plan.db'
const UPLOADS = 'data/test-m2-plan-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m2-plan）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m2-plan')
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

// 操作人：种子里的演示管理员（质量审计管理人员＋审批人员＋系统管理员，持 plan.write 与 plan.approve）
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const REVIEW_ACTOR = { name: '演示管理员', userId: adminId }
const NOW = '2026-11-26T08:00:00.000Z' // 中国时区 2026-11-26 16:00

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
  return { id: cl.id, versionId: ver.id, revisionNo: ver.revisionNo }
}
const batchRow = (id: number) => {
  const [row] = db.select().from(auditPlanBatch).where(eq(auditPlanBatch.id, id)).limit(1).all()
  if (!row) throw new Error(`没有标识为 ${id} 的批次`)
  return row
}
const entryRow = (id: number) => {
  const [row] = db.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, id)).limit(1).all()
  if (!row) throw new Error(`没有标识为 ${id} 的条目`)
  return row
}
const planRowsOf = (entryId: number) =>
  db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).all()
const eventsOf = (objectType: string, objectId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId)))
    .orderBy(businessEvent.id).all()
/** 整库五张关键表的行数（推导不回写库的比对基准） */
const rowCountsWithEvents = () => ({
  batches: db.select().from(auditPlanBatch).all().length,
  entries: db.select().from(auditPlanEntry).all().length,
  planRows: db.select().from(planChecklist).all().length,
  executions: db.select().from(checklistExecution).all().length,
  events: db.select().from(businessEvent).all().length,
})
/** 直插一张指定专业的检查单与生效第 1 版（构造跨专业执行事实用——标准检查单只有 ORG（组织）分册） */
function insertChecklistWithScope(code: string, name: string, disciplines: string[]): { id: number; versionId: number } {
  const [cl] = db.insert(checklist).values({
    code, name, kind: 'custom_standard', status: 'active', createdBy: adminId, createdAt: NOW, updatedAt: NOW,
  }).returning({ id: checklist.id }).all()
  const [ver] = db.insert(checklistVersion).values({
    checklistId: cl!.id, revisionNo: 1, status: 'effective',
    applicableScopeJson: JSON.stringify({ disciplines }), createdAt: NOW, effectiveAt: NOW,
  }).returning({ id: checklistVersion.id }).all()
  return { id: cl!.id, versionId: ver!.id }
}
/** 直建一条执行实例事实（构造覆盖预演与完成率的独立真值），返回任务与实例标识。
 *  一条计划安排一个任务（audit_task.plan_entry_id 唯一）：同一安排的事实复用已有任务行 */
function insertExecutionFact(input: {
  planChecklistId: number; checklistId: number; checklistVersionId: number
  owner: number; submittedAt: string | null; taskCode: string; planEntryId: number
}): { taskId: number; executionId: number } {
  let taskId = db.select({ id: auditTask.id }).from(auditTask)
    .where(eq(auditTask.planEntryId, input.planEntryId)).limit(1).all()[0]?.id
  if (taskId === undefined) {
    const [task] = db.insert(auditTask).values({
      planEntryId: input.planEntryId, code: input.taskCode, name: `预演事实任务 ${input.taskCode}`,
      createdAt: NOW,
    }).returning({ id: auditTask.id }).all()
    taskId = task!.id
  }
  const [execution] = db.insert(checklistExecution).values({
    taskId, planChecklistId: input.planChecklistId, checklistId: input.checklistId,
    checklistVersionId: input.checklistVersionId, ownerId: input.owner,
    originalScopeSnapshotJson: '{}', dispatchedAt: NOW, firstSubmittedAt: input.submittedAt,
  }).returning({ id: checklistExecution.id }).all()
  return { taskId, executionId: execution!.id }
}

// ---------- 数据准备：发布真实分册、生成标准检查单、备好生效的自制检查单与已发布模板 ----------

const NJ = 'NJFGS' // 南京分公司
const YXKZ = 'YXKZ' // 运行控制中心
/** 已发布模板的标识与编码（预挂模板用） */
let templateId = 0
let templateCode = ''
/** 生效自制检查单 CL1（引用更新与快照保护的来源）与它的生效第 1 版 */
let cl1Id = 0
let cl1Code = ''
let cl1VersionId1 = 0
/** 跨专业事实用直插检查单（MNT（维修）、FLT（飞行）各一） */
let fakeMnt: { id: number; versionId: number }

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, REVIEW_ACTOR)
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  // 生效自制检查单 CL1：一个标准项（生效第 1 版）——预挂、引用更新与快照保护的来源
  const cl = createChecklist(db, ACTOR, { name: '计划预挂来源单' }, NOW)
  saveDraftVersion(db, ACTOR, cl.checklistId, 1, {
    name: '计划预挂来源单',
    items: [{ sourceType: 'standard', standardItemId: stdChecklist('ORG 1.1').id }],
  }, NOW)
  submitVersion(db, ACTOR, cl.checklistId, 1, NOW)
  reviewVersion(db, ACTOR, cl.checklistId, 1, { decision: 'approve' }, NOW)
  cl1Id = cl.checklistId
  const [clRow] = db.select().from(checklist).where(eq(checklist.id, cl1Id)).limit(1).all()
  cl1Code = clRow!.code
  const [cl1Ver] = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, cl1Id), eq(checklistVersion.status, 'effective'))).limit(1).all()
  cl1VersionId1 = cl1Ver!.id

  // 已发布模板：空白内容——预挂模板用（发布即落 published 状态）
  const tpl = createTemplate(db, ACTOR, { name: '计划预挂模板' }, NOW)
  publishTemplate(db, ACTOR, tpl.templateId, NOW)
  templateId = tpl.templateId
  templateCode = tpl.code

  fakeMnt = insertChecklistWithScope('CK-T-MNT', '预演事实用维修单', ['MNT'])
})

// ———————————————— 编号服务（工单 01 验收第 10 条） ————————————————

describe('编号服务：四类编号', () => {
  it('批次 PB（计划批次）-<年>-<三位序号>、条目 PE（计划条目）-<年>-<四位序号>、任务 AP（审计项目）-<年>-<三位序号>（年按中国时区取）：空年各取 001', () => {
    expect(nextBatchCode(db, 2099)).toBe('PB-2099-001')
    expect(nextEntryCode(db, 2099)).toBe('PE-2099-0001')
    expect(nextTaskCode(db, NOW)).toBe('AP-2026-001') // NOW 是零时区 11-26，中国时区仍 2026 年
    expect(nextTaskCode(db, '2025-12-31T17:00:00.000Z')).toBe('AP-2026-001') // 中国时区已跨到 2026-01-01
    expect(nextTaskCode(db, '2026-12-31T15:59:59.000Z')).toBe('AP-2026-001') // 中国时区 23:59，仍在 2026 年
  })

  it('问题编号按 numbering 配置 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}：年月按中国时区、KIND=FO（问题编号种类）、分组前缀取 001', () => {
    expect(nextIssueNumber(db, { auditType: 'FA', siteCode: 'NJFGS' }, NOW)).toBe('202611-FA-FO-NJFGS-001')
    expect(nextIssueNumber(db, { auditType: 'FA', siteCode: 'NJFGS' }, '2026-11-30T17:00:00.000Z')).toBe('202612-FA-FO-NJFGS-001') // 中国时区已进 12 月
    expect(nextIssueNumber(db, { auditType: 'SA', siteCode: 'NJFGS' }, NOW)).toBe('202611-SA-FO-NJFGS-001')
    expect(nextIssueNumber(db, { auditType: 'FA', siteCode: 'YXKZ' }, NOW)).toBe('202611-FA-FO-YXKZ-001')
  })

  it('配置坏时问题编号给可读原因，不编造；配置恢复后照常', () => {
    const [setting] = db.select({ id: appSetting.id }).from(appSetting).where(eq(appSetting.code, 'numbering')).limit(1).all()
    db.update(appSetting).set({ valueJson: 'not-json' }).where(eq(appSetting.id, setting!.id)).run()
    expect(() => nextIssueNumber(db, { auditType: 'FA', siteCode: 'NJFGS' }, NOW)).toThrow(/numbering/)
    db.update(appSetting).set({ valueJson: JSON.stringify({ pattern: '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}', sequenceWidth: 3 }) })
      .where(eq(appSetting.id, setting!.id)).run()
    expect(nextIssueNumber(db, { auditType: 'FA', siteCode: 'NJFGS' }, NOW)).toBe('202611-FA-FO-NJFGS-001')
  })

  it('insertWithCodeRetry：唯一冲突重算一次；非唯一约束错误原样放行', () => {
    // 模拟并发抢号：第一次插入前先把算出的编号占掉（另一行先写），插入撞唯一索引后重算取下一个编号
    let attempt = 0
    const code = insertWithCodeRetry(
      (c) => {
        attempt += 1
        if (attempt === 1) {
          db.insert(auditPlanBatch).values({
            code: c, planYear: 2031, name: '并发占号批次', createdBy: adminId, createdAt: NOW,
          }).run()
        }
        db.insert(auditPlanBatch).values({
          code: c, planYear: 2031, name: '重试批次', createdBy: adminId, createdAt: NOW,
        }).run()
      },
      () => (attempt === 0 ? 'PB-2031-001' : nextBatchCode(db, 2031)),
    )
    expect(code).toBe('PB-2031-002') // 撞号后重算成功
    expect(() => insertWithCodeRetry(() => { throw new Error('boom') }, () => 'X-1')).toThrow('boom')
  })
})

// ———————————————— 批次（工单 01 验收第 1、6 条） ————————————————

describe('工单 01：批次创建、列表与删除', () => {
  it('创建：编号系统生成不可改、同年递增、草稿状态、记 created 事件；年份与名称必填', () => {
    const a = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划' }, NOW)
    expect(a).toMatchObject({ code: 'PB-2027-001', planYear: 2027, status: 'draft' })
    const b = createBatch(db, ACTOR, { planYear: 2027, name: '2027 备用批次' }, NOW)
    expect(b.code).toBe('PB-2027-002') // 同年递增不重复
    const events = eventsOf('audit_plan_batch', a.batchId)
    expect(events.map((e) => e.action)).toEqual(['created'])
    expect(JSON.parse(events[0]!.contentSnapshotJson!)).toMatchObject({ planYear: 2027, name: '2027 年度审计计划' })
    // 年份必填（字符串、超界、缺失各一）
    expect(() => createBatch(db, ACTOR, { planYear: '2027', name: 'x' }, NOW)).toThrow(PlanRejected)
    expect(() => createBatch(db, ACTOR, { planYear: 1999, name: 'x' }, NOW)).toThrow(/计划年度必填/)
    expect(() => createBatch(db, ACTOR, { name: 'x' }, NOW)).toThrow(/计划年度必填/)
    expect(() => createBatch(db, ACTOR, { planYear: 2027, name: '  ' }, NOW)).toThrow(/批次名称必填/)
    // 列表：按年度筛选与条目数
    const list = listBatches(db, { planYear: 2027 })
    expect(list.total).toBe(2)
    expect(list.items[0]).toMatchObject({ code: 'PB-2027-001', statusLabel: '草稿', entryCount: 0, approved: false, createdByName: '演示管理员' })
  })

  it('草稿批次可整批删除（连同条目与预挂行、事件一并移除不留孤儿）；再删同一个得 404', () => {
    const batch = createBatch(db, ACTOR, { planYear: 2032, name: '待删除批次' }, NOW)
    const entry = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: batch.batchId, name: '待删条目',
      auditedUnitId: orgIdByCode(NJ), auditType: 'SA', disciplineCodes: ['ORG'],
      plannedMonthFrom: '2032-01', plannedMonthUntil: '2032-02',
    }, NOW)
    setPlanChecklists(db, ACTOR, entry.entryId, [{ checklistId: stdChecklist('ORG 1.1').id }], NOW)
    expect(planRowsOf(entry.entryId)).toHaveLength(1)
    expect(deleteBatch(db, ACTOR, batch.batchId, NOW)).toEqual({ deleted: true })
    expect(db.select().from(auditPlanBatch).where(eq(auditPlanBatch.id, batch.batchId)).all()).toHaveLength(0)
    expect(db.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, entry.entryId)).all()).toHaveLength(0)
    expect(planRowsOf(entry.entryId)).toHaveLength(0)
    expect(eventsOf('audit_plan_batch', batch.batchId)).toHaveLength(0)
    expect(eventsOf('audit_plan_entry', entry.entryId)).toHaveLength(0)
    expect(() => deleteBatch(db, ACTOR, batch.batchId, NOW)).toThrow(PlanNotFound)
  })
})

// ———————————————— 条目（工单 01 验收第 2、3 条） ————————————————

describe('工单 01：条目录入校验（每条规则一个被拒用例）', () => {
  let batchId = 0
  beforeAll(() => {
    batchId = createBatch(db, ACTOR, { planYear: 2028, name: '条目校验批次' }, NOW).batchId
  })

  const base = { name: '校验条目', auditedUnitId: orgIdByCode(NJ), auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2028-01', plannedMonthUntil: '2028-02' }

  it('合法年度条目：编号 PE（计划条目）-<年>-四位序号、FA（全面审计）联动为适用七专业、记 created 事件', () => {
    const created = upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, auditType: 'FA', disciplineCodes: ['ORG', 'FLT'] }, NOW)
    expect(created.code).toBe('PE-2028-0001')
    expect(created.status).toBe('draft')
    const row = entryRow(created.entryId)
    expect(JSON.parse(row.disciplineCodesJson)).toEqual(['ORG', 'FLT', 'DSP', 'MNT', 'GRH', 'CGO', 'SEC'])
    expect(row.sourceType).toBe('annual')
    expect(row.batchId).toBe(batchId)
    const events = eventsOf('audit_plan_entry', created.entryId)
    expect(events.map((e) => e.action)).toEqual(['created'])
    expect(JSON.parse(events[0]!.contentSnapshotJson!)).toMatchObject({ sourceType: 'annual', batchId })
  })

  it('被审计单位须为在用组织：不存在 404、已停用 400', () => {
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, auditedUnitId: 999999 }, NOW)).toThrow(PlanNotFound)
    db.insert(organization).values({ code: 'DEAD1', name: '已停用单位', kind: 'department', status: 'inactive', createdAt: NOW, updatedAt: NOW }).run()
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, auditedUnitId: orgIdByCode('DEAD1') }, NOW))
      .toThrow(/不在用/)
  })

  it('审计类型限五枚举；专业清单非空、不含客舱（CAB）与未知码', () => {
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, auditType: 'XX' }, NOW)).toThrow(/审计类型不合法/)
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, disciplineCodes: [] }, NOW)).toThrow(/专业范围至少选一个/)
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, disciplineCodes: ['CAB'] }, NOW)).toThrow(/客舱（CAB）对本航司不适用/)
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, disciplineCodes: ['XX'] }, NOW)).toThrow(/专业码不合法/)
  })

  it('SA（系统审计）限单专业：两个专业被拒、一个通过', () => {
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, disciplineCodes: ['ORG', 'FLT'] }, NOW))
      .toThrow(/系统审计（SA）限单专业/)
    const one = upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, name: '单专业条目', plannedMonthFrom: '2028-03', plannedMonthUntil: '2028-03' }, NOW)
    expect(JSON.parse(entryRow(one.entryId).disciplineCodesJson)).toEqual(['ORG'])
  })

  it('计划月份区间：上不早于下；格式必须是「年-月」', () => {
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, plannedMonthFrom: '2028-02', plannedMonthUntil: '2028-01' }, NOW))
      .toThrow(/区间不合法/)
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, plannedMonthFrom: '2028-13', plannedMonthUntil: '2028-12' }, NOW))
      .toThrow(/年-月/)
  })

  it('拟派组长须为在用账号：不存在 404、已停用 400、合法通过', () => {
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, proposedLeaderId: 999999 }, NOW)).toThrow(PlanNotFound)
    db.insert(appUser).values({
      organizationId: orgIdByCode('CPA'), account: 'dead-user', displayName: '停用账号', status: 'inactive', createdAt: NOW, updatedAt: NOW,
    }).run()
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, proposedLeaderId: userIdByAccount('dead-user') }, NOW))
      .toThrow(/不在用/)
    const ok = upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, name: '带组长条目', plannedMonthFrom: '2028-04', plannedMonthUntil: '2028-04', proposedLeaderId: userIdByAccount('shiguoxiang') }, NOW)
    expect(entryRow(ok.entryId).proposedLeaderId).toBe(userIdByAccount('shiguoxiang'))
  })

  it('背景（说明／目的／对象并入）超长被拒；来源互斥：年度条目必须挂批次、专项条目不挂批次', () => {
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId, background: '长'.repeat(2001) }, NOW)).toThrow(/不能超过 2000 字/)
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'annual', batchId: undefined }, NOW)).toThrow(/年度条目必须挂批次/)
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'special', batchId, name: '挂了批次的专项' }, NOW))
      .toThrow(/专项条目独立立项、不挂批次/)
  })

  it('专项条目独立立项（草稿）：编号年取计划开始月的年；来源类型词表外被拒', () => {
    const special = upsertEntry(db, ACTOR, {
      sourceType: 'special', name: '演示专项', auditedUnitId: orgIdByCode(YXKZ), auditType: 'SP',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2026-11', plannedMonthUntil: '2026-12',
      background: '目的：核对运行控制手册落实情况。对象：运控中心。说明：演示专项。',
    }, NOW)
    expect(special.code).toBe('PE-2026-0001')
    const row = entryRow(special.entryId)
    expect(row.sourceType).toBe('special')
    expect(row.batchId).toBeNull()
    expect(row.background).toContain('目的：核对运行控制手册')
    expect(() => upsertEntry(db, ACTOR, { ...base, sourceType: 'other', batchId }, NOW)).toThrow(/来源类型只认/)
    const list = listSpecialEntries(db, {})
    expect(list.items.some((e) => e.id === special.entryId)).toBe(true)
  })
})

// ———————————————— 预挂、复制与删除条目（工单 01 验收第 4、6 条） ————————————————

describe('工单 01：预挂、复制与删除', () => {
  let batchId = 0
  let entryId = 0
  beforeAll(() => {
    batchId = createBatch(db, ACTOR, { planYear: 2029, name: '预挂批次' }, NOW).batchId
    entryId = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId, name: '预挂条目', auditedUnitId: orgIdByCode(NJ), auditType: 'SA',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2029-01', plannedMonthUntil: '2029-03',
    }, NOW).entryId
  })

  it('整组预挂：检查单行钉当前生效版本、模板行记修订；original_selection_json 写当时的选择', () => {
    const org11 = stdChecklist('ORG 1.1')
    const org12 = stdChecklist('ORG 1.2')
    const saved = setPlanChecklists(db, ACTOR, entryId, [
      { checklistId: org11.id }, { checklistId: org12.id }, { templateId },
    ], NOW)
    expect(saved.planChecklistCount).toBe(3)
    const rows = planRowsOf(entryId)
    const checklistRows = rows.filter((r) => r.checklistId !== null)
    expect(checklistRows.map((r) => [r.checklistId, r.checklistVersionId])).toEqual([[org11.id, org11.versionId], [org12.id, org12.versionId]])
    expect(JSON.parse(checklistRows[0]!.originalSelectionJson)).toMatchObject({
      kind: 'checklist', checklistId: org11.id, checklistVersionId: org11.versionId, checklistVersionRevisionNo: org11.revisionNo,
    })
    const templateRows = rows.filter((r) => r.templateId !== null)
    expect(JSON.parse(templateRows[0]!.originalSelectionJson)).toMatchObject({
      kind: 'template', templateId, templateCode, templateRevisionNo: 1,
    })
    // 详情带出来源、版本、状态与范围
    const detail = getBatchDetail(db, batchId)
    const view = detail.entries[0]!
    expect(view.planChecklists).toHaveLength(3)
    expect(view.planChecklists[0]).toMatchObject({ kind: 'checklist', checklistCode: 'ORG 1.1', checklistVersionRevisionNo: 1, checklistVersionStatus: 'effective' })
    expect(view.planChecklists[2]).toMatchObject({ kind: 'template', templateCode, templateRevisionNo: 1 })
  })

  it('同一条目同一检查单只挂一次（服务层先给可读原因）；来源二选一；不存在的对象 404', () => {
    const org11 = stdChecklist('ORG 1.1')
    expect(() => setPlanChecklists(db, ACTOR, entryId, [{ checklistId: org11.id }, { checklistId: org11.id }], NOW))
      .toThrow(/同一条目里同一检查单只挂一次/)
    expect(() => setPlanChecklists(db, ACTOR, entryId, [{ checklistId: org11.id, templateId }], NOW)).toThrow(/必须二选一/)
    expect(() => setPlanChecklists(db, ACTOR, entryId, [{}], NOW)).toThrow(/必须二选一/)
    expect(() => setPlanChecklists(db, ACTOR, entryId, [{ checklistId: 999999 }], NOW)).toThrow(PlanNotFound)
    expect(() => setPlanChecklists(db, ACTOR, entryId, [{ templateId: 999999 }], NOW)).toThrow(PlanNotFound)
  })

  it('预挂来源限「在用且有生效版本」与「已发布修订」：停用检查单、无生效版本检查单、草稿模板各被拒', () => {
    // 停用的自制检查单
    const disabled = createChecklist(db, ACTOR, { name: '停用来源单' }, NOW)
    saveDraftVersion(db, ACTOR, disabled.checklistId, 1, { name: '停用来源单', items: [{ sourceType: 'internal', requirementText: '内容。' }] }, NOW)
    submitVersion(db, ACTOR, disabled.checklistId, 1, NOW)
    reviewVersion(db, ACTOR, disabled.checklistId, 1, { decision: 'approve' }, NOW)
    setChecklistStatus(db, ACTOR, disabled.checklistId, { action: 'disable', reason: '测试停用' }, NOW)
    expect(() => setPlanChecklists(db, ACTOR, entryId, [{ checklistId: disabled.checklistId }], NOW)).toThrow(/停用/)
    // 只有草稿版本（无生效版本）的自制检查单
    const draftOnly = createChecklist(db, ACTOR, { name: '无生效来源单' }, NOW)
    saveDraftVersion(db, ACTOR, draftOnly.checklistId, 1, { name: '无生效来源单', items: [{ sourceType: 'internal', requirementText: '内容。' }] }, NOW)
    expect(() => setPlanChecklists(db, ACTOR, entryId, [{ checklistId: draftOnly.checklistId }], NOW)).toThrow(/没有生效版本/)
    // 草稿模板
    const draftTpl = createTemplate(db, ACTOR, { name: '草稿预挂模板' }, NOW)
    expect(() => setPlanChecklists(db, ACTOR, entryId, [{ templateId: draftTpl.templateId }], NOW)).toThrow(/不是已发布修订/)
    deleteChecklist(db, ACTOR, draftOnly.checklistId, NOW)
  })

  it('整组替换：再保存一次只剩新清单；草稿条目可复制（预挂照搬、新编号）；草稿条目可删（行与事件一并移除）', () => {
    const org11 = stdChecklist('ORG 1.1')
    const replaced = setPlanChecklists(db, ACTOR, entryId, [{ checklistId: org11.id }], NOW)
    expect(replaced.planChecklistCount).toBe(1)
    expect(planRowsOf(entryId)).toHaveLength(1)
    // 每次保存记业务事件
    const events = eventsOf('audit_plan_entry', entryId)
    expect(events.filter((e) => e.action === 'saved')).toHaveLength(2)

    const copied = copyEntry(db, ACTOR, entryId, NOW)
    expect(copied.code).toBe('PE-2029-0002')
    const copyRow = entryRow(copied.entryId)
    expect(copyRow.name).toBe('预挂条目（复制）')
    const copyPlanRows = planRowsOf(copied.entryId)
    expect(copyPlanRows.map((r) => [r.checklistId, r.checklistVersionId])).toEqual(planRowsOf(entryId).map((r) => [r.checklistId, r.checklistVersionId]))
    expect(copyPlanRows[0]!.originalSelectionJson).toBe(planRowsOf(entryId)[0]!.originalSelectionJson)
    const copyEvents = eventsOf('audit_plan_entry', copied.entryId)
    expect(JSON.parse(copyEvents[0]!.contentSnapshotJson!)).toMatchObject({ copiedFromEntryId: entryId })

    expect(deleteEntry(db, ACTOR, copied.entryId, NOW)).toEqual({ deleted: true })
    expect(db.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, copied.entryId)).all()).toHaveLength(0)
    expect(planRowsOf(copied.entryId)).toHaveLength(0)
    expect(eventsOf('audit_plan_entry', copied.entryId)).toHaveLength(0)
  })
})

// ———————————————— 覆盖预演与完成率（工单 01 验收第 5 条） ————————————————

describe('工单 01：覆盖预演与完成率（事实推导，不回写库）', () => {
  /** 事实批次 B0（已发布）：南京 FA（全面审计）（ORG（组织）、MNT（维修）两行都有提交事实）＋运控 SA（系统审计）MNT（维修）（有提交事实） */
  let b0Id = 0
  let e0aId = 0
  let e0bId = 0
  /** 预演批次 B1（草稿）：E1 南京 FA（全面审计）2027-03~04（组长史国向）、E2 运控 SA（系统审计）ORG（组织）2027-03（同组长）、E3 南京 SA（系统审计）FLT（飞行）（不预挂） */
  let b1Id = 0
  let e1Id = 0
  let e2Id = 0
  /** 已批准专项 S1（运控 SP（专项审计）ORG（组织），有提交事实）——专项实例不计入上次审计事实、计入完成率 */
  let s1Id = 0
  let s1RowId = 0
  /** 提交事实实例的标识（问题编号分组用例借它建评估） */
  let factExecutionId = 0

  beforeAll(() => {
    // 纯函数：档位映射与月末夹取（D13）
    expect(tierCodeOfAuditType('FA')).toBe('registration_period')
    expect(tierCodeOfAuditType('SA')).toBe('annual')
    expect(tierCodeOfAuditType('AO')).toBe('triennial')
    expect(tierCodeOfAuditType('AI')).toBe('triennial')
    expect(tierCodeOfAuditType('SP')).toBeNull()
    const config = loadAuditFrequency(db)
    expect(config?.tiers.map((t) => t.intervalMonths)).toEqual([12, 24, 36])
    expect(nextDueDate('2025-03-10', 'FA', config)).toBe('2027-03-10')
    expect(nextDueDate('2025-03-10', 'SA', config)).toBe('2026-03-10')
    expect(nextDueDate('2025-03-10', 'AO', config)).toBe('2028-03-10')
    expect(nextDueDate('2025-03-10', 'SP', config)).toBeNull()
    expect(nextDueDate('2025-03-10', 'FA', null)).toBeNull()
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29') // 闰年月末夹取
    expect(addMonths('2023-01-31', 1)).toBe('2023-02-28')
    expect(addMonths('2025-03-10', 24)).toBe('2027-03-10')
    expect(dueHint('2026-06-01', '2026-11-26', config)).toBe('overdue')
    expect(dueHint('2026-12-20', '2026-11-26', config)).toBe('dueSoon') // 24 天 < 临期窗口 60 天
    expect(dueHint('2027-06-01', '2026-11-26', config)).toBe('ok')
    expect(dueHint(null, '2026-11-26', config)).toBeNull()
    expect(chinaDateOf('2025-03-10T18:30:00.000Z')).toBe('2025-03-11') // 零时区 → 中国日期

    // 事实批次 B0（整批走一遍提交→审批→发布，作为工单 02 全链的第一次演练）
    b0Id = createBatch(db, ACTOR, { planYear: 2026, name: '2026 年度审计计划（事实）' }, NOW).batchId
    e0aId = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b0Id, name: '2026 南京全面审计', auditedUnitId: orgIdByCode(NJ),
      auditType: 'FA', disciplineCodes: ['ORG'], plannedMonthFrom: '2026-01', plannedMonthUntil: '2026-02',
    }, NOW).entryId
    e0bId = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b0Id, name: '2026 运控系统审计', auditedUnitId: orgIdByCode(YXKZ),
      auditType: 'SA', disciplineCodes: ['MNT'], plannedMonthFrom: '2026-02', plannedMonthUntil: '2026-02',
    }, NOW).entryId
    setPlanChecklists(db, ACTOR, e0aId, [{ checklistId: stdChecklist('ORG 1.1').id }, { checklistId: fakeMnt.id }], NOW)
    setPlanChecklists(db, ACTOR, e0bId, [{ checklistId: fakeMnt.id }], NOW)
    submitBatch(db, ACTOR, b0Id, NOW)
    reviewBatch(db, ACTOR, b0Id, { decision: 'approve' }, NOW)
    publishPlanBatch(db, ACTOR, b0Id, NOW)

    // 构造执行事实：南京 ORG（组织）（2025-03-10）、南京 MNT（维修）（2024-06-01）、运控 MNT（维修）（2025-05-20）——单位×专业聚合取最近
    const rowsA = planRowsOf(e0aId)
    factExecutionId = insertExecutionFact({
      planChecklistId: rowsA[0]!.id, checklistId: rowsA[0]!.checklistId!, checklistVersionId: rowsA[0]!.checklistVersionId!,
      owner: adminId, submittedAt: '2025-03-10T03:00:00.000Z', taskCode: 'AP-2026-901', planEntryId: e0aId,
    }).executionId
    insertExecutionFact({
      planChecklistId: rowsA[1]!.id, checklistId: rowsA[1]!.checklistId!, checklistVersionId: rowsA[1]!.checklistVersionId!,
      owner: adminId, submittedAt: '2024-06-01T02:00:00.000Z', taskCode: 'AP-2026-902', planEntryId: e0aId,
    })
    const rowB = planRowsOf(e0bId)[0]!
    insertExecutionFact({
      planChecklistId: rowB.id, checklistId: rowB.checklistId!, checklistVersionId: rowB.checklistVersionId!,
      owner: adminId, submittedAt: '2025-05-20T01:00:00.000Z', taskCode: 'AP-2026-903', planEntryId: e0bId,
    })

    // 已批准专项 S1：运控 SP（专项审计）ORG（组织），有提交事实（2025-07-01）——专项不计入上次审计事实
    s1Id = upsertEntry(db, ACTOR, {
      sourceType: 'special', name: '运控专项核对', auditedUnitId: orgIdByCode(YXKZ), auditType: 'SP',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2026-11', plannedMonthUntil: '2026-11',
    }, NOW).entryId
    s1RowId = planRowsOf(setPlanChecklists(db, ACTOR, s1Id, [{ checklistId: stdChecklist('ORG 1.1').id }], NOW).entryId)[0]!.id
    submitSpecialEntry(db, ACTOR, s1Id, NOW)
    reviewSpecialEntry(db, ACTOR, s1Id, { decision: 'approve' }, NOW)
    insertExecutionFact({
      planChecklistId: s1RowId, checklistId: stdChecklist('ORG 1.1').id, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      owner: adminId, submittedAt: '2025-07-01T01:00:00.000Z', taskCode: 'AP-2026-904', planEntryId: s1Id,
    })

    // 预演批次 B1（草稿）：E1/E2 同组长重叠月份；E3 不预挂（条目级提示）
    b1Id = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（预演）' }, NOW).batchId
    e1Id = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b1Id, name: '2027 南京全面审计', auditedUnitId: orgIdByCode(NJ),
      auditType: 'FA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-04',
      proposedLeaderId: userIdByAccount('shiguoxiang'),
    }, NOW).entryId
    e2Id = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b1Id, name: '2027 运控系统审计', auditedUnitId: orgIdByCode(YXKZ),
      auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
      proposedLeaderId: userIdByAccount('shiguoxiang'),
    }, NOW).entryId
    upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b1Id, name: '2027 南京系统审计（飞行）', auditedUnitId: orgIdByCode(NJ),
      auditType: 'SA', disciplineCodes: ['FLT'], plannedMonthFrom: '2027-04', plannedMonthUntil: '2027-04',
    }, NOW) // E3 不预挂（条目级提示用例按编号断言）
    setPlanChecklists(db, ACTOR, e1Id, [{ checklistId: stdChecklist('ORG 1.1').id }], NOW)
    setPlanChecklists(db, ACTOR, e2Id, [{ checklistId: stdChecklist('ORG 1.1').id }], NOW)
  })

  it('上次审计事实按单位×专业聚合、专项条目的实例不计入', () => {
    const facts = lastAuditFacts(db)
    const factOf = (unitCode: string, discipline: string) => {
      const unitId = orgIdByCode(unitCode)
      return facts.find((f) => f.unitId === unitId && f.discipline === discipline)
    }
    expect(factOf(NJ, 'ORG')).toMatchObject({ lastOn: '2025-03-10', lastAt: '2025-03-10T03:00:00.000Z' })
    expect(factOf(NJ, 'MNT')).toMatchObject({ lastOn: '2024-06-01' })
    expect(factOf(YXKZ, 'MNT')).toMatchObject({ lastOn: '2025-05-20' })
    expect(factOf(YXKZ, 'ORG')).toBeUndefined() // 专项（SP）实例不计（D13）
  })

  it('预演面板：上次审计、下次到期、本批是否已安排、缺项与条目级提示、组长冲突；推导前后库无变化', () => {
    const before = rowCountsWithEvents()
    const preview = coveragePreview(db, b1Id, NOW)
    expect(preview).not.toBeNull()
    const rowOf = (entryIdArg: number, discipline: string) =>
      preview!.rows.find((r) => r.entryId === entryIdArg && r.discipline === discipline)
    // 南京 FA（全面审计）条目的七专业行：ORG（组织）有事实（到期 2027-03-10，距今约 3 个多月 → 正常）、MNT（维修）已逾期、FLT（飞行）无记录
    const orgRow = rowOf(e1Id, 'ORG')!
    expect(orgRow).toMatchObject({ lastAuditOn: '2025-03-10', nextDueOn: '2027-03-10', hint: 'ok', arrangementsInBatch: 1 })
    const mntRow = rowOf(e1Id, 'MNT')!
    expect(mntRow).toMatchObject({ lastAuditOn: '2024-06-01', nextDueOn: '2026-06-01', hint: 'overdue' })
    const fltRow = rowOf(e1Id, 'FLT')!
    expect(fltRow).toMatchObject({ lastAuditOn: null, nextDueOn: null, hint: 'no_record' })
    expect(fltRow!.entryCode).toBe('PE-2027-0001')
    expect(fltRow!.arrangementsInBatch).toBe(2) // E3（SA（系统审计）FLT（飞行））与本条目重复覆盖了南京×飞行——重复安排在 duplicates 里提示
    // 运控 SA（系统审计）ORG（组织）行：无事实（专项实例不计）→ 无实施记录；运控 MNT（维修）有事实但本批未安排 → 缺项行
    const yxRow = rowOf(e2Id, 'ORG')!
    expect(yxRow).toMatchObject({ hint: 'no_record' })
    const gapRow = preview!.rows.find((r) => r.entryId === null && r.unitName === '运行控制中心')
    expect(gapRow).toMatchObject({ discipline: 'MNT', lastAuditOn: '2025-05-20', arrangementsInBatch: 0, hint: null })
    expect(preview!.gaps).toEqual([{ unitId: orgIdByCode(YXKZ), unitName: '运行控制中心', disciplines: ['MNT'] }])
    expect(preview!.duplicateArrangements).toEqual([
      { unitId: orgIdByCode(NJ), unitName: '南京分公司', discipline: 'FLT', entryCodes: ['PE-2027-0001', 'PE-2027-0003'] },
    ])
    expect(preview!.leaderConflicts).toHaveLength(1)
    expect(preview!.leaderConflicts[0]).toMatchObject({ leaderName: '史国向', entryCodes: ['PE-2027-0001', 'PE-2027-0002'] })
    expect(preview!.entryWarnings.map((w) => w.entryCode)).toEqual(['PE-2027-0003']) // E3 未预挂
    // 推导不回写库：前后行数一致（义务③）
    expect(rowCountsWithEvents()).toEqual(before)
  })

  it('批次不存在时预演返回空（接口层 404）', () => {
    expect(coveragePreview(db, 999999, NOW)).toBeNull()
  })

  it('问题编号按「年月＋类型＋单位」分组递增（借事实实例建评估与问题行验证 SEQ）', () => {
    // 给南京 ORG（组织）的提交事实挂一条评估，再建编号 001 的问题行；同分组的下一个编号应是 002
    const [libItem] = db.select().from(auditItem).where(and(eq(auditItem.code, 'ORG 1.1.1'), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
    const [assess] = db.insert(assessment).values({
      executionId: factExecutionId, itemKey: 'S:ORG 1.1.1', sourceType: 'standard', standardItemId: libItem!.id,
      sourceSnapshotJson: '{}', sortOrder: 1, assigneeId: adminId, updatedAt: NOW,
    }).returning({ id: assessment.id }).all()
    const first = nextIssueNumber(db, { auditType: 'FA', siteCode: NJ }, NOW)
    expect(first).toBe('202611-FA-FO-NJFGS-001')
    db.insert(issue).values({
      assessmentId: assess!.id, number: first, discoveredOn: '2025-03-10', sourceSnapshotJson: '{}',
      discoveredBy: adminId, createdAt: NOW, updatedAt: NOW,
    }).run()
    expect(nextIssueNumber(db, { auditType: 'FA', siteCode: NJ }, NOW)).toBe('202611-FA-FO-NJFGS-002')
    // 其他分组不受影响
    expect(nextIssueNumber(db, { auditType: 'SA', siteCode: NJ }, NOW)).toBe('202611-SA-FO-NJFGS-001')
    expect(nextIssueNumber(db, { auditType: 'FA', siteCode: YXKZ }, NOW)).toBe('202611-FA-FO-YXKZ-001')
    expect(nextIssueNumber(db, { auditType: 'FA', siteCode: NJ }, '2026-11-30T17:00:00.000Z')).toBe('202612-FA-FO-NJFGS-001')
  })

  it('完成率：分母＝有效计划行（active 条目＋active 行），分子＝其中首次提交过的；调减行退出分母；空分母给 null', () => {
    // 独立真值：B0 三行（已发布年度）＋S1 一行（已批准专项）＝分母 4；四行都有提交事实＝分子 4
    expect(completionRate(db, {}, NOW)).toEqual({ numerator: 4, denominator: 4, rate: 1 })
    // 按单位切片：南京＝B0 的两行
    expect(completionRate(db, { unitId: orgIdByCode(NJ) }, NOW)).toEqual({ numerator: 2, denominator: 2, rate: 1 })
    // 按年度切片：2026 年＝B0 三行（专项不挂批次、不进年度切片）
    expect(completionRate(db, { planYear: 2026 }, NOW)).toEqual({ numerator: 3, denominator: 3, rate: 1 })
    // 调减行退出分母（直接改行状态模拟工单 03 的结果）：专项行退出后分母 3、分子 3
    db.update(planChecklist).set({ status: 'reduced' }).where(eq(planChecklist.id, s1RowId)).run()
    expect(completionRate(db, {}, NOW)).toEqual({ numerator: 3, denominator: 3, rate: 1 })
    db.update(planChecklist).set({ status: 'active' }).where(eq(planChecklist.id, s1RowId)).run()
    // 空分母：比率给 null（界面显示「—」，不冒充 0%）
    expect(completionRate(db, { planYear: 2099 }, NOW)).toEqual({ numerator: 0, denominator: 0, rate: null })
  })
})

// ———————————————— 工单 02：提交、审批、发布、快照保护、引用更新 ————————————————

describe('工单 02：整批提交、审批与发布', () => {
  /** B3＝发布全链批次（钉 CL1 第 1 版）；B4＝退回重提批次；B5＝引用更新批次 */
  let b3Id = 0
  let b3EntryId = 0
  let b4Id = 0
  let b4EntryId = 0
  let b5Id = 0
  let b5EntryId = 0

  it('提交的门槛：空批次被拒；有条目但没预挂被拒（逐条列出）；流程配置缺失时提交被拒并说明原因', () => {
    const b2 = createBatch(db, ACTOR, { planYear: 2033, name: '空批次' }, NOW)
    expect(() => submitBatch(db, ACTOR, b2.batchId, NOW)).toThrow(/还没有条目/)
    // 流程配置缺失（把 plan_workflow 置为历史——模拟开发库没重跑种子的情形），提交被拒；恢复后照常
    db.update(appSetting).set({ status: 'historical' }).where(eq(appSetting.code, 'plan_workflow')).run()
    const bCfg = createBatch(db, ACTOR, { planYear: 2033, name: '无流程配置批次' }, NOW)
    const eCfg = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: bCfg.batchId, name: '无流程配置条目', auditedUnitId: orgIdByCode(NJ), auditType: 'SA',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2033-03', plannedMonthUntil: '2033-03',
    }, NOW)
    setPlanChecklists(db, ACTOR, eCfg.entryId, [{ checklistId: stdChecklist('ORG 1.1').id }], NOW)
    expect(() => submitBatch(db, ACTOR, bCfg.batchId, NOW)).toThrow(/还没有生效的计划审批流程配置/)
    db.update(appSetting).set({ status: 'active' }).where(eq(appSetting.code, 'plan_workflow')).run()
    // 配置不是单节点（票面验收「配置不是单节点时拒绝提交并说明原因」）：把取值改成两个节点，提交被拒并给可读原因；恢复单节点
    db.update(appSetting).set({ valueJson: JSON.stringify({ nodes: [
      { code: 'approve', name: '审批', permission: 'plan.approve' },
      { code: 'publish', name: '发布', permission: 'plan.write' },
    ] }) }).where(eq(appSetting.code, 'plan_workflow')).run()
    expect(() => submitBatch(db, ACTOR, bCfg.batchId, NOW)).toThrow(/不是单节点/)
    db.update(appSetting).set({ valueJson: JSON.stringify({ nodes: [{ code: 'approve', name: '审批', permission: 'plan.approve' }] }) }).where(eq(appSetting.code, 'plan_workflow')).run()
    b3Id = createBatch(db, ACTOR, { planYear: 2033, name: '发布全链批次' }, NOW).batchId
    b3EntryId = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b3Id, name: '发布全链条目', auditedUnitId: orgIdByCode(NJ), auditType: 'SA',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2033-01', plannedMonthUntil: '2033-01',
    }, NOW).entryId
    expect(() => submitBatch(db, ACTOR, b3Id, NOW)).toThrow(/以下条目没有预挂检查单/)
  })

  it('提交：写流程快照（plan_workflow 修订 1、节点审批、权限 plan.approve）、状态转审批中、提交事件先记待办（assignedTo 指向审批人）', () => {
    setPlanChecklists(db, ACTOR, b3EntryId, [{ checklistId: cl1Id }], NOW) // 钉 CL1 生效第 1 版
    const submitted = submitBatch(db, ACTOR, b3Id, NOW)
    expect(submitted.status).toBe('under_review')
    expect(submitted.workflow).toMatchObject({
      revisionNo: 1,
      nodes: [{ code: 'approve', name: '审批', permission: 'plan.approve' }],
    })
    expect(submitted.workflow.settingId).toBeGreaterThan(0)
    const row = batchRow(b3Id)
    expect(JSON.parse(row.workflowSnapshotJson)).toEqual(submitted.workflow)
    // 重复提交被状态条件挡住
    expect(() => submitBatch(db, ACTOR, b3Id, NOW)).toThrow(/只有草稿或已退回的批次可以提交/)
    // 提交事件先记 pending 待办，审批人＝当前持有 plan.approve 的在用用户（演示管理员绑审批人员角色）
    const pending = eventsOf('audit_plan_batch', b3Id).find((e) => e.action === 'submitted')
    expect(pending).toBeDefined()
    expect(pending!.state).toBe('pending')
    expect(pending!.assignedTo).toBe(adminId)
  })

  it('发布须先审批通过：未审批的批次发布被拒（以审批事件判定）', () => {
    expect(() => publishPlanBatch(db, ACTOR, b3Id, NOW)).toThrow(/还没有审批通过的事实/)
  })

  it('审批：通过后批次状态保持 under_review（以审批事件判定「审批已通过」）、提交待办办结、追加审批事件；重复审批被待办办结拦住', () => {
    const reviewed = reviewBatch(db, ACTOR, b3Id, { decision: 'approve', comment: '同意，按计划执行' }, NOW)
    expect(reviewed.status).toBe('under_review') // 不存在「已批准」状态值
    expect(batchRow(b3Id).status).toBe('under_review')
    const events = eventsOf('audit_plan_batch', b3Id)
    const submitted = events.find((e) => e.action === 'submitted')!
    expect(submitted.state).toBe('completed') // 待办办结
    const approved = events.find((e) => e.action === 'approved')!
    expect(approved).toBeDefined()
    expect(approved.comment).toBe('同意，按计划执行')
    expect(JSON.parse(approved.contentSnapshotJson!)).toEqual({ decision: 'approve' })
    // 退回必填意见
    expect(() => reviewBatch(db, ACTOR, b3Id, { decision: 'return' }, NOW)).toThrow(/退回必须填写意见/)
    // 重复审批：待办已办结，第二次被拒、不产生第二条审批事件
    expect(() => reviewBatch(db, ACTOR, b3Id, { decision: 'approve' }, NOW)).toThrow(/没有待办结的提交待办/)
    expect(eventsOf('audit_plan_batch', b3Id).filter((e) => e.action === 'approved')).toHaveLength(1)
  })

  it('发布：一个事务内冻结整批快照与条目发布范围快照、original_selection_json 定格为发布时选择、条目转 active', () => {
    expect(batchRow(b3Id).publishedSnapshotJson).toBeNull()
    const published = publishPlanBatch(db, ACTOR, b3Id, NOW)
    expect(published.status).toBe('published')
    const row = batchRow(b3Id)
    expect(row.status).toBe('published')
    expect(row.publishedAt).not.toBeNull()
    const snapshotValue = JSON.parse(row.publishedSnapshotJson!) as {
      batchCode: string; planYear: number
      entries: { code: string; name: string; auditType: string; planChecklists: { kind: string; checklistCode: string | null; checklistVersionRevisionNo: number | null; originalSelection: Record<string, unknown> }[] }[]
    }
    expect(snapshotValue.batchCode).toBe(row.code)
    expect(snapshotValue.entries).toHaveLength(1)
    const entrySnapshot = snapshotValue.entries[0]!
    expect(entrySnapshot).toMatchObject({ code: 'PE-2033-0002', auditType: 'SA' }) // PE（计划条目）-2033-0001 已被「无流程配置条目」占用
    expect(entrySnapshot.planChecklists[0]).toMatchObject({ kind: 'checklist', checklistCode: cl1Code, checklistVersionRevisionNo: 1 })
    expect(entrySnapshot.planChecklists[0]!.originalSelection).toMatchObject({ kind: 'checklist', checklistVersionRevisionNo: 1, publishedAtSelected: true })
    // 条目：发布范围快照（同粒度）＋状态 active
    const entry = entryRow(b3EntryId)
    expect(entry.status).toBe('active')
    const scope = JSON.parse(entry.publishedScopeJson!) as { code: string; planChecklists: unknown[] }
    expect(scope.code).toBe('PE-2033-0002')
    expect(scope.planChecklists).toHaveLength(1)
    // 预挂行的 original_selection_json 定格（预挂期初值被覆盖）
    expect(JSON.parse(planRowsOf(b3EntryId)[0]!.originalSelectionJson)).toMatchObject({ publishedAtSelected: true })
    // 发布事件
    expect(eventsOf('audit_plan_batch', b3Id).map((e) => e.action)).toContain('published')
    // 再发布被拒
    expect(() => publishPlanBatch(db, ACTOR, b3Id, NOW)).toThrow(/已发布/)
  })

  it('已发布批次不可编辑、不可删除、条目不可改不可删；审批中与退回的批次不可删', () => {
    expect(() => upsertEntry(db, ACTOR, { entryId: b3EntryId, name: '改名尝试', auditedUnitId: orgIdByCode(NJ), auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2033-01', plannedMonthUntil: '2033-01' }, NOW))
      .toThrow(/不可编辑/)
    expect(() => setPlanChecklists(db, ACTOR, b3EntryId, [{ checklistId: stdChecklist('ORG 1.1').id }], NOW)).toThrow(/不可改预挂/)
    expect(() => deleteEntry(db, ACTOR, b3EntryId, NOW)).toThrow(/不可删除/)
    expect(() => deleteBatch(db, ACTOR, b3Id, NOW)).toThrow(/只有草稿批次可整批删除/)
    // 退回重提批次 B4：提交 → 审批中不可删 → 退回后仍不可删但条目可再编辑 → 重提
    b4Id = createBatch(db, ACTOR, { planYear: 2033, name: '退回重提批次' }, NOW).batchId
    b4EntryId = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b4Id, name: '退回重提条目', auditedUnitId: orgIdByCode(NJ), auditType: 'SA',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2033-02', plannedMonthUntil: '2033-02',
    }, NOW).entryId
    setPlanChecklists(db, ACTOR, b4EntryId, [{ checklistId: stdChecklist('ORG 1.1').id }], NOW)
    submitBatch(db, ACTOR, b4Id, NOW)
    expect(() => deleteBatch(db, ACTOR, b4Id, NOW)).toThrow(/只有草稿批次可整批删除/)
    // 退回：意见必填；退回后条目可再编辑（改了再整批重提），批次不可删
    expect(() => reviewBatch(db, ACTOR, b4Id, { decision: 'return' }, NOW)).toThrow(/退回必须填写意见/)
    const returned = reviewBatch(db, ACTOR, b4Id, { decision: 'return', comment: '范围请重审' }, NOW)
    expect(returned.status).toBe('returned')
    expect(batchRow(b4Id).status).toBe('returned')
    expect(eventsOf('audit_plan_batch', b4Id).find((e) => e.action === 'returned')!.comment).toBe('范围请重审')
    expect(() => deleteBatch(db, ACTOR, b4Id, NOW)).toThrow(/只有草稿批次可整批删除/)
    const renamed = upsertEntry(db, ACTOR, {
      entryId: b4EntryId, name: '退回后改名', auditedUnitId: orgIdByCode(NJ), auditType: 'SA',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2033-02', plannedMonthUntil: '2033-02',
    }, NOW)
    expect(renamed.code).toBe('PE-2033-0003') // 更新沿用原编号（0001＝无流程配置条目、0002＝发布全链条目）
    expect(entryRow(b4EntryId).name).toBe('退回后改名')
    expect(submitBatch(db, ACTOR, b4Id, NOW).status).toBe('under_review') // 整批重提
  })

  it('快照保护：发布后来源检查单再造新版（覆盖发布），发布快照与钉版版本、原选择都不变', () => {
    const rowBefore = planRowsOf(b3EntryId)[0]!
    const snapshotBefore = batchRow(b3Id).publishedSnapshotJson
    // CL1 基于生效第 1 版新建第 2 版并走完审批 → 新生效版本（模拟「发布后对来源检查单做一次覆盖发布再造新版」）
    const revision = createRevision(db, ACTOR, cl1Id, NOW)
    expect(revision.revisionNo).toBe(2)
    submitVersion(db, ACTOR, cl1Id, 2, NOW)
    reviewVersion(db, ACTOR, cl1Id, 2, { decision: 'approve' }, NOW)
    const row = planRowsOf(b3EntryId)[0]!
    expect(row.checklistVersionId).toBe(rowBefore.checklistVersionId) // 钉版仍是第 1 版
    expect(row.originalSelectionJson).toBe(rowBefore.originalSelectionJson) // 原选择不变
    expect(batchRow(b3Id).publishedSnapshotJson).toBe(snapshotBefore) // 整批快照不变
  })

  it('引用更新提示：草稿批次里钉了旧版的引用被列出并可一键更新；已提交审批与已发布批次不提示、不更新', () => {
    // B5：预挂当前生效（第 2 版）后把行改回第 1 版——构造「预挂时是旧版、后来出了新版」的现场
    b5Id = createBatch(db, ACTOR, { planYear: 2034, name: '引用更新批次' }, NOW).batchId
    b5EntryId = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b5Id, name: '引用更新条目', auditedUnitId: orgIdByCode(NJ), auditType: 'SA',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2034-01', plannedMonthUntil: '2034-01',
    }, NOW).entryId
    setPlanChecklists(db, ACTOR, b5EntryId, [{ checklistId: cl1Id }], NOW)
    db.update(planChecklist).set({ checklistVersionId: cl1VersionId1 }).where(eq(planChecklist.id, planRowsOf(b5EntryId)[0]!.id)).run()
    const stale = listStaleReferences(db, b5Id)
    expect(stale).toHaveLength(1)
    expect(stale[0]).toMatchObject({ checklistCode: cl1Code, pinnedRevisionNo: 1, currentRevisionNo: 2 })
    const refreshed = refreshReferences(db, ACTOR, b5Id, NOW)
    expect(refreshed.updatedCount).toBe(1)
    expect(planRowsOf(b5EntryId)[0]!.checklistVersionId).not.toBe(cl1VersionId1) // 已更新到最新生效版本
    expect(listStaleReferences(db, b5Id)).toEqual([]) // 更新后无提示
    // 更新事件（快照写明细）
    expect(eventsOf('audit_plan_batch', b5Id).find((e) => e.action === 'references_refreshed')).toBeDefined()
    // 已发布批次：不提示、不更新
    expect(listStaleReferences(db, b3Id)).toEqual([])
    expect(() => refreshReferences(db, ACTOR, b3Id, NOW)).toThrow(/只对草稿批次生效/)
    // 审批中（退回后重提的 B4）：不提示、不更新
    expect(listStaleReferences(db, b4Id)).toEqual([])
    expect(() => refreshReferences(db, ACTOR, b4Id, NOW)).toThrow(/只对草稿批次生效/)
    // 无陈旧引用时一键更新：更新 0 条、不记事件
    const eventCountBefore = eventsOf('audit_plan_batch', b5Id).length
    expect(refreshReferences(db, ACTOR, b5Id, NOW).updatedCount).toBe(0)
    expect(eventsOf('audit_plan_batch', b5Id)).toHaveLength(eventCountBefore)
  })
})

describe('工单 02：专项条目独立提交与批准', () => {
  it('提交→退回→改后重提→批准即 active（approvedAt 落值）；生效后不可再改；年度条目不能走专项流程', () => {
    const special = upsertEntry(db, ACTOR, {
      sourceType: 'special', name: '审批链专项', auditedUnitId: orgIdByCode(NJ), auditType: 'SP',
      disciplineCodes: ['SEC'], plannedMonthFrom: '2027-01', plannedMonthUntil: '2027-02',
    }, NOW)
    // 没有预挂行不能提交
    expect(() => submitSpecialEntry(db, ACTOR, special.entryId, NOW)).toThrow(/没有预挂检查单/)
    setPlanChecklists(db, ACTOR, special.entryId, [{ checklistId: stdChecklist('ORG 1.1').id }], NOW)
    // 年度条目不能单独提交（借引用更新批次的年度条目验证）
    const annualEntry = getBatchDetail(db, b5Ref()).entries[0]!
    expect(() => submitSpecialEntry(db, ACTOR, annualEntry.id, NOW)).toThrow(/年度条目/)
    const submitted = submitSpecialEntry(db, ACTOR, special.entryId, NOW)
    expect(submitted.status).toBe('under_review')
    expect(submitted.workflow.nodes[0]!.permission).toBe('plan.approve')
    const pending = eventsOf('audit_plan_entry', special.entryId).find((e) => e.action === 'submitted')
    expect(pending!.state).toBe('pending')
    expect(pending!.assignedTo).toBe(adminId)
    expect(() => submitSpecialEntry(db, ACTOR, special.entryId, NOW)).toThrow(/只有草稿或已退回的可以提交/)
    expect(() => reviewSpecialEntry(db, ACTOR, special.entryId, { decision: 'return' }, NOW)).toThrow(/退回必须填写意见/)
    const returned = reviewSpecialEntry(db, ACTOR, special.entryId, { decision: 'return', comment: '专项范围再核对' }, NOW)
    expect(returned.status).toBe('returned')
    // 退回可改后重提
    upsertEntry(db, ACTOR, {
      entryId: special.entryId, name: '审批链专项（改）', auditedUnitId: orgIdByCode(NJ), auditType: 'SP',
      disciplineCodes: ['SEC'], plannedMonthFrom: '2027-01', plannedMonthUntil: '2027-02',
    }, NOW)
    expect(entryRow(special.entryId).name).toBe('审批链专项（改）')
    submitSpecialEntry(db, ACTOR, special.entryId, NOW)
    const approved = reviewSpecialEntry(db, ACTOR, special.entryId, { decision: 'approve' }, NOW)
    expect(approved.status).toBe('active')
    expect(entryRow(special.entryId).status).toBe('active')
    expect(entryRow(special.entryId).approvedAt).not.toBeNull()
    // 生效后不可再改、不可再提交、不可删
    expect(() => upsertEntry(db, ACTOR, {
      entryId: special.entryId, name: '再改', auditedUnitId: orgIdByCode(NJ), auditType: 'SP',
      disciplineCodes: ['SEC'], plannedMonthFrom: '2027-01', plannedMonthUntil: '2027-02',
    }, NOW)).toThrow(/不可编辑/)
    expect(() => setPlanChecklists(db, ACTOR, special.entryId, [], NOW)).toThrow(/不可改预挂/)
    expect(() => deleteEntry(db, ACTOR, special.entryId, NOW)).toThrow(/不可删除/)
    expect(() => submitSpecialEntry(db, ACTOR, special.entryId, NOW)).toThrow(/只有草稿或已退回的可以提交/)
    // 重复审批被拒（两层防线：生效状态挡住 + 待办已办结挡住——专项批准后状态转 active，状态条件先拦）
    expect(() => reviewSpecialEntry(db, ACTOR, special.entryId, { decision: 'approve' }, NOW)).toThrow(/只有审批中的可以审批/)
  })

  /** 引用更新批次的标识（上一 describe 的产物，借年份定位） */
  function b5Ref(): number {
    const [row] = db.select({ id: auditPlanBatch.id }).from(auditPlanBatch)
      .where(eq(auditPlanBatch.planYear, 2034)).limit(1).all()
    if (!row) throw new Error('引用更新批次不存在')
    return row.id
  }
})

// ———————————————— 工单 03：计划变更·调减与变更历史 ————————————————

describe('工单 03：计划变更·调减（申请、审批、应用、完成率分母排除、变更历史）', () => {
  /** 调减批次 B6（2035，已发布）：E6 南京 SA（系统审计）预挂 ORG（组织）1.1/1.2/1.3 三行并下发 */
  let b6Id = 0
  let e6Id = 0
  let row61 = 0
  let row62 = 0
  let row63 = 0
  let ex61 = 0
  let ex62 = 0
  let ex63 = 0
  /** 张志明（有 ORG（组织）授权）作为三张单的负责人兼分工人 */
  const ZHANG = (() => {
    const id = userIdByAccount('zhangzhiming')
    const [row] = db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()
    return { id, account: 'zhangzhiming', displayName: row?.displayName ?? 'zhangzhiming' }
  })()
  /** 整条调减用的单行条目 E7（2036 批次，已发布，未下发） */
  let e7Id = 0
  let e7RowId = 0

  beforeAll(() => {
    // 调减批次：三行预挂 → 审批发布 → 建任务 → 成员与负责人 → 下发（真实下发路径——工单 04 已落地）
    b6Id = createBatch(db, ACTOR, { planYear: 2035, name: '2035 年度审计计划（调减）' }, NOW).batchId
    e6Id = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b6Id, name: '2035 南京系统审计（调减）', auditedUnitId: orgIdByCode(NJ),
      auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2035-03', plannedMonthUntil: '2035-03',
    }, NOW).entryId
    setPlanChecklists(db, ACTOR, e6Id, [
      { checklistId: stdChecklist('ORG 1.1').id },
      { checklistId: stdChecklist('ORG 1.2').id },
      { checklistId: stdChecklist('ORG 1.3').id },
    ], NOW)
    submitBatch(db, ACTOR, b6Id, NOW)
    reviewBatch(db, ACTOR, b6Id, { decision: 'approve' }, NOW)
    publishPlanBatch(db, ACTOR, b6Id, NOW)
    const rows = planRowsOf(e6Id)
    row61 = rows[0]!.id
    row62 = rows[1]!.id
    row63 = rows[2]!.id
    const taskId = ensureTask(db, ACTOR, e6Id, NOW).taskId
    setMembers(db, ACTOR, taskId, [ZHANG.id], NOW)
    updateSchedule(db, ACTOR, taskId, {
      leaderId: ZHANG.id,
      dates: { [String(row61)]: '2035-03-10', [String(row62)]: '2035-03-11', [String(row63)]: '2035-03-12' },
    }, NOW)
    for (const rowId of [row61, row62, row63]) assignOwner(db, ACTOR, taskId, rowId, ZHANG.id, NOW)
    const dispatched = dispatch(db, ACTOR, taskId, [row61, row62, row63], NOW)
    expect(dispatched.dispatchedCount).toBe(3)
    ex61 = executionOfRowId(row61)
    ex62 = executionOfRowId(row62)
    ex63 = executionOfRowId(row63)
    // 构造三行状态（票面验收的完成率构造：一行已提交、一行已填写未提交不可调、一行未实施被调）：
    // - ORG（组织）1.1：已提交（first_filled_at＋first_submitted_at 直插事实——完成分子保留）
    db.update(checklistExecution).set({
      firstFilledAt: '2035-03-10T02:00:00.000Z', status: 'submitted', firstSubmittedAt: '2035-03-10T03:00:00.000Z',
    }).where(eq(checklistExecution.id, ex61)).run()
    // - ORG（组织）1.2：已填写未提交（走真实保存锁版路径——saveAssessment 实质内容写 first_filled_at）
    const [verRow] = db.select().from(checklistExecution).where(eq(checklistExecution.id, ex62)).limit(1).all()
    const item = db.select().from(assessment).where(eq(assessment.executionId, ex62)).all()[0]!
    saveAssessment(db, ZHANG, ex62, item.itemKey, {
      updatedRevision: item.updatedRevision, checklistVersionId: verRow!.checklistVersionId,
      comment: '现场说明（已填写实例的保护用例）',
    }, NOW)
    // - ORG（组织）1.3：保持未实施（not_started、first_filled_at 空）——被调减的一行

    // 整条调减用的单行条目 E7（2036 批次，已发布、未下发）
    const b7Id = createBatch(db, ACTOR, { planYear: 2036, name: '2036 年度审计计划（整条调减）' }, NOW).batchId
    e7Id = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId: b7Id, name: '2036 南京系统审计（整条调减）', auditedUnitId: orgIdByCode(NJ),
      auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2036-03', plannedMonthUntil: '2036-03',
    }, NOW).entryId
    setPlanChecklists(db, ACTOR, e7Id, [{ checklistId: stdChecklist('ORG 1.2').id }], NOW)
    submitBatch(db, ACTOR, b7Id, NOW)
    reviewBatch(db, ACTOR, b7Id, { decision: 'approve' }, NOW)
    publishPlanBatch(db, ACTOR, b7Id, NOW)
    e7RowId = planRowsOf(e7Id)[0]!.id
  })

  /** 实例标识按计划行定位（下发生成的实例） */
  function executionOfRowId(planChecklistId: number): number {
    const [row] = db.select({ id: checklistExecution.id }).from(checklistExecution)
      .where(eq(checklistExecution.planChecklistId, planChecklistId)).limit(1).all()
    if (!row) throw new Error(`计划行 ${planChecklistId} 没有实例`)
    return row.id
  }

  it('申请校验：非生效条目、空行清单、行不属于条目、混有已填写实例的整单拒绝（服务层先拒，可读原因）', () => {
    // 非生效条目（草稿的专项条目不能发起调减）
    const draftEntry = upsertEntry(db, ACTOR, {
      sourceType: 'special', name: '草稿专项不能调减', auditedUnitId: orgIdByCode(NJ), auditType: 'SP',
      disciplineCodes: ['ORG'], plannedMonthFrom: '2035-09', plannedMonthUntil: '2035-09',
    }, NOW)
    expect(() => createReduction(db, ACTOR, draftEntry.entryId, { planChecklistIds: [row61], reason: 'x' }, NOW))
      .toThrow(/只有生效/)
    // 空行清单与形状不合法
    expect(() => createReduction(db, ACTOR, e6Id, { planChecklistIds: [], reason: 'x' }, NOW)).toThrow(/至少一张/)
    expect(() => createReduction(db, ACTOR, e6Id, { planChecklistIds: [row61], reason: '' }, NOW)).toThrow(/原因必填/)
    // 行不属于条目（借已批准的专项条目——生效状态，行校验才走到「不属于条目」）
    const specialId = listSpecialEntries(db, { status: 'active' }).items[0]?.id ?? 0
    expect(() => createReduction(db, ACTOR, specialId, { planChecklistIds: [row61], reason: 'x' }, NOW)).toThrow(PlanNotFound)
    // 混有已填写实例的计划行 → 整单拒绝，不留下申请行
    const changesBefore = db.select().from(planChange).all().length
    expect(() => createReduction(db, ACTOR, e6Id, { planChecklistIds: [row63, row62], reason: '混有已填写的行' }, NOW))
      .toThrow(/已有填写内容，不能调减/)
    expect(db.select().from(planChange).all().length).toBe(changesBefore)
  })

  it('创建草稿：前后快照（前＝当前范围与实例状态，后＝调减后范围）、status 草稿、created 事件（对象类型 plan_change）', () => {
    const created = createReduction(db, ACTOR, e6Id, { planChecklistIds: [row63], reason: '该专业今年不再安排' }, NOW)
    expect(created).toMatchObject({ status: 'draft', planChecklistCount: 1 })
    const [row] = db.select().from(planChange).where(eq(planChange.id, created.changeId)).limit(1).all()
    expect(row).toMatchObject({ planEntryId: e6Id, changeType: 'reduce', status: 'draft', requestedBy: adminId, approvedBy: null, appliedAt: null })
    const before = JSON.parse(row!.beforeSnapshotJson) as { planChecklists: { id: number; firstFilledAt: string | null }[]; entryStatus: string; reducedPlanChecklistIds: number[] }
    const after = JSON.parse(row!.afterSnapshotJson) as { planChecklists: { id: number }[]; entryStatus: string }
    expect(before.entryStatus).toBe('active')
    expect(before.reducedPlanChecklistIds).toEqual([row63])
    expect(before.planChecklists.map((r) => r.id)).toEqual([row61, row62, row63])
    // 快照带实例状态：ORG（组织）1.1 已提交、ORG（组织）1.2 已填写（first_filled_at 非空）、ORG（组织）1.3 未填写
    const snapshotById = new Map(before.planChecklists.map((r) => [r.id, r]))
    expect(snapshotById.get(row61)!.firstFilledAt).not.toBeNull()
    expect(snapshotById.get(row62)!.firstFilledAt).not.toBeNull()
    expect(snapshotById.get(row63)!.firstFilledAt).toBeNull()
    // 后快照＝调减后范围（ORG（组织）1.3 移出）
    expect(after.planChecklists.map((r) => r.id)).toEqual([row61, row62])
    // created 业务事件（对象类型 plan_change）
    const events = eventsOf('plan_change', created.changeId)
    expect(events.map((e) => e.action)).toEqual(['created'])
    expect(JSON.parse(events[0]!.contentSnapshotJson!)).toMatchObject({ changeType: 'reduce', planChecklistIds: [row63] })
  })

  it('草稿可改可删：修改行清单与原因（快照重算、saved 事件）、删除草稿（事件随对象一并移除）', () => {
    const draft = createReduction(db, ACTOR, e6Id, { planChecklistIds: [row63], reason: '初稿原因' }, NOW)
    const updated = updateReduction(db, ACTOR, draft.changeId, { planChecklistIds: [row63], reason: '改后的原因' }, NOW)
    expect(updated.status).toBe('draft')
    const [row] = db.select().from(planChange).where(eq(planChange.id, draft.changeId)).limit(1).all()
    expect(row!.reason).toBe('改后的原因')
    expect(eventsOf('plan_change', draft.changeId).map((e) => e.action)).toEqual(['created', 'saved'])
    // 已提交的不可改、不可删（借后面提交的申请验证在「提交」用例里做）；这里删草稿
    expect(deleteReduction(db, ACTOR, draft.changeId, NOW)).toEqual({ deleted: true })
    expect(db.select().from(planChange).where(eq(planChange.id, draft.changeId)).all()).toHaveLength(0)
    expect(eventsOf('plan_change', draft.changeId)).toHaveLength(0)
  })

  it('提交：流程快照（plan_workflow 单节点）、提交待办指向审批人、重复提交被状态条件挡；已提交的申请不可改删', () => {
    const draft = createReduction(db, ACTOR, e6Id, { planChecklistIds: [row63], reason: '提交审批的申请' }, NOW)
    const submitted = submitReduction(db, ACTOR, draft.changeId, NOW)
    expect(submitted.status).toBe('under_review')
    expect(submitted.workflow).toMatchObject({ revisionNo: 1, nodes: [{ code: 'approve', permission: 'plan.approve' }] })
    const [row] = db.select().from(planChange).where(eq(planChange.id, draft.changeId)).limit(1).all()
    expect(row!.status).toBe('under_review')
    expect(JSON.parse(row!.workflowSnapshotJson)).toMatchObject({ revisionNo: 1 })
    // 提交事件先记 pending 待办（assignedTo 指向审批人）
    const pending = eventsOf('plan_change', draft.changeId).find((e) => e.action === 'submitted')!
    expect(pending.state).toBe('pending')
    expect(pending.assignedTo).toBe(adminId)
    // 重复提交被状态条件挡住
    expect(() => submitReduction(db, ACTOR, draft.changeId, NOW)).toThrow(/只有草稿或已退回的调减申请可以提交/)
    // 已提交的申请不可改、不可删
    expect(() => updateReduction(db, ACTOR, draft.changeId, { planChecklistIds: [row63], reason: 'x' }, NOW)).toThrow(/可以修改/)
    expect(() => deleteReduction(db, ACTOR, draft.changeId, NOW)).toThrow(/只有草稿申请可以删除/)
  })

  it('审批：退回意见必填、退回后可改可重提；重复审批被待办办结拦住；审批人不通过不改范围', () => {
    const draft = createReduction(db, ACTOR, e6Id, { planChecklistIds: [row63], reason: '退回重提用例' }, NOW)
    submitReduction(db, ACTOR, draft.changeId, NOW)
    expect(() => reviewReduction(db, ACTOR, draft.changeId, { decision: 'return' }, NOW)).toThrow(/退回必须填写意见/)
    const returned = reviewReduction(db, ACTOR, draft.changeId, { decision: 'return', comment: '范围请重核' }, NOW)
    expect(returned.status).toBe('returned')
    expect(returned.applied).toBeNull()
    const [row] = db.select().from(planChange).where(eq(planChange.id, draft.changeId)).limit(1).all()
    expect(row!.status).toBe('returned')
    // 退回不改任何范围（行仍 active）
    expect(planChecklistRow(row63).status).toBe('active')
    // 退回后可改可重提
    updateReduction(db, ACTOR, draft.changeId, { planChecklistIds: [row63], reason: '重核后的原因' }, NOW)
    expect(submitReduction(db, ACTOR, draft.changeId, NOW).status).toBe('under_review')
    // 退回事件带了意见
    expect(eventsOf('plan_change', draft.changeId).find((e) => e.action === 'returned')!.comment).toBe('范围请重核')
    // 留在审批中给「通过即应用」用例
    pendingChangeId = draft.changeId
  })

  /** 「审批：通过即同事务应用」用例的申请（上一用例留下） */
  let pendingChangeId = 0

  it('通过即同事务应用：写 approvedBy/approvedAt/appliedAt、行转 reduced、未填写实例退出实施队列；重复审批被拒', () => {
    const rateBefore = completionRate(db, { unitId: orgIdByCode(NJ) }, NOW)
    const reviewed = reviewReduction(db, ACTOR, pendingChangeId, { decision: 'approve', comment: '同意调减' }, NOW)
    expect(reviewed.status).toBe('approved')
    expect(reviewed.applied).toMatchObject({ reducedPlanChecklistIds: [row63], entryReduced: false })
    expect(reviewed.applied!.reducedExecutionIds).toEqual([ex63])
    const [row] = db.select().from(planChange).where(eq(planChange.id, pendingChangeId)).limit(1).all()
    expect(row).toMatchObject({ status: 'approved', approvedBy: adminId, approvedAt: NOW, appliedAt: NOW })
    // 行转 reduced；已提交与已填写的两行不动
    expect(planChecklistRow(row63).status).toBe('reduced')
    expect(planChecklistRow(row61).status).toBe('active')
    expect(planChecklistRow(row62).status).toBe('active')
    // 未填写实例 scope_status 转 reduced 并退出实施队列；已填写/已提交实例不受影响
    expect(db.select().from(checklistExecution).where(eq(checklistExecution.id, ex63)).limit(1).all()[0]!.scopeStatus).toBe('reduced')
    expect(db.select().from(checklistExecution).where(eq(checklistExecution.id, ex62)).limit(1).all()[0]!.scopeStatus).toBe('active')
    const queue = listQueue(db, { view: 'pending', actor: ACTOR }, NOW)
    expect(queue.items.some((r) => r.executionId === ex63)).toBe(false)
    expect(queue.items.some((r) => r.executionId === ex62)).toBe(true)
    // 完成率分母排除（delta 口径）：南京切片分母减一、分子不变（已提交的 ORG（组织）1.1 仍在分子里）
    const rateAfter = completionRate(db, { unitId: orgIdByCode(NJ) }, NOW)
    expect(rateAfter.denominator).toBe(rateBefore.denominator - 1)
    expect(rateAfter.numerator).toBe(rateBefore.numerator)
    // 事件序列：created、submitted、returned、saved（退回后改）、submitted（重提）、approved、applied——
    // 创建、提交、审批办结、应用各一条（这条申请走了退回重提，所以提交出现两次）
    const actions = eventsOf('plan_change', pendingChangeId).map((e) => e.action)
    expect(actions).toEqual(['created', 'submitted', 'returned', 'saved', 'submitted', 'approved', 'applied'])
    const submitted = eventsOf('plan_change', pendingChangeId).find((e) => e.action === 'submitted')!
    expect(submitted.state).toBe('completed')
    const applied = eventsOf('plan_change', pendingChangeId).find((e) => e.action === 'applied')!
    expect(JSON.parse(applied.contentSnapshotJson!)).toMatchObject({ reducedPlanChecklistIds: [row63], entryReduced: false })
    // 重复审批被拒（状态已离开审批中）
    expect(() => reviewReduction(db, ACTOR, pendingChangeId, { decision: 'approve' }, NOW)).toThrow(/只有审批中的调减申请可以审批/)
  })

  it('完成率精确核对（按条目聚合）：三行构造手工重算——分母 3→2（被调行退出）、分子 1（已提交保留）', () => {
    const entryRate = completionRateByEntry(db, {}).find((r) => r.entryId === e6Id)!
    expect(entryRate).toMatchObject({ numerator: 1, denominator: 2 }) // 行 63 已调减退出分母；行 61 提交过＝分子 1
    // 调减行不物理删除：行仍在（原编号与历史保留——PLAN-17）
    expect(planChecklistRow(row63)).toBeDefined()
    expect(db.select().from(planChecklist).where(eq(planChecklist.planEntryId, e6Id)).all()).toHaveLength(3)
  })

  it('整条调减：条目全部计划行调减时条目转 reduced；条目行整体退出完成率分母', () => {
    const before = completionRateByEntry(db, {}).find((r) => r.entryId === e7Id)!
    expect(before).toMatchObject({ numerator: 0, denominator: 1 })
    const change = createReduction(db, ACTOR, e7Id, { planChecklistIds: [e7RowId], reason: '整条不再安排' }, NOW)
    submitReduction(db, ACTOR, change.changeId, NOW)
    const reviewed = reviewReduction(db, ACTOR, change.changeId, { decision: 'approve' }, NOW)
    expect(reviewed.applied!.entryReduced).toBe(true)
    expect(entryRow(e7Id).status).toBe('reduced')
    // 条目转 reduced 后整条退出分母（按条目聚合里不再出现）
    expect(completionRateByEntry(db, {}).find((r) => r.entryId === e7Id)).toBeUndefined()
  })

  it('库约束 ck_execution_reduce_guard 兜底：绕过服务层直改已填写实例的 scope_status 被数据库拒绝', () => {
    expect(() => db.update(checklistExecution).set({ scopeStatus: 'reduced' })
      .where(eq(checklistExecution.id, ex62)).run()).toThrow()
    // 未填写实例直改不受约束拦（服务层的应用路径走的是 first_filled_at 为空的条件更新）
    expect(() => db.update(checklistExecution).set({ scopeStatus: 'active' })
      .where(eq(checklistExecution.id, ex63)).run()).not.toThrow()
  })

  it('listChanges 与变更历史追溯：申请清单带人与时间；时间线聚合条目、变更单、任务、实例事件（标签与摘要可读）', () => {
    const changes = listChanges(db, e6Id)
    expect(changes.length).toBeGreaterThanOrEqual(2) // 通过的那条＋退回重提用例留下的 approved 条
    const approvedChange = changes.find((c) => c.id === pendingChangeId)!
    expect(approvedChange).toMatchObject({
      status: 'approved', statusLabel: '已批准', requestedByName: '演示管理员', approvedByName: '演示管理员', changeType: 'reduce',
    })
    expect(approvedChange.appliedAt).not.toBeNull()
    // 时间线：条目（created/saved）＋变更单（created/submitted/approved/applied/returned）＋任务（created/rescheduled/
    // members_updated/owner_assigned）＋实例（dispatched）按顺序聚合
    const history = entryChangeHistory(db, e6Id)
    const byType = new Map(history.map((h) => [h.objectType, history.filter((r) => r.objectType === h.objectType)]))
    expect(byType.get('audit_plan_entry')!.length).toBeGreaterThan(0)
    expect(byType.get('plan_change')!.map((r) => r.action)).toEqual(expect.arrayContaining(['created', 'submitted', 'approved', 'applied']))
    expect(byType.get('audit_task')!.map((r) => r.action))
      .toEqual(expect.arrayContaining(['created', 'rescheduled', 'members_updated', 'owner_assigned']))
    expect(byType.get('checklist_execution')!.map((r) => r.action)).toEqual(expect.arrayContaining(['dispatched']))
    // 时间有序（id 升序）
    const ids = history.map((h) => h.id)
    expect([...ids].sort((a, z) => a - z)).toEqual(ids)
    // 动作中文标签与摘要：下发（负责人＋计划执行日）、排期与组长调整、变更应用（调减行数＋退出队列）
    const dispatchedEvent = history.find((h) => h.action === 'dispatched')!
    expect(dispatchedEvent.actionLabel).toBe('下发')
    expect(dispatchedEvent.summary).toContain('张志明')
    expect(history.find((h) => h.action === 'rescheduled')!.actionLabel).toBe('排期与组长调整')
    const appliedRow = history.find((h) => h.action === 'applied')!
    expect(appliedRow.actionLabel).toBe('变更应用')
    expect(appliedRow.summary).toContain('退出实施队列')
    // 摘要里的操作人可读（成员调整事件带成员名）
    const membersRow = history.find((h) => h.action === 'members_updated')!
    expect(membersRow.summary).toContain('张志明')
  })

  /** 按计划行标识取预挂行 */
  function planChecklistRow(id: number) {
    const row = db.select().from(planChecklist).where(eq(planChecklist.id, id)).limit(1).all()[0]
    if (!row) throw new Error(`计划行 ${id} 不存在`)
    return row
  }
})
