// 数据分析看板的服务层测试（M4（里程碑 4，报告）工单 08）。覆盖票面验收里服务层各条（期望值全部
// 手工重算比对——测试内构造的已知问题矩阵）：
// - 趋势（6.3.1、D10）：跨月多问题按月手工重算（发现项/观察项分列、月度连续无空洞、按唯一问题标识
//   去重）；关闭一条后趋势不变（关闭不减少历史发现数）；撤销不入趋势、单独计数；筛选（时间、责任
//   单位、审计类型、问题类别、检查项来源）各自命中；
// - TOP10（前十）（6.3.2、确认记录第 17 项）：同条款三任务两问题与对照组排序（任务数降序、同数按
//   次数、再按条款编号）；内部/临时项无条款引用不入榜；标注文案恒带；
// - 关闭天数＋整改关闭率（6.3.3、确认记录第 18 项、D10）：天数手工重算（自然日、不扣延期）；未关闭
//   不入均值（另示积压）；关闭率手工重算＝当前已关闭/（已关闭＋当前未关闭）；关闭日期区间只作用于
//   均值样本；撤销不入分母；观察项切换；分母为零「—（无问题样本）」（空库）；
// - 覆盖率（6.3.4）：与工单 02 引擎 aggregateCoverage 直连结果一致（同源断言——不得另写第二套取数）；
//   整体计数按已知评估矩阵手工重算；未覆盖条款查询；空目标集「—（无适用条款）」；非完整标准库提示；
// - 明细与导出（ANALYSIS-04/05）：下钻明细行数＝筛选后总数；四面板导出表行数与列齐；exportAnalysisExcel
//   落 analysis.export 操作日志；
// - 空库空态（ANALYSIS-06）与筛选值校验（400 形态）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m4-analysis.db 与存档目录 data/test-m4-analysis-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），不触碰真实开发库
// data/audit.db 一族文件与真实存档 data/uploads；结束时比对前后状态（真实数据守卫）。数据准备复用
// M2（里程碑 2，计划与执行）/M3（里程碑 3，整改闭环）建链到问题关闭的写法（服务层直调、不起服务）：
// 发布真实 ORG（组织）分册→生成标准检查单→年度批次预挂→审批发布→三任务（三审计类型、两单位）→
// 下发→评估（含临时项）→提交入账→关闭链（确认→根因→措施→验证通过）与受控撤销。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { asc, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import * as schema from '../server/db/schema'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, auditItem, checklist, checklistExecution, issue, operationLog, organization,
  planChecklist, rootCause, standardVersion,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry,
} from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers } from '../server/utils/task-dispatch-service'
import { appendTemporaryItem, saveAssessment, type SaveAssessmentInput } from '../server/utils/execution-service'
import { review, submit } from '../server/utils/submission-service'
import {
  checkConfirmation, createConfirmation, signConfirmation, submitConfirmation,
} from '../server/utils/confirmation-service'
import { approveRootCause, saveAnalysis, submitRootCause } from '../server/utils/root-cause-service'
import { createAction, transitionAction, uploadActionEvidence } from '../server/utils/action-service'
import { conclude, submitMaterials } from '../server/utils/verification-service'
import { withdrawIssue } from '../server/utils/issue-ledger-service'
import { createRegistrationPeriod } from '../server/utils/registration-period-service'
import {
  AnalysisNotFound, AnalysisRejected, buildAnalysisExportSheet, closingStats, coverageView,
  listAnalysisPeriods, listClosingIssues, listCoverageDetail, listRepeatIssues, listTrendIssues,
  normalizeAnalysisIssueFilter, normalizeExportPanel, repeatTopStats, trendStats,
} from '../server/utils/analysis-service'
import { REPEAT_CANDIDATE_NOTICE } from '../server/utils/analysis-labels'
import { aggregateCoverage } from '../server/utils/cr-selection-engine'
import { exportAnalysisExcel } from '../server/utils/report-output-service'
import { createTestIsolation } from './helpers/test-isolation'
import { caughtReason, createReportTestChain } from './helpers/report-test-chain'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m4-analysis.db'
const UPLOADS = 'data/test-m4-analysis-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m4-analysis）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-analysis')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)
const realDbWalBefore = fileStamp(`${REAL_DB}-wal`)
const realDbShmBefore = fileStamp(`${REAL_DB}-shm`)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL；存档目录同查（UPLOAD_DIR 显式指向测试目录）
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

// 空库（只装种子、无业务数据）——空态断言用（内存库，不落盘）
const emptySqlite = new Database(':memory:')
emptySqlite.pragma('foreign_keys = ON')
migrate(drizzle(emptySqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
/** 空库句柄：必须复用同一个内存连接（useDb 每次调用各开一个新的 :memory: 库——迁移与查询会错开） */
const emptyDb = drizzle(emptySqlite, { schema })
seed(emptyDb, '2026-11-28T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  emptySqlite.close()
  // 测试期间真实存档目录与开发库一族三个文件不应被创建、删除或改写（真实数据守卫）
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
  expect(fileStamp(`${REAL_DB}-wal`)).toBe(realDbWalBefore)
  expect(fileStamp(`${REAL_DB}-shm`)).toBe(realDbShmBefore)
})

// 操作人（种子账号）：演示管理员持全部权限码（含 ledger.manage、report.export——关闭链与撤销、导出用）；
// 审计员史国向持 rectify.verify（验证办理——默认验证人＝原发现审计员）
const NOW = '2027-05-01T08:00:00.000Z' // 建链通用时刻（中国时区 2027-05-01）
const STATS_NOW = '2027-06-15T08:00:00.000Z' // 统计时刻（「今天」＝中国时区 2027-06-15）
const CLOSE_F1_AT = '2027-04-10T06:00:00.000Z' // F1 关闭时刻（关闭日 2027-04-10——发现日 2027-01-15 差 85 天）
const CLOSE_F2_AT = '2027-03-01T06:00:00.000Z' // F2 关闭时刻（关闭日 2027-03-01——发现日 2027-01-15 差 45 天）
const {
  adminId, ACTOR, SHI, itemRow, executionOfRow, issueOf,
} = createReportTestChain(db, { now: NOW, siteCode: 'NJFGS' })

const orgIdByCode = (code: string) => {
  const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
  if (!row) throw new Error(`组织 ${code} 不存在`)
  return row.id
}
const unitNJ = orgIdByCode('NJFGS')
const unitJW = orgIdByCode('JWGC')

// ---------- 数据准备：ORG（组织）1.1＋1.5 两张单、三任务（SA（系统审计）/FA（全面审计）/SP（专项审计）、南京/机务）、含临时项 ----------

const ids = {
  ed18Id: 0, periodId: 0, periodEmptyId: 0,
  tA: 0, tB: 0, tC: 0, // 三任务
  exA11: 0, exA15: 0, exB15: 0, exC15: 0, // 四张实例
  F1: 0, F2: 0, F3: 0, F4: 0, F5: 0, F6: 0, F7: 0, F8: 0, // 标准条款来源的发现项
  O1: 0, O2: 0, // 标准条款来源的观察项（RP〔建议措施〕条款）
  T1: 0, T2: 0, // 临时项问题（无条款引用——TOP10〔前十〕的对照组）
}

/** 实例的检查单版本标识（saveAssessment 要带——从实例行取） */
function versionOfExecution(executionId: number): number {
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 不存在`)
  return row.checklistVersionId
}

/** 填一张实例的标准项（结论/日期/草稿问题逐项；缺省符合且不带问题）＋可选临时项 */
function fill(executionId: number, actor: { id: number }, departmentId: number, plan: {
  defaultDate: string
  perKey?: Record<string, { conclusion?: string; draft?: { severity: number; likelihood: number } }>
  temporary?: { requirementText: string; severity: number; likelihood: number } | null
}) {
  const checklistVersionId = versionOfExecution(executionId)
  const standardRows = db.select().from(assessment).where(eq(assessment.executionId, executionId)).all()
    .filter((r) => r.isActive && r.sourceType === 'standard').sort((a, z) => a.sortOrder - z.sortOrder)
  for (const row of standardRows) {
    const p = plan.perKey?.[row.itemKey]
    const conclusion = p?.conclusion ?? 'documented_implemented'
    const payload: SaveAssessmentInput = {
      updatedRevision: itemRow(executionId, row.itemKey).updatedRevision,
      checklistVersionId,
      conclusion,
      assessedOn: plan.defaultDate,
    }
    if (conclusion === 'not_applicable') payload.notApplicableReason = '演示不适用：公司无对应业务场景。'
    if (p?.draft) payload.draftIssue = {
      fact: `看板用例（${row.itemKey}）：手册已更新但现场作业指导书未同步。`,
      severity: p.draft.severity, likelihood: p.draft.likelihood,
      departmentId, responsiblePersonId: actor.id,
    }
    saveAssessment(db, actor, executionId, row.itemKey, payload, NOW)
  }
  if (plan.temporary) {
    appendTemporaryItem(db, actor, executionId, {
      requirementText: plan.temporary.requirementText, appendReason: '看板用例：现场补充核对',
    }, NOW)
    const tRow = itemRow(executionId, 'T:1')
    saveAssessment(db, actor, executionId, 'T:1', {
      updatedRevision: tRow.updatedRevision,
      checklistVersionId,
      conclusion: 'nonconforming',
      assessedOn: plan.defaultDate,
      draftIssue: {
        fact: `看板用例（临时项）：${plan.temporary.requirementText}`,
        severity: plan.temporary.severity, likelihood: plan.temporary.likelihood,
        departmentId, responsiblePersonId: actor.id,
      },
    }, NOW)
  }
}

beforeAll(async () => {
  // 1) 发布真实 ORG（组织）分册 → 77 条款 → 22 张标准检查单
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)
  const [ed18] = db.select().from(standardVersion).where(eq(standardVersion.code, 'Ed18R1')).limit(1).all()
  ids.ed18Id = ed18!.id

  const checklistIdOf = (code: string) => {
    const [row] = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()
    if (!row) throw new Error(`检查单 ${code} 不存在`)
    return row.id
  }

  // 2) 年度批次：三条目（SA（系统审计）南京 / FA（全面审计）机务 / SP（专项审计）南京）——审计类型与责任单位的筛选用对照
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（看板用例）' }, NOW).batchId
  const entrySpecs = [
    { name: '2027 南京系统审计（看板 A）', unit: unitNJ, type: 'SA' },
    { name: '2027 机务全面审计（看板 B）', unit: unitJW, type: 'FA' },
    { name: '2027 南京专项审计（看板 C）', unit: unitNJ, type: 'SP' },
  ] as const
  const entryIds: number[] = []
  for (const spec of entrySpecs) {
    const entry = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId, name: spec.name, auditedUnitId: spec.unit,
      auditType: spec.type, disciplineCodes: ['ORG'], plannedMonthFrom: '2027-01', plannedMonthUntil: '2027-03',
      proposedLeaderId: SHI.id,
    }, NOW)
    entryIds.push(entry.entryId)
  }
  const cl11 = checklistIdOf('ORG 1.1')
  const cl15 = checklistIdOf('ORG 1.5')
  // 任务 A 两张单（1.1＋1.5）；任务 B/C 各一张 1.5（同条款跨任务——TOP10（前十）用）
  setPlanChecklists(db, ACTOR, entryIds[0]!, [{ checklistId: cl11 }, { checklistId: cl15 }], NOW)
  setPlanChecklists(db, ACTOR, entryIds[1]!, [{ checklistId: cl15 }], NOW)
  setPlanChecklists(db, ACTOR, entryIds[2]!, [{ checklistId: cl15 }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  const buildTask = (entryId: number, planChecklistIds: number[]) => {
    const taskId = ensureTask(db, ACTOR, entryId, NOW).taskId
    setMembers(db, ACTOR, taskId, [SHI.id], NOW)
    for (const rowId of planChecklistIds) assignOwner(db, ACTOR, taskId, rowId, SHI.id, NOW)
    dispatch(db, ACTOR, taskId, planChecklistIds, NOW)
    return taskId
  }
  const planChecklistIdsOf = (entryId: number) =>
    db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(asc(planChecklist.id)).all().map((r) => r.id)

  // 3) 任务 A（SA、南京，2027-01-15 发现）：1.1 两项不符合（F1/F2）＋一项符合＋一项不适用；
  //    1.5 的 1.5.1 不符合（F3——跨任务重复条款）；1.5.6（RP（建议措施））不符合（O1 观察项）；临时项 T1（二级风险→发现项）
  ids.tA = buildTask(entryIds[0]!, planChecklistIdsOf(entryIds[0]!))
  const aRows = planChecklistIdsOf(entryIds[0]!)
  ids.exA11 = executionOfRow(aRows[0]!).id
  ids.exA15 = executionOfRow(aRows[1]!).id
  fill(ids.exA11, SHI, unitNJ, {
    defaultDate: '2027-01-15',
    perKey: {
      'S:ORG 1.1.1': { conclusion: 'neither', draft: { severity: 2, likelihood: 3 } },
      'S:ORG 1.1.2': { conclusion: 'documented_only', draft: { severity: 2, likelihood: 3 } },
      'S:ORG 1.1.4': { conclusion: 'not_applicable' },
    },
  })
  fill(ids.exA15, SHI, unitNJ, {
    defaultDate: '2027-01-15',
    perKey: {
      'S:ORG 1.5.1': { conclusion: 'neither', draft: { severity: 2, likelihood: 3 } },
      'S:ORG 1.5.6': { conclusion: 'neither', draft: { severity: 1, likelihood: 2 } }, // RP（建议措施）条款 → 观察项
    },
    temporary: { requirementText: '机坪作业交接记录抽查（临时）。', severity: 2, likelihood: 3 }, // 乘积 6 → 二级 → 发现项
  })

  // 4) 任务 B（FA（全面审计）、机务，2027-02-20 发现）：1.5.1 不符合（F4）、1.5.2 不符合（F5）、1.5.7（RP（建议措施））不符合
  //    （O2 观察项）；临时项 T2（一级风险→观察项）
  ids.tB = buildTask(entryIds[1]!, planChecklistIdsOf(entryIds[1]!))
  ids.exB15 = executionOfRow(planChecklistIdsOf(entryIds[1]!)[0]!).id
  fill(ids.exB15, SHI, unitJW, {
    defaultDate: '2027-02-20',
    perKey: {
      'S:ORG 1.5.1': { conclusion: 'neither', draft: { severity: 2, likelihood: 3 } },
      'S:ORG 1.5.2': { conclusion: 'documented_only', draft: { severity: 2, likelihood: 3 } },
      'S:ORG 1.5.7': { conclusion: 'neither', draft: { severity: 1, likelihood: 2 } },
    },
    temporary: { requirementText: '机坪作业交接记录抽查（临时）。', severity: 1, likelihood: 2 }, // 乘积 2 → 一级 → 观察项
  })

  // 5) 任务 C（SP、南京，2027-03-05 发现）：1.5.1 不符合（F6——同条款第三任务）、1.5.2 不符合
  //    （F8——同条款第二任务）、1.5.3 不符合（F7——后撤销的对照组）
  ids.tC = buildTask(entryIds[2]!, planChecklistIdsOf(entryIds[2]!))
  ids.exC15 = executionOfRow(planChecklistIdsOf(entryIds[2]!)[0]!).id
  fill(ids.exC15, SHI, unitNJ, {
    defaultDate: '2027-03-05',
    perKey: {
      'S:ORG 1.5.1': { conclusion: 'neither', draft: { severity: 2, likelihood: 3 } },
      'S:ORG 1.5.2': { conclusion: 'documented_only', draft: { severity: 2, likelihood: 3 } },
      'S:ORG 1.5.3': { conclusion: 'documented_only', draft: { severity: 2, likelihood: 3 } },
    },
  })

  // 6) 三任务提交入账（问题正式入账——趋势/TOP10（前十）/关闭的样本来源）
  for (const executionId of [ids.exA11, ids.exA15, ids.exB15, ids.exC15]) submit(db, SHI, executionId, NOW)
  for (const executionId of [ids.exA11, ids.exA15, ids.exB15, ids.exC15]) review(db, SHI, executionId, { decision: 'approve' }, NOW)
  ids.F1 = issueOf(itemRow(ids.exA11, 'S:ORG 1.1.1').id).id
  ids.F2 = issueOf(itemRow(ids.exA11, 'S:ORG 1.1.2').id).id
  ids.F3 = issueOf(itemRow(ids.exA15, 'S:ORG 1.5.1').id).id
  ids.O1 = issueOf(itemRow(ids.exA15, 'S:ORG 1.5.6').id).id
  ids.T1 = issueOf(itemRow(ids.exA15, 'T:1').id).id
  ids.F4 = issueOf(itemRow(ids.exB15, 'S:ORG 1.5.1').id).id
  ids.F5 = issueOf(itemRow(ids.exB15, 'S:ORG 1.5.2').id).id
  ids.O2 = issueOf(itemRow(ids.exB15, 'S:ORG 1.5.7').id).id
  ids.T2 = issueOf(itemRow(ids.exB15, 'T:1').id).id
  ids.F6 = issueOf(itemRow(ids.exC15, 'S:ORG 1.5.1').id).id
  ids.F8 = issueOf(itemRow(ids.exC15, 'S:ORG 1.5.2').id).id
  ids.F7 = issueOf(itemRow(ids.exC15, 'S:ORG 1.5.3').id).id

  // 7) 注册期两个：真实 ORG（组织）版本（覆盖用例）＋空目标集版本（空分母「—」用）
  ids.periodId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2026-ANA', name: '2026—2027 看板用例注册期',
    startsOn: '2026-01-01', endsOn: '2027-12-31', standardVersionId: ids.ed18Id,
  }, NOW).periodId
  const [emptyVersion] = db.insert(standardVersion).values({
    code: 'Ed29Z', name: '第 29 版（空目标集——空分母用例）', status: 'published', // 注册期只能对准已发布版本——空目标集不违此约束
  }).returning({ id: standardVersion.id }).all()
  ids.periodEmptyId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2029-EMPTY', name: '空目标集注册期',
    startsOn: '2029-01-01', endsOn: '2029-12-31', standardVersionId: emptyVersion!.id,
  }, NOW).periodId
}, 600_000)

// ---------- M3（里程碑 3，整改闭环）关闭链助手（与 verification-service.test.ts 同款写法） ----------

/** 把一条问题走完「编制→提交核对→核对通过→签认生效」（问题转根因分析、期限同事务落值） */
function effectiveConfirmation(issueId: number, now: string) {
  createConfirmation(db, ACTOR, issueId, now)
  submitConfirmation(db, ACTOR, issueId, now)
  checkConfirmation(db, ACTOR, issueId, { decision: 'pass' }, now)
  signConfirmation(db, ACTOR, issueId, {}, now)
}

/** 把一条问题走完「保存根因分析→提交审批→通过」（到 approved——措施制定的前提；一条根因） */
function approveRootCauseOf(issueId: number, now: string) {
  saveAnalysis(db, ACTOR, issueId, {
    method: 'five_why',
    process: '逐层追问：为什么手册更新未同步→发布流程无现场核对环节→流程设计缺陷。',
    analyst: '史国向',
    evidenceNote: '发布记录与现场作业指导书版本比对。',
    causes: [{ description: '手册发布流程缺少现场核对环节', basis: '发布清单' }],
  }, now)
  submitRootCause(db, ACTOR, issueId, now)
  approveRootCause(db, ACTOR, issueId, {}, now)
}

/** 把一条问题从批准的根因走到「措施已齐」：挂一条纠正措施、完成并传证据 */
function makeReady(issueId: number, now: string) {
  const causes = db.select().from(rootCause).where(eq(rootCause.issueId, issueId)).orderBy(asc(rootCause.sortOrder)).all()
  for (const [index, cause] of causes.entries()) {
    const view = createAction(db, ACTOR, issueId, {
      rootCauseId: cause.id, actionType: 'corrective', description: `纠正措施 ${index + 1}：按根因落实整改。`,
    }, now)
    const row = view.groups.find((g) => g.rootCauseId === cause.id)!.actions[0]!
    transitionAction(db, ACTOR, row.id, { to: 'in_progress' }, now)
    transitionAction(db, ACTOR, row.id, { to: 'completed', executionNote: `执行说明 ${index + 1}：整改落实完毕。` }, now)
    uploadActionEvidence(db, ACTOR, row.id, {
      originalName: `执行证据-${row.id}.txt`, mediaType: 'text/plain',
      data: Buffer.from(`措施 ${row.id} 的执行证据。`, 'utf8'),
    }, now)
  }
}

/** 关闭一条问题（走完验证并通过——closed_at＝关闭时刻） */
function closeIssue(issueId: number, passAt: string) {
  effectiveConfirmation(issueId, NOW)
  approveRootCauseOf(issueId, NOW)
  makeReady(issueId, NOW)
  const view = submitMaterials(db, ACTOR, issueId, NOW)
  conclude(db, SHI, view.verification!.id, 1, { method: 'document', conclusion: 'pass' }, passAt)
}

// ———————————————— 趋势（6.3.1、D10） ————————————————

describe('工单 08：不符合项趋势（按月手工重算、关闭不减少、撤销不入）', () => {
  it('跨月多问题按月手工重算：三月三档、发现项/观察项分列、月度连续无空洞、合计与唯一标识去重', () => {
    const result = trendStats(db, normalizeAnalysisIssueFilter({}), STATS_NOW)
    // 手算：2027-01（任务 A）发现项 F1/F2/F3/T1=4、观察项 O1=1；2027-02（任务 B）发现项 F4/F5=2、
    // 观察项 O2/T2=2；2027-03（任务 C）发现项 F6/F7/F8=3、观察项 0
    expect(result.months).toEqual([
      { month: '2027-01', finding: 4, observation: 1, total: 5 },
      { month: '2027-02', finding: 2, observation: 2, total: 4 },
      { month: '2027-03', finding: 3, observation: 0, total: 3 },
    ])
    expect(result.totals).toEqual({ finding: 9, observation: 3, total: 12, withdrawnCount: 0 })
    expect(result.empty).toBe(false)
    // 按唯一问题标识去重：明细行数＝问题行数（一问题一行，无重复计数）
    const detail = listTrendIssues(db, normalizeAnalysisIssueFilter({ month: '2027-01' }))
    expect(detail.total).toBe(5)
    expect(new Set(detail.items.map((r) => r.issueId)).size).toBe(5)
  })

  it('筛选各自命中：时间区间、责任单位、审计类型、问题类别、检查项来源（ANALYSIS-02）', () => {
    // 时间：只要 2027-02（含两端闭区间）
    const byTime = trendStats(db, normalizeAnalysisIssueFilter({ discoveredFrom: '2027-02-01', discoveredTo: '2027-02-28' }), STATS_NOW)
    expect(byTime.months.map((m) => m.month)).toEqual(['2027-02'])
    expect(byTime.totals.total).toBe(4)
    // 责任单位：机务工程部＝任务 B 的 4 条
    const byUnit = trendStats(db, normalizeAnalysisIssueFilter({ departmentId: unitJW }), STATS_NOW)
    expect(byUnit.totals).toMatchObject({ finding: 2, observation: 2, total: 4 })
    // 审计类型：SA（系统审计）＝任务 A 的 5 条
    const byType = trendStats(db, normalizeAnalysisIssueFilter({ auditType: 'SA' }), STATS_NOW)
    expect(byType.totals.total).toBe(5)
    // 类别：观察项＝O1/O2/T2
    const byCategory = trendStats(db, normalizeAnalysisIssueFilter({ category: 'observation' }), STATS_NOW)
    expect(byCategory.totals).toEqual({ finding: 0, observation: 3, total: 3, withdrawnCount: 0 })
    // 来源：临时项＝T1/T2（一发现项一观察项）
    const bySource = trendStats(db, normalizeAnalysisIssueFilter({ sourceType: 'temporary' }), STATS_NOW)
    expect(bySource.totals).toEqual({ finding: 1, observation: 1, total: 2, withdrawnCount: 0 })
  })

  it('关闭一条后趋势不变（关闭不减少历史发现数——6.3.1）；关闭日与天数落值正确', () => {
    const before = trendStats(db, normalizeAnalysisIssueFilter({}), STATS_NOW)
    closeIssue(ids.F1, CLOSE_F1_AT) // 发现 2027-01-15 → 关闭 2027-04-10＝85 自然日（不扣延期）
    const after = trendStats(db, normalizeAnalysisIssueFilter({}), STATS_NOW)
    expect(after.months).toEqual(before.months)
    expect(after.totals).toEqual(before.totals)
    closeIssue(ids.F2, CLOSE_F2_AT) // 发现 2027-01-15 → 关闭 2027-03-01＝45 自然日
    const after2 = trendStats(db, normalizeAnalysisIssueFilter({}), STATS_NOW)
    expect(after2.totals.total).toBe(12) // 两条已关闭仍在趋势里
  })

  it('撤销不入趋势、单独计数（D10）；撤销不入关闭率分母（见关闭组）', () => {
    withdrawIssue(db, ACTOR, ids.F7, '重复登记，现场已当场整改闭环（看板用例撤销）', NOW)
    const result = trendStats(db, normalizeAnalysisIssueFilter({}), STATS_NOW)
    expect(result.months.find((m) => m.month === '2027-03')).toEqual({ month: '2027-03', finding: 2, observation: 0, total: 2 })
    expect(result.totals).toEqual({ finding: 8, observation: 3, total: 11, withdrawnCount: 1 })
  })

  it('筛选值校验（400 形态）：坏日期、区间倒置、坏月份、坏审计类型/类别/来源', () => {
    expect(() => normalizeAnalysisIssueFilter({ discoveredFrom: '2027-02-30' })).toThrow(AnalysisRejected)
    expect(caughtReason((() => { try { normalizeAnalysisIssueFilter({ discoveredFrom: '2027-03-01', discoveredTo: '2027-02-01' }) } catch (e) { return e } })())).toContain('倒置')
    expect(() => normalizeAnalysisIssueFilter({ month: '2027-13' })).toThrow(AnalysisRejected)
    expect(() => normalizeAnalysisIssueFilter({ month: '2027-3' })).toThrow(AnalysisRejected)
    expect(() => normalizeAnalysisIssueFilter({ auditType: 'XX' })).toThrow(/审计类型不合法/)
    expect(() => normalizeAnalysisIssueFilter({ category: 'both' })).toThrow(/类别必须是/)
    expect(() => normalizeAnalysisIssueFilter({ sourceType: 'mixed' })).toThrow(/检查项来源/)
    expect(() => normalizeAnalysisIssueFilter({ departmentId: 'abc' })).toThrow(/正整数/)
  })
})

// ———————————————— 重复问题 TOP10（前十）（6.3.2、确认记录第 17 项） ————————————————

describe('工单 08：重复问题 TOP10（前十）', () => {
  it('同条款三任务与对照组排序：1.5.1（3 任务 3 次）居首、1.5.2（2 任务 2 次）次之——任务数降序为主序', () => {
    const result = repeatTopStats(db, normalizeAnalysisIssueFilter({}), STATS_NOW)
    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]).toMatchObject({ clauseNo: 'ORG 1.5.1', taskCount: 3, issueCount: 3 })
    expect(result.rows[1]).toMatchObject({ clauseNo: 'ORG 1.5.2', taskCount: 2, issueCount: 2 })
    expect(result.candidateTotal).toBe(2)
    expect(result.notice).toBe(REPEAT_CANDIDATE_NOTICE) // 标注恒带——「不据此推断事实或根因相同」
    // 时间筛选收窄后 1.5.1 只剩任务 B/C 两行（2027-02 起）——任务数随筛选现算
    const narrowed = repeatTopStats(db, normalizeAnalysisIssueFilter({ discoveredFrom: '2027-02-01' }), STATS_NOW)
    expect(narrowed.rows[0]).toMatchObject({ clauseNo: 'ORG 1.5.1', taskCount: 2, issueCount: 2 })
  })

  it('内部/临时项无条款引用天然不入榜（两个任务的临时项同文也不构成候选）', () => {
    const result = repeatTopStats(db, normalizeAnalysisIssueFilter({}), STATS_NOW)
    expect(result.rows.every((r) => r.clauseNo.startsWith('ORG'))).toBe(true)
    // 两条临时项问题确实在样本里（趋势可见），但榜单没有它们
    const temporary = listTrendIssues(db, normalizeAnalysisIssueFilter({ sourceType: 'temporary' }))
    expect(temporary.total).toBe(2)
    expect(result.rows.some((r) => r.clauseNo.includes('TMP'))).toBe(false)
  })

  it('下钻明细：指定条款返回跨任务问题行；不指定条款给 400、无行给 404', () => {
    const item151 = itemRow(ids.exA15, 'S:ORG 1.5.1').standardItemId!
    const detail = listRepeatIssues(db, normalizeAnalysisIssueFilter({ itemId: item151 }))
    expect(detail.total).toBe(3)
    expect(new Set(detail.items.map((r) => r.taskId)).size).toBe(3) // 三个不同任务
    expect(() => listRepeatIssues(db, normalizeAnalysisIssueFilter({}))).toThrow(AnalysisRejected)
    expect(() => listRepeatIssues(db, normalizeAnalysisIssueFilter({ itemId: 999999 }))).toThrow(AnalysisNotFound)
  })
})

// ———————————————— 平均关闭天数＋整改关闭率（6.3.3、确认记录第 18 项、D10） ————————————————

describe('工单 08：平均关闭天数＋整改关闭率', () => {
  it('天数手工重算：均值（85＋45）/2＝65、最短 45、最长 85；未关闭不入均值、另示积压', () => {
    // 确认 F3（不入关闭链——积压的「已逾期」对照：确认生效后期限落在统计今天之前）
    effectiveConfirmation(ids.F3, NOW)
    const result = closingStats(db, {}, STATS_NOW) // 今天＝2027-06-15
    expect(result.category).toBe('finding')
    expect(result.avg).toEqual({ count: 2, avgDays: 65, minDays: 45, maxDays: 85 })
    // 未关闭的发现项：F3/F4/F5/F6/F8/T1＝6（F7 已撤销不入）——不进均值、进积压
    expect(result.openNow.total).toBe(6)
    expect(result.rate).toEqual({ closed: 2, open: 6, rate: 0.25, label: '25%' }) // 手算：2/（2＋6）
    const backlogNJ = result.backlog.find((b) => b.departmentId === unitNJ)
    const backlogJW = result.backlog.find((b) => b.departmentId === unitJW)
    expect(backlogNJ).toMatchObject({ openCount: 4 }) // F3/F6/F8/T1（南京）
    expect(backlogJW).toMatchObject({ openCount: 2 }) // F4/F5（机务）
    // 逾期按事实重算：未关闭且期限早于今天的行数（F3 已确认、期限落在 2027-06-15 之前）
    const overdueExpected = listClosingFacts().filter((r) => r.dueOn !== null && r.dueOn < '2027-06-15').length
    expect(result.openNow.overdue).toBe(overdueExpected)
    expect(result.openNow.overdue).toBeGreaterThan(0)
  })

  it('关闭日期区间只作用于均值样本（当前状态的未关闭与关闭率不吃日期筛选）', () => {
    const narrow = closingStats(db, { closedFrom: '2027-03-01', closedTo: '2027-03-01' }, STATS_NOW)
    expect(narrow.avg).toEqual({ count: 1, avgDays: 45, minDays: 45, maxDays: 45 }) // 只剩 F2
    expect(narrow.openNow.total).toBe(6) // 未关闭照旧
    expect(narrow.rate).toEqual({ closed: 2, open: 6, rate: 0.25, label: '25%' }) // 关闭率不受区间影响
  })

  it('观察项切换：默认发现项、可另选观察项（未关闭观察项 3 条、无已关闭样本时均值为空）', () => {
    const obs = closingStats(db, { category: 'observation' }, STATS_NOW)
    expect(obs.categoryLabel).toBe('观察项')
    expect(obs.avg).toEqual({ count: 0, avgDays: null, minDays: null, maxDays: null })
    expect(obs.openNow.total).toBe(3) // O1/O2/T2
    expect(obs.rate).toEqual({ closed: 0, open: 3, rate: 0, label: '0%' }) // 分母非零的真 0%（有 3 条未关闭样本）
  })

  it('已关闭明细按关闭日正序、逐条天数；撤销问题不在明细', () => {
    const detail = listClosingIssues(db, {})
    expect(detail.items.map((r) => r.number)).toHaveLength(2)
    expect(detail.items.map((r) => r.days).sort((a, b) => a - b)).toEqual([45, 85])
    expect(detail.items.every((r) => r.closedOn !== null)).toBe(true)
  })
})

/** 未关闭发现项的事实行（积压逾期断言的独立重算源——直接查问题表） */
function listClosingFacts(): Array<{ dueOn: string | null }> {
  const openIds = [ids.F3, ids.F4, ids.F5, ids.F6, ids.F8, ids.T1]
  return db.select({ dueOn: issue.dueOn }).from(issue).where(inArray(issue.id, openIds)).all()
}

// ———————————————— 审计覆盖率（6.3.4——引擎同源断言） ————————————————

describe('工单 08：审计覆盖率（复用工单 02 引擎——不得另写第二套取数）', () => {
  it('覆盖数与引擎直连一致（同源断言）：整体、分组与逐条款明细逐字段相等', () => {
    const view = coverageView(db, { periodId: ids.periodId, cutoffOn: '2027-12-31' }, STATS_NOW)
    const direct = aggregateCoverage(db, { periodId: ids.periodId, cutoffOn: '2027-12-31', now: STATS_NOW })
    expect(view.overall).toEqual(direct.overall)
    expect(view.groups).toEqual(direct.groups)
    expect(view.items).toEqual(direct.items)
    expect(view.context).toEqual(direct.context)
  })

  it('整体计数按已知评估矩阵手工重算：总数 77、不适用 1、已审适用 10、未覆盖 66、不符合 5', () => {
    // 手算：已审条款＝1.1 四项（1.1.4 不适用）＋1.5 七项＝11 项有被采用有效评估；已审适用＝11−1＝10；
    // 适用＝77−1＝76；未覆盖＝76−10＝66；不符合＝1.1.1/1.1.2/1.5.1/1.5.2/1.5.3（各条款取最近一次
    // 有效评估：1.5.x 按任务 C 2027-03-05 的结论）＝5
    const view = coverageView(db, { periodId: ids.periodId, cutoffOn: '2027-12-31' }, STATS_NOW)
    expect(view.overall).toMatchObject({
      totalTargets: 77, validNotApplicable: 1, applicable: 76,
      auditedApplicable: 10, uncovered: 66, nonconforming: 5,
    })
    expect(view.overall.coverageRate).toBe(Math.round((10 / 76) * 10000) / 10000)
    expect(view.overall.coverageLabel).toBe('13.2%')
  })

  it('非完整标准库提示（ANALYSIS-06）：当前库仅 ORG（组织）分册——提示如实、缺六个专业', () => {
    const view = coverageView(db, { periodId: ids.periodId }, STATS_NOW)
    expect(view.libraryNotice).toContain('非完整标准库')
    expect(view.libraryNotice).toContain('ORG（组织与管理）') // 分册显示名与引擎 disciplineName 同源（DISCIPLINE_NAMES）
    expect(view.libraryNotice).toContain('77')
    expect(view.librarySummary).toEqual({ disciplinesPresent: ['ORG'], disciplinesMissing: ['FLT', 'DSP', 'MNT', 'GRH', 'CGO', 'SEC'], itemCount: 77 })
    expect(view.supplementHint).toContain('专项条目')
    expect(view.supplementHint).toContain('不自动生成任务')
  })

  it('未覆盖条款查询与最近有效评估追溯（下钻到评估行——带实例与任务定位键）', () => {
    const uncovered = listCoverageDetail(db, { periodId: ids.periodId, cutoffOn: '2027-12-31' }, STATS_NOW, { category: 'uncovered' })
    expect(uncovered.total).toBe(66)
    expect(uncovered.items.every((r) => r.category === 'uncovered' && r.executionId === null)).toBe(true)
    const all = listCoverageDetail(db, { periodId: ids.periodId, cutoffOn: '2027-12-31' }, STATS_NOW, { category: 'all' })
    expect(all.total).toBe(77)
    const audited = all.items.filter((r) => r.category === 'audited_applicable')
    expect(audited).toHaveLength(10)
    expect(audited.every((r) => r.executionId !== null && r.assessmentId !== null)).toBe(true) // 追溯到评估行
    const na = all.items.filter((r) => r.category === 'valid_not_applicable')
    expect(na).toHaveLength(1)
  })

  it('空目标集（空分母）：显示「—（无适用条款）」、不以 0% 或 100% 误导；提示非完整标准库', () => {
    const view = coverageView(db, { periodId: ids.periodEmptyId }, STATS_NOW)
    expect(view.overall).toMatchObject({ totalTargets: 0, applicable: 0, coverageRate: null })
    expect(view.overall.coverageLabel).toBe('—（无适用条款）')
    expect(view.libraryNotice).toContain('FLT（飞行）') // 空版本＝七个适用专业全缺
  })

  it('注册期选择器：两个注册期都在（含空目标集的用例期）；入参校验与不存在形态', () => {
    const periods = listAnalysisPeriods(db)
    expect(periods.map((p) => p.code)).toContain('RP-2026-ANA')
    expect(periods.every((p) => p.standardVersionCode.length > 0)).toBe(true)
    expect(() => coverageView(db, { periodId: 999999 }, STATS_NOW)).toThrow(AnalysisNotFound)
    expect(() => coverageView(db, { periodId: ids.periodId, disciplines: 'CAB' }, STATS_NOW)).toThrow(AnalysisRejected)
    expect(() => coverageView(db, { periodId: ids.periodId, cutoffOn: '2027-02-30' }, STATS_NOW)).toThrow(AnalysisRejected)
  })
})

// ———————————————— 明细导出（ANALYSIS-05——全部授权明细＋口径说明头） ————————————————

describe('工单 08：明细导出数据源与 Excel（表格软件格式）留痕', () => {
  it('四面板导出表：行数＝筛选后总数（不限分页）、列齐、口径头四行原料齐', async () => {
    const trend = buildAnalysisExportSheet(db, normalizeExportPanel('trend'), {}, {}, STATS_NOW)
    expect(trend.rows).toHaveLength(11) // 撤销后登记样本 11 条（关闭不影响）
    expect(trend.caliber.asOf).toBe('2027-06-15')
    expect(trend.columns.map((c) => c.header)).toContain('发现月份')
    const repeat = buildAnalysisExportSheet(db, normalizeExportPanel('repeat'), {}, {}, STATS_NOW)
    expect(repeat.rows).toHaveLength(2) // 全部候选（不止前 10——ANALYSIS-05）
    expect(repeat.caliber.method).toContain(REPEAT_CANDIDATE_NOTICE)
    const closing = buildAnalysisExportSheet(db, normalizeExportPanel('closing'), {}, {}, STATS_NOW)
    expect(closing.rows).toHaveLength(2)
    expect(closing.columns.map((c) => c.header)).toContain('关闭天数（自然日）')
    const coverage = buildAnalysisExportSheet(db, normalizeExportPanel('coverage'), {}, { periodId: ids.periodId, cutoffOn: '2027-12-31' }, STATS_NOW)
    expect(coverage.rows).toHaveLength(77)
    expect(coverage.caliber.condition).toContain('RP-2026-ANA')
    expect(() => normalizeExportPanel('nonsense')).toThrow(/导出面板/)
    // 工单 06 导出函数直连：行数一致＋analysis.export 操作日志落一行（演示管理员持 report.export）
    const file = await exportAnalysisExcel(db, ACTOR, trend, STATS_NOW)
    expect(file.rowCount).toBe(11)
    expect(file.fileName).toBe(`不符合项趋势明细-2027-06-15.xlsx`)
    const logs = db.select().from(operationLog).where(eq(operationLog.action, 'analysis.export')).all()
    expect(logs).toHaveLength(1)
    expect(logs[0]!.actorId).toBe(adminId)
  })
})

// ———————————————— 空库空态（ANALYSIS-06） ————————————————

describe('工单 08：空库空态与分母为零（不以零值或 100% 误导）', () => {
  it('空库：趋势/TOP10（前十）空态提示、关闭天数分母为零「—（无问题样本）」、注册期清单为空', () => {
    const trend = trendStats(emptyDb, normalizeAnalysisIssueFilter({}), STATS_NOW)
    expect(trend.months).toEqual([])
    expect(trend.empty).toBe(true)
    expect(trend.emptyReason).toContain('库里还没有任何正式入账')
    const repeat = repeatTopStats(emptyDb, normalizeAnalysisIssueFilter({}), STATS_NOW)
    expect(repeat.empty).toBe(true)
    expect(repeat.emptyReason).toContain('无条款引用')
    const closing = closingStats(emptyDb, {}, STATS_NOW)
    expect(closing.empty).toBe(true)
    expect(closing.avg.avgDays).toBeNull()
    expect(closing.rate).toEqual({ closed: 0, open: 0, rate: null, label: '—（无问题样本）' })
    expect(closing.backlog).toEqual([])
    expect(listAnalysisPeriods(emptyDb)).toEqual([])
  })

  it('部分数据（筛选无命中）的空态：提示指向筛选条件、不误报全库为空', () => {
    const result = trendStats(db, normalizeAnalysisIssueFilter({ discoveredFrom: '2028-01-01' }), STATS_NOW)
    expect(result.empty).toBe(true)
    expect(result.emptyReason).toContain('当前筛选条件下')
  })
})
