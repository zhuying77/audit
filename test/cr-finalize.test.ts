// CR（符合性报告）定稿与历史版本的服务层测试（M4（里程碑 4，报告）工单 04）。覆盖票面验收里服务层各条：
// - 定稿事务（CR-12/15、设计 8.3 与第 10 节）：乐观锁（过期 400 可读、缺省 400）→基础字段完整性
//   （名称/公司资料/声明正文——缺项逐项报出、不拼接后续步骤；覆盖缺口与源变化不拦截）→缺口清单与
//   源指纹比对定格 warnings_snapshot_json（警示快照含缺口条款、比对提示、定稿人、时间）→写
//   finalized_by/finalized_at→原 final（有效）转 historical（历史）→当前草稿转 final（有效），同一事务；
// - 事务内两态转换原子：乐观锁过期的失败定稿不留下任何部分写（行仍草稿、无降级）；
// - 每期唯一有效（RULE-09、CR-12）：定稿后同注册期仅一份 final；
// - 并发兜底：两个连接同时定稿同注册期——后到者被 uq_report_period_final 部分唯一索引拒绝
//   （照 M3〔里程碑 3，整改闭环〕唯一索引触发类用例的写法：绕过服务层直插直改构造竞态），
//   服务层形态＝第二次定稿收到可读 400；ck_report_final_complete 兜底定稿人时间齐写；
// - 两轮（本文件三轮）定稿后历史版本各行内容互不覆盖（正文、警示快照、采用行逐字节比对）；
// - 源指纹（CR-14）：定稿后改一条评估结论（新建更晚有效评估）——打开（详情）与列表现算比对出提示
//   「源数据已变化」，且报告行与采用行逐字节不变（不自动改写已定稿内容）；新建修订时创建返回带
//   previousFinal 比对提示；定稿时源已变化（关闭一条关联问题后定稿）→警示快照定格 sourceChanged；
// - 历史只读：已定稿/历史/被替代草稿的编辑与刷新入口给可读拒绝（assertEditableDraft 覆盖定稿后形态）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m4-finalize.db 与存档目录 data/test-m4-finalize-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对前后状态（真实数据守卫）。
// 数据准备照 test/cr-report-service.test.ts 的建链写法（服务层直调、不起服务）：发布真实 ORG（组织）
// 分册→生成标准检查单→年度批次预挂→审批发布→任务/成员/负责人→下发→评估→提交→复核通过；
// 「更晚有效评估」（任务二）在源变化用例内成链，保证定稿前后确有源变化。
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
  appUser, assessment, auditReport, businessEvent, checklist, checklistExecution, issue, organization,
  planChecklist, reportAssessment, standardVersion,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry,
} from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers } from '../server/utils/task-dispatch-service'
import { saveAssessment, type SaveAssessmentInput } from '../server/utils/execution-service'
import { review, submit } from '../server/utils/submission-service'
import { createRegistrationPeriod } from '../server/utils/registration-period-service'
import { createReportTemplate, publishReportTemplate } from '../server/utils/report-template-service'
import {
  applyCrRefresh, createCrDraft, CrReportRejected, finalizeCrReport, getCrReportDetail,
  listCrReports, updateCrBody,
} from '../server/utils/cr-report-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m4-finalize.db'
const UPLOADS = 'data/test-m4-finalize-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'

// 测试隔离辅助（白名单前缀 data/test-m4-finalize）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-finalize')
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

// ---------- 公共小助手（写法照 test/cr-report-service.test.ts） ----------

const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row.id
}
const SHI = { id: userIdByAccount('shiguoxiang'), account: 'shiguoxiang', displayName: '史国向' } // 审计员（持 ORG（组织）授权）——第二轮定稿人
const ZHANG = { id: userIdByAccount('zhangzhiming'), account: 'zhangzhiming', displayName: '张志明' } // 审计员（持 ORG（组织）授权）——任务二
const NOW = '2027-03-01T08:00:00.000Z' // 建链动作的通用时刻
const CREATE_NOW = '2027-07-01T08:00:00.000Z' // 汇编时刻
const T1 = '2027-07-10T08:00:00.000Z' // 第一轮定稿时刻
const T2 = '2027-07-11T08:00:00.000Z' // 第二轮定稿时刻
const D3_NOW = '2027-07-22T08:00:00.000Z' // 第三轮草稿汇编时刻
const LATER_NOW = '2027-07-20T08:00:00.000Z' // 源变化后打开已定稿报告的现算时刻
const T3 = '2027-07-25T08:00:00.000Z' // 第三轮定稿时刻
const SITE = 'NJFGS' // 南京分公司编码（责任部门用）

const orgIdByCode = (code: string) => {
  const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
  if (!row) throw new Error(`组织 ${code} 不存在`)
  return row.id
}
const unitNJ = orgIdByCode(SITE)
const itemRow = (executionId: number, itemKey: string) => {
  const [row] = db.select().from(assessment).where(and(eq(assessment.executionId, executionId), eq(assessment.itemKey, itemKey))).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 没有检查项 ${itemKey}`)
  return row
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
const activeStandardKeys = (executionId: number) =>
  db.select().from(assessment).where(eq(assessment.executionId, executionId)).all()
    .filter((r) => r.isActive && r.sourceType === 'standard')
    .sort((a, z) => a.sortOrder - z.sortOrder)
    .map((r) => r.itemKey)
const issueOf = (assessmentId: number) => {
  const [row] = db.select().from(issue).where(eq(issue.assessmentId, assessmentId)).limit(1).all()
  if (!row) throw new Error(`评估 ${assessmentId} 没有问题行`)
  return row
}

/** 一张实例的标准项按计划填写（perKey 逐项覆盖结论/日期/参考文件/是否带完整草稿问题） */
function fillExecution(executionId: number, actor: { id: number; account: string; displayName: string }, plan: {
  defaultDate: string
  perKey?: Record<string, { conclusion?: string; date?: string; refs?: string[]; draft?: boolean }>
}) {
  for (const key of activeStandardKeys(executionId)) {
    const p = plan.perKey?.[key]
    const conclusion = p?.conclusion ?? 'documented_implemented'
    const payload: SaveAssessmentInput = {
      updatedRevision: itemRow(executionId, key).updatedRevision,
      checklistVersionId: reloadExecution(executionId).checklistVersionId,
      conclusion,
      assessedOn: p?.date ?? plan.defaultDate,
    }
    if (conclusion === 'not_applicable') payload.notApplicableReason = '演示不适用：公司无对应业务场景。'
    if (p?.draft) payload.draftIssue = {
      fact: `演示不符合事实（${key}）。`, severity: 2, likelihood: 3,
      departmentId: unitNJ, responsiblePersonId: actor.id,
    }
    saveAssessment(db, actor, executionId, key, payload, NOW)
  }
}

/** 报告行的整行快照（「逐字节不变」断言用——整行 JSON（JavaScript 对象表示法）序列化比对）。
 *  ignoreStatus：降级（final→historical）只改状态列、属定稿事务的预期动作——比对「内容列」时剔除 */
const reportRowStamp = (reportId: number, opts?: { ignoreStatus?: boolean }) => {
  const row = sqlite.prepare('select * from audit_report where id = ?').get(reportId) as Record<string, unknown> | undefined
  if (row && opts?.ignoreStatus) delete row.status
  return JSON.stringify(row)
}
const entryRowsStamp = (reportId: number) =>
  JSON.stringify(sqlite.prepare('select * from report_assessment where report_id = ? order by id').all(reportId))
const caughtReason = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ---------- 数据准备：真实分册、一个已批准任务（任务二的条目先建、源变化用例内成链）、三个注册期与模板 ----------

const ids = {
  periodId: 0, periodNoCompanyId: 0, periodNameId: 0,
  templateOk: 0,
  t2EntryId: 0,
  issue151: 0,
  d1: 0, d2: 0, d3: 0,
}

beforeAll(async () => {
  // 1) 发布真实 ORG（组织）分册 → 77 条款 → 22 张标准检查单
  const out = await importDocx('ism-org-en.docx', readFileSync(join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)
  const [ed18] = db.select().from(standardVersion).where(eq(standardVersion.code, 'Ed18R1')).limit(1).all()

  // 2) 年度批次：两个条目（任务一先成链；任务二的条目留给源变化用例内成链）
  const [org11cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 1.1')).limit(1).all()
  const [org15cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 1.5')).limit(1).all()
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（定稿用例）' }, NOW).batchId
  const entryIds: number[] = []
  for (const seq of [1, 2]) {
    const entry = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId, name: `2027 南京系统审计（定稿用例 ${seq}）`, auditedUnitId: unitNJ,
      auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
      proposedLeaderId: SHI.id,
    }, NOW)
    entryIds.push(entry.entryId)
    setPlanChecklists(db, ACTOR, entry.entryId, [{ checklistId: org11cl!.id }, { checklistId: org15cl!.id }], NOW)
  }
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)
  ids.t2EntryId = entryIds[1]!
  const rowsOf = (entryId: number) =>
    db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(planChecklist.id).all()

  // 3) 任务一（史国向，2027-03-10 已批准）：1.1 四项（1.1.2 不适用）；1.5 七项（1.5.1 不符合＋问题行、1.5.2 不适用）
  const taskId = ensureTask(db, ACTOR, entryIds[0]!, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
  const [row11, row15] = rowsOf(entryIds[0]!)
  assignOwner(db, ACTOR, taskId, row11!.id, SHI.id, NOW)
  assignOwner(db, ACTOR, taskId, row15!.id, SHI.id, NOW)
  dispatch(db, ACTOR, taskId, [row11!.id, row15!.id], NOW)
  const ex11 = executionOfRow(row11!.id).id
  const ex15 = executionOfRow(row15!.id).id
  expect(activeStandardKeys(ex11)).toHaveLength(4)
  expect(activeStandardKeys(ex15)).toHaveLength(7)
  fillExecution(ex11, SHI, { defaultDate: '2027-03-10', perKey: { 'S:ORG 1.1.2': { conclusion: 'not_applicable' } } })
  fillExecution(ex15, SHI, {
    defaultDate: '2027-03-10',
    perKey: {
      'S:ORG 1.5.1': { conclusion: 'neither', draft: true },
      'S:ORG 1.5.2': { conclusion: 'not_applicable' },
    },
  })
  submit(db, SHI, ex11, '2027-03-20T09:00:00.000Z')
  submit(db, SHI, ex15, '2027-03-20T09:00:00.000Z')
  review(db, SHI, ex11, { decision: 'approve' }, '2027-03-21T06:00:00.000Z')
  review(db, SHI, ex15, { decision: 'approve' }, '2027-03-21T06:00:00.000Z')
  ids.issue151 = issueOf(itemRow(ex15, 'S:ORG 1.5.1').id).id

  // 4) 三个注册期（不重叠）：主期（有公司信息）、无公司信息期（公司资料缺项用）、名称用期
  ids.periodId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2027-FIN', name: '2027 定稿用例注册期',
    startsOn: '2027-01-01', endsOn: '2027-12-31',
    standardVersionId: ed18!.id,
    companyInfo: { companyName: '演示货运航空', certificate: 'AOC（航空运营人合格证）演示' },
  }, NOW).periodId
  ids.periodNoCompanyId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2028-FIN', name: '2028 无公司信息期（缺项用）',
    startsOn: '2028-01-01', endsOn: '2028-12-31',
    standardVersionId: ed18!.id,
  }, NOW).periodId
  ids.periodNameId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2029-FIN', name: '2029 名称用期',
    startsOn: '2029-01-01', endsOn: '2029-12-31',
    standardVersionId: ed18!.id,
    companyInfo: { companyName: '演示货运航空' },
  }, NOW).periodId

  // 5) 已发布 conformance（符合性报告）模板
  const ok = createReportTemplate(db, ACTOR, { reportType: 'conformance', name: 'CR 定稿用例模板' }, NOW)
  publishReportTemplate(db, ACTOR, ok.templateId, NOW)
  ids.templateOk = ok.templateId
}, 300_000)

// ———————————————— 定稿事务：基础字段、快照定格、乐观锁 ————————————————

describe('定稿事务（CR-12/15）：基础字段完整、警示快照定格、定稿人时间齐写', () => {
  it('声明正文缺失：400 可读且逐项报出、不拼接后续步骤（行仍是草稿、无定稿痕迹）', () => {
    const created = createCrDraft(db, ACTOR, {
      periodId: ids.periodId, templateId: ids.templateOk,
      assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（定稿用例一）',
    }, CREATE_NOW)
    ids.d1 = created.reportId
    const before = reportRowStamp(ids.d1)
    try {
      finalizeCrReport(db, ACTOR, ids.d1, { updatedRevision: getCrReportDetail(db, ids.d1).report.updatedRevision }, T1)
      expect.unreachable('声明缺失应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(CrReportRejected)
      expect(caughtReason(e)).toContain('基础字段须完整')
      expect(caughtReason(e)).toContain('符合性声明正文为空')
    }
    expect(reportRowStamp(ids.d1)).toBe(before) // 失败定稿零部分写
  })

  it('补齐后定稿成功：状态转 final、定稿人/时间齐写、警示快照含缺口清单与源比对、指纹从采用行重算定格', () => {
    updateCrBody(db, ACTOR, ids.d1, {
      updatedRevision: getCrReportDetail(db, ids.d1).report.updatedRevision,
      declarationText: '演示声明一：本公司确认符合 IOSA（国际航协运行安全审计）标准。',
    }, CREATE_NOW)
    const draft = getCrReportDetail(db, ids.d1)
    const fingerprintBefore = draft.report.sourceFingerprint
    const result = finalizeCrReport(db, ACTOR, ids.d1, { updatedRevision: draft.report.updatedRevision }, T1)
    expect(result.revisionNo).toBe(1)
    expect(result.previousFinalRevisionNo).toBeNull() // 该期首次定稿
    const [row] = db.select().from(auditReport).where(eq(auditReport.id, ids.d1)).all()
    expect(row!.status).toBe('final')
    expect(row!.finalizedBy).toBe(ACTOR.id)
    expect(row!.finalizedAt).toBe(T1)
    // 源无变化：定稿从采用行重算的指纹与创建时一致（同一份哈希、行集即真源）
    expect(row!.sourceFingerprint).toBe(fingerprintBefore)
    // 警示快照：缺口清单（77−11＝66 条缺口）＋源比对（未变化）＋定稿人与时间
    expect(result.warnings.finalizedAt).toBe(T1)
    expect(result.warnings.finalizedBy).toMatchObject({ id: ACTOR.id, account: 'admin', displayName: '演示管理员' })
    expect(result.warnings.gapEntryKeys).toHaveLength(66)
    expect(result.warnings.gapEntryKeys).toContain('ORG 2.1.1')
    expect(result.warnings.sourceChanged).toBe(false)
    expect(result.warnings.notes.length).toBe(1)
    expect(result.warnings.notes[0]).toContain('覆盖缺口 66 条')
    // 详情回显：定稿人姓名、警示快照、源比对（一致）
    const detail = getCrReportDetail(db, ids.d1, T1)
    expect(detail.report.finalizedAt).toBe(T1)
    expect(detail.report.finalizedByName).toBe('演示管理员')
    expect(detail.report.warnings).toMatchObject({ sourceChanged: false })
    expect(detail.report.warnings?.gapEntryKeys).toHaveLength(66)
    expect(detail.report.sourceChange).toMatchObject({ changed: false })
    // 定稿记业务事件（对象类型 audit_report、动作 finalized）
    const events = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'audit_report'), eq(businessEvent.objectId, ids.d1))).all()
    expect(events.map((e) => e.action)).toContain('finalized')
  })

  it('非草稿态定稿：400 可读（已定稿内容冻结，源数据变化请新建修订）', () => {
    try {
      finalizeCrReport(db, ACTOR, ids.d1, { updatedRevision: 1 }, T1)
      expect.unreachable('已定稿报告再定稿应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(CrReportRejected)
      expect(caughtReason(e)).toContain('已定稿')
      expect(caughtReason(e)).toContain('不可编辑')
    }
  })

  it('乐观锁：缺省与过期都给可读 400；过期的失败定稿零部分写（事务内两态转换原子的失败侧）', () => {
    const second = createCrDraft(db, ACTOR, {
      periodId: ids.periodId, templateId: ids.templateOk,
      assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（定稿用例二）',
    }, CREATE_NOW)
    ids.d2 = second.reportId
    expect(second.revisionNo).toBe(2)
    updateCrBody(db, ACTOR, ids.d2, {
      updatedRevision: getCrReportDetail(db, ids.d2).report.updatedRevision,
      declarationText: '演示声明二：第二轮修订的声明（与第一轮不同）。',
      supplementalNotes: { 'ORG 1.5.1': '第二轮的补充说明（定稿后应原样保留）' },
    }, CREATE_NOW)
    const current = getCrReportDetail(db, ids.d2).report.updatedRevision
    try {
      finalizeCrReport(db, ACTOR, ids.d2, {}, T2)
      expect.unreachable('缺省修订版本号应被拒')
    } catch (e) {
      expect(caughtReason(e)).toContain('必须是正整数')
    }
    const before = reportRowStamp(ids.d2)
    const beforeD1 = reportRowStamp(ids.d1)
    try {
      finalizeCrReport(db, ACTOR, ids.d2, { updatedRevision: current - 1 }, T2)
      expect.unreachable('过期修订版本号应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(CrReportRejected)
      expect(caughtReason(e)).toContain('已被他人更新')
    }
    // 失败定稿零部分写：草稿行不变、原 final 不被降级（两态转换只在事务成功路径发生）
    expect(reportRowStamp(ids.d2)).toBe(before)
    expect(reportRowStamp(ids.d1)).toBe(beforeD1)
    expect(db.select().from(auditReport)
      .where(and(eq(auditReport.registrationPeriodId, ids.periodId), eq(auditReport.status, 'final'))).all()).toHaveLength(1)
  })
})

// ———————————————— 两轮定稿：原 final 转历史、历史版本互不覆盖 ————————————————

describe('新修订定稿链路（CR-13）：原 final 转历史、每期唯一、历史内容互不覆盖', () => {
  it('第二轮定稿（不同定稿人）：原 final 同事务转 historical、各修订的定稿事实与内容互不覆盖', () => {
    const d1Before = reportRowStamp(ids.d1, { ignoreStatus: true }) // 降级会改 status——内容列不含它
    const d1EntriesBefore = entryRowsStamp(ids.d1)
    const result = finalizeCrReport(db, SHI, ids.d2, { updatedRevision: getCrReportDetail(db, ids.d2).report.updatedRevision }, T2)
    expect(result.previousFinalRevisionNo).toBe(1)
    const [d1row] = db.select().from(auditReport).where(eq(auditReport.id, ids.d1)).all()
    const [d2row] = db.select().from(auditReport).where(eq(auditReport.id, ids.d2)).all()
    // 两态转换同一事务：定稿成功后原 final 已是 historical、新修订已是 final（无中间态可观察）
    expect(d1row!.status).toBe('historical')
    expect(d2row!.status).toBe('final')
    // 各修订的定稿事实互不覆盖：D1 保留第一轮定稿人/时间，D2 写第二轮的
    expect(d1row!.finalizedBy).toBe(ACTOR.id)
    expect(d1row!.finalizedAt).toBe(T1)
    expect(d2row!.finalizedBy).toBe(SHI.id)
    expect(d2row!.finalizedAt).toBe(T2)
    // 每期唯一有效：同注册期仅一份 final（uq_report_period_final 库层兜底、服务层先降级再定稿）
    expect(db.select().from(auditReport)
      .where(and(eq(auditReport.registrationPeriodId, ids.periodId), eq(auditReport.status, 'final'))).all()).toHaveLength(1)
    // 历史版本内容不被覆盖：D1 除状态列外的整行（含定稿时定格的警示快照与正文）与采用行逐字节不变
    expect(reportRowStamp(ids.d1, { ignoreStatus: true })).toBe(d1Before)
    expect(entryRowsStamp(ids.d1)).toBe(d1EntriesBefore)
    // 两修订内容确有区别且各自保留（正文与逐条补充说明）
    const d1 = getCrReportDetail(db, ids.d1, T2)
    const d2 = getCrReportDetail(db, ids.d2, T2)
    expect(d1.body.declarationText).toContain('演示声明一')
    expect(d2.body.declarationText).toContain('演示声明二')
    expect(d1.report.statusLabel).toBe('历史')
    expect(d2.report.statusLabel).toBe('有效（已定稿）')
    // 列表：两行都在、状态标识正确、源比对一致（源尚未变化）
    const listed = listCrReports(db, T2).filter((r) => r.periodCode === 'RP-2027-FIN')
    expect(listed.map((r) => r.revisionNo).sort()).toEqual([1, 2])
    expect(listed.find((r) => r.id === ids.d1)?.status).toBe('historical')
    expect(listed.find((r) => r.id === ids.d2)?.sourceChanged).toBe(false)
  })

  it('历史与已定稿的编辑、刷新入口给可读拒绝（assertEditableDraft 覆盖定稿后形态）', () => {
    try {
      updateCrBody(db, ACTOR, ids.d2, { updatedRevision: getCrReportDetail(db, ids.d2, T2).report.updatedRevision, declarationText: 'x' }, T2)
      expect.unreachable('已定稿报告编辑应被拒')
    } catch (e) {
      expect(caughtReason(e)).toContain('已定稿')
    }
    expect(() => applyCrRefresh(db, ACTOR, ids.d1, T2)).toThrow(/历史版本/)
    expect(() => applyCrRefresh(db, ACTOR, ids.d2, T2)).toThrow(/已定稿/)
  })
})

// ———————————————— 源指纹（CR-14）：源变化提示与不自动改写 ————————————————

describe('源指纹（CR-14）：源变化后打开出提示、已定稿内容逐字节不变', () => {
  it('改一条评估结论（新建更晚有效评估）：详情与列表现算比对出提示，报告行与采用行逐字节不变', () => {
    // ① 建任务二（张志明，1.5 更晚有效评估：2027-05-10，1.5.1 改判已文件化且已实施）
    const rowsOf = (entryId: number) =>
      db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(planChecklist.id).all()
    const taskId = ensureTask(db, ACTOR, ids.t2EntryId, NOW).taskId
    setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
    const [, row15] = rowsOf(ids.t2EntryId)
    assignOwner(db, ACTOR, taskId, row15!.id, ZHANG.id, NOW)
    dispatch(db, ACTOR, taskId, [row15!.id], NOW)
    const ex2 = executionOfRow(row15!.id).id
    fillExecution(ex2, ZHANG, { defaultDate: '2027-05-10', perKey: { 'S:ORG 1.5.1': { conclusion: 'documented_implemented' } } })
    submit(db, ZHANG, ex2, '2027-05-20T09:00:00.000Z')
    review(db, SHI, ex2, { decision: 'approve' }, '2027-05-21T06:00:00.000Z')

    // ② 打开已定稿报告（D2）：现算指纹比对出「源数据已变化」提示——不改写任何内容
    const d2RowBefore = reportRowStamp(ids.d2)
    const d2EntriesBefore = entryRowsStamp(ids.d2)
    const d1RowBefore = reportRowStamp(ids.d1)
    const detail = getCrReportDetail(db, ids.d2, LATER_NOW)
    expect(detail.report.sourceChange?.changed).toBe(true)
    expect(detail.report.sourceChange?.note).toContain('源数据已变化')
    expect(detail.report.sourceChange?.note).toContain('需新修订或重新汇编')
    expect(detail.report.sourceChange?.stored).toBe(detail.report.sourceFingerprint)
    expect(detail.report.sourceChange?.current).not.toBe(detail.report.sourceFingerprint)
    // 逐字节不变：评估源（采用行整行）、正文、快照（警示/覆盖/轨迹）与源指纹全都不动
    expect(reportRowStamp(ids.d2)).toBe(d2RowBefore)
    expect(entryRowsStamp(ids.d2)).toBe(d2EntriesBefore)
    expect(reportRowStamp(ids.d1)).toBe(d1RowBefore)
    // 采用行里的旧结论原样（neither——不因新有效评估而改写）
    const entry = JSON.parse(
      db.select().from(reportAssessment)
        .where(and(eq(reportAssessment.reportId, ids.d2), eq(reportAssessment.entryKey, 'ORG 1.5.1'))).limit(1).all()[0]!.sourceSnapshotJson,
    ) as { conclusion: string }
    expect(entry.conclusion).toBe('neither')
    // ③ 列表提示条：final 行与 historical 行都现算出「源已变化」
    const listed = listCrReports(db, LATER_NOW).filter((r) => r.periodCode === 'RP-2027-FIN')
    expect(listed.find((r) => r.id === ids.d2)?.sourceChanged).toBe(true)
    expect(listed.find((r) => r.id === ids.d1)?.sourceChanged).toBe(true)
  })

  it('新建修订时带 previousFinal 比对提示；定稿时源已变化（关联问题关闭）→警示快照定格 sourceChanged', () => {
    // ① 新建修订（D3）：创建返回「定稿版之后源已变化」提示（按 D2 自己的取数参数现算）
    const third = createCrDraft(db, ACTOR, {
      periodId: ids.periodId, templateId: ids.templateOk,
      assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（定稿用例三）',
    }, D3_NOW)
    ids.d3 = third.reportId
    expect(third.revisionNo).toBe(3)
    expect(third.previousFinal).toMatchObject({ revisionNo: 2, sourceChanged: true })
    updateCrBody(db, ACTOR, ids.d3, {
      updatedRevision: getCrReportDetail(db, ids.d3).report.updatedRevision,
      declarationText: '演示声明三：第三轮修订的声明。',
    }, D3_NOW)

    // ② 关闭任务一 1.5.1 的问题（直改——业务链在 M3〔里程碑 3，整改闭环〕，本票用构造口径）：
    //    D3 创建时该问题未关闭（进了快照与指纹），定稿前关闭 → 现算指纹与报告指纹不一致
    db.update(issue).set({ status: 'closed', closedAt: '2027-06-01' }).where(eq(issue.id, ids.issue151)).run()

    // ③ 定稿 D3：缺口与源变化不拦截——警示快照定格 sourceChanged＝true，原 final（D2）转历史
    const d2Before = reportRowStamp(ids.d2, { ignoreStatus: true }) // 降级会改 status——内容列不含它
    const result = finalizeCrReport(db, ACTOR, ids.d3, { updatedRevision: getCrReportDetail(db, ids.d3).report.updatedRevision }, T3)
    expect(result.previousFinalRevisionNo).toBe(2)
    expect(result.warnings.sourceChanged).toBe(true)
    expect(result.warnings.fingerprintAtFinalize).not.toBe(null)
    expect(result.warnings.notes.join('；')).toContain('源数据已变化')
    expect(result.warnings.gapEntryKeys).toHaveLength(66)
    const [d2row] = db.select().from(auditReport).where(eq(auditReport.id, ids.d2)).all()
    expect(d2row!.status).toBe('historical')
    expect(reportRowStamp(ids.d2, { ignoreStatus: true })).toBe(d2Before) // 降级只改状态列，内容不动
    // 每期仍唯一有效；三轮定稿后历史两行（D1、D2）与有效一行（D3）内容互不覆盖
    const periodRows = db.select().from(auditReport)
      .where(and(eq(auditReport.registrationPeriodId, ids.periodId), eq(auditReport.reportType, 'conformance'))).all()
    expect(periodRows.filter((r) => r.status === 'final')).toHaveLength(1)
    expect(periodRows.filter((r) => r.status === 'historical')).toHaveLength(2)
    const d1 = getCrReportDetail(db, ids.d1, T3)
    const d2 = getCrReportDetail(db, ids.d2, T3)
    const d3 = getCrReportDetail(db, ids.d3, T3)
    expect([d1.body.declarationText, d2.body.declarationText, d3.body.declarationText]).toEqual([
      '演示声明一：本公司确认符合 IOSA（国际航协运行安全审计）标准。',
      '演示声明二：第二轮修订的声明（与第一轮不同）。',
      '演示声明三：第三轮修订的声明。',
    ])
    expect(d1.report.finalizedAt).toBe(T1)
    expect(d2.report.finalizedAt).toBe(T2)
    expect(d3.report.finalizedAt).toBe(T3)
    // D3 的警示快照回显（详情）
    expect(d3.report.warnings?.sourceChanged).toBe(true)
  })
})

// ———————————————— 基础字段缺失（公司资料/名称）与被替代草稿 ————————————————

describe('基础字段缺失逐项报出（公司资料/名称各缺一）与被替代草稿只读', () => {
  it('公司资料快照为空（注册期未填公司信息）：400 可读且只报该项', () => {
    const created = createCrDraft(db, ACTOR, {
      periodId: ids.periodNoCompanyId, templateId: ids.templateOk,
      assessmentCutoffOn: '2028-06-30', name: 'Conformance Report 2028（无公司资料）',
    }, CREATE_NOW)
    updateCrBody(db, ACTOR, created.reportId, {
      updatedRevision: getCrReportDetail(db, created.reportId).report.updatedRevision,
      declarationText: '声明已填（公司资料缺）。',
    }, CREATE_NOW)
    try {
      finalizeCrReport(db, ACTOR, created.reportId, { updatedRevision: getCrReportDetail(db, created.reportId).report.updatedRevision }, T1)
      expect.unreachable('公司资料缺失应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(CrReportRejected)
      expect(caughtReason(e)).toContain('公司资料快照为空')
      expect(caughtReason(e)).not.toContain('声明正文为空') // 逐项报出：只报真缺的
    }
  })

  it('公司资料有键但缺公司名（companyName 为空——R11（第 11 轮）存疑②收紧的断言）：400 可读且只报该项', () => {
    const created = createCrDraft(db, ACTOR, {
      periodId: ids.periodId, templateId: ids.templateOk,
      assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（缺公司名）',
    }, CREATE_NOW)
    updateCrBody(db, ACTOR, created.reportId, {
      updatedRevision: getCrReportDetail(db, created.reportId).report.updatedRevision,
      declarationText: '声明已填（公司名缺）。',
      companySnapshot: { certificate: 'AOC（航空运营人合格证）演示（但没有公司名）' },
    }, CREATE_NOW)
    try {
      finalizeCrReport(db, ACTOR, created.reportId, { updatedRevision: getCrReportDetail(db, created.reportId).report.updatedRevision }, T1)
      expect.unreachable('缺公司名应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(CrReportRejected)
      expect(caughtReason(e)).toContain('缺少公司名')
      expect(caughtReason(e)).not.toContain('声明正文为空') // 逐项报出：只报真缺的
      expect(caughtReason(e)).not.toContain('快照为空') // 有键不算空——报的是缺公司名
    }
  })

  it('报告名称为空（构造直改）：400 可读且只报该项', () => {
    const created = createCrDraft(db, ACTOR, {
      periodId: ids.periodNameId, templateId: ids.templateOk,
      assessmentCutoffOn: '2029-06-30', name: 'Conformance Report 2029（名称用）',
    }, CREATE_NOW)
    updateCrBody(db, ACTOR, created.reportId, {
      updatedRevision: getCrReportDetail(db, created.reportId).report.updatedRevision,
      declarationText: '声明已填（名称缺）。',
    }, CREATE_NOW)
    sqlite.prepare('update audit_report set name = ? where id = ?').run('', created.reportId) // 构造：清空名称
    try {
      finalizeCrReport(db, ACTOR, created.reportId, { updatedRevision: getCrReportDetail(db, created.reportId).report.updatedRevision }, T1)
      expect.unreachable('名称缺失应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(CrReportRejected)
      expect(caughtReason(e)).toContain('报告名称为空')
      expect(caughtReason(e)).not.toContain('公司资料快照为空')
    }
  })

  it('被替代草稿（存在更高修订号草稿）定稿与编辑都给可读拒绝——只读保留', () => {
    const first = createCrDraft(db, ACTOR, {
      periodId: ids.periodNoCompanyId, templateId: ids.templateOk,
      assessmentCutoffOn: '2028-06-30', name: 'Conformance Report 2028（被替代一）',
    }, CREATE_NOW)
    createCrDraft(db, ACTOR, {
      periodId: ids.periodNoCompanyId, templateId: ids.templateOk,
      assessmentCutoffOn: '2028-06-30', name: 'Conformance Report 2028（替代者）',
    }, CREATE_NOW)
    try {
      finalizeCrReport(db, ACTOR, first.reportId, { updatedRevision: getCrReportDetail(db, first.reportId).report.updatedRevision }, T1)
      expect.unreachable('被替代草稿定稿应被拒')
    } catch (e) {
      expect(caughtReason(e)).toContain('替代')
    }
    try {
      updateCrBody(db, ACTOR, first.reportId, { updatedRevision: getCrReportDetail(db, first.reportId).report.updatedRevision, declarationText: 'x' }, T1)
      expect.unreachable('被替代草稿编辑应被拒')
    } catch (e) {
      expect(caughtReason(e)).toContain('替代')
    }
  })
})

// ———————————————— 并发兜底（唯一索引触发类用例——照 M3 写法构造） ————————————————

describe('并发兜底：两个连接同时定稿同注册期，后到者被 uq_report_period_final 拒绝', () => {
  it('绕过服务层直插直改构造竞态：同注册期第二份 final 撞部分唯一索引（后到者被索引拒绝）', () => {
    // 主期已有有效定稿（D3）。绕过服务层直插一份「竞态草稿」再直提 final——模拟第二个连接
    // 在第一个连接提交后到达：服务层校验已绕过，唯有部分唯一索引拦得住
    sqlite.prepare(`insert into audit_report (
      report_type, registration_period_id, task_id, revision_no, name, language, template_id,
      template_snapshot_json, assessment_cutoff_on, issue_state_captured_at, selection_parameters_json,
      status, created_by, created_at
    ) values ('conformance', ?, null, 5, '竞态草稿（并发兜底用）', 'en', ?, '{}', '2027-06-30', ?, '{}', 'draft', ?, ?)`)
      .run(ids.periodId, ids.templateOk, CREATE_NOW, ACTOR.id, CREATE_NOW)
    const raceId = (sqlite.prepare('select id from audit_report where name = ?').get('竞态草稿（并发兜底用）') as { id: number }).id
    expect(() => sqlite.prepare('update audit_report set status = ?, finalized_by = ?, finalized_at = ? where id = ?')
      .run('final', ACTOR.id, T3, raceId)).toThrow(/UNIQUE constraint failed: audit_report\.registration_period_id/)
    // 被拒后竞态行仍是草稿、每期仍只有一份 final
    const raceRow = sqlite.prepare('select status from audit_report where id = ?').get(raceId) as { status: string }
    expect(raceRow.status).toBe('draft')
    expect(db.select().from(auditReport)
      .where(and(eq(auditReport.registrationPeriodId, ids.periodId), eq(auditReport.status, 'final'))).all()).toHaveLength(1)
  })

  it('服务层形态（后到者可读错误）：同一修订的第二次定稿收到可读 400；ck_report_final_complete 兜底定稿人时间齐写', () => {
    // 第一个连接已定稿成功（D3），后到者拿同一版本号再办——可读 400（不是裸索引错误）
    try {
      finalizeCrReport(db, ACTOR, ids.d3, { updatedRevision: getCrReportDetail(db, ids.d3, T3).report.updatedRevision }, T3)
      expect.unreachable('第二次定稿应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(CrReportRejected)
      expect(caughtReason(e)).toContain('已定稿')
    }
    // ck_report_final_complete：库层拒绝没有定稿人/时间的 final 行（直插构造——缺 finalized_at）
    expect(() => sqlite.prepare(`insert into audit_report (
      report_type, registration_period_id, task_id, revision_no, name, language, template_id,
      template_snapshot_json, assessment_cutoff_on, issue_state_captured_at, selection_parameters_json,
      status, created_by, created_at, finalized_by
    ) values ('conformance', ?, null, 6, '缺定稿时间的 final（约束用）', 'en', ?, '{}', '2027-06-30', ?, '{}', 'final', ?, ?, ?)`)
      .run(ids.periodId, ids.templateOk, CREATE_NOW, ACTOR.id, CREATE_NOW, ACTOR.id)).toThrow(/CHECK|constraint/)
  })
})
