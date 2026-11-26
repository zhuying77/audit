// 根因分析与观察项处置的服务层测试（M3（里程碑 3，整改闭环）工单 04）。
// 覆盖票面验收里服务层能验的各条（从已生效确认单的问题起步——数据准备照工单 03 测试 deadline-extension-service.test.ts
// 的写法：发布真实分册→标准检查单→批次审批发布→任务/成员/负责人→下发→填写→提交入账，再走确认单签认生效）：
// - 分析填报（RCA-01）：分析内容落 root_analysis_json（方法/过程/分析人员/证据依据说明）、根因条目入
//   root_cause（一个问题多条、排序按清单顺序服务端落 sortOrder）、旧内容留 root_analysis_saved 事件快照；
//   入参校验逐项被拒（方法词表外/过程空/分析人员空/条目描述空/清单非数组/外来条目标识）；
// - 整体审批（RCA-02、D1）：提交（转 submitted、写提交人/时刻、rectify_workflow 流程快照记 pending 事件——
//   issue 无快照列「字段撑不住」第 9 条、待办 assignedTo＝流程权限＋责任单位同树第一人）；提交后至办结前
//   编辑被拒；退回（意见必填入 root_approval_comment、问题停在 root_analysis、给提交人留待办）；退回后可
//   补充重提（历次提交与意见留事件）；批准（approved＋批准人/时刻、issue.status 转 action_planning——
//   办理状态映射、待办置完成）；重复审批被拒；
// - 批准后锁定（domain-002 第 4 条）：批准后保存被拒三形态（新增/修改/删除条目各一拒），root_cause 行不变；
// - 观察项处置（OBS-01、OBS-02、D4）：非观察项被拒、根因未批准被拒、决定词表外与理由空白被拒；
//   voluntary_action（自愿整改）只记决定不关单（关闭归档四列不落）；upgrade（升级为发现项）category 翻
//   finding、original_category 保持 observation、编号不变、升级理由必填；已处置再处置被拒（不提供反改）；
// - 关闭归档（本票建、工单 06 复用）：no_action 同一事务写四列——closed_at/archived_at/retention_until/
//   archive_snapshot_json（ck_issue_archive_complete 语义）；保留期手工算年比对（2026-11-26 归档 →
//   2029-11-26）与闰年 2 月 29 日归档（2024-02-29＋3 个日历年无 2-29 → 2027-03-01）；全程快照完整性
//   （问题/确认单/根因/措施/验证/事件区块）；存档文件保留期取最晚只延不缩（空 → 本次保留期；已有更晚
//   2030-01-01 的不动）；closeAndArchive 直接调用（verification_pass 归因——工单 06 复用先例）与重复关闭被拒；
// - addCalendarYears 纯函数：闰年 2 月 29 日加 3 年取 3 月 1 日、加 4 年保持 2 月 29 日、平年同月同日、
//   非法输入拒绝。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m3-root.db 与存档目录 data/test-m3-root-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, businessEvent, checklist, checklistExecution, fileLink, issue, organization,
  planChecklist, problemConfirmation, rootCause, storedFile,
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
  uploadConfirmationAttachment,
} from '../server/utils/confirmation-service'
import {
  approveRootCause, getRootCauseView, returnRootCause, saveAnalysis, submitRootCause,
  RootCauseNotFound, RootCauseRejected,
} from '../server/utils/root-cause-service'
import { closeAndArchive, disposeObservation, ClosureRejected } from '../server/utils/closure-service'
import { addCalendarYears } from '#shared/utils/china-date'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m3-root.db'
const UPLOADS = 'data/test-m3-root-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m3-root）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-root')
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

// 操作人（种子账号）：演示管理员兼绑整改责任人（rectify.execute）与被审计单位授权签认人员
//（rectify.approve——D1 单位领导），挂公司根组织（问题责任单位南京分公司同树）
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
/** 闰年用例时刻：零时区 2024-02-28T17:00Z＝中国时区 2024-02-29（闰年 2 月 29 日——归档保留期取 3 月 1 日的形态） */
const LEAP_NOW = '2024-02-28T17:00:00.000Z'

const NJ = 'NJFGS' // 南京分公司（问题的责任单位——与演示管理员同属公司根组织树）

/** 闰年归档用例的两只附件：一只保留期为空（归档时延到本次保留期）、一只更晚（2030-01-01，不动） */
let EMPTY_FILE_ID = 0
let LATE_FILE_ID = 0

// ---------- 数据准备：两条计划条目——发现项条目（ORG（组织）1.1 全部 S（强制标准）项）与观察项条目（RP（建议措施）项） ----------

let findingIssues: (typeof issue.$inferSelect)[] = []
let observationIssues: (typeof issue.$inferSelect)[] = []

/** 来源快照的宽松解析（读 nature（来源性质）判 RP（建议措施）——观察项类别由此而来） */
function natureOfAssessment(row: typeof assessment.$inferSelect): string | null {
  try {
    const parsed = JSON.parse(row.sourceSnapshotJson ?? '{}') as { nature?: string | null }
    return parsed.nature ?? null
  } catch {
    return null
  }
}

/** 把一条问题走完「编制→提交核对→核对通过→签认生效」（问题转 root_analysis（根因分析）、期限同事务落值） */
function effectiveConfirmation(issueId: number, now: string) {
  createConfirmation(db, ACTOR, issueId, now)
  submitConfirmation(db, ACTOR, issueId, now)
  checkConfirmation(db, ACTOR, issueId, { decision: 'pass' }, now)
  signConfirmation(db, ACTOR, issueId, {}, now)
}

/** 把一条问题走完「保存根因分析→提交审批→通过」（到 approved——观察项处置的前提） */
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

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（根因与处置）' }, NOW).batchId
  // 条目一：ORG（组织）1.1（四个 S（强制标准）项——问题全为发现项）
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（根因——发现项）', auditedUnitId: nj.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1, [{ checklistId: checklistIdOf('ORG 1.1') }], NOW)
  // 条目二：ORG（组织）2.2／2.3／2.4（2＋1＋2 个 RP（建议措施）项——问题全为观察项；S（强制标准）项保持符合）
  const e2 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（根因——观察项）', auditedUnitId: nj.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e2, [
    { checklistId: checklistIdOf('ORG 2.2') }, { checklistId: checklistIdOf('ORG 2.3') }, { checklistId: checklistIdOf('ORG 2.4') },
  ], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  /** 单条计划条目走完整链：任务/成员/负责人→排期与分工→下发→填写（all＝全部定不符合、rp＝仅 RP（建议措施）项）→提交入账 */
  const runEntryChain = (entryId: number, mark: 'all' | 'rp'): string[] => {
    const taskId = ensureTask(db, ACTOR, entryId, NOW).taskId
    setMembers(db, ACTOR, taskId, [SHI.id], NOW)
    const rows = db.select({ id: planChecklist.id }).from(planChecklist)
      .where(eq(planChecklist.planEntryId, entryId)).orderBy(asc(planChecklist.id)).all()
    const dates: Record<string, string> = {}
    for (const row of rows) dates[String(row.id)] = '2027-03-10'
    updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates }, NOW)
    for (const row of rows) assignOwner(db, ACTOR, taskId, row.id, SHI.id, NOW)
    expect(dispatch(db, ACTOR, taskId, rows.map((r) => r.id), NOW).dispatchedCount).toBe(rows.length)
    const numbers: string[] = []
    for (const row of rows) {
      const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, row.id)).limit(1).all()
      if (!execution) throw new Error('没有实例')
      const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
      expect(items.length).toBeGreaterThanOrEqual(1)
      for (const item of items) {
        const isProblem = mark === 'all' ? true : natureOfAssessment(item) === 'RP'
        saveAssessment(db, SHI, execution.id, item.itemKey, {
          updatedRevision: item.updatedRevision,
          checklistVersionId: execution.checklistVersionId,
          conclusion: isProblem ? 'documented_only' : 'documented_implemented',
          assessedOn: '2027-03-10',
          ...(isProblem
            ? { draftIssue: { fact: `根因与处置测试（第 ${item.sortOrder} 项）：手册已更新但现场作业指导书未同步。`, severity: 2, likelihood: 3, departmentId: nj.id, responsiblePersonId: SHI.id } }
            : {}),
        }, NOW)
      }
      const submitted = submit(db, SHI, execution.id, NOW)
      numbers.push(...submitted.registeredIssues.map((r) => r.number))
    }
    return numbers
  }

  // 填写并提交：条目一四个检查项全部定为不符合（发现项）；条目二的 RP（建议措施）项定为不符合（观察项）、
  // S（强制标准）项符合——类别由来源性质在入账时定格（original_category 同步定格）
  const registeredNumbers = [...runEntryChain(e1, 'all'), ...runEntryChain(e2, 'rp')]
  const registered = db.select().from(issue).where(inArray(issue.number, registeredNumbers)).all()
  expect(registered.length).toBe(registeredNumbers.length)
  findingIssues = registered.filter((r) => r.category === 'finding').sort((a, b) => a.id - b.id)
  observationIssues = registered.filter((r) => r.category === 'observation').sort((a, b) => a.id - b.id)
  expect(findingIssues.length).toBe(4) // ORG（组织）1.1 四项全部入账为发现项
  expect(observationIssues.length).toBe(5) // RP（建议措施）五项入账为观察项（2.2 两个＋2.3 一个＋2.4 两个）

  // 观察项 0（闰年归档用例）的确认单带两只依据附件：一只保留期留空（归档时被延到本次保留期）、
  // 一只在归档前手工设成更晚的 2030-01-01（只延不缩——归档不动它）
  createConfirmation(db, ACTOR, observationIssues[0]!.id, NOW)
  const attachmentA = uploadConfirmationAttachment(db, ACTOR, observationIssues[0]!.id, {
    originalName: '闰年归档用例附件甲.txt', mediaType: 'text/plain', data: Buffer.from('附件甲：现场核对记录。', 'utf8'),
  }, NOW)
  const attachmentB = uploadConfirmationAttachment(db, ACTOR, observationIssues[0]!.id, {
    originalName: '闰年归档用例附件乙.txt', mediaType: 'text/plain', data: Buffer.from('附件乙：发布记录。', 'utf8'),
  }, NOW)
  submitConfirmation(db, ACTOR, observationIssues[0]!.id, NOW)
  checkConfirmation(db, ACTOR, observationIssues[0]!.id, { decision: 'pass' }, NOW)
  signConfirmation(db, ACTOR, observationIssues[0]!.id, {}, NOW)
  LATE_FILE_ID = attachmentB.fileId
  EMPTY_FILE_ID = attachmentA.fileId
}, 600_000)

const reloadIssue = (id: number) => {
  const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
  if (!row) throw new Error(`问题 ${id} 不存在`)
  return row
}
const rootCauseRowsOf = (issueId: number) =>
  db.select().from(rootCause).where(eq(rootCause.issueId, issueId)).orderBy(asc(rootCause.sortOrder), asc(rootCause.id)).all()
const rootEventsOf = (issueId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, issueId))).orderBy(asc(businessEvent.id)).all()
  .filter((e) => e.action.startsWith('root_') || e.action === 'observation_disposed' || e.action === 'closed_archived')

// ———————————————— 分析填报（RCA-01） ————————————————

describe('工单 04：分析填报（saveAnalysis——内容落列、条目落表、排序、旧内容留事件快照）', () => {
  it('待确认问题（确认单未生效）保存被拒：根因填报只在 root_analysis（根因分析）阶段办理', () => {
    expect(reloadIssue(findingIssues[0]!.id).status).toBe('awaiting_confirmation')
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, { method: 'five_why', process: 'x', analyst: 'y', causes: [] }, NOW))
      .toThrow(/只在根因分析阶段办理/)
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, { method: 'five_why', process: 'x', analyst: 'y', causes: [] }, NOW))
      .toThrow(RootCauseRejected)
  })

  it('保存成功：分析内容落 root_analysis_json（方法/过程/分析人员/证据依据说明＋保存事实）、条目按清单顺序落 sortOrder、记 root_analysis_saved 事件', () => {
    effectiveConfirmation(findingIssues[0]!.id, NOW)
    const before = reloadIssue(findingIssues[0]!.id)
    expect(before.status).toBe('root_analysis')
    const view = saveAnalysis(db, ACTOR, findingIssues[0]!.id, {
      method: 'fishbone',
      process: '按人、机、料、法、环分类列举候选原因后逐项核证。',
      analyst: '史国向、演示管理员',
      evidenceNote: '现场照片与发布记录。',
      causes: [
        { description: '现场核对环节缺失', basis: '发布清单' },
        { description: '版本管理责任不明', basis: '' },
        { description: '培训不及时', basis: '培训台账' },
      ],
    }, NOW)
    expect(view.rootApprovalStatus).toBe('draft')
    expect(view.analysis).toMatchObject({ method: 'fishbone', analyst: '史国向、演示管理员', savedAt: NOW })
    expect(view.analysis?.savedBy).toMatchObject({ id: admin.id, account: 'admin' })
    expect(view.causes.map((c) => [c.sortOrder, c.description])).toEqual([
      [1, '现场核对环节缺失'], [2, '版本管理责任不明'], [3, '培训不及时'],
    ])
    const row = reloadIssue(findingIssues[0]!.id)
    expect(row.updatedRevision).toBe(before.updatedRevision + 1)
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    expect(causes.length).toBe(3)
    expect(causes.map((c) => c.sortOrder)).toEqual([1, 2, 3])
    // 旧内容留业务事件快照（首次保存旧分析为 null）
    const saved = rootEventsOf(findingIssues[0]!.id).filter((e) => e.action === 'root_analysis_saved')
    expect(saved).toHaveLength(1)
    const snapshot0 = JSON.parse(saved[0]!.contentSnapshotJson!) as { previousAnalysis: unknown; causes: { sortOrder: number }[] }
    expect(snapshot0.previousAnalysis).toBeNull()
    expect(snapshot0.causes.map((c) => c.sortOrder)).toEqual([1, 2, 3])
  })

  it('再次保存按清单同步：带 id 更新、清单外删除、重排——旧分析留事件快照', () => {
    const causesBefore = rootCauseRowsOf(findingIssues[0]!.id)
    const view = saveAnalysis(db, ACTOR, findingIssues[0]!.id, {
      method: 'five_why',
      process: '补充后：为什么没有核对环节→发布流程无此检查点。',
      analyst: '史国向',
      evidenceNote: '',
      causes: [
        { id: causesBefore[2]!.id, description: '培训不及时（保留）', basis: '培训台账' },
        { id: causesBefore[0]!.id, description: '现场核对环节缺失（改写）', basis: '发布清单与访谈' },
      ],
    }, NOW)
    expect(view.causes.map((c) => [c.sortOrder, c.description])).toEqual([
      [1, '培训不及时（保留）'], [2, '现场核对环节缺失（改写）'],
    ])
    expect(rootCauseRowsOf(findingIssues[0]!.id)).toHaveLength(2) // 第三条（版本管理责任不明）被清单同步删除
    const saved = rootEventsOf(findingIssues[0]!.id).filter((e) => e.action === 'root_analysis_saved')
    expect(saved).toHaveLength(2)
    const snapshot1 = JSON.parse(saved[1]!.contentSnapshotJson!) as { previousAnalysis: { process: string } | null }
    expect(snapshot1.previousAnalysis?.process).toMatch(/按人、机、料、法、环/) // 旧内容留事件快照
  })

  it('入参校验逐项被拒（不落数据）：方法词表外／过程空／分析人员空／条目描述空／清单非数组／外来条目标识', () => {
    const before = reloadIssue(findingIssues[0]!.id)
    const causesBefore = rootCauseRowsOf(findingIssues[0]!.id)
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, { method: 'brainstorm', process: 'x', analyst: 'y', causes: [] }, NOW))
      .toThrow(/词表里的编码/)
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, { method: 'five_why', process: '  ', analyst: 'y', causes: [] }, NOW))
      .toThrow(/分析过程必填/)
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, { method: 'five_why', process: 'x', analyst: '', causes: [] }, NOW))
      .toThrow(/分析人员必填/)
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, { method: 'five_why', process: 'x', analyst: 'y', causes: [{ description: '  ' }] }, NOW))
      .toThrow(/描述必填/)
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, { method: 'five_why', process: 'x', analyst: 'y', causes: '三条' }, NOW))
      .toThrow(/必须是数组/)
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, { method: 'five_why', process: 'x', analyst: 'y', causes: [{ id: 999999, description: '外来' }] }, NOW))
      .toThrow(/不属于这个问题/)
    expect(reloadIssue(findingIssues[0]!.id)).toEqual(before) // 全部被拒——行不变
    expect(rootCauseRowsOf(findingIssues[0]!.id)).toEqual(causesBefore)
  })
})

// ———————————————— 整体审批（RCA-02、D1） ————————————————

describe('工单 04：整体审批——提交（流程快照记事件、待办落点）与提交后锁定', () => {
  it('空内容提交被拒：先保存分析内容并至少一条根因条目', () => {
    effectiveConfirmation(findingIssues[1]!.id, NOW)
    expect(() => submitRootCause(db, ACTOR, findingIssues[1]!.id, NOW)).toThrow(/先保存分析内容/)
    expect(() => submitRootCause(db, ACTOR, findingIssues[1]!.id, NOW)).toThrow(RootCauseRejected)
  })

  it('提交成功：转 submitted、写提交人/时刻、rectify_workflow 流程快照记 pending 事件（assignedTo＝同树第一人）', () => {
    saveAnalysis(db, ACTOR, findingIssues[1]!.id, {
      method: 'five_why', process: '为什么延迟→通知不到位→通知机制缺失。', analyst: '史国向',
      causes: [{ description: '整改通知机制缺失', basis: '访谈' }],
    }, NOW)
    const before = reloadIssue(findingIssues[1]!.id)
    const view = submitRootCause(db, ACTOR, findingIssues[1]!.id, NOW)
    expect(view.rootApprovalStatus).toBe('submitted')
    expect(view.submittedBy?.id).toBe(admin.id)
    expect(view.submittedAt).toBe(NOW)
    const row = reloadIssue(findingIssues[1]!.id)
    expect(row.rootApprovalStatus).toBe('submitted')
    expect(row.rootSubmittedBy).toBe(admin.id)
    expect(row.rootSubmittedAt).toBe(NOW)
    expect(row.updatedRevision).toBe(before.updatedRevision + 1)
    const events = rootEventsOf(findingIssues[1]!.id).filter((e) => e.action === 'root_submitted')
    expect(events).toHaveLength(1)
    expect(events[0]!.state).toBe('pending')
    expect(events[0]!.assignedTo).toBe(admin.id) // 持 rectify.approve 且与责任单位同树的第一人（演示管理员兼绑）
    expect(events[0]!.workflowSettingId).not.toBeNull()
    const workflow = JSON.parse(events[0]!.workflowSnapshotJson!) as { revisionNo: number; nodes: { code: string; permission: string }[] }
    expect(workflow.nodes).toHaveLength(1)
    expect(workflow.nodes[0]!.code).toBe('approve')
    expect(workflow.nodes[0]!.permission).toBe('rectify.approve') // 义务⑪：流程快照记业务事件（issue 无快照列）
  })

  it('提交后至审批办结前编辑被拒（RCA-02——内容与条目都动不了）', () => {
    expect(() => saveAnalysis(db, ACTOR, findingIssues[1]!.id, { method: 'free', process: '改', analyst: '改', causes: [] }, NOW))
      .toThrow(/提交后至审批办结前不可编辑/)
    const causes = rootCauseRowsOf(findingIssues[1]!.id)
    expect(causes).toHaveLength(1)
    expect(reloadIssue(findingIssues[1]!.id).rootApprovalStatus).toBe('submitted')
  })

  it('退回：意见必填、意见落 root_approval_comment、问题停在 root_analysis、给提交人留 pending 待办；退回态审批被拒', () => {
    expect(() => returnRootCause(db, ACTOR, findingIssues[1]!.id, {}, NOW)).toThrow(/退回必须填写审批意见/)
    const before = reloadIssue(findingIssues[1]!.id)
    const view = returnRootCause(db, ACTOR, findingIssues[1]!.id, { comment: '  追问深度不够，请补到第三层为什么。 ' }, NOW)
    expect(view.rootApprovalStatus).toBe('returned')
    expect(view.approvalComment).toBe('追问深度不够，请补到第三层为什么。')
    const row = reloadIssue(findingIssues[1]!.id)
    expect(row.status).toBe('root_analysis') // 退回不停阶
    expect(row.rootApprovalComment).toBe('追问深度不够，请补到第三层为什么。')
    expect(row.updatedRevision).toBe(before.updatedRevision + 1)
    const returned = rootEventsOf(findingIssues[1]!.id).filter((e) => e.action === 'root_returned')
    expect(returned).toHaveLength(1)
    expect(returned[0]!.state).toBe('pending')
    expect(returned[0]!.assignedTo).toBe(admin.id) // 提交人收待办
    expect(returned[0]!.comment).toBe('追问深度不够，请补到第三层为什么。')
    const submitted = rootEventsOf(findingIssues[1]!.id).filter((e) => e.action === 'root_submitted')
    expect(submitted[0]!.state).toBe('completed') // 提交待办随退回办结
    // 退回态没有待审批内容：通过与再退回都被拒
    expect(() => approveRootCause(db, ACTOR, findingIssues[1]!.id, {}, NOW)).toThrow(/已被退回/)
    expect(() => returnRootCause(db, ACTOR, findingIssues[1]!.id, { comment: '再退一次' }, NOW)).toThrow(/已被退回/)
  })

  it('退回后可补充重提：编辑窗重新打开、重提沿用同一流程、历次提交与意见留业务事件', () => {
    const view = saveAnalysis(db, ACTOR, findingIssues[1]!.id, {
      method: 'five_why', process: '补充：为什么通知机制缺失→整改闭环流程未定义提醒环节→流程设计遗漏。', analyst: '史国向',
      causes: [{ description: '整改通知机制缺失（补充后）', basis: '访谈＋流程文件' }],
    }, NOW)
    expect(view.rootApprovalStatus).toBe('returned') // 编辑窗重新打开（审批状态未变）
    expect(view.can.edit).toBe(true)
    const resubmitted = submitRootCause(db, ACTOR, findingIssues[1]!.id, NOW)
    expect(resubmitted.rootApprovalStatus).toBe('submitted')
    const events = rootEventsOf(findingIssues[1]!.id).filter((e) => e.action === 'root_submitted' || e.action === 'root_returned')
    expect(events.map((e) => e.action)).toEqual(['root_submitted', 'root_returned', 'root_submitted']) // 历次提交与退回全留
    expect(events[0]!.state).toBe('completed')
    expect(events[1]!.state).toBe('completed') // 退回待办随重提办结
    expect(events[2]!.state).toBe('pending')
    expect(events[2]!.assignedTo).toBe(admin.id)
  })

  it('批准：approved＋批准人/时刻、issue.status 转 action_planning（办理状态映射）、提交待办置完成、意见可空', () => {
    const before = reloadIssue(findingIssues[1]!.id)
    const view = approveRootCause(db, ACTOR, findingIssues[1]!.id, {}, NOW)
    expect(view.rootApprovalStatus).toBe('approved')
    expect(view.approvedBy?.id).toBe(admin.id)
    expect(view.approvedAt).toBe(NOW)
    const row = reloadIssue(findingIssues[1]!.id)
    expect(row.status).toBe('action_planning') // 批准后转措施计划（规格「办理状态映射」表）
    expect(row.rootApprovedBy).toBe(admin.id)
    expect(row.rootApprovedAt).toBe(NOW)
    expect(row.updatedRevision).toBe(before.updatedRevision + 1)
    const approved = rootEventsOf(findingIssues[1]!.id).filter((e) => e.action === 'root_approved')
    expect(approved).toHaveLength(1)
    expect(approved[0]!.state).toBe('completed')
    const submitted = rootEventsOf(findingIssues[1]!.id).filter((e) => e.action === 'root_submitted')
    expect(submitted[submitted.length - 1]!.state).toBe('completed') // 提交待办随批准办结
  })

  it('重复审批被拒：已批准的问题不能再通过或退回', () => {
    expect(() => approveRootCause(db, ACTOR, findingIssues[1]!.id, {}, NOW)).toThrow(/不能重复审批/)
    expect(() => returnRootCause(db, ACTOR, findingIssues[1]!.id, { comment: '再退' }, NOW)).toThrow(/不能重复审批/)
  })

  it('找不到与标识不合法：不存在的问题 404 形态、非正整数 400 形态', () => {
    expect(() => getRootCauseView(db, 999999)).toThrow(RootCauseNotFound)
    expect(() => submitRootCause(db, ACTOR, 999999, NOW)).toThrow(RootCauseNotFound)
    expect(() => saveAnalysis(db, ACTOR, 0, { method: 'five_why', process: 'x', analyst: 'y', causes: [] }, NOW)).toThrow(RootCauseRejected)
    expect(() => saveAnalysis(db, ACTOR, 0, { method: 'five_why', process: 'x', analyst: 'y', causes: [] }, NOW)).toThrow(/正整数/)
  })
})

// ———————————————— 批准后锁定（domain-002 第 4 条） ————————————————

describe('工单 04：批准后锁定——分析内容与条目不得增删改（增/改/删各一拒）', () => {
  it('批准 findingIssues[0] 的根因后：新增、修改、删除条目各被拒一次，root_cause 行与 root_analysis_json 逐字节不变', () => {
    submitRootCause(db, ACTOR, findingIssues[0]!.id, NOW) // 分析已在「分析填报」组保存并同步过——直接提交
    approveRootCause(db, ACTOR, findingIssues[0]!.id, { comment: '同意，按此开展措施制定。' }, NOW)
    expect(reloadIssue(findingIssues[0]!.id).status).toBe('action_planning')
    const rowBefore = reloadIssue(findingIssues[0]!.id)
    const causesBefore = rootCauseRowsOf(findingIssues[0]!.id)

    // 增：清单里多一条新条目
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, {
      method: 'five_why', process: '改', analyst: 'x',
      causes: [...causesBefore.map((c) => ({ id: c.id, description: c.description })), { description: '新增一条' }],
    }, NOW)).toThrow(/批准后锁定/)
    // 改：改写既有条目描述
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, {
      method: 'five_why', process: '改', analyst: 'x',
      causes: [{ id: causesBefore[0]!.id, description: '被改写的描述' }],
    }, NOW)).toThrow(/不得增删改/)
    // 删：清单里去掉一条
    expect(() => saveAnalysis(db, ACTOR, findingIssues[0]!.id, {
      method: 'five_why', process: '改', analyst: 'x', causes: [],
    }, NOW)).toThrow(/不得增删改/)

    expect(reloadIssue(findingIssues[0]!.id)).toEqual(rowBefore) // 分析内容逐字节不变
    expect(rootCauseRowsOf(findingIssues[0]!.id)).toEqual(causesBefore) // 条目行不变
    const view = getRootCauseView(db, findingIssues[0]!.id)
    expect(view.can.edit).toBe(false)
    expect(view.can.submit).toBe(false)
    expect(view.can.approve).toBe(false)
  })
})

// ———————————————— 观察项处置（OBS-01、OBS-02、D4） ————————————————

describe('工单 04：观察项处置——阶段与类别闸（非观察项、未批准、词表与理由）', () => {
  it('非观察项被拒：发现项问题不能办理处置（OBS-01）', () => {
    expect(() => disposeObservation(db, ACTOR, findingIssues[2]!.id, { decision: 'no_action', reason: '发现项也想关' }, NOW))
      .toThrow(/只有观察项可以办理处置/)
    expect(() => disposeObservation(db, ACTOR, findingIssues[2]!.id, { decision: 'no_action', reason: 'x' }, NOW))
      .toThrow(ClosureRejected)
    expect(reloadIssue(findingIssues[2]!.id).observationDisposition).toBeNull()
  })

  it('根因未批准被拒：观察项在 root_analysis（根因分析）阶段且审批还是 draft（草稿）时不能处置', () => {
    effectiveConfirmation(observationIssues[3]!.id, NOW)
    expect(reloadIssue(observationIssues[3]!.id).rootApprovalStatus).toBe('draft')
    expect(() => disposeObservation(db, ACTOR, observationIssues[3]!.id, { decision: 'no_action', reason: '还没批就想关' }, NOW))
      .toThrow(/根因审批还没批准/)
    expect(reloadIssue(observationIssues[3]!.id).observationDisposition).toBeNull()
  })

  it('决定词表外与理由空白各被拒（不落数据）——前提先把 observationIssues[0] 的根因走批（闰年归档用例共用）', () => {
    // 处置闸的核对顺序是「类别→根因批准→已处置」在前、决定词表与理由在后——先把根因走到批准再验词表与理由
    approveRootCauseOf(observationIssues[0]!.id, NOW)
    expect(reloadIssue(observationIssues[0]!.id).rootApprovalStatus).toBe('approved')
    const before = reloadIssue(observationIssues[0]!.id)
    expect(() => disposeObservation(db, ACTOR, observationIssues[0]!.id, { decision: 'close_it', reason: '词表外' }, NOW))
      .toThrow(/no_action（不整改关闭）/)
    expect(() => disposeObservation(db, ACTOR, observationIssues[0]!.id, { decision: 'no_action', reason: '   ' }, NOW))
      .toThrow(/不整改理由必填/)
    expect(() => disposeObservation(db, ACTOR, observationIssues[0]!.id, { decision: 'voluntary_action' }, NOW))
      .toThrow(/处置理由必填/)
    expect(() => disposeObservation(db, ACTOR, observationIssues[0]!.id, { decision: 'upgrade' }, NOW))
      .toThrow(/升级理由必填/)
    expect(reloadIssue(observationIssues[0]!.id)).toEqual(before)
  })
})

describe('工单 04：voluntary_action（自愿整改）——只记决定不关单', () => {
  it('决定落列（处置人/理由/时刻）、问题留在 action_planning、关闭归档四列不落、记 observation_disposed 事件', () => {
    effectiveConfirmation(observationIssues[1]!.id, NOW)
    approveRootCauseOf(observationIssues[1]!.id, NOW)
    const view = disposeObservation(db, ACTOR, observationIssues[1]!.id, { decision: 'voluntary_action', reason: '单位主动整改，按发现项同流程办理。' }, NOW)
    expect(view.decision).toBe('voluntary_action')
    expect(view.decisionLabel).toBe('自愿整改')
    expect(view.archive).toBeNull()
    expect(view.issueStatus).toBe('action_planning')
    const row = reloadIssue(observationIssues[1]!.id)
    expect(row.observationDisposition).toBe('voluntary_action')
    expect(row.dispositionReason).toBe('单位主动整改，按发现项同流程办理。')
    expect(row.dispositionBy).toBe(admin.id)
    expect(row.dispositionAt).toBe(NOW)
    expect(row.status).toBe('action_planning') // 不关单——与发现项同流程（措施办理在工单 05）
    expect([row.closedAt, row.archivedAt, row.retentionUntil, row.archiveSnapshotJson]).toEqual([null, null, null, null])
    const disposed = rootEventsOf(observationIssues[1]!.id).filter((e) => e.action === 'observation_disposed')
    expect(disposed).toHaveLength(1)
    const snapshot = JSON.parse(disposed[0]!.contentSnapshotJson!) as { decision: string; categoryAfter: string; archived: boolean }
    expect(snapshot.decision).toBe('voluntary_action')
    expect(snapshot.categoryAfter).toBe('observation')
    expect(snapshot.archived).toBe(false)
  })

  it('决定记录后不提供反改：同一观察项再次处置被拒（重开属 ARCH-04 后续受控流程）', () => {
    expect(() => disposeObservation(db, ACTOR, observationIssues[1]!.id, { decision: 'upgrade', reason: '想改主意' }, NOW))
      .toThrow(/已处置过/)
    expect(() => disposeObservation(db, ACTOR, observationIssues[1]!.id, { decision: 'no_action', reason: '再试' }, NOW))
      .toThrow(/不提供反改/)
    expect(reloadIssue(observationIssues[1]!.id).observationDisposition).toBe('voluntary_action')
  })
})

describe('工单 04：upgrade（升级为发现项）——类别翻转、original_category 保持观察项来源、编号不变', () => {
  it('升级后：category 翻 finding、original_category 保持 observation、编号与问题身份不变、升级理由落列', () => {
    effectiveConfirmation(observationIssues[2]!.id, NOW)
    approveRootCauseOf(observationIssues[2]!.id, NOW)
    const before = reloadIssue(observationIssues[2]!.id)
    const view = disposeObservation(db, ACTOR, observationIssues[2]!.id, { decision: 'upgrade', reason: '风险重估后达到发现项门槛，升级管理。' }, NOW)
    expect(view.decision).toBe('upgrade')
    expect(view.issueStatus).toBe('action_planning')
    const row = reloadIssue(observationIssues[2]!.id)
    expect(row.category).toBe('finding') // 类别翻转
    expect(row.originalCategory).toBe('observation') // 来源保持（入账时的定格不动——OBS-02）
    expect(row.number).toBe(before.number) // 编号不变
    expect(row.assessmentId).toBe(before.assessmentId) // 问题身份不变（同一来源评估）
    expect(row.dispositionReason).toBe('风险重估后达到发现项门槛，升级管理。')
    expect(row.status).toBe('action_planning') // 升级后走完整闭环（措施办理在工单 05）
    const disposed = rootEventsOf(observationIssues[2]!.id).filter((e) => e.action === 'observation_disposed')
    const snapshot = JSON.parse(disposed[0]!.contentSnapshotJson!) as { categoryBefore: string; categoryAfter: string; numberUnchanged: boolean }
    expect(snapshot).toMatchObject({ categoryBefore: 'observation', categoryAfter: 'finding', numberUnchanged: true })
    const viewAfter = getRootCauseView(db, observationIssues[2]!.id)
    expect(viewAfter.categoryUpgraded).toBe(true)
    expect(viewAfter.can.disposeObservation).toBe(false) // 已处置（且类别已翻）——入口关闭
  })
})

// ———————————————— 关闭归档（no_action 同一事务；本票建、工单 06 复用） ————————————————

describe('工单 04：no_action 闰年用例（observationIssues[0]，归档时刻＝中国时区 2024-02-29）', () => {
  it('处置并归档：retention_until＝2027-03-01（手工核算：2024-02-29＋3 个日历年无 2-29 → 取 3 月 1 日）、四列同事务齐写', () => {
    // 手工核算：2024-02-29＋3 年＝2027-02-29，平年不存在 → 取 2027-03-01（按日历年算，不固定当作一千零九十五天）
    const before = reloadIssue(observationIssues[0]!.id)
    expect(before.rootApprovalStatus).toBe('approved')
    db.update(storedFile).set({ retentionUntil: '2030-01-01' }).where(eq(storedFile.id, LATE_FILE_ID)).run() // 归档前手工设更晚保留期
    const view = disposeObservation(db, ACTOR, observationIssues[0]!.id, { decision: 'no_action', reason: '核对项已满足要求，无需整改。' }, LEAP_NOW)
    expect(view.decision).toBe('no_action')
    expect(view.archive).not.toBeNull()
    expect(view.issueStatus).toBe('closed')
    expect(view.archive!.archivedOn).toBe('2024-02-29')
    expect(view.archive!.retentionUntil).toBe('2027-03-01')
    const row = reloadIssue(observationIssues[0]!.id)
    expect(row.status).toBe('closed')
    expect(row.closedAt).toBe(LEAP_NOW)
    expect(row.archivedAt).toBe(LEAP_NOW)
    expect(row.retentionUntil).toBe('2027-03-01')
    expect(row.archiveSnapshotJson).not.toBeNull() // 四列同事务齐写——ck_issue_archive_complete 兜底形态
    expect(row.observationDisposition).toBe('no_action')
    const actions = rootEventsOf(observationIssues[0]!.id).map((e) => e.action)
    expect(actions).toContain('observation_disposed')
    expect(actions).toContain('closed_archived')
    // 处置事件先于关闭归档事件（时间线因果顺序——R12（第 12 轮）规格轴存疑②对调后在此钉住）
    expect(actions.indexOf('observation_disposed')).toBeLessThan(actions.indexOf('closed_archived'))
  })

  it('全程快照完整性（ARCH-02）：问题、确认单、根因、措施、验证与历次事件区块齐备且内容可对上', () => {
    const row = reloadIssue(observationIssues[0]!.id)
    const snap = JSON.parse(row.archiveSnapshotJson!) as {
      issue: { id: number; number: string }
      confirmation: { number: string } | null
      rootCauses: { description: string }[]
      correctiveActions: unknown[]
      verification: unknown
      verificationRecords: unknown[]
      extensionRequests: unknown[]
      events: { action: string }[]
      retentionRule: string
    }
    expect(snap.issue.number).toBe(row.number)
    expect(snap.issue.id).toBe(row.id)
    const [confirmation] = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, row.id)).limit(1).all()
    expect(snap.confirmation?.number).toBe(confirmation!.number)
    expect(snap.rootCauses.length).toBeGreaterThanOrEqual(1) // 根因区块
    expect(snap.correctiveActions).toEqual([]) // 观察项 no_action 可没有措施与验证单（domain-001 第 5 条）
    expect(snap.verification).toBeNull()
    expect(snap.verificationRecords).toEqual([])
    expect(snap.events.length).toBeGreaterThanOrEqual(3) // 历次事件（保存/提交/批准/处置/关闭）
    expect(snap.events.map((e) => e.action)).toContain('root_approved')
    expect(snap.retentionRule).toMatch(/3 个日历年/)
  })

  it('存档文件保留期取最晚只延不缩：空的延到 2027-03-01、已有更晚（2030-01-01）的不动', () => {
    // 闰年归档用例的确认单名下挂两只附件（前置数据里上传）：甲（保留期为空）、乙（归档前已设 2030-01-01）
    const [confirmation] = db.select().from(problemConfirmation)
      .where(eq(problemConfirmation.issueId, observationIssues[0]!.id)).limit(1).all()
    const linked = db.select().from(fileLink)
      .where(and(eq(fileLink.objectType, 'problem_confirmation'), eq(fileLink.objectId, confirmation!.id))).all()
    expect(linked.map((l) => l.fileId).sort()).toEqual([EMPTY_FILE_ID, LATE_FILE_ID].sort())
    const retentionOf = (id: number) =>
      db.select({ retentionUntil: storedFile.retentionUntil }).from(storedFile).where(eq(storedFile.id, id)).limit(1).all()[0]!.retentionUntil
    expect(retentionOf(EMPTY_FILE_ID)).toBe('2027-03-01') // 原本为空 → 延到本次保留期
    expect(retentionOf(LATE_FILE_ID)).toBe('2030-01-01') // 已有更晚保留期 → 不缩
  })
})

describe('工单 04：no_action 平年用例（observationIssues[4]）——保留期手工算年比对', () => {
  it('归档日 2026-11-26 加三个日历年 → 2029-11-26（手工核算：2026＋3＝2029、同月同日）；事件带归因', () => {
    effectiveConfirmation(observationIssues[4]!.id, NOW)
    approveRootCauseOf(observationIssues[4]!.id, NOW)
    const view = disposeObservation(db, ACTOR, observationIssues[4]!.id, { decision: 'no_action', reason: '整改成本高于风险收益，记录不整改。' }, NOW)
    expect(view.archive!.retentionUntil).toBe('2029-11-26') // 手工算年：2026-11-26＋3 年
    expect(view.archive!.archivedOn).toBe('2026-11-26')
    expect(view.archive!.files).toEqual([]) // 没挂附件——没有文件更新
    const row = reloadIssue(observationIssues[4]!.id)
    expect(row.retentionUntil).toBe('2029-11-26')
    expect(row.status).toBe('closed')
    const archived = rootEventsOf(observationIssues[4]!.id).filter((e) => e.action === 'closed_archived')
    const snapshot = JSON.parse(archived[0]!.contentSnapshotJson!) as { cause: { kind: string }; retentionUntil: string; files: unknown[] }
    expect(snapshot.cause.kind).toBe('observation_no_action') // 归因可区分（工单 06 的 verification_pass 与之并列）
    expect(snapshot.retentionUntil).toBe('2029-11-26')
  })

  it('重复关闭被拒：已关闭归档的问题不能再处置也不能再关闭；已处置未关闭的不能再处置', () => {
    expect(() => disposeObservation(db, ACTOR, observationIssues[4]!.id, { decision: 'no_action', reason: '再关一次' }, NOW))
      .toThrow(ClosureRejected)
    expect(() => closeAndArchive(db, ACTOR, observationIssues[4]!.id, NOW, { kind: 'verification_pass' }))
      .toThrow(/已关闭归档/)
    expect(() => disposeObservation(db, ACTOR, observationIssues[1]!.id, { decision: 'no_action', reason: 'x' }, NOW))
      .toThrow(ClosureRejected) // voluntary_action 已处置（未关闭）——同样被「已处置过」拦下
  })
})

describe('工单 04：closeAndArchive 直接调用（工单 06 验证通过时的复用先例——verification_pass 归因）', () => {
  it('发现项问题（根因已批准）直接关闭归档：四列齐写、保留期＝归档日加三个日历年、重复关闭被拒', () => {
    const before = reloadIssue(findingIssues[1]!.id)
    expect(before.status).toBe('action_planning')
    const view = closeAndArchive(db, ACTOR, findingIssues[1]!.id, NOW, { kind: 'verification_pass', reason: '工单 06 复用先例：验证通过后关闭归档。' })
    expect(view.closedAt).toBe(NOW)
    expect(view.retentionUntil).toBe('2029-11-26') // 手工算年：2026-11-26＋3 年
    expect(view.snapshotSections).toEqual(['issue', 'confirmation', 'rootCauses', 'correctiveActions', 'verification', 'verificationRecords', 'extensionRequests', 'events'])
    const row = reloadIssue(findingIssues[1]!.id)
    expect(row.status).toBe('closed')
    expect(row.archiveSnapshotJson).not.toBeNull()
    const snap = JSON.parse(row.archiveSnapshotJson!) as { rootCauses: unknown[]; cause: { kind: string } }
    expect(snap.rootCauses.length).toBe(1) // 发现项路径的根因条目进了快照
    expect(snap.cause.kind).toBe('verification_pass')
    expect(() => closeAndArchive(db, ACTOR, findingIssues[1]!.id, NOW, { kind: 'verification_pass' })).toThrow(/已关闭归档/)
  })
})

// ———————————————— addCalendarYears 纯函数（闰年规则——保留期的独立真值） ————————————————

describe('工单 04：addCalendarYears（按日历年加年——闰年 2 月 29 日归档取 3 月 1 日）', () => {
  it('闰年 2 月 29 日加 3 年落在平年 → 3 月 1 日；加 1 年同样取 3 月 1 日；加 4 年落在闰年 → 保持 2 月 29 日', () => {
    expect(addCalendarYears('2024-02-29', 3)).toBe('2027-03-01')
    expect(addCalendarYears('2024-02-29', 1)).toBe('2025-03-01')
    expect(addCalendarYears('2024-02-29', 4)).toBe('2028-02-29')
  })
  it('平年同月同日直接相加；非法输入拒绝', () => {
    expect(addCalendarYears('2026-11-26', 3)).toBe('2029-11-26')
    expect(addCalendarYears('2026-02-28', 1)).toBe('2027-02-28')
    expect(() => addCalendarYears('2026-02-30', 1)).toThrow(/真实日历日/)
    expect(() => addCalendarYears('2026-11-26', 0)).toThrow(/正整数/)
    expect(() => addCalendarYears('2026-11-26', 1.5)).toThrow(/正整数/)
  })
})
