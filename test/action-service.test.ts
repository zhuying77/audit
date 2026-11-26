// 措施与执行的服务层测试（M3（里程碑 3，整改闭环）工单 05）。
// 覆盖票面验收里服务层能验的各条（从根因已批准的问题起步——数据准备照工单 04 测试
// root-cause-service.test.ts 的写法：发布真实分册→标准检查单→批次审批发布→任务/成员/负责人→下发→
// 填写→提交入账为发现项，再走确认单签认生效与根因批准，问题停在 action_planning（措施计划）阶段）：
// - 制定（ACTION-01、domain-002 第 2、3、5 条）：只能挂在已批准的根因下（未批准被拒）、根因条目必须
//   属于这个问题（外来标识按找不到拒）、类型限 corrective（纠正）/preventive（预防）（词表外被拒）、
//   描述必填、排序按根因内递增、记 action_created 事件（对象类型 corrective_action）；根因批准不锁措施
//   （domain-002 第 4 条字面只锁根因与分析说明——批准后仍可增改）；
// - 执行流转（ACTION-03）：planned（待执行）→in_progress（执行中）→completed（已完成）不可跳级
//   （直提完成被拒）、目标词表外被拒、终态再流转被拒；completed_at 记实际完成事实；带执行说明的完成
//   落 execution_note；每次流转记业务事件（对象类型 corrective_action、快照带 from/to）；
// - 状态联动：首条措施转 in_progress（执行中）时 issue.status 联动转 rectifying（整改中——办理状态映射），
//   第二条转执行中不重复翻（updated_revision 只递增一次）；
// - 修改：类型/描述/执行说明可改（旧值留 action_updated 事件快照）、描述不可清空、空修改被拒；
// - 边界：问题关闭后增改/流转/传证据各被拒（只读）；
// - 提交验证的前提（D9、确认记录第 2 节第 21 项）：每类缺项一个用例（无措施/未完成/缺执行说明/缺证据
//   附件/确认单未生效）＋全齐通过；纯校验不写库（校验前后问题与措施行逐字节不变）；
// - 证据附件（义务⑦⑩）：上传落 file_link（对象类型 corrective_action、用途 evidence）与 stored_file、
//   文件落存档「对象＋日期」子目录、记 evidence_uploaded 事件；空文件与非白名单类型被拒；
//   受控打开记 evidence.download 操作日志（对象类型 corrective_action——登记后连同 M2（里程碑 2，
//   计划与执行）两类共五类业务对象）；
// - 归档快照的事件并集（R12（第 12 轮）对齐）：措施事件以 corrective_action 类型记账且出现在
//   closeAndArchive 的 archive_snapshot_json 全程快照 events 并集里（工单 04 建立时并集不含该类型——
//   本票补齐并在此钉住）；
// - R14（第 14 轮）处置补例：流转顺带执行说明的清空口径（空串/缺省＝不动、非空＝更新、显式 null＝清空
//  ——与 updateAction 对称）＋证据下载路径归属校验（文件不属于路径中的措施标识则 404 可读原因）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m3-action.db 与存档目录 data/test-m3-action-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, businessEvent, checklist, checklistExecution, correctiveAction, fileLink, issue,
  operationLog, organization, planChecklist, problemConfirmation, rootCause, storedFile,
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
} from '../server/utils/confirmation-service'
import { approveRootCause, saveAnalysis, submitRootCause } from '../server/utils/root-cause-service'
import { closeAndArchive } from '../server/utils/closure-service'
import {
  createAction, getActionView, openActionEvidence, transitionAction, updateAction,
  uploadActionEvidence, validateReadyForVerification, ActionNotFound, ActionRejected,
} from '../server/utils/action-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m3-action.db'
const UPLOADS = 'data/test-m3-action-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m3-action）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-action')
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
/** 完成时刻（与制定时刻不同——completed_at 记实际完成事实） */
const DONE_AT = '2026-12-01T06:00:00.000Z'

const NJ = 'NJFGS' // 南京分公司（问题的责任单位——与演示管理员同属公司根组织树）

// ---------- 数据准备：ORG（组织）1.1 四个 S（强制标准）项全部入账为发现项 ----------

let findingIssues: (typeof issue.$inferSelect)[] = []

/** 把一条问题走完「编制→提交核对→核对通过→签认生效」（问题转 root_analysis（根因分析）、期限同事务落值） */
function effectiveConfirmation(issueId: number, now: string) {
  createConfirmation(db, ACTOR, issueId, now)
  submitConfirmation(db, ACTOR, issueId, now)
  checkConfirmation(db, ACTOR, issueId, { decision: 'pass' }, now)
  signConfirmation(db, ACTOR, issueId, {}, now)
}

/** 把一条问题走完「保存根因分析→提交审批→通过」（到 approved——措施制定的前提；两条根因） */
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

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（措施与执行）' }, NOW).batchId
  // 条目：ORG（组织）1.1（四个 S（强制标准）项——问题全为发现项）
  const entryId = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（措施与执行）', auditedUnitId: nj.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, entryId, [{ checklistId: checklistIdOf('ORG 1.1') }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  // 任务/成员/负责人→排期与分工→下发→填写（全部定为不符合——发现项）→提交入账
  const taskId = ensureTask(db, ACTOR, entryId, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id], NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, entryId)).orderBy(asc(planChecklist.id)).all()
  const dates: Record<string, string> = {}
  for (const row of rows) dates[String(row.id)] = '2027-03-10'
  updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates }, NOW)
  for (const row of rows) assignOwner(db, ACTOR, taskId, row.id, SHI.id, NOW)
  expect(dispatch(db, ACTOR, taskId, rows.map((r) => r.id), NOW).dispatchedCount).toBe(rows.length)
  const registeredNumbers: string[] = []
  for (const row of rows) {
    const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, row.id)).limit(1).all()
    if (!execution) throw new Error('没有实例')
    const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
    expect(items.length).toBeGreaterThanOrEqual(1)
    for (const item of items) {
      saveAssessment(db, SHI, execution.id, item.itemKey, {
        updatedRevision: item.updatedRevision,
        checklistVersionId: execution.checklistVersionId,
        conclusion: 'documented_only',
        assessedOn: '2027-03-10',
        draftIssue: { fact: `措施与执行测试（第 ${item.sortOrder} 项）：手册已更新但现场作业指导书未同步。`, severity: 2, likelihood: 3, departmentId: nj.id, responsiblePersonId: SHI.id },
      }, NOW)
    }
    const submitted = submit(db, SHI, execution.id, NOW)
    registeredNumbers.push(...submitted.registeredIssues.map((r) => r.number))
  }
  const registered = db.select().from(issue).where(inArray(issue.number, registeredNumbers)).all()
  expect(registered.length).toBe(registeredNumbers.length)
  findingIssues = registered.filter((r) => r.category === 'finding').sort((a, b) => a.id - b.id)
  expect(findingIssues.length).toBe(4) // ORG（组织）1.1 四项全部入账为发现项
}, 600_000)

const reloadIssue = (id: number) => {
  const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
  if (!row) throw new Error(`问题 ${id} 不存在`)
  return row
}
const rootCauseRowsOf = (issueId: number) =>
  db.select().from(rootCause).where(eq(rootCause.issueId, issueId)).orderBy(asc(rootCause.sortOrder), asc(rootCause.id)).all()
const actionRowsOf = (rootCauseId: number) =>
  db.select().from(correctiveAction).where(eq(correctiveAction.rootCauseId, rootCauseId)).orderBy(asc(correctiveAction.sortOrder), asc(correctiveAction.id)).all()
const actionEventsOf = (actionId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'corrective_action'), eq(businessEvent.objectId, actionId)))
    .orderBy(asc(businessEvent.id)).all()

// ———————————————— 制定（createAction） ————————————————

describe('工单 05：制定（createAction——只能挂在已批准的根因下）', () => {
  it('根因未批准被拒：确认单已生效但根因还是草稿的问题不能制定措施（批准前先走根因填报与审批）', () => {
    effectiveConfirmation(findingIssues[1]!.id, NOW)
    expect(reloadIssue(findingIssues[1]!.id).rootApprovalStatus).toBe('draft')
    expect(() => createAction(db, ACTOR, findingIssues[1]!.id, { rootCauseId: 1, actionType: 'corrective', description: 'x' }, NOW))
      .toThrow(/根因还没批准/)
    expect(() => createAction(db, ACTOR, findingIssues[1]!.id, { rootCauseId: 1, actionType: 'corrective', description: 'x' }, NOW))
      .toThrow(ActionRejected)
    expect(db.select({ id: correctiveAction.id }).from(correctiveAction).all()).toEqual([]) // 全库还没有措施行
  })

  it('根因条目不属于这个问题按找不到拒；标识不合法、类型词表外、描述空白各被拒（不落数据）', () => {
    effectiveConfirmation(findingIssues[0]!.id, NOW)
    approveRootCauseOf(findingIssues[0]!.id, NOW)
    expect(reloadIssue(findingIssues[0]!.id).status).toBe('action_planning')
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    expect(causes).toHaveLength(2)
    // 不属于这个问题的根因条目标识按找不到拒（主链问题的根因已批准——先过批准闸再查归属；外来/不存在的标识同走这一拒）
    expect(() => createAction(db, ACTOR, findingIssues[0]!.id, { rootCauseId: 999999, actionType: 'corrective', description: '外来' }, NOW))
      .toThrow(ActionNotFound)
    expect(() => createAction(db, ACTOR, findingIssues[0]!.id, { rootCauseId: 'abc', actionType: 'corrective', description: 'x' }, NOW))
      .toThrow(/正整数/)
    expect(() => createAction(db, ACTOR, findingIssues[0]!.id, { rootCauseId: causes[0]!.id, actionType: 'mitigation', description: 'x' }, NOW))
      .toThrow(/纠正\/预防|corrective（纠正）或 preventive（预防）/)
    expect(() => createAction(db, ACTOR, findingIssues[0]!.id, { rootCauseId: causes[0]!.id, actionType: 'corrective', description: '   ' }, NOW))
      .toThrow(/描述必填/)
    expect(actionRowsOf(causes[0]!.id).length).toBe(0)
  })

  it('制定成功：落表（根因归属/排序/类型/描述/待执行起步）、记 action_created 事件（对象类型 corrective_action）；批准后仍可增改（根因批准不锁措施）', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const view = createAction(db, ACTOR, findingIssues[0]!.id, {
      rootCauseId: causes[0]!.id, actionType: 'corrective', description: '纠正：更新现场作业指导书并逐项核对签署。',
    }, NOW)
    expect(view.can.edit).toBe(true)
    const rows = actionRowsOf(causes[0]!.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      rootCauseId: causes[0]!.id, sortOrder: 1, actionType: 'corrective',
      description: '纠正：更新现场作业指导书并逐项核对签署。',
      executionStatus: 'planned', executionNote: null, completedAt: null,
    })
    const events = actionEventsOf(rows[0]!.id)
    expect(events.map((e) => e.action)).toEqual(['action_created'])
    expect(events[0]!.objectType).toBe('corrective_action') // R12（第 12 轮）对齐：措施级事件各归各类型
    // 根因批准不锁措施（domain-002 第 4 条字面只锁根因与分析说明）——继续制定第二条（预防）与第二条根因下的措施
    createAction(db, ACTOR, findingIssues[0]!.id, {
      rootCauseId: causes[0]!.id, actionType: 'preventive', description: '预防：发布流程加入现场核对检查点。',
    }, NOW)
    createAction(db, ACTOR, findingIssues[0]!.id, {
      rootCauseId: causes[1]!.id, actionType: 'corrective', description: '明确版本管理责任并宣贯。',
    }, NOW)
    expect(actionRowsOf(causes[0]!.id).map((r) => [r.sortOrder, r.actionType])).toEqual([[1, 'corrective'], [2, 'preventive']])
    expect(actionRowsOf(causes[1]!.id)).toHaveLength(1)
  })

  it('找不到与标识不合法：不存在的问题按找不到拒、非正整数被拒', () => {
    expect(() => getActionView(db, 999999)).toThrow(ActionNotFound)
    expect(() => createAction(db, ACTOR, 999999, { rootCauseId: 1, actionType: 'corrective', description: 'x' }, NOW))
      .toThrow(ActionNotFound)
    expect(() => createAction(db, ACTOR, 0, { rootCauseId: 1, actionType: 'corrective', description: 'x' }, NOW))
      .toThrow(/正整数/)
  })
})

// ———————————————— 执行流转（transitionAction） ————————————————

describe('工单 05：执行流转（transitionAction——不可跳级＋completed_at＋首条执行中的状态联动）', () => {
  /** 主链三条措施：根因一纠正（索引 0——主流转用）、根因一预防（索引 1）、根因二纠正（索引 2） */
  let mainId = 0
  let preventiveId = 0
  let secondCauseActionId = 0

  it('跳级被拒：待执行的措施直提完成是跳级（ACTION-03 不可跳级）；目标词表外被拒', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    mainId = actionRowsOf(causes[0]!.id)[0]!.id
    preventiveId = actionRowsOf(causes[0]!.id)[1]!.id
    secondCauseActionId = actionRowsOf(causes[1]!.id)[0]!.id
    expect(() => transitionAction(db, ACTOR, mainId, { to: 'completed' }, NOW)).toThrow(/不可跳级/)
    expect(() => transitionAction(db, ACTOR, mainId, { to: 'archived' }, NOW)).toThrow(/in_progress（执行中）或 completed（已完成）/)
    expect(actionRowsOf(causes[0]!.id)[0]!.executionStatus).toBe('planned')
  })

  it('转执行中：状态翻转、记 action_started 事件（对象类型 corrective_action、快照带 from/to）、首条联动问题转 rectifying（整改中）', () => {
    const before = reloadIssue(findingIssues[0]!.id)
    expect(before.status).toBe('action_planning')
    const view = transitionAction(db, ACTOR, mainId, { to: 'in_progress' }, NOW)
    expect(view.status).toBe('rectifying') // 办理状态映射：首条措施转执行中 → 问题转整改中
    const row = reloadIssue(findingIssues[0]!.id)
    expect(row.status).toBe('rectifying')
    expect(row.updatedRevision).toBe(before.updatedRevision + 1) // 联动只翻一次
    const [action] = db.select().from(correctiveAction).where(eq(correctiveAction.id, mainId)).limit(1).all()
    expect(action!.executionStatus).toBe('in_progress')
    expect(action!.completedAt).toBeNull()
    const events = actionEventsOf(mainId)
    expect(events.map((e) => e.action)).toEqual(['action_created', 'action_started'])
    const snapshot = JSON.parse(events[1]!.contentSnapshotJson!) as { from: string; to: string; issueStatusAfter: string }
    expect(snapshot).toMatchObject({ from: 'planned', to: 'in_progress', issueStatusAfter: 'rectifying' })
  })

  it('第二条转执行中不重复联动（问题已在 rectifying、updated_revision 不再递增）', () => {
    const before = reloadIssue(findingIssues[0]!.id)
    transitionAction(db, ACTOR, preventiveId, { to: 'in_progress' }, NOW)
    const row = reloadIssue(findingIssues[0]!.id)
    expect(row.status).toBe('rectifying')
    expect(row.updatedRevision).toBe(before.updatedRevision) // 只在 action_planning 首翻时递增
  })

  it('转完成：completed_at 记实际完成事实（DONE_AT≠制定时刻）、带执行说明的完成落 execution_note、记 action_completed 事件', () => {
    transitionAction(db, ACTOR, mainId, { to: 'completed', executionNote: '两处指导书已换版，签署补齐，附核对照片。' }, DONE_AT)
    const [action] = db.select().from(correctiveAction).where(eq(correctiveAction.id, mainId)).limit(1).all()
    expect(action!.executionStatus).toBe('completed')
    expect(action!.completedAt).toBe(DONE_AT) // 实际完成事实
    expect(action!.executionNote).toBe('两处指导书已换版，签署补齐，附核对照片。')
    const events = actionEventsOf(mainId)
    expect(events.map((e) => e.action)).toEqual(['action_created', 'action_started', 'action_completed'])
    const snapshot = JSON.parse(events[2]!.contentSnapshotJson!) as { from: string; to: string; completedAt: string }
    expect(snapshot).toMatchObject({ from: 'in_progress', to: 'completed', completedAt: DONE_AT })
  })

  it('终态再流转被拒：已完成的措施不能再转；执行中的措施流转目标仍是完成（同态流转被邻接表拦）', () => {
    expect(() => transitionAction(db, ACTOR, mainId, { to: 'in_progress' }, NOW)).toThrow(/已完成.*不能再流转/)
    expect(() => transitionAction(db, ACTOR, preventiveId, { to: 'in_progress' }, NOW)).toThrow(/流转目标应是 completed（已完成）/)
    const [action] = db.select().from(correctiveAction).where(eq(correctiveAction.id, mainId)).limit(1).all()
    expect(action!.executionStatus).toBe('completed')
  })
})

// ———————————————— 修改（updateAction——问题关闭前可增改） ————————————————

describe('工单 05：修改（updateAction——类型/描述/执行说明选择性修改、旧值留事件快照）', () => {
  it('修改成功：执行说明与描述可改、记 action_updated 事件（旧值留快照）', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const target = actionRowsOf(causes[1]!.id)[0]! // 根因二下的措施（仍在待执行）
    const view = updateAction(db, ACTOR, target.id, { executionNote: '责任部门已明确为技术科，宣贯安排在下月初。' }, NOW)
    expect(view.groups.find((g) => g.rootCauseId === causes[1]!.id)!.actions[0]!.executionNote)
      .toBe('责任部门已明确为技术科，宣贯安排在下月初。')
    const [row] = db.select().from(correctiveAction).where(eq(correctiveAction.id, target.id)).limit(1).all()
    expect(row!.executionNote).toBe('责任部门已明确为技术科，宣贯安排在下月初。')
    const events = actionEventsOf(target.id)
    expect(events[events.length - 1]!.action).toBe('action_updated')
    const snapshot = JSON.parse(events[events.length - 1]!.contentSnapshotJson!) as { previous: { executionNote: string | null }; changes: { executionNote: string | null } }
    expect(snapshot.previous.executionNote).toBeNull()
    expect(snapshot.changes.executionNote).toBe('责任部门已明确为技术科，宣贯安排在下月初。')
  })

  it('描述不可清空、空修改被拒、词表外类型被拒（不落数据）', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const target = actionRowsOf(causes[1]!.id)[0]!
    const before = { ...target }
    expect(() => updateAction(db, ACTOR, target.id, { description: '  ' }, NOW)).toThrow(/描述必填/)
    expect(() => updateAction(db, ACTOR, target.id, {}, NOW)).toThrow(/没有要修改的内容/)
    expect(() => updateAction(db, ACTOR, target.id, { actionType: 'containment' }, NOW)).toThrow(/纠正\/预防|corrective（纠正）或 preventive（预防）/)
    const [after] = db.select().from(correctiveAction).where(eq(correctiveAction.id, target.id)).limit(1).all()
    expect(after!.description).toBe(before.description)
    expect(after!.actionType).toBe(before.actionType)
  })

  it('找不到与标识不合法：不存在的措施按找不到拒', () => {
    expect(() => updateAction(db, ACTOR, 999999, { description: 'x' }, NOW)).toThrow(ActionNotFound)
    expect(() => transitionAction(db, ACTOR, 0, { to: 'in_progress' }, NOW)).toThrow(/正整数/)
  })
})

// ———————————————— 提交验证的前提（D9——纯校验、缺项逐条报出、工单 06 复用） ————————————————

describe('工单 05：提交验证的前提（validateReadyForVerification——每类缺项一个用例＋全齐通过）', () => {
  it('没有任何措施：缺项报出（「全部措施完成」不按空集放行）＋确认单未生效一并报出', () => {
    // 第三条发现项还在待确认（没有确认单、根因未批准）——两类缺项同报
    const result = validateReadyForVerification(db, findingIssues[2]!.id)
    expect(result.ready).toBe(false)
    expect(result.missing.some((m) => m.includes('确认单未生效'))).toBe(true)
    expect(result.missing.some((m) => m.includes('还没有制定任何措施'))).toBe(true)
  })

  it('措施未完成／缺执行说明／缺证据附件各逐条报出（按措施描述定位）', () => {
    // 主链问题现状：根因一纠正已完成（有说明、无证据）、根因一预防执行中（无说明、无证据）、根因二纠正待执行（有说明、无证据）
    const result = validateReadyForVerification(db, findingIssues[0]!.id)
    expect(result.ready).toBe(false)
    expect(result.missing.some((m) => m.includes('纠正：更新现场作业指导书并逐项核对签署') && m.includes('没有证据附件'))).toBe(true)
    expect(result.missing.some((m) => m.includes('预防：发布流程加入现场核对检查点') && m.includes('还未完成'))).toBe(true)
    expect(result.missing.some((m) => m.includes('预防：发布流程加入现场核对检查点') && m.includes('缺执行说明'))).toBe(true)
    expect(result.missing.some((m) => m.includes('明确版本管理责任并宣贯') && m.includes('还未完成'))).toBe(true)
  })

  it('纯校验不写库：校验前后问题行与措施行逐字节不变', () => {
    const issueBefore = reloadIssue(findingIssues[0]!.id)
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const actionsBefore = [...actionRowsOf(causes[0]!.id), ...actionRowsOf(causes[1]!.id)]
    validateReadyForVerification(db, findingIssues[0]!.id)
    expect(reloadIssue(findingIssues[0]!.id)).toEqual(issueBefore)
    expect([...actionRowsOf(causes[0]!.id), ...actionRowsOf(causes[1]!.id)]).toEqual(actionsBefore)
  })

  it('确认单未生效缺项：手工把生效确认单拨回签认中——缺项报出、拨回后恢复', () => {
    const [confirmation] = db.select().from(problemConfirmation)
      .where(eq(problemConfirmation.issueId, findingIssues[0]!.id)).limit(1).all()
    expect(confirmation!.status).toBe('effective')
    db.update(problemConfirmation).set({ status: 'signing' }).where(eq(problemConfirmation.id, confirmation!.id)).run()
    const result = validateReadyForVerification(db, findingIssues[0]!.id)
    expect(result.ready).toBe(false)
    expect(result.missing.some((m) => m.includes('确认单未生效'))).toBe(true)
    db.update(problemConfirmation).set({ status: 'effective' }).where(eq(problemConfirmation.id, confirmation!.id)).run()
  })

  it('全齐通过：补执行说明→传证据→其余措施走完→ready=true 且缺项清空', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const preventive = actionRowsOf(causes[0]!.id)[1]!
    const second = actionRowsOf(causes[1]!.id)[0]!
    // 预防措施：补说明→完成
    updateAction(db, ACTOR, preventive.id, { executionNote: '发布流程修订版已发布，检查点纳入《发布清单》第 4 项。' }, NOW)
    transitionAction(db, ACTOR, preventive.id, { to: 'completed' }, DONE_AT)
    // 根因二措施：完成（说明已有）
    transitionAction(db, ACTOR, second.id, { to: 'in_progress' }, NOW)
    transitionAction(db, ACTOR, second.id, { to: 'completed' }, DONE_AT)
    // 证据：三条措施各传一条（主链纠正措施在此传——此前缺项用例用的就是它）
    const main = actionRowsOf(causes[0]!.id)[0]!
    for (const action of [main, preventive, second]) {
      uploadActionEvidence(db, ACTOR, action.id, {
        originalName: `执行证据-${action.id}.txt`, mediaType: 'text/plain',
        data: Buffer.from(`措施 ${action.id} 的执行证据：核对照片清单与换版记录。`, 'utf8'),
      }, DONE_AT)
    }
    const result = validateReadyForVerification(db, findingIssues[0]!.id)
    expect(result.missing).toEqual([])
    expect(result.ready).toBe(true)
    // 视图随带同一结果（页面初始展示位）
    expect(getActionView(db, findingIssues[0]!.id).readiness).toEqual(result)
  })
})

// ———————————————— 证据附件（义务⑦⑩） ————————————————

/** 补充上传的证据文件标识（受控打开用例共用） */
let SUPPLEMENT_FILE_ID = 0

describe('工单 05：证据附件（uploadActionEvidence／openActionEvidence）', () => {
  it('上传校验：空文件与非白名单类型被拒（不落数据）', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const target = actionRowsOf(causes[0]!.id)[0]!
    const linksBefore = db.select({ id: fileLink.id }).from(fileLink)
      .where(and(eq(fileLink.objectType, 'corrective_action'), eq(fileLink.objectId, target.id))).all()
    expect(() => uploadActionEvidence(db, ACTOR, target.id, { originalName: '空.txt', mediaType: 'text/plain', data: Buffer.alloc(0) }, NOW))
      .toThrow(/不能上传空文件/)
    expect(() => uploadActionEvidence(db, ACTOR, target.id, { originalName: '程序.exe', mediaType: 'application/x-msdownload', data: Buffer.from('MZ') }, NOW))
      .toThrow(/不支持的证据类型/)
    expect(db.select({ id: fileLink.id }).from(fileLink)
      .where(and(eq(fileLink.objectType, 'corrective_action'), eq(fileLink.objectId, target.id))).all())
      .toEqual(linksBefore)
  })

  it('上传落库与落盘：file_link（对象类型 corrective_action、用途 evidence）、stored_file（哈希与路径）、文件在存档「对象＋日期」子目录、记 evidence_uploaded 事件', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const target = actionRowsOf(causes[0]!.id)[0]!
    const uploaded = uploadActionEvidence(db, ACTOR, target.id, {
      originalName: '补充证据.txt', mediaType: 'text/plain',
      data: Buffer.from('补充执行证据：宣贯签到表。', 'utf8'),
    }, DONE_AT)
    expect(uploaded.fileId).toBeGreaterThan(0)
    SUPPLEMENT_FILE_ID = uploaded.fileId
    const [link] = db.select().from(fileLink).where(eq(fileLink.fileId, uploaded.fileId)).limit(1).all()
    expect(link).toMatchObject({ objectType: 'corrective_action', objectId: target.id, usage: 'evidence' })
    const [file] = db.select().from(storedFile).where(eq(storedFile.id, uploaded.fileId)).limit(1).all()
    expect(file!.storagePath.startsWith(`actions/${target.id}/2026-12-01/`)).toBe(true) // DONE_AT 的中国时区日历日
    expect(existsSync(join(repoRoot, UPLOADS, file!.storagePath))).toBe(true)
    const events = actionEventsOf(target.id)
    expect(events.some((e) => e.action === 'evidence_uploaded' && e.objectType === 'corrective_action')).toBe(true)
  })

  it('受控打开：返回受控路径与归属、成功记 evidence.download 操作日志（对象类型 corrective_action——五类业务对象之一）', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const target = actionRowsOf(causes[0]!.id)[0]!
    const [file] = db.select().from(storedFile).where(eq(storedFile.id, SUPPLEMENT_FILE_ID)).limit(1).all()
    expect(file).toBeDefined()
    const opened = openActionEvidence(db, ACTOR, target.id, file!.id, 'attachment')
    expect(opened.actionId).toBe(target.id)
    expect(opened.issueId).toBe(findingIssues[0]!.id)
    expect(opened.absolutePath).toBe(resolve(repoRoot, UPLOADS, file!.storagePath)) // 存档根限定内的受控路径
    const logs = db.select().from(operationLog)
      .where(and(eq(operationLog.action, 'evidence.download'), eq(operationLog.objectType, 'corrective_action'), eq(operationLog.objectId, target.id)))
      .orderBy(asc(operationLog.id)).all()
    expect(logs.length).toBeGreaterThanOrEqual(1)
    expect(logs[logs.length - 1]!.result).toBe('success')
  })

  it('找不到形态：不存在的文件与非措施证据关联都按找不到拒', () => {
    expect(() => openActionEvidence(db, ACTOR, 1, 999999)).toThrow(ActionNotFound)
    expect(() => openActionEvidence(db, ACTOR, 1, 0)).toThrow(/正整数/)
  })
})

// ———————————————— 边界（问题关闭后只读）与归档快照并集（R12 对齐） ————————————————

describe('工单 05：关闭归档——措施事件进归档快照的 events 并集（R12 存疑①的定向对齐）＋关闭后只读', () => {
  it('带措施的问题关闭归档：全程快照的 events 含 corrective_action 类型的措施事件、correctiveActions 区块非空', () => {
    const view = closeAndArchive(db, ACTOR, findingIssues[0]!.id, NOW, { kind: 'verification_pass', reason: '工单 06 复用先例：验证通过后关闭归档（测试构造）。' })
    expect(view.retentionUntil).toBe('2029-11-26') // 手工算年：2026-11-26＋3 个日历年
    const row = reloadIssue(findingIssues[0]!.id)
    expect(row.status).toBe('closed')
    const snap = JSON.parse(row.archiveSnapshotJson!) as {
      correctiveActions: { id: number; executionStatus: string }[]
      events: { objectType: string; action: string; objectId: number }[]
    }
    expect(snap.correctiveActions.length).toBe(3) // 三条措施进了快照
    expect(snap.correctiveActions.every((a) => a.executionStatus === 'completed')).toBe(true)
    // R12（第 12 轮）对齐断言：措施事件以 corrective_action 类型记账且收进归档快照的事件并集
    const actionEvents = snap.events.filter((e) => e.objectType === 'corrective_action')
    expect(actionEvents.length).toBeGreaterThanOrEqual(9) // 三条措施各「制定＋转执行中＋转完成」至少九条（另有证据上传）
    expect(actionEvents.some((e) => e.action === 'action_started')).toBe(true)
    expect(actionEvents.some((e) => e.action === 'action_completed')).toBe(true)
    expect(actionEvents.some((e) => e.action === 'evidence_uploaded')).toBe(true)
    // 根因侧事件记在 issue 名下（工单 04 的口径）——同样在并集里
    expect(snap.events.some((e) => e.objectType === 'issue' && e.action === 'root_approved')).toBe(true)
  })

  it('关闭后只读：增改、流转、传证据各被拒（可读原因）', () => {
    const causes = rootCauseRowsOf(findingIssues[0]!.id)
    const target = actionRowsOf(causes[0]!.id)[0]!
    expect(() => createAction(db, ACTOR, findingIssues[0]!.id, { rootCauseId: causes[0]!.id, actionType: 'corrective', description: '关闭后再加' }, NOW))
      .toThrow(/已关闭/)
    expect(() => updateAction(db, ACTOR, target.id, { description: '关闭后改描述' }, NOW)).toThrow(/已关闭/)
    expect(() => transitionAction(db, ACTOR, target.id, { to: 'in_progress' }, NOW)).toThrow(/已关闭/)
    expect(() => uploadActionEvidence(db, ACTOR, target.id, { originalName: 'x.txt', mediaType: 'text/plain', data: Buffer.from('x') }, NOW))
      .toThrow(/已关闭/)
    // 视图的编辑口径关闭
    expect(getActionView(db, findingIssues[0]!.id).can.edit).toBe(false)
  })
})

// ———————————————— R14（第 14 轮）处置补例：流转顺带说明的清空口径＋证据下载路径归属校验 ————————————————

describe('工单 05（R14（第 14 轮）处置）：流转顺带执行说明的清空口径与证据下载路径归属校验', () => {
  /** 归属校验用例的措施（挂在第二条发现项名下——独立于已关闭的主链问题） */
  let sideActionId = 0

  it('空串不清空：已有执行说明的措施转完成时顺带传空串——说明保持原值（缺省/空串＝不动、非空＝更新、显式 null＝清空）', () => {
    // 第二条发现项的确认单已在「制定」组走到生效（根因还是草稿）——这里补走批准，独立成链不影响主链断言
    approveRootCauseOf(findingIssues[1]!.id, NOW)
    expect(reloadIssue(findingIssues[1]!.id).status).toBe('action_planning')
    const causes = rootCauseRowsOf(findingIssues[1]!.id)
    createAction(db, ACTOR, findingIssues[1]!.id, {
      rootCauseId: causes[0]!.id, actionType: 'preventive', description: '清空口径用：把核对要点写进交接单。',
    }, NOW)
    const target = actionRowsOf(causes[0]!.id)[0]!
    sideActionId = target.id
    updateAction(db, ACTOR, target.id, { executionNote: '先落一份执行说明。' }, NOW)
    transitionAction(db, ACTOR, target.id, { to: 'in_progress' }, NOW)
    // 空串（含纯空白）＝不动已有说明——与「显式 null 才清空」对称（R14（第 14 轮）规格轴存疑②）
    transitionAction(db, ACTOR, target.id, { to: 'completed', executionNote: '   ' }, NOW)
    let [row] = db.select().from(correctiveAction).where(eq(correctiveAction.id, target.id)).limit(1).all()
    expect(row!.executionStatus).toBe('completed')
    expect(row!.executionNote).toBe('先落一份执行说明。') // 空串没有清掉
    // 对称的另一侧一并钉住：显式 null 才清空（updateAction 既有口径）
    updateAction(db, ACTOR, target.id, { executionNote: null }, NOW)
    ;[row] = db.select().from(correctiveAction).where(eq(correctiveAction.id, target.id)).limit(1).all()
    expect(row!.executionNote).toBeNull()
  })

  it('证据下载路径归属校验：文件不属于路径中的措施标识——404 可读原因；正确归属仍可打开', () => {
    // 给上一用例的措施传一条证据，再借主链问题（已关闭）的措施标识打开——归属不符被拒
    expect(sideActionId).toBeGreaterThan(0)
    const uploaded = uploadActionEvidence(db, ACTOR, sideActionId, {
      originalName: '归属校验证据.txt', mediaType: 'text/plain',
      data: Buffer.from('路径归属校验用执行证据。', 'utf8'),
    }, NOW)
    const f0Causes = rootCauseRowsOf(findingIssues[0]!.id)
    const f0Main = actionRowsOf(f0Causes[0]!.id)[0]!
    expect(f0Main.id).not.toBe(sideActionId)
    expect(() => openActionEvidence(db, ACTOR, f0Main.id, uploaded.fileId)).toThrow(ActionNotFound)
    expect(() => openActionEvidence(db, ACTOR, f0Main.id, uploaded.fileId)).toThrow(/不属于措施/)
    // 正确归属仍可打开（返回带归属的受控路径）
    const opened = openActionEvidence(db, ACTOR, sideActionId, uploaded.fileId, 'inline')
    expect(opened.actionId).toBe(sideActionId)
    expect(opened.issueId).toBe(findingIssues[1]!.id)
  })
})
