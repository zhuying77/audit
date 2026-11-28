// CR（符合性报告）生成与编辑的服务层测试（M4（里程碑 4，报告）工单 03）。覆盖票面验收里服务层各条：
// - 创建草稿（CR-01）：注册期限 active（在用）、模板限 conformance（符合性报告）且 published（已发布）、
//   语言默认 en（英文——D4）、截止日默认今天可改、名称；selection_parameters_json（取数参数快照）字段齐；
//   重复创建＝修订号递增、原草稿保留为已废弃历史不覆盖（列表派生标识）；
// - 采用行写入：entry_key（条目键）＝目标条款编号、target_item_id、assessment_id＋submission_id 成对
//   （被采用行四键齐）、缺口条款三空行（ck_report_assessment_pair）、source_snapshot_json（源快照——条款
//   正文从 audit_item 取、评估侧事实与跳转键）、related_issues_snapshot_json（关联未关闭问题）；
// - 库层约束：conformance（符合性报告）提交审批态被 ck_report_conformance_no_review 拒；
// - 模板适用版本提示：不一致时提示出现（创建返回与详情一致）、不限版本时无提示；
// - 编辑（CR-10）：乐观锁冲突被拒可读、保存后修订版本加一；评估源字段无编辑入口（多传的源字段键被
//   忽略、源快照不变）；已废弃草稿（被新修订替代）编辑被拒；
// - 章节预览（CR-09）：审计员名册只含有效授权者（过期与停用不含）、参考文件汇聚去重、候选下钻
//   （CR-03/07——轨迹含排除原因×明细，取自 selection_trace_json）；
// - 刷新取数（CR-11 核心用例）：改一条评估结论（新建更晚的有效评估）＋关闭一条关联问题后刷新——
//   变更清单正确（结论变化、关联问题状态变化）、正文与逐条补充说明按条目键原样保留、采用行换成新评估、
//   源指纹与问题状态取数时间更新、覆盖快照同步；二次刷新无差异（差异为空）；
// - 汇编与刷新记业务事件（对象类型 audit_report）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m4-cr.db 与存档目录 data/test-m4-cr-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对前后状态（真实数据守卫）。
// 数据准备复用 M2（里程碑 2，计划与执行）服务层测试与工单 02 引擎测试的建链写法（服务层直调、不起服务）：
// 发布真实 ORG（组织）分册→生成标准检查单→年度批次预挂→审批发布→任务/成员/负责人→下发→评估→
// 提交→复核通过；刷新用例里的「更晚有效评估」在用例内建链（任务二），保证创建与刷新之间确有源变化。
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
  appUser, assessment, auditItem, auditReport, auditorAuthorization, businessEvent, checklist,
  checklistExecution, issue, organization, planChecklist, reportAssessment, standardVersion,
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
import {
  archiveRegistrationPeriod, createRegistrationPeriod,
} from '../server/utils/registration-period-service'
import { createReportTemplate, publishReportTemplate } from '../server/utils/report-template-service'
import {
  applyCrRefresh, createCrDraft, CrReportNotFound, CrReportRejected, getCrEntryCandidates,
  getCrPreview, getCrReportDetail, listCrReports, refreshCrDiffPreview, updateCrBody,
} from '../server/utils/cr-report-service'
import { CR_EXCLUSION_REASONS } from '../server/utils/cr-selection-engine'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m4-cr.db'
const UPLOADS = 'data/test-m4-cr-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'

// 测试隔离辅助（白名单前缀 data/test-m4-cr）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-cr')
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

// ---------- 公共小助手（写法照 M2〔里程碑 2，计划与执行〕服务层测试与工单 02 引擎测试） ----------

const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row.id
}
const SHI = { id: userIdByAccount('shiguoxiang'), account: 'shiguoxiang', displayName: '史国向' } // 审计员（持 ORG（组织）授权）
const ZHANG = { id: userIdByAccount('zhangzhiming'), account: 'zhangzhiming', displayName: '张志明' } // 审计员（持 ORG（组织）授权）
const NOW = '2027-03-01T08:00:00.000Z' // 建链动作的通用时刻
const CREATE_NOW = '2027-07-01T08:00:00.000Z' // 汇编时刻（默认截止日＝该时刻的中国时区日 2027-07-01）
const REFRESH_NOW = '2027-07-02T08:00:00.000Z' // 刷新时刻（问题状态取数时间的断言值）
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

/** 一张实例的标准项按计划填写（perKey 逐项覆盖结论/日期/参考文件/是否带完整草稿问题；skip 整项不动） */
function fillExecution(executionId: number, actor: { id: number; account: string; displayName: string }, plan: {
  defaultDate: string
  perKey?: Record<string, { conclusion?: string; date?: string; omitDate?: boolean; draft?: boolean; refs?: string[] }>
  skip?: string[]
}) {
  for (const key of activeStandardKeys(executionId)) {
    if (plan.skip?.includes(key)) continue
    const p = plan.perKey?.[key]
    const conclusion = p?.conclusion ?? 'documented_implemented'
    const payload: SaveAssessmentInput = {
      updatedRevision: itemRow(executionId, key).updatedRevision,
      checklistVersionId: reloadExecution(executionId).checklistVersionId,
      conclusion,
      ...(p?.omitDate ? {} : { assessedOn: p?.date ?? plan.defaultDate }),
      ...(p?.refs ? { referenceDocuments: p.refs } : {}),
    }
    if (conclusion === 'not_applicable') payload.notApplicableReason = '演示不适用：公司无对应业务场景。'
    if (p?.draft) payload.draftIssue = {
      fact: `演示不符合事实（${key}）。`, severity: 2, likelihood: 3,
      departmentId: unitNJ, responsiblePersonId: actor.id,
    }
    saveAssessment(db, actor, executionId, key, payload, NOW)
  }
}

// ---------- 数据准备：真实分册、两个已批准任务＋一个填充中任务、注册期与三类模板 ----------

const ids = {
  periodId: 0, periodHistId: 0, periodHintId: 0,
  templateOk: 0, templateMismatch: 0, templateDraft: 0, templateTask: 0,
  ed18Id: 0, ed19xId: 0,
  t1: 0, t3: 0, t2EntryId: 0, // 任务一（已批准）、任务三（填充中）；任务二（刷新用）的条目先建、用例内成链
  ex1_11: 0, ex1_15: 0, ex3_15: 0,
  issue151: 0, expiredUserId: 0, suspendedUserId: 0,
  report1: 0, report2: 0,
}

beforeAll(async () => {
  // 1) 发布真实 ORG（组织）分册 → 77 条款 → 22 张标准检查单
  const out = await importDocx('ism-org-en.docx', readFileSync(join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)
  const [ed18] = db.select().from(standardVersion).where(eq(standardVersion.code, 'Ed18R1')).limit(1).all()
  ids.ed18Id = ed18!.id

  // 2) 另一个草稿版本（模板适用版本不一致提示用——适用版本可指向任意已存在版本）
  const [ed19x] = db.insert(standardVersion).values({
    code: 'Ed19X', name: '第 19 版草稿（提示用）', status: 'draft',
  }).returning({ id: standardVersion.id }).all()
  ids.ed19xId = ed19x!.id

  // 3) 年度批次：三个条目（任务一/任务三先成链；任务二的条目留给刷新用例内成链）
  const [org11cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 1.1')).limit(1).all()
  const [org15cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 1.5')).limit(1).all()
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（CR 用例）' }, NOW).batchId
  const entryIds: number[] = []
  for (const seq of [1, 2, 3]) {
    const entry = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId, name: `2027 南京系统审计（CR 用例 ${seq}）`, auditedUnitId: unitNJ,
      auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
      proposedLeaderId: SHI.id,
    }, NOW)
    entryIds.push(entry.entryId)
    setPlanChecklists(db, ACTOR, entry.entryId, [{ checklistId: org11cl!.id }, { checklistId: org15cl!.id }], NOW)
  }
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)
  ids.t2EntryId = entryIds[2]!
  const rowsOf = (entryId: number) =>
    db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(planChecklist.id).all()
  const buildTask = (entryId: number, owner: { id: number }) => {
    const taskId = ensureTask(db, ACTOR, entryId, NOW).taskId
    setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
    const [row11, row15] = rowsOf(entryId)
    assignOwner(db, ACTOR, taskId, row11!.id, owner.id, NOW)
    assignOwner(db, ACTOR, taskId, row15!.id, owner.id, NOW)
    dispatch(db, ACTOR, taskId, [row11!.id, row15!.id], NOW)
    return { taskId, ex11: executionOfRow(row11!.id).id, ex15: executionOfRow(row15!.id).id }
  }

  // 4) 任务一（史国向，2027-03-10 已批准）：1.1 四项（1.1.2 不适用、1.1.1 带参考文件）；
  //    1.5 七项（1.5.1 不符合＋问题行、1.5.2 不适用、1.5.3 带与 1.1.1 重复的参考文件、其余符合缺省）
  const t1 = buildTask(entryIds[0]!, SHI)
  ids.t1 = t1.taskId
  ids.ex1_11 = t1.ex11
  ids.ex1_15 = t1.ex15
  expect(activeStandardKeys(ids.ex1_11)).toHaveLength(4)
  expect(activeStandardKeys(ids.ex1_15)).toHaveLength(7)
  fillExecution(ids.ex1_11, SHI, {
    defaultDate: '2027-03-10',
    perKey: {
      'S:ORG 1.1.2': { conclusion: 'not_applicable' },
      'S:ORG 1.1.1': { refs: ['ISM（IOSA 标准手册）Ed18 ORG 1.1'] },
    },
  })
  fillExecution(ids.ex1_15, SHI, {
    defaultDate: '2027-03-10',
    perKey: {
      'S:ORG 1.5.1': { conclusion: 'neither', draft: true },
      'S:ORG 1.5.2': { conclusion: 'not_applicable' },
      'S:ORG 1.5.3': { refs: ['ISM（IOSA 标准手册）Ed18 ORG 1.1', 'OM-A 卷 7 章'] },
    },
  })
  submit(db, SHI, ids.ex1_11, '2027-03-20T09:00:00.000Z')
  submit(db, SHI, ids.ex1_15, '2027-03-20T09:00:00.000Z')
  review(db, SHI, ids.ex1_11, { decision: 'approve' }, '2027-03-21T06:00:00.000Z')
  review(db, SHI, ids.ex1_15, { decision: 'approve' }, '2027-03-21T06:00:00.000Z')
  ids.issue151 = issueOf(itemRow(ids.ex1_15, 'S:ORG 1.5.1').id).id

  // 5) 任务三（史国向，填充中不提交——「未通过复核」的排除形态，供候选下钻断言）
  const t3 = buildTask(entryIds[1]!, SHI)
  ids.t3 = t3.taskId
  ids.ex3_15 = t3.ex15
  fillExecution(ids.ex3_15, SHI, { defaultDate: '2027-04-01' })

  // 6) 注册期与三类模板：不限版本（汇编用）、适用 Ed19X（提示用）、草稿（未发布拒绝用）、task（任务报告拒绝用）
  ids.periodId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2027-CR', name: '2027 CR 用例注册期',
    startsOn: '2027-01-01', endsOn: '2027-12-31',
    standardVersionId: ids.ed18Id,
    companyInfo: { companyName: '演示货运航空', certificate: 'AOC（航空运营人合格证）演示' },
  }, NOW).periodId
  ids.periodHistId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2028-CR', name: '2028 历史期（拒绝用）',
    startsOn: '2028-01-01', endsOn: '2028-12-31',
    standardVersionId: ids.ed18Id,
  }, NOW).periodId
  archiveRegistrationPeriod(db, ACTOR, ids.periodHistId, NOW)
  // 提示用草稿的独立注册期（不与主期叠加修订——避免把 report2 挤成已废弃草稿）
  ids.periodHintId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2029-CR', name: '2029 提示用注册期',
    startsOn: '2029-01-01', endsOn: '2029-12-31',
    standardVersionId: ids.ed18Id,
  }, NOW).periodId

  const ok = createReportTemplate(db, ACTOR, { reportType: 'conformance', name: 'CR 演示模板（不限版本）' }, NOW)
  publishReportTemplate(db, ACTOR, ok.templateId, NOW)
  ids.templateOk = ok.templateId
  const mismatch = createReportTemplate(db, ACTOR, {
    reportType: 'conformance', name: 'CR 演示模板（适用 Ed19X）', applicableStandardVersionId: ids.ed19xId,
  }, NOW)
  publishReportTemplate(db, ACTOR, mismatch.templateId, NOW)
  ids.templateMismatch = mismatch.templateId
  ids.templateDraft = createReportTemplate(db, ACTOR, { reportType: 'conformance', name: 'CR 草稿模板（未发布）' }, NOW).templateId
  const taskTpl = createReportTemplate(db, ACTOR, { reportType: 'task', name: '任务报告模板（拒绝用）' }, NOW)
  publishReportTemplate(db, ACTOR, taskTpl.templateId, NOW)
  ids.templateTask = taskTpl.templateId

  // 7) 名册排除用：一个过期授权用户与一个停用授权用户（直插——业务链外的构造行）
  const [expiredUser] = db.insert(appUser).values({
    organizationId: unitNJ, account: 'expiredaud', displayName: '过期授权审计员',
    auditorGrade: '二级审计员', status: 'active', createdAt: NOW, updatedAt: NOW,
  }).returning({ id: appUser.id }).all()
  ids.expiredUserId = expiredUser!.id
  db.insert(auditorAuthorization).values({
    userId: expiredUser!.id, disciplineCode: 'ORG', validFrom: '2026-01-01', validUntil: '2026-12-31',
    status: 'active', basis: '测试构造：已过期的有效态授权', grantedBy: adminId, grantedAt: NOW,
  }).run()
  const [suspendedUser] = db.insert(appUser).values({
    organizationId: unitNJ, account: 'suspendedaud', displayName: '停用授权审计员',
    auditorGrade: '一级审计员', status: 'active', createdAt: NOW, updatedAt: NOW,
  }).returning({ id: appUser.id }).all()
  ids.suspendedUserId = suspendedUser!.id
  db.insert(auditorAuthorization).values({
    userId: suspendedUser!.id, disciplineCode: 'ORG', validFrom: '2026-01-01', validUntil: '2027-12-31',
    status: 'suspended', basis: '测试构造：停用态授权', grantedBy: adminId, grantedAt: NOW,
  }).run()
}, 300_000)

// ---------- 断言小助手 ----------

const entryRowOf = (reportId: number, entryKey: string) => {
  const [row] = db.select().from(reportAssessment)
    .where(and(eq(reportAssessment.reportId, reportId), eq(reportAssessment.entryKey, entryKey))).limit(1).all()
  if (!row) throw new Error(`报告 ${reportId} 没有条目 ${entryKey}`)
  return row
}
const eventsOf = (reportId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'audit_report'), eq(businessEvent.objectId, reportId))).all()
const caughtReason = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ———————————————— 创建草稿（CR-01） ————————————————

describe('创建草稿（CR-01）：校验、参数快照与修订递增', () => {
  it('首次汇编：修订号 1、覆盖计数＝已知矩阵手算、参数快照与默认截止日（＝创建时刻的中国时区日）', () => {
    const created = createCrDraft(db, ACTOR, {
      periodId: ids.periodId, templateId: ids.templateOk,
      name: 'Conformance Report 2027（用例草稿一）',
    }, CREATE_NOW)
    ids.report1 = created.reportId
    expect(created.revisionNo).toBe(1)
    expect(created.templateHint).toBeNull() // 模板不限版本——无提示
    // 手算：1.1 四项（1.1.2 不适用）＋1.5 七项（1.5.2 不适用、1.5.1 不符合）＝已审 9、有效不适用 2、
    // 不符合 1、未覆盖 77−2−9＝66（任务三未复核不计）；覆盖率 9/75＝12%
    expect(created.totals).toMatchObject({
      totalTargets: 77, validNotApplicable: 2, auditedApplicable: 9, uncovered: 66, nonconforming: 1,
    })
    expect(created.totals.coverageLabel).toBe('12%')
    const detail = getCrReportDetail(db, ids.report1)
    // 截止日缺省＝创建时刻的中国时区日（可改——下一用例显式给值）
    expect(detail.params.cutoffOn).toBe('2027-07-01')
    expect(detail.params).toMatchObject({
      periodCode: 'RP-2027-CR', standardVersionCode: 'Ed18R1',
      startsOn: '2027-01-01', endsOn: '2027-12-31', language: 'en', // 语言缺省 en（英文）——D4
    })
    expect(detail.params.disciplines).toHaveLength(7) // 注册期缺省＝全部适用专业（货运七专业）
    expect(detail.report.isCurrentDraft).toBe(true)
    // 汇编记业务事件（对象类型 audit_report）
    expect(eventsOf(ids.report1).map((e) => e.action)).toContain('created')
  })

  it('重复创建＝修订号递增的新草稿、原草稿保留为已废弃历史不覆盖（行数与正文原样）', () => {
    // 先在第一份草稿上写一点人工内容（验证「不覆盖」）
    updateCrBody(db, ACTOR, ids.report1, {
      updatedRevision: getCrReportDetail(db, ids.report1).report.updatedRevision,
      declarationText: '第一份草稿的声明（不应被第二份覆盖）',
    }, CREATE_NOW)
    const rowsBefore = db.select().from(reportAssessment).where(eq(reportAssessment.reportId, ids.report1)).all().length

    const second = createCrDraft(db, ACTOR, {
      periodId: ids.periodId, templateId: ids.templateOk,
      assessmentCutoffOn: '2027-06-30', // 显式截止日（可改）
      name: 'Conformance Report 2027（用例草稿二）',
    }, CREATE_NOW)
    ids.report2 = second.reportId
    expect(second.revisionNo).toBe(2)
    expect(second.reportId).not.toBe(ids.report1)
    // 原草稿行原样保留（不覆盖——已废弃历史）
    expect(db.select().from(reportAssessment).where(eq(reportAssessment.reportId, ids.report1)).all()).toHaveLength(rowsBefore)
    expect(getCrReportDetail(db, ids.report1).body.declarationText).toBe('第一份草稿的声明（不应被第二份覆盖）')
    // 列表派生标识：第一份＝已废弃草稿、第二份＝当前草稿
    const listed = listCrReports(db)
    const row1 = listed.find((r) => r.id === ids.report1)!
    const row2 = listed.find((r) => r.id === ids.report2)!
    expect(row1.statusLabel).toBe('已废弃草稿（历史保留）')
    expect(row1.isCurrentDraft).toBe(false)
    expect(row2.isCurrentDraft).toBe(true)
    expect(row2.assessmentCutoffOn).toBe('2027-06-30')
    expect(row2.entryCount).toBe(77)
    expect(row2.adoptedCount).toBe(11) // 有被采用评估的行：1.1 四项＋1.5 七项（含 2 条有效不适用——有评估不算缺口）
    expect(row2.gapCount).toBe(66) // 77−11
  })

  it('入参被拒可读：历史期、未发布模板、任务模板、坏语言、坏截止日、坏名称；不存在 404 形态', () => {
    expect(() => createCrDraft(db, ACTOR, { periodId: ids.periodHistId, templateId: ids.templateOk, name: 'x' }, CREATE_NOW))
      .toThrow(/只能在用（active）注册期上汇编/)
    expect(() => createCrDraft(db, ACTOR, { periodId: ids.periodId, templateId: ids.templateDraft, name: 'x' }, CREATE_NOW))
      .toThrow(/汇编只能选已发布（published）模板/)
    expect(() => createCrDraft(db, ACTOR, { periodId: ids.periodId, templateId: ids.templateTask, name: 'x' }, CREATE_NOW))
      .toThrow(/只能选 conformance（符合性报告）模板/)
    expect(() => createCrDraft(db, ACTOR, { periodId: ids.periodId, templateId: ids.templateOk, language: 'fr', name: 'x' }, CREATE_NOW))
      .toThrow(/报告语言必须是 zh（中文）或 en（英文）/)
    expect(() => createCrDraft(db, ACTOR, { periodId: ids.periodId, templateId: ids.templateOk, assessmentCutoffOn: '2027-02-30', name: 'x' }, CREATE_NOW))
      .toThrow(/真实日历日/)
    expect(() => createCrDraft(db, ACTOR, { periodId: ids.periodId, templateId: ids.templateOk }, CREATE_NOW))
      .toThrow(/报告名称必填/)
    expect(() => createCrDraft(db, ACTOR, { periodId: 999999, templateId: ids.templateOk, name: 'x' }, CREATE_NOW))
      .toThrow(CrReportNotFound)
    expect(() => createCrDraft(db, ACTOR, { periodId: ids.periodId, templateId: 999999, name: 'x' }, CREATE_NOW))
      .toThrow(CrReportNotFound)
  })
})

// ———————————————— 采用行写入（四键齐／三空／快照内容） ————————————————

describe('采用行写入：entry_key＝条款编号、四键齐、缺口三空、源快照与关联问题', () => {
  it('被采用行四键齐（条目键、目标条款、评估＋提交成对）且源快照带条款正文与评估侧事实', () => {
    const row = entryRowOf(ids.report1, 'ORG 1.5.1')
    const target = db.select().from(auditItem)
      .where(and(eq(auditItem.code, 'ORG 1.5.1'), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()[0]!
    expect(row.entryKey).toBe('ORG 1.5.1') // 条目键＝目标条款编号
    expect(row.targetItemId).toBe(target.id)
    expect(row.assessmentId).not.toBeNull() // 评估＋提交成对（ck_report_assessment_pair）
    expect(row.submissionId).not.toBeNull()
    expect(row.mappingId).toBeNull() // 直连目标版本——无映射依据
    const source = JSON.parse(row.sourceSnapshotJson) as Record<string, unknown>
    expect(source.itemTextEn).toBe(target.textEn) // 条款正文从 audit_item 取
    expect(source.itemTextZh).toBeNull() // 标准库仅英文入库（中文显示「待翻译」——D4）
    expect(source.conclusion).toBe('neither')
    expect(source.conclusionLabel).toBe('均未落实')
    expect(source.assigneeName).toBe('史国向')
    expect(source.assessedOn).toBe('2027-03-10')
    expect(source.gap).toBe(false)
    expect(source.referenceDocuments).toEqual([])
    expect(String(source.taskCode)).toContain('AP-2027') // 跳转与数据库引用键（任务编号）
  })

  it('缺口条款三空行（无评估、无提交、无映射），源快照如实标缺口', () => {
    const row = entryRowOf(ids.report1, 'ORG 2.1.1') // 从未安排的检查单条款
    expect(row.assessmentId).toBeNull()
    expect(row.submissionId).toBeNull()
    expect(row.mappingId).toBeNull()
    const source = JSON.parse(row.sourceSnapshotJson) as Record<string, unknown>
    expect(source.gap).toBe(true)
    expect(source.conclusion).toBeNull()
    expect(source.itemTextEn).toBeTruthy()
  })

  it('关联未关闭问题进 related_issues_snapshot_json；条目键在同一报告内不重复（uq_report_target_item）', () => {
    const related = JSON.parse(entryRowOf(ids.report1, 'ORG 1.5.1').relatedIssuesSnapshotJson) as Array<Record<string, unknown>>
    expect(related).toHaveLength(1)
    expect(related[0]).toMatchObject({ issueId: ids.issue151, category: 'finding', discoveredOn: '2027-03-10' })
    const keys = db.select({ key: reportAssessment.entryKey }).from(reportAssessment)
      .where(eq(reportAssessment.reportId, ids.report1)).all().map((r) => r.key)
    expect(new Set(keys).size).toBe(keys.length) // 同条款不重复计数（唯一索引口径）
  })
})

// ———————————————— 库层约束 ————————————————

describe('库层约束兜底', () => {
  it('CR（符合性报告）提交审批态被 ck_report_conformance_no_review 拒（CR 不进审批）', () => {
    expect(() => sqlite.prepare("update audit_report set status = 'under_review' where id = ?").run(ids.report1))
      .toThrow(/CHECK|constraint/)
    expect(auditReport).toBeDefined() // 引用存在性（导入即用——避免未用导入的 lint 噪声）
  })
})

// ———————————————— 模板适用版本提示 ————————————————

describe('模板适用版本提示（不一致提示、不拦截）', () => {
  it('适用版本与注册期目标版本不一致：创建返回与详情都给出提示，汇编照常成功', () => {
    const created = createCrDraft(db, ACTOR, {
      periodId: ids.periodHintId, templateId: ids.templateMismatch, name: '提示用草稿（独立期）',
    }, CREATE_NOW)
    expect(created.templateHint).toContain('Ed19X')
    expect(created.templateHint).toContain('Ed18R1')
    expect(created.templateHint).toContain('不拦截汇编')
    expect(getCrReportDetail(db, created.reportId).templateHint).toContain('不一致')
  })
})

// ———————————————— 编辑（CR-10：乐观锁、源字段无编辑入口） ————————————————

describe('编辑（CR-10）：乐观锁与源字段无编辑入口', () => {
  it('保存正文与逐条补充说明：修订版本加一；冲突（旧版本号）被拒可读', () => {
    const before = getCrReportDetail(db, ids.report2)
    const saved = updateCrBody(db, ACTOR, ids.report2, {
      updatedRevision: before.report.updatedRevision,
      declarationText: '演示声明：本公司确认符合 IOSA（国际航协运行安全审计）标准。',
      overviewText: '运行概况正文（演示）。',
      fleet: ['B737-800／B-20DE', 'B737-800／B-20DF'],
      companySnapshot: { companyName: '演示货运航空', certificate: 'AOC（航空运营人合格证）演示', base: '南京' },
      supplementalNotes: { 'ORG 1.5.1': '补充说明一（刷新后应原样保留）' },
    }, CREATE_NOW)
    expect(saved.updatedRevision).toBe(before.report.updatedRevision + 1)
    const after = getCrReportDetail(db, ids.report2)
    expect(after.body.declarationText).toContain('演示声明')
    expect(after.body.fleet).toEqual(['B737-800／B-20DE', 'B737-800／B-20DF'])
    expect(after.companySnapshot).toMatchObject({ base: '南京' })
    expect(entryRowOf(ids.report2, 'ORG 1.5.1').supplementalNote).toBe('补充说明一（刷新后应原样保留）')
    // 乐观锁：拿旧版本号再保存被拒（冲突 400 可读——接口层形态）
    try {
      updateCrBody(db, ACTOR, ids.report2, { updatedRevision: before.report.updatedRevision, declarationText: 'x' }, CREATE_NOW)
      expect.unreachable('乐观锁冲突应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(CrReportRejected)
      expect(caughtReason(e)).toContain('已被他人更新')
    }
  })

  it('评估源字段无编辑入口：多传的源字段键被忽略，采用行源快照不变（修正回来源办理）', () => {
    const before = entryRowOf(ids.report2, 'ORG 1.5.1').sourceSnapshotJson
    const current = getCrReportDetail(db, ids.report2).report.updatedRevision
    const payload: Record<string, unknown> = {
      updatedRevision: current,
      // 恶意/误传的源字段——输入形状里没有这些键，一律忽略
      conclusion: 'conforming', assessedOn: '1999-01-01', assigneeName: '伪造审计员',
      referenceDocuments: ['伪造参考'], maturity: { tier: 'Leading' },
    }
    updateCrBody(db, ACTOR, ids.report2, payload as unknown as Parameters<typeof updateCrBody>[3], CREATE_NOW)
    expect(entryRowOf(ids.report2, 'ORG 1.5.1').sourceSnapshotJson).toBe(before)
  })

  it('已废弃草稿（被新修订替代）不可编辑与刷新——只读保留', () => {
    const current = getCrReportDetail(db, ids.report1).report.updatedRevision
    try {
      updateCrBody(db, ACTOR, ids.report1, { updatedRevision: current, declarationText: 'x' }, CREATE_NOW)
      expect.unreachable('已废弃草稿应被拒')
    } catch (e) {
      expect(caughtReason(e)).toContain('替代')
    }
    expect(() => applyCrRefresh(db, ACTOR, ids.report1, CREATE_NOW)).toThrow(/替代/)
  })
})

// ———————————————— 章节预览（CR-09）与候选下钻（CR-03/07） ————————————————

describe('章节预览（CR-09）：名册只含有效授权者、参考文件去重、候选下钻', () => {
  it('审计员名册只含有效授权者：过期与停用不含、在职授权者在（专业、等级、有效期齐）', () => {
    const preview = getCrPreview(db, ids.report2)
    const rosterIds = preview.roster.map((r) => r.userId)
    expect(rosterIds).toContain(SHI.id)
    expect(rosterIds).not.toContain(ids.expiredUserId) // 有效期已过（按问题状态取数时间当日判定）
    expect(rosterIds).not.toContain(ids.suspendedUserId) // 停用态
    const shi = preview.roster.find((r) => r.userId === SHI.id)!
    expect(shi.authorizations.length).toBeGreaterThan(0)
    expect(shi.authorizations[0]).toMatchObject({ disciplineCode: 'ORG', validFrom: '2026-01-01', validUntil: '2027-12-31' })
  })

  it('参考文件汇聚去重：跨条款重复的参考文件只出现一次；章节照模板快照顺序渲染', () => {
    const preview = getCrPreview(db, ids.report2)
    // 1.1.1 与 1.5.3 都引了同一条参考文件——去重后各出现一次
    expect(preview.references.filter((r) => r === 'ISM（IOSA 标准手册）Ed18 ORG 1.1')).toHaveLength(1)
    expect(preview.references).toContain('OM-A 卷 7 章')
    expect(new Set(preview.references).size).toBe(preview.references.length)
    // 八章节照模板快照（默认顺序 1—8、全部显示）
    expect(preview.sections.map((s) => s.key)).toEqual([
      'cover', 'declaration', 'roster', 'overview', 'references', 'assessments', 'issues', 'coverage',
    ])
    expect(preview.assessments).toHaveLength(77)
    expect(preview.issues.map((i) => i.issueId)).toEqual([ids.issue151])
    expect(preview.cover.company).toMatchObject({ companyName: '演示货运航空' }) // 公司资料快照从注册期带入
    expect(preview.cover.finalizedAt).toBeNull() // 草稿态定稿信息占位（定稿在工单 04）
  })

  it('候选下钻（CR-03/07）：轨迹含被排除候选与排除原因×明细；条目不存在给 404 形态', () => {
    const trace = getCrEntryCandidates(db, ids.report2, 'ORG 1.5.1')
    expect(trace.candidates.length).toBeGreaterThanOrEqual(2) // 任务一（已批准）＋任务三（填充中）
    const t3row = itemRow(ids.ex3_15, 'S:ORG 1.5.1')
    const excluded = trace.candidates.find((c) => c.assessmentId === t3row.id)!
    expect(excluded.adopted).toBe(false)
    expect(excluded.exclusionEntries.map((e) => e.reason)).toContain(CR_EXCLUSION_REASONS.review)
    expect(trace.adopted).not.toBeNull()
    expect(trace.adopted!.conclusion).toBe('neither')
    expect(() => getCrEntryCandidates(db, ids.report2, 'ORG 9.9.9')).toThrow(CrReportNotFound)
  })
})

// ———————————————— 刷新取数（CR-11 核心用例） ————————————————

describe('刷新取数（CR-11）：变更清单正确、正文与补充说明原样保留', () => {
  it('改一条评估结论＋关闭一条关联问题后：差异预览正确（不写行）→ 确认应用 → 各项落库、人工编辑保留', () => {
    // ① 建任务二（张志明，1.5 更晚有效评估：2027-05-10，1.5.1 改判已文件化且已实施）——源变化之一
    const rowsOf = (entryId: number) =>
      db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(planChecklist.id).all()
    const taskId = ensureTask(db, ACTOR, ids.t2EntryId, NOW).taskId
    setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
    const [, row15] = rowsOf(ids.t2EntryId)
    assignOwner(db, ACTOR, taskId, row15!.id, ZHANG.id, NOW)
    dispatch(db, ACTOR, taskId, [row15!.id], NOW)
    const ex2 = executionOfRow(row15!.id).id
    fillExecution(ex2, ZHANG, {
      defaultDate: '2027-05-10',
      perKey: {
        'S:ORG 1.5.1': { conclusion: 'documented_implemented' }, // 结论变化：neither → 已文件化且已实施
        'S:ORG 1.5.2': { conclusion: 'not_applicable' }, // 保持不适用（避免无关差异）
        'S:ORG 1.5.5': { refs: ['OM-A 卷 7 章'] },
      },
    })
    submit(db, ZHANG, ex2, '2027-05-20T09:00:00.000Z')
    review(db, SHI, ex2, { decision: 'approve' }, '2027-05-21T06:00:00.000Z')

    // ② 关闭任务一 1.5.1 的问题（直改——业务链在 M3〔里程碑 3，整改闭环〕，本票用构造口径）——源变化之二
    db.update(issue).set({ status: 'closed', closedAt: '2027-06-01' }).where(eq(issue.id, ids.issue151)).run()

    // ③ 差异预览：先返回、不写行
    const beforeRow = entryRowOf(ids.report2, 'ORG 1.5.1')
    const beforeReport = getCrReportDetail(db, ids.report2)
    const bodyJsonBefore = sqlite.prepare('select body_json from audit_report where id = ?').get(ids.report2) as { body_json: string }
    const diff = refreshCrDiffPreview(db, ids.report2, REFRESH_NOW)
    expect(diff.conclusionChanges).toHaveLength(1)
    expect(diff.conclusionChanges[0]).toMatchObject({
      entryKey: 'ORG 1.5.1',
      from: 'neither', to: 'documented_implemented',
      fromAssessmentId: itemRow(ids.ex1_15, 'S:ORG 1.5.1').id,
      toAssessmentId: itemRow(ex2, 'S:ORG 1.5.1').id,
    })
    expect(diff.newGaps).toEqual([]) // 无新增缺口
    expect(diff.issueChanges).toHaveLength(1)
    expect(diff.issueChanges[0]).toMatchObject({ issueId: ids.issue151, kind: '不再展示' })
    expect(diff.rowChanges.before).toEqual({ total: 77, adopted: 11, gaps: 66 })
    expect(diff.rowChanges.after).toEqual({ total: 77, adopted: 11, gaps: 66 })
    expect(diff.issueStateCapturedAt).toMatchObject({ current: beforeReport.report.issueStateCapturedAt, after: REFRESH_NOW })
    expect(diff.sourceFingerprint.after).not.toBe(diff.sourceFingerprint.current)
    // 预览不写行
    expect(entryRowOf(ids.report2, 'ORG 1.5.1').assessmentId).toBe(beforeRow.assessmentId)

    // ④ 确认应用：采用行换成新评估、正文与补充说明按条目键原样保留、指纹与取数时间更新
    const applied = applyCrRefresh(db, ACTOR, ids.report2, REFRESH_NOW)
    expect(applied.updatedRevision).toBe(beforeReport.report.updatedRevision + 1)
    const afterRow = entryRowOf(ids.report2, 'ORG 1.5.1')
    expect(afterRow.assessmentId).toBe(itemRow(ex2, 'S:ORG 1.5.1').id) // 采用行换成新评估
    expect(afterRow.supplementalNote).toBe('补充说明一（刷新后应原样保留）') // CR-11：不提示不覆盖
    const bodyJsonAfter = sqlite.prepare('select body_json from audit_report where id = ?').get(ids.report2) as { body_json: string }
    expect(bodyJsonAfter.body_json).toBe(bodyJsonBefore.body_json) // 人工正文整列不动
    const after = getCrReportDetail(db, ids.report2)
    expect(after.report.issueStateCapturedAt).toBe(REFRESH_NOW)
    expect(after.report.sourceFingerprint).toBe(diff.sourceFingerprint.after)
    expect(JSON.parse(entryRowOf(ids.report2, 'ORG 1.5.1').relatedIssuesSnapshotJson)).toEqual([]) // 已关闭问题退出快照
    expect(after.coverage).toMatchObject({ overall: expect.objectContaining({ nonconforming: 0, auditedApplicable: 9 }) })
    expect(eventsOf(ids.report2).map((e) => e.action)).toContain('refreshed') // 刷新记业务事件
  })

  it('二次刷新无差异：差异清单为空形态（结论变化、新增缺口、问题变化、行数增减全空）', () => {
    const diff = refreshCrDiffPreview(db, ids.report2, REFRESH_NOW)
    expect(diff.conclusionChanges).toEqual([])
    expect(diff.newGaps).toEqual([])
    expect(diff.issueChanges).toEqual([])
    expect(diff.rowChanges.addedTargets).toEqual([])
    expect(diff.rowChanges.removedTargets).toEqual([])
    expect(diff.rowChanges.before).toEqual(diff.rowChanges.after)
  })

  it('刷新沿用创建时的取数参数（后续参数变化不改旧报告）——注册期被引用后本就只读，此处钉参数回显', () => {
    const diff = refreshCrDiffPreview(db, ids.report2, REFRESH_NOW)
    expect(diff.cutoffOn).toBe('2027-06-30') // report2 创建时的显式截止日
    expect(diff.standardVersionCode).toBe('Ed18R1')
    expect(diff.disciplines).toHaveLength(7)
  })
})

describe('已有 final（有效定稿）时的新修订（R09（第 9 轮）存疑①补据——放文件末尾：不搅动前面对第 2 修订草稿的用例）', () => {
  it('直插定稿行后再建草稿＝修订号在最大修订之上递增（定稿属工单 04，此处构造场景）', () => {
    // ck_report_final_complete 要求 final 行定稿人/时间齐写（直插构造「同注册期已有有效定稿」）
    db.insert(auditReport).values({
      reportType: 'conformance', registrationPeriodId: ids.periodId, taskId: null,
      revisionNo: 3, name: 'Conformance Report 2027（直插定稿 R3）', language: 'en',
      templateId: ids.templateOk, templateSnapshotJson: '{}',
      assessmentCutoffOn: '2027-06-30', issueStateCapturedAt: CREATE_NOW, selectionParametersJson: '{}',
      status: 'final', createdBy: ACTOR.id, createdAt: CREATE_NOW,
      finalizedBy: ACTOR.id, finalizedAt: CREATE_NOW,
    }).run()
    const fourth = createCrDraft(db, ACTOR, {
      periodId: ids.periodId, templateId: ids.templateOk,
      assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（定稿后新修订）',
    }, CREATE_NOW)
    expect(fourth.revisionNo).toBe(4)
  })
})
