// 检查单实例执行基础服务的服务层测试（M2（里程碑 2，计划与执行）工单 05）。
// 覆盖票面验收里服务层能验的各条：
// - 队列两页（EXEC-01、EXEC-02）：可见范围（负责人/分工成员/持 plan.write 者全量/无关审计员看不到）、
//   两页口径（pending＝not_started/filling/returned、done＝first_submitted_at 非空）、D11 退回补充同现两页；
// - 评估读取：详情头部与在范围检查项（键、显示编号、来源快照＝实例快照而非现行条款、检查说明、分工）；
//   非任务成员且无 plan.write 的查看被拒（EXEC-03 的查看口径）；
// - 结论分域：标准五态、内部三态、混域 400、不适用必填理由（400 与成功路径）、库约束兜底（直改被库拒绝）；
// - 逐项字段与锁版（D8）：打开页面/改派/追加临时项/非实质保存不锁版；首次实质保存写 first_filled_at 并转
//   filling；清空内容不解锁；保存后读回一致；
// - 编辑权限：非分工人（含组长、负责人、管理员）保存得 403 并说明（ExecutionDenied）；
// - 改派（EXEC-03、义务④）：负责人或组长可改派、限任务成员、整专业授权校验（无授权/非成员）、记事件、幂等；
// - 自动保存与并发（EXEC-12）：updated_revision 不符 400「内容已被他人更新，请重新载入」；
//   旧版本号保存 400「检查单已换版，请重新载入」；
// - 执行前版本更新（义务①，D9 懒换版）：已锁版不换版（newerVersionAvailable 提示）；未填写加载即换版
//   （版本更新、事件快照、来源快照刷新、临时项保留、同任务各单独立）；换版后旧版本号保存被拒；
//   自制检查单修订流程生效新版（新增项默认分工＝负责人、移除项转 is_active 假、键匹配保留分工）；
// - 临时检查项（EXEC-18）：键 T:<序号> 只增不减（含 is_active 假的行）、必填理由、追加人记录、三态分域、
//   换版保留；
// - 撤回与复活对临时项的保护（R11（第 11 轮）存疑③约束前置）：带临时项的未填写实例撤回被拒并给可读原因。
// 版本清单消费：换版判断与 newerVersionAvailable 都走 M1（里程碑 1，检查单）读模型函数 listChecklistVersions。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m2-exec.db 与存档目录 data/test-m2-exec-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据照工单 04 的下发链构造：发布真实 ORG（组织）分册并生成标准检查单（22 张）→ 建批次（4 张预挂行）
// 走完审批发布 → 任务、成员、负责人 → 模板转单审批生效 → 下发 4 行得 4 个实例。
// 实例分工：ex11（ORG（组织）1.1，负责人兼组长史国向）、ex12（ORG（组织）1.2，张志明）、ex13（ORG（组织）1.3，于晓晨）、
// exTpl（自制检查单，于晓晨，内部项 C:1）。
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
  appUser, assessment, auditItem, auditorAuthorization, businessEvent,
  checklist, checklistExecution, checklistItem, checklistVersion, organization, planChecklist,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createTemplate, publishTemplate, saveTemplateDraft } from '../server/utils/checklist-template-service'
import { createRevision, reviewVersion, saveDraftVersion, submitVersion } from '../server/utils/custom-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import {
  assignOwner, dispatch, ensureTask, instantiatePlanTemplate, setMembers, updateSchedule, withdraw,
} from '../server/utils/task-dispatch-service'
import {
  appendTemporaryItem, ExecutionDenied, ExecutionNotFound, ExecutionRejected, getExecutionDetail,
  listQueue, reassignItem, refreshToEffectiveVersion, saveAssessment, temporaryDisplayNo,
} from '../server/utils/execution-service'
import { listChecklistVersions } from '../server/utils/checklist-query-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m2-exec.db'
const UPLOADS = 'data/test-m2-exec-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m2-exec）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m2-exec')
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

// 操作人与分工人（种子账号）：演示管理员持 plan.write（无 ORG（组织）授权——正好当无授权的被拒用例）；
// 史国向是组长兼 ORG（组织）1.1 负责人；张志明有 ORG（组织）授权；于晓晨只有 FLT（飞行）授权。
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
const SHI = actorOf('shiguoxiang')
const ZHANG = actorOf('zhangzhiming')
const YU = actorOf('yuxiaochen')
const HEJIA = actorOf('hejia')
const NOW = '2026-11-26T08:00:00.000Z' // 中国时区 2026-11-26 16:00；「今天」＝2026-11-26

// ---------- 公共小助手 ----------

const orgIdByCode = (code: string) => {
  const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
  if (!row) throw new Error(`组织 ${code} 不存在`)
  return row.id
}
/** 标准检查单（编号如 ORG（组织）1.1）的标识与其当前生效版本 */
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
const itemsOf = (executionId: number) =>
  db.select().from(assessment).where(eq(assessment.executionId, executionId)).all()
const activeSorted = (executionId: number, sourceType?: 'standard' | 'internal' | 'temporary') =>
  itemsOf(executionId).filter((r) => r.isActive && (sourceType === undefined || r.sourceType === sourceType))
    .sort((a, b) => a.sortOrder - b.sortOrder)
const itemRow = (executionId: number, itemKey: string) => {
  const [row] = db.select().from(assessment)
    .where(and(eq(assessment.executionId, executionId), eq(assessment.itemKey, itemKey))).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 没有检查项 ${itemKey}`)
  return row
}
const eventsOf = (objectType: string, objectId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId)))
    .orderBy(businessEvent.id).all()
const versionIdOf = (checklistId: number, revisionNo: number) => {
  const [row] = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, checklistId), eq(checklistVersion.revisionNo, revisionNo))).limit(1).all()
  if (!row) throw new Error(`检查单 ${checklistId} 没有第 ${revisionNo} 版`)
  return row.id
}
/** 直插一条专业授权（被拒用例的现场构造；返回行标识便于清理） */
function insertAuthorization(input: { userId: number; disciplineCode: string; validFrom: string; validUntil: string; status: string; basis: string }): number {
  const [row] = db.insert(auditorAuthorization).values({
    userId: input.userId, disciplineCode: input.disciplineCode,
    validFrom: input.validFrom, validUntil: input.validUntil, status: input.status,
    basis: input.basis, grantedBy: adminId, grantedAt: NOW,
  }).returning({ id: auditorAuthorization.id }).all()
  return row!.id
}

// ---------- 数据准备：发布真实分册、生成标准检查单、批次与下发链（照工单 04 的构造） ----------

const NJ = 'NJFGS' // 南京分公司
let row11 = 0
let row12 = 0
let row13 = 0
let rowTpl = 0
let templateId = 0
/** 四个执行实例（下发生成） */
let ex11 = 0
let ex12 = 0
let ex13 = 0
let exTpl = 0
/** 任务标识 */
let taskId = 0

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  // 内部项模板（转单后检查单有一个自定义项 C:1）
  const tpl = createTemplate(db, ACTOR, { name: '执行用内部项模板' }, NOW)
  saveTemplateDraft(db, ACTOR, tpl.templateId, {
    name: '执行用内部项模板',
    items: [{ sourceType: 'internal', requirementText: '执行用内部检查项：核对演示链路。' }],
  }, NOW)
  publishTemplate(db, ACTOR, tpl.templateId, NOW)
  templateId = tpl.templateId

  // 主链批次（2027-03）：E1 南京 SA（系统审计）ORG（组织），预挂 3 张标准检查单＋1 张模板
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（执行）' }, NOW).batchId
  const e1Id = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（执行）', auditedUnitId: orgIdByCode(NJ),
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1Id, [
    { checklistId: stdChecklist('ORG 1.1').id },
    { checklistId: stdChecklist('ORG 1.2').id },
    { checklistId: stdChecklist('ORG 1.3').id },
    { templateId },
  ], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)
  const rows = db.select().from(planChecklist).where(eq(planChecklist.planEntryId, e1Id)).orderBy(planChecklist.id).all()
  row11 = rows[0]!.id
  row12 = rows[1]!.id
  row13 = rows[2]!.id
  rowTpl = rows[3]!.id

  // 任务、成员、负责人与下发（史国向、张志明各管标准单——于晓晨没有 ORG（组织）授权，只管转单后的自制检查单）
  taskId = ensureTask(db, ACTOR, e1Id, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id, YU.id], NOW)
  updateSchedule(db, ACTOR, taskId, {
    leaderId: SHI.id,
    dates: { [String(row11)]: '2027-03-10', [String(row12)]: '2027-03-11', [String(row13)]: '2027-03-12', [String(rowTpl)]: '2027-03-13' },
  }, NOW)
  assignOwner(db, ACTOR, taskId, row11, SHI.id, NOW)
  assignOwner(db, ACTOR, taskId, row12, ZHANG.id, NOW)
  assignOwner(db, ACTOR, taskId, row13, ZHANG.id, NOW)
  assignOwner(db, ACTOR, taskId, rowTpl, YU.id, NOW)
  expect(dispatch(db, ACTOR, taskId, [row11, row12, row13], NOW).dispatchedCount).toBe(3)
  ex11 = executionOfRow(row11).id
  ex12 = executionOfRow(row12).id
  ex13 = executionOfRow(row13).id
  // 模板行转单、转出的检查单审批生效后下发（第 4 个实例）
  const converted = instantiatePlanTemplate(db, ACTOR, taskId, rowTpl, undefined, NOW)
  submitVersion(db, ACTOR, converted.checklistId, 1, NOW)
  reviewVersion(db, ACTOR, converted.checklistId, 1, { decision: 'approve' }, NOW)
  expect(dispatch(db, ACTOR, taskId, [rowTpl], NOW).dispatchedCount).toBe(1)
  exTpl = executionOfRow(rowTpl).id
})

// ———————————————— 队列两页（工单 05 验收第 1 条） ————————————————

describe('工单 05：队列两页（可见范围与两页口径）', () => {
  it('持 plan.write 者全量：四个实例都在待实施页，进度 0/N、状态未开始', () => {
    const pending = listQueue(db, { view: 'pending', actor: ACTOR }, NOW)
    expect(pending.items).toHaveLength(4)
    const first = pending.items.find((r) => r.executionId === ex11)!
    expect(first).toMatchObject({
      status: 'not_started', statusLabel: '未开始', returned: false,
      taskCode: 'AP-2026-001', unitName: '南京分公司', auditType: 'SA',
      checklistCode: 'ORG 1.1', versionRevisionNo: 1,
      ownerId: SHI.id, ownerName: '史国向', scheduledDate: '2027-03-10',
      assessedCount: 0,
    })
    expect(first.totalCount).toBeGreaterThan(0)
    expect(pending.items.find((r) => r.executionId === exTpl)!.totalCount).toBe(1) // 自制检查单只有 C:1 一项
  })

  it('任务成员看全任务的单（规格「权限与菜单」：按任务成员与分工过滤）：史国向/张志明/于晓晨各见四张；无关审计员一张也看不到', () => {
    const allFour = () => [ex11, ex12, ex13, exTpl].sort((a, b) => a - b)
    expect(listQueue(db, { view: 'pending', actor: SHI }, NOW).items.map((r) => r.executionId).sort()).toEqual(allFour())
    expect(listQueue(db, { view: 'pending', actor: ZHANG }, NOW).items.map((r) => r.executionId).sort()).toEqual(allFour())
    expect(listQueue(db, { view: 'pending', actor: YU }, NOW).items.map((r) => r.executionId).sort()).toEqual(allFour())
    expect(listQueue(db, { view: 'pending', actor: HEJIA }, NOW).items).toHaveLength(0)
  })

  it('已实施页为空（还没有提交过的实例）', () => {
    expect(listQueue(db, { view: 'done', actor: ACTOR }, NOW).items).toHaveLength(0)
  })

  it('D11：退回补充的实例同时出现在两页（待实施标「退回补充」、已实施完成事实保留）', () => {
    // 现场把 ORG（组织）1.1 的实例推到「退回补充」态（状态本身由工单 07 的复核产生，这里只验两页口径）
    db.update(checklistExecution).set({ status: 'returned', firstSubmittedAt: '2026-11-26T02:00:00.000Z' })
      .where(eq(checklistExecution.id, ex11)).run()
    const returned = listQueue(db, { view: 'pending', actor: ACTOR }, NOW).items.find((r) => r.executionId === ex11)!
    expect(returned).toMatchObject({ status: 'returned', returned: true, statusLabel: '退回补充' })
    expect(listQueue(db, { view: 'done', actor: ACTOR }, NOW).items.map((r) => r.executionId)).toContain(ex11)
    // 还原（后续用例继续用未开始的口径）
    db.update(checklistExecution).set({ status: 'not_started', firstSubmittedAt: null })
      .where(eq(checklistExecution.id, ex11)).run()
    expect(listQueue(db, { view: 'done', actor: ACTOR }, NOW).items).toHaveLength(0)
  })
})

// ———————————————— 评估读取（验收第 2 条） ————————————————

describe('工单 05：评估读取（详情、快照与查看权限）', () => {
  it('详情头部与在范围检查项：键、显示编号、来源与性质、来源内容快照、检查说明、分工（默认＝负责人）', () => {
    const detail = getExecutionDetail(db, ex11, { refreshVersion: true }, SHI, NOW)
    expect(detail).toMatchObject({
      executionId: ex11, status: 'not_started', statusLabel: '未开始', editable: true,
      taskId, taskCode: 'AP-2026-001', unitName: '南京分公司', auditType: 'SA',
      ownerId: SHI.id, ownerName: '史国向', scheduledDate: '2027-03-10',
      checklist: { code: 'ORG 1.1' }, version: { revisionNo: 1 },
      versionLocked: false, submissionCount: 0,
    })
    expect(detail.viewer).toMatchObject({ isOwner: true, isLeader: true, canReassign: true, canAppendTemporary: true, canSubmit: true })
    const composition = db.select().from(checklistItem)
      .where(eq(checklistItem.checklistVersionId, stdChecklist('ORG 1.1').versionId)).all()
    expect(detail.items).toHaveLength(composition.length)
    const first = detail.items[0]!
    expect(first.itemKey).toBe('S:ORG 1.1.1')
    expect(first.displayNo).toBe('ORG 1.1.1')
    expect(first.sourceType).toBe('standard')
    const [lib] = db.select().from(auditItem).where(and(eq(auditItem.code, 'ORG 1.1.1'), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
    // 独立真值＝条款库现行行：来源内容快照与下发时一致
    expect(first.source).toMatchObject({ code: 'ORG 1.1.1', nature: lib!.nature, discipline: 'ORG', textEn: lib!.textEn })
    expect(first.assigneeId).toBe(SHI.id)
    expect(first.canEdit).toBe(true)
    expect(first.conclusion).toBeNull()
  })

  it('历史版本的来源内容读实例快照，不读现行条款：条款库行被改后详情仍显示下发时的快照', () => {
    const [lib] = db.select().from(auditItem).where(and(eq(auditItem.code, 'ORG 1.1.1'), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
    const snapshotBefore = getExecutionDetail(db, ex11, { refreshVersion: false }, SHI, NOW).items[0]!.source.textEn
    expect(snapshotBefore).toBe(lib!.textEn)
    db.update(auditItem).set({ textEn: 'CURRENT LIBRARY TEXT CHANGED (should not leak into the instance snapshot).' })
      .where(eq(auditItem.id, lib!.id)).run()
    const after = getExecutionDetail(db, ex11, { refreshVersion: false }, SHI, NOW).items[0]!.source.textEn
    expect(after).toBe(snapshotBefore) // 快照不随现行条款变
    db.update(auditItem).set({ textEn: snapshotBefore }).where(eq(auditItem.id, lib!.id)).run()
  })

  it('查看权限（EXEC-03）：任务成员与负责人可看；非成员且无 plan.write 的审计员被拒（403）；管理员（plan.write）可看', () => {
    expect(getExecutionDetail(db, ex11, { refreshVersion: false }, ZHANG, NOW).executionId).toBe(ex11) // 任务成员
    expect(getExecutionDetail(db, ex11, { refreshVersion: false }, ACTOR, NOW).executionId).toBe(ex11) // plan.write
    expect(() => getExecutionDetail(db, ex11, { refreshVersion: false }, HEJIA, NOW)).toThrow(ExecutionDenied)
    expect(() => getExecutionDetail(db, 999999, { refreshVersion: false }, ACTOR, NOW)).toThrow(ExecutionNotFound)
  })
})

// ———————————————— 结论分域（验收第 3 条） ————————————————

describe('工单 05：结论分域与不适用理由（被拒路径）', () => {
  it('标准项混入三态结论被拒（400，可读原因）；内部项混入五态同样被拒', () => {
    const key = activeSorted(ex11)[0]!.itemKey
    expect(() => saveAssessment(db, SHI, ex11, key, {
      updatedRevision: itemRow(ex11, key).updatedRevision, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      conclusion: 'conforming',
    }, NOW)).toThrow(/标准来源限五态/)
    expect(() => saveAssessment(db, YU, exTpl, 'C:1', {
      updatedRevision: itemRow(exTpl, 'C:1').updatedRevision, checklistVersionId: reloadExecution(exTpl).checklistVersionId,
      conclusion: 'documented_only',
    }, NOW)).toThrow(/内部与临时项限三态/)
  })

  it('标准项「不适用」没填理由被拒（400）', () => {
    const key = activeSorted(ex11)[0]!.itemKey
    expect(() => saveAssessment(db, SHI, ex11, key, {
      updatedRevision: itemRow(ex11, key).updatedRevision, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      conclusion: 'not_applicable', assessedOn: '2027-03-10',
    }, NOW)).toThrow(/不适用理由/)
  })

  it('库约束兜底：绕过服务层把标准项结论改成三态、给不适用清理由，都被库拒绝', () => {
    const key = activeSorted(ex11)[0]!.itemKey
    const row = itemRow(ex11, key)
    // 结论分域（ck_assessment_conclusion_domain）：结论为空时直改三态即被拦
    expect(() => db.update(assessment).set({ conclusion: 'conforming' }).where(eq(assessment.id, row.id)).run())
      .toThrow(/CHECK|constraint/)
    // 不适用理由（ck_assessment_na_reason）：先带理由改成不适用（库放行），再清理由即被拦
    db.update(assessment).set({ conclusion: 'not_applicable', notApplicableReason: '约束兜底用例的现场理由', assessedOn: '2027-03-10' })
      .where(eq(assessment.id, row.id)).run()
    expect(() => db.update(assessment).set({ notApplicableReason: null }).where(eq(assessment.id, row.id)).run())
      .toThrow(/CHECK|constraint/)
    // 还原为未评估（后续锁版用例从干净状态开始）
    db.update(assessment).set({ conclusion: null, notApplicableReason: null, assessedOn: null })
      .where(eq(assessment.id, row.id)).run()
  })

  it('临时项也走三态：五态结论在临时行上被拒（400）', () => {
    const created = appendTemporaryItem(db, YU, ex13, { requirementText: '临时核对项。', appendReason: '现场发现需要补充核对' }, NOW)
    expect(created.itemKey).toBe('T:1')
    expect(() => saveAssessment(db, YU, ex13, 'T:1', {
      updatedRevision: created.updatedRevision, checklistVersionId: reloadExecution(ex13).checklistVersionId,
      conclusion: 'documented_only',
    }, NOW)).toThrow(/内部与临时项限三态/)
  })
})

// ———————————————— 编辑权限（验收第 5 条） ————————————————

describe('工单 05：编辑权限（仅当前分工人可保存）', () => {
  it('负责人、组长、管理员保存别人的分工项都得 403 并说明；分工人本人可以', () => {
    const key = activeSorted(ex11)[0]!.itemKey
    const revision = itemRow(ex11, key).updatedRevision
    const deniedPayload = { updatedRevision: revision, checklistVersionId: stdChecklist('ORG 1.1').versionId, comment: '不该保存成功' }
    expect(() => saveAssessment(db, ZHANG, ex11, key, deniedPayload, NOW)).toThrow(ExecutionDenied)
    expect(() => saveAssessment(db, ZHANG, ex11, key, deniedPayload, NOW)).toThrow(/当前分工人/)
    expect(() => saveAssessment(db, ACTOR, ex11, key, deniedPayload, NOW)).toThrow(ExecutionDenied)
    // 负责人（史国向）保存于晓晨分工的自制检查单项也得 403——他人含负责人
    expect(() => saveAssessment(db, SHI, exTpl, 'C:1', {
      updatedRevision: itemRow(exTpl, 'C:1').updatedRevision,
      checklistVersionId: reloadExecution(exTpl).checklistVersionId, comment: 'x',
    }, NOW)).toThrow(/当前分工人/)
    // 分工人本人的空保存（非实质）可以：修订号加一、不写实质内容、不锁版
    const saved = saveAssessment(db, SHI, ex11, key, {
      updatedRevision: revision, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      conclusion: null, comment: null,
    }, NOW)
    expect(saved.updatedRevision).toBe(revision + 1)
    expect(reloadExecution(ex11).firstFilledAt).toBeNull()
  })
})

// ———————————————— 改派分工（验收第 5 条后半） ————————————————

describe('工单 05：改派分工（负责人/组长、任务成员、整专业授权）', () => {
  const secondKeyOf = (executionId: number) => activeSorted(executionId)[1]!.itemKey

  it('负责人改派给有授权的任务成员：分工更新、修订号加一、记 assignment_changed 事件；改派后新分工人出现在队列', () => {
    const key = secondKeyOf(ex11)
    const row = itemRow(ex11, key)
    const eventsBefore = eventsOf('checklist_execution', ex11).length
    const result = reassignItem(db, SHI, ex11, key, ZHANG.id, NOW)
    expect(result).toEqual({ itemKey: key, from: SHI.id, to: ZHANG.id })
    const after = itemRow(ex11, key)
    expect(after.id).toBe(row.id)
    expect(after.assigneeId).toBe(ZHANG.id)
    expect(after.updatedRevision).toBe(row.updatedRevision + 1)
    expect(eventsOf('checklist_execution', ex11)).toHaveLength(eventsBefore + 1)
    const event = eventsOf('checklist_execution', ex11).at(-1)!
    expect(event.action).toBe('assignment_changed')
    expect(JSON.parse(event.contentSnapshotJson!)).toMatchObject({ itemKey: key, from: SHI.id, to: ZHANG.id })
    // 改派后张志明以「分工成员」身份在待实施队列看到这张单
    expect(listQueue(db, { view: 'pending', actor: ZHANG }, NOW).items.map((r) => r.executionId)).toContain(ex11)
    // 改派回史国向（后续用例沿用史国向保存）
    reassignItem(db, SHI, ex11, key, SHI.id, NOW)
  })

  it('组长可改派非本人负责的单；幂等改派（分工人没变）不写库、不记事件', () => {
    const key = secondKeyOf(ex12)
    const eventsBefore = eventsOf('checklist_execution', ex12).length
    expect(reassignItem(db, SHI, ex12, key, ZHANG.id, NOW)).toEqual({ itemKey: key, from: ZHANG.id, to: ZHANG.id })
    expect(eventsOf('checklist_execution', ex12)).toHaveLength(eventsBefore)
    // 真改一次再改回（组长身份的写入路径）
    const result = reassignItem(db, SHI, ex12, key, SHI.id, NOW)
    expect(result).toEqual({ itemKey: key, from: ZHANG.id, to: SHI.id })
    reassignItem(db, SHI, ex12, key, ZHANG.id, NOW)
  })

  it('改派被拒：无整专业授权（于晓晨无 ORG（组织））、不是任务成员（演示管理员）、无权者（张志明改别人的单）', () => {
    const key = secondKeyOf(ex11)
    expect(() => reassignItem(db, SHI, ex11, key, YU.id, NOW)).toThrow(/没有「组织与管理（ORG）」专业的授权记录/)
    expect(() => reassignItem(db, SHI, ex11, key, adminId, NOW)).toThrow(/必须是本任务的成员/)
    expect(() => reassignItem(db, ZHANG, ex11, key, ZHANG.id, NOW)).toThrow(ExecutionDenied)
    expect(() => reassignItem(db, SHI, ex11, 'S:NOPE', ZHANG.id, NOW)).toThrow(ExecutionNotFound)
  })

  it('改派不加锁（D8：调整分工不锁版）', () => {
    expect(reloadExecution(ex11).firstFilledAt).toBeNull()
    const key = secondKeyOf(ex11)
    reassignItem(db, SHI, ex11, key, ZHANG.id, NOW)
    expect(reloadExecution(ex11).firstFilledAt).toBeNull()
    reassignItem(db, SHI, ex11, key, SHI.id, NOW)
  })

  it('改派给「授权当天到期」的人放行（截止日当天算在内——整专业授权的有效期口径）；过期的人被拒', () => {
    const todayAuth = insertAuthorization({ userId: YU.id, disciplineCode: 'ORG', validFrom: '2026-01-01', validUntil: '2026-11-26', status: 'active', basis: '执行测试：当天到期' })
    const key = secondKeyOf(ex11)
    expect(reassignItem(db, SHI, ex11, key, YU.id, NOW)).toMatchObject({ to: YU.id })
    reassignItem(db, SHI, ex11, key, SHI.id, NOW)
    db.update(auditorAuthorization).set({ validUntil: '2026-11-25' }).where(eq(auditorAuthorization.id, todayAuth)).run()
    expect(() => reassignItem(db, SHI, ex11, key, YU.id, NOW)).toThrow(/不在有效期内（授权有效期 2026-01-01 至 2026-11-25，校验日 2026-11-26）/)
    db.delete(auditorAuthorization).where(eq(auditorAuthorization.id, todayAuth)).run()
  })
})

// ———————————————— 逐项字段与锁版（验收第 4 条与 D8） ————————————————

describe('工单 05：逐项字段保存与锁版（D8）', () => {
  const firstKeyOf = (executionId: number) => activeSorted(executionId)[0]!.itemKey

  it('非实质保存不锁版：全空字段的保存不写 first_filled_at、不改状态', () => {
    const key = firstKeyOf(ex11)
    const before = itemRow(ex11, key)
    const saved = saveAssessment(db, SHI, ex11, key, {
      updatedRevision: before.updatedRevision, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      conclusion: null, comment: null, referenceDocuments: [], actions: [], maturity: null,
    }, NOW)
    expect(saved.conclusion).toBeNull()
    expect(reloadExecution(ex11).firstFilledAt).toBeNull()
    expect(reloadExecution(ex11).status).toBe('not_started')
  })

  it('首次实质保存：写 first_filled_at、状态转 filling、字段读回一致、修订号加一', () => {
    const key = firstKeyOf(ex11)
    const before = itemRow(ex11, key)
    const saved = saveAssessment(db, SHI, ex11, key, {
      updatedRevision: before.updatedRevision, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      conclusion: 'documented_only', assessedOn: '2027-03-10',
      comment: '手册已更新但现场作业指导书未同步。',
      referenceDocuments: ['ISM Ed18 §1.2', '公司手册 OM-A 第 3 章'],
      actions: ['建议限期更新作业指导书'],
      maturity: { tier: 'Established', note: '对照判据 C1：已建立流程。' },
    }, NOW)
    expect(saved.conclusion).toBe('documented_only')
    expect(saved.assessedOn).toBe('2027-03-10')
    expect(saved.comment).toBe('手册已更新但现场作业指导书未同步。')
    expect(saved.referenceDocuments).toEqual(['ISM Ed18 §1.2', '公司手册 OM-A 第 3 章'])
    expect(saved.actions).toEqual(['建议限期更新作业指导书'])
    expect(saved.maturity).toEqual({ tier: 'Established', note: '对照判据 C1：已建立流程。' })
    expect(saved.updatedRevision).toBe(before.updatedRevision + 1)
    const execution = reloadExecution(ex11)
    expect(execution.firstFilledAt).toBe(NOW) // 锁版起点（首次成功保存实质评估内容）
    expect(execution.status).toBe('filling')
    // 库里的 JSON（JavaScript 对象表示法）列与读回一致
    const stored = itemRow(ex11, key)
    expect(JSON.parse(stored.referenceDocumentsJson)).toEqual(['ISM Ed18 §1.2', '公司手册 OM-A 第 3 章'])
    expect(JSON.parse(stored.actionsJson)).toEqual(['建议限期更新作业指导书'])
    expect(JSON.parse(stored.maturityJson!)).toEqual({ tier: 'Established', note: '对照判据 C1：已建立流程。' })
    expect(stored.updatedBy).toBe(SHI.id)
  })

  it('清空内容不解锁：全部清空后 first_filled_at 保留、状态仍是 filling', () => {
    const key = firstKeyOf(ex11)
    const before = itemRow(ex11, key)
    saveAssessment(db, SHI, ex11, key, {
      updatedRevision: before.updatedRevision, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      conclusion: null, comment: null, referenceDocuments: [], actions: [], maturity: null,
    }, NOW)
    expect(reloadExecution(ex11).firstFilledAt).toBe(NOW)
    expect(reloadExecution(ex11).status).toBe('filling')
    // 恢复一个结论供「已锁版不换版」用例使用（已锁版状态下保存仍允许——退回补充也走这条路）
    saveAssessment(db, SHI, ex11, key, {
      updatedRevision: before.updatedRevision + 1, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      conclusion: 'documented_only', assessedOn: '2027-03-10', comment: '手册已更新但现场作业指导书未同步。',
    }, NOW)
  })

  it('自动保存并发校验（EXEC-12）：updated_revision 不符得 400「内容已被他人更新，请重新载入」', () => {
    const key = firstKeyOf(ex11)
    const current = itemRow(ex11, key).updatedRevision
    expect(() => saveAssessment(db, SHI, ex11, key, {
      updatedRevision: current - 1, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      comment: '并发冲突的保存',
    }, NOW)).toThrow(/内容已被他人更新，请重新载入/)
    expect(() => saveAssessment(db, SHI, ex11, key, {
      updatedRevision: current + 5, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      comment: '并发冲突的保存',
    }, NOW)).toThrow(/内容已被他人更新，请重新载入/)
  })

  it('日期形状不合法被拒（实际评估日期必须是年-月-日）', () => {
    const key = firstKeyOf(ex11)
    expect(() => saveAssessment(db, SHI, ex11, key, {
      updatedRevision: itemRow(ex11, key).updatedRevision, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      assessedOn: '2027/03/10',
    }, NOW)).toThrow(/年-月-日/)
  })
})

// ———————————————— 临时检查项（验收第 11 条） ————————————————

describe('工单 05：临时检查项（EXEC-18）', () => {
  it('追加：键 T:2（接在分域用例的 T:1 之后）、显示编号 TMP（临时）-2、追加人与理由自动记录、分工默认＝追加人、不锁版', () => {
    const beforeEvents = eventsOf('checklist_execution', ex13).length
    const created = appendTemporaryItem(db, YU, ex13, {
      requirementText: '现场追加：核对应急演练记录完整性。',
      appendReason: '现场发现演练记录存疑，需临时补充核对',
    }, NOW)
    expect(created.itemKey).toBe('T:2')
    expect(created.displayNo).toBe('TMP-2')
    expect(temporaryDisplayNo('T:2')).toBe('TMP-2')
    expect(created.sourceType).toBe('temporary')
    expect(created.source.requirementText).toBe('现场追加：核对应急演练记录完整性。')
    expect(created.appendReason).toBe('现场发现演练记录存疑，需临时补充核对')
    expect(created.appendedBy).toBe(YU.id)
    expect(created.assigneeId).toBe(YU.id)
    expect(created.canEdit).toBe(true)
    expect(reloadExecution(ex13).firstFilledAt).toBeNull() // 追加临时项不锁版（D8）
    expect(reloadExecution(ex13).status).toBe('not_started')
    expect(eventsOf('checklist_execution', ex13)).toHaveLength(beforeEvents + 1)
    const event = eventsOf('checklist_execution', ex13).at(-1)!
    expect(event.action).toBe('temporary_appended')
    expect(JSON.parse(event.contentSnapshotJson!)).toMatchObject({ itemKey: 'T:2', displayNo: 'TMP-2' })
  })

  it('序号只增不减（含 is_active 假的行）：直改 T:1 为假后追加得到 T:3', () => {
    db.update(assessment).set({ isActive: false }).where(and(eq(assessment.executionId, ex13), eq(assessment.itemKey, 'T:1'))).run()
    const created = appendTemporaryItem(db, YU, ex13, { requirementText: '第三条临时项。', appendReason: '第三条现场追加' }, NOW)
    expect(created.itemKey).toBe('T:3')
    expect(itemsOf(ex13).filter((r) => r.sourceType === 'temporary')).toHaveLength(3)
    // 恢复 T:1（换版保留用例与撤回保护用例都要用）
    db.update(assessment).set({ isActive: true }).where(and(eq(assessment.executionId, ex13), eq(assessment.itemKey, 'T:1'))).run()
  })

  it('必填校验：没有检查要求或没有追加理由都被拒；非任务成员不能追加（403）', () => {
    expect(() => appendTemporaryItem(db, YU, ex13, { appendReason: '只有理由' }, NOW)).toThrow(/检查要求/)
    expect(() => appendTemporaryItem(db, YU, ex13, { requirementText: '只有要求' }, NOW)).toThrow(/追加理由/)
    expect(() => appendTemporaryItem(db, HEJIA, ex13, { requirementText: 'x', appendReason: 'y' }, NOW)).toThrow(ExecutionDenied)
  })
})

// ———————————————— 撤回与复活对临时项的保护（R11（第 11 轮）存疑③约束前置） ————————————————

describe('工单 05：撤回与复活对临时项的保护（票面新增验收项）', () => {
  it('带临时项的未填写实例：撤回被拒并给可读原因，实例与临时项原样保留（两条允许路径取「撤回被拒」）', () => {
    expect(reloadExecution(ex13).status).toBe('not_started')
    expect(reloadExecution(ex13).firstFilledAt).toBeNull()
    const before = itemsOf(ex13).map((r) => r.id)
    expect(() => withdraw(db, ACTOR, ex13, NOW)).toThrow(/临时检查项/)
    // 状态与临时项原样：撤回没有发生（无需复活）
    expect(reloadExecution(ex13).status).toBe('not_started')
    expect(itemsOf(ex13).map((r) => r.id)).toEqual(before)
    expect(itemsOf(ex13).filter((r) => r.sourceType === 'temporary' && r.isActive)).toHaveLength(3)
  })
})

// ———————————————— 执行前版本更新（验收第 9—10 条，义务①、D9） ————————————————

describe('工单 05：执行前版本更新（懒换版与锁版）', () => {
  it('已锁版实例不换版：ORG（组织）1.1 出第 2 版后，已填写的 ORG（组织）1.1 实例沿用第 1 版并提示有新版本（同任务各单独立之一）', () => {
    expect(reloadExecution(ex11).firstFilledAt).not.toBeNull() // 前面的字段保存已锁版
    db.update(auditItem).set({ textEn: 'ORG 1.1.1 library text updated for the version-refresh scenario.' })
      .where(and(eq(auditItem.code, 'ORG 1.1.1'), eq(auditItem.versionCode, 'Ed18R1'))).run()
    expect(syncStandardChecklists(db, ACTOR, NOW)).toMatchObject({ updated: 1 })
    expect(stdChecklist('ORG 1.1').revisionNo).toBe(2)
    const before = reloadExecution(ex11)
    const detail = getExecutionDetail(db, ex11, { refreshVersion: true }, ACTOR, NOW)
    expect(detail.version.revisionNo).toBe(1) // 沿用旧版
    expect(detail.versionLocked).toBe(true)
    expect(detail.newerVersionAvailable).toBe(true) // 页面提示「已锁版沿用旧版」
    expect(reloadExecution(ex11).checklistVersionId).toBe(before.checklistVersionId)
    expect(eventsOf('checklist_execution', ex11).some((e) => e.action === 'version_updated')).toBe(false)
    // 已锁版实例的快照内容也不随现行条款变（仍是下发时的内容）
    expect(detail.items[0]!.source.textEn).not.toBe('ORG 1.1.1 library text updated for the version-refresh scenario.')
  })

  it('未填写实例懒换版：ORG（组织）1.2 出第 2 版后，加载即事务内换版（版本更新、评估行重建、来源快照刷新、临时项保留、记事件）', () => {
    // 先在未换版前给 ORG（组织）1.2 的实例追加临时项（换版重建时必须保留——义务①；序号按实例分配，本实例还没有临时项）
    const temp = appendTemporaryItem(db, ZHANG, ex12, { requirementText: '换版保留用例的临时项。', appendReason: '验证换版保留' }, NOW)
    expect(temp.itemKey).toBe('T:1')
    const keptRowBefore = activeSorted(ex12, 'standard')[0]!
    const eventsBefore = eventsOf('checklist_execution', ex12).length

    db.update(auditItem).set({ textEn: 'ORG 1.2.1 library text updated for the lazy-refresh scenario.' })
      .where(and(eq(auditItem.code, 'ORG 1.2.1'), eq(auditItem.versionCode, 'Ed18R1'))).run()
    expect(syncStandardChecklists(db, ACTOR, NOW)).toMatchObject({ updated: 1 })
    const fresh = stdChecklist('ORG 1.2')
    expect(fresh.revisionNo).toBe(2)

    const detail = getExecutionDetail(db, ex12, { refreshVersion: true }, ACTOR, NOW)
    expect(detail.version.revisionNo).toBe(2)
    expect(detail.versionLocked).toBe(false)
    expect(detail.newerVersionAvailable).toBe(false) // 已是最新
    expect(reloadExecution(ex12).checklistVersionId).toBe(fresh.versionId)
    // 事件：version_updated（快照存前后版本与范围变化）
    const events = eventsOf('checklist_execution', ex12)
    expect(events).toHaveLength(eventsBefore + 1)
    const refreshEvent = events.at(-1)!
    expect(refreshEvent.action).toBe('version_updated')
    const snapshot = JSON.parse(refreshEvent.contentSnapshotJson!) as {
      before: { revisionNo: number | null }; after: { revisionNo: number }; kept: number; removed: number; added: number; temporaryKept: number
    }
    expect(snapshot.before.revisionNo).toBe(1)
    expect(snapshot.after.revisionNo).toBe(2)
    expect(snapshot.temporaryKept).toBe(1)
    expect(snapshot.kept).toBeGreaterThan(0)
    expect(snapshot.removed).toBe(0)
    expect(snapshot.added).toBe(0)
    // 键匹配保留：同一行的 id、分工不变；来源快照刷新为新版内容（textEn 换成条款库新值）
    const keptRowAfter = itemRow(ex12, keptRowBefore.itemKey)
    expect(keptRowAfter.id).toBe(keptRowBefore.id)
    expect(keptRowAfter.isActive).toBe(true)
    expect(keptRowAfter.assigneeId).toBe(ZHANG.id)
    const keptSource = JSON.parse(keptRowAfter.sourceSnapshotJson) as { textEn: string | null }
    expect(keptSource.textEn).toBe('ORG 1.2.1 library text updated for the lazy-refresh scenario.')
    // 临时项保留：行不变、追加理由与追加人原样、顺序排在组成项之后
    const tempAfter = itemRow(ex12, temp.itemKey)
    expect(tempAfter.isActive).toBe(true)
    expect(tempAfter.assigneeId).toBe(ZHANG.id)
    expect(tempAfter.appendReason).toBe('验证换版保留')
    expect(tempAfter.sortOrder).toBe(Math.max(...itemsOf(ex12).filter((r) => r.isActive).map((r) => r.sortOrder)))
  })

  it('换版后带旧版本号保存得 400「检查单已换版，请重新载入」（D9 乐观校验）', () => {
    const key = activeSorted(ex12, 'standard')[0]!.itemKey
    const oldVersionId = versionIdOf(reloadExecution(ex12).checklistId, 1)
    expect(() => saveAssessment(db, ZHANG, ex12, key, {
      updatedRevision: itemRow(ex12, key).updatedRevision,
      checklistVersionId: oldVersionId,
      comment: '旧版本号的保存',
    }, NOW)).toThrow(/检查单已换版，请重新载入/)
    // 同任务各单独立之二：ORG（组织）1.3 没有出新版，实例仍是第 1 版，保存不受 ORG（组织）1.1/1.2 换版影响
    expect(getExecutionDetail(db, ex13, { refreshVersion: true }, ZHANG, NOW).version.revisionNo).toBe(1)
    const key13 = activeSorted(ex13, 'standard')[0]!.itemKey
    expect(saveAssessment(db, ZHANG, ex13, key13, {
      updatedRevision: itemRow(ex13, key13).updatedRevision,
      checklistVersionId: stdChecklist('ORG 1.3').versionId,
      comment: '同任务其他单换版不影响这张',
    }, NOW).comment).toBe('同任务其他单换版不影响这张')
  })

  it('refreshToEffectiveVersion 直调：未锁版且已是最新版本时 changed 为假、不记事件；已锁版实例直调也不换', () => {
    const eventsBefore = eventsOf('checklist_execution', ex12).length
    const outcome = refreshToEffectiveVersion(db, reloadExecution(ex12), NOW, ACTOR)
    expect(outcome.changed).toBe(false)
    expect(eventsOf('checklist_execution', ex12)).toHaveLength(eventsBefore)
    const locked = refreshToEffectiveVersion(db, reloadExecution(ex11), NOW, ACTOR)
    expect(locked.changed).toBe(false)
  })
})

// ———————————————— 自制检查单的新版换版（新增项默认负责人、移除项转假） ————————————————

describe('工单 05：自制检查单修订生效后的实例换版（新增项、移除项）', () => {
  it('新增项：第 2 版增加 C:2——换版后 C:2 建行且分工默认＝负责人（不是触发加载的人），C:1 保留分工', () => {
    const tplChecklistId = reloadExecution(exTpl).checklistId
    createRevision(db, ACTOR, tplChecklistId, NOW)
    saveDraftVersion(db, ACTOR, tplChecklistId, 2, {
      name: '执行用内部项模板（修订 2）',
      items: [
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '执行用内部检查项：核对演示链路。' },
        { sourceType: 'internal', requirementText: '新增的自定义检查项：核对备用链路。' },
      ],
    }, NOW)
    submitVersion(db, ACTOR, tplChecklistId, 2, NOW)
    reviewVersion(db, ACTOR, tplChecklistId, 2, { decision: 'approve' }, NOW)

    const outcome = refreshToEffectiveVersion(db, reloadExecution(exTpl), NOW, ACTOR) // 由管理员触发加载
    expect(outcome.changed).toBe(true)
    expect(outcome.kept).toBe(1)
    expect(outcome.added).toBe(1)
    expect(outcome.removed).toBe(0)
    expect(reloadExecution(exTpl).checklistVersionId).toBe(versionIdOf(tplChecklistId, 2))
    const c1 = itemRow(exTpl, 'C:1')
    const c2 = itemRow(exTpl, 'C:2')
    expect(c1.isActive).toBe(true)
    expect(c1.assigneeId).toBe(YU.id) // 键匹配保留分工
    expect(c2.isActive).toBe(true)
    expect(c2.assigneeId).toBe(YU.id) // 新增项分工默认＝负责人（于晓晨），不是触发换版的管理员
    const c2Source = JSON.parse(c2.sourceSnapshotJson) as { requirementText: string | null }
    expect(c2Source.requirementText).toBe('新增的自定义检查项：核对备用链路。')
    expect(eventsOf('checklist_execution', exTpl).at(-1)!.action).toBe('version_updated')
  })

  it('移除项：第 3 版删掉 C:1——换版后 C:1 转 is_active 假（行保留、退出执行范围）、C:2 保留', () => {
    const tplChecklistId = reloadExecution(exTpl).checklistId
    createRevision(db, ACTOR, tplChecklistId, NOW)
    saveDraftVersion(db, ACTOR, tplChecklistId, 3, {
      name: '执行用内部项模板（修订 3）',
      items: [{ itemKey: 'C:2', sourceType: 'internal', requirementText: '新增的自定义检查项：核对备用链路。' }],
    }, NOW)
    submitVersion(db, ACTOR, tplChecklistId, 3, NOW)
    reviewVersion(db, ACTOR, tplChecklistId, 3, { decision: 'approve' }, NOW)

    const detail = getExecutionDetail(db, exTpl, { refreshVersion: true }, ACTOR, NOW)
    expect(detail.version.revisionNo).toBe(3)
    expect(detail.items.map((i) => i.itemKey)).toEqual(['C:2']) // 在范围检查项只剩 C:2
    const c1 = itemRow(exTpl, 'C:1')
    expect(c1.isActive).toBe(false) // 移除的转假（行保留）
    const c2 = itemRow(exTpl, 'C:2')
    expect(c2.isActive).toBe(true)
    // 队列进度分母只数在范围项
    expect(listQueue(db, { view: 'pending', actor: ACTOR }, NOW).items.find((r) => r.executionId === exTpl)!.totalCount).toBe(1)
  })

  it('内部项三态保存成功（非标准项的结论域）：符合＋说明＋日期，读回一致并锁版', () => {
    expect(reloadExecution(exTpl).firstFilledAt).toBeNull()
    const saved = saveAssessment(db, YU, exTpl, 'C:2', {
      updatedRevision: itemRow(exTpl, 'C:2').updatedRevision,
      checklistVersionId: reloadExecution(exTpl).checklistVersionId,
      conclusion: 'conforming', assessedOn: '2027-03-13', comment: '备用链路核对无误。',
    }, NOW)
    expect(saved.conclusion).toBe('conforming')
    expect(saved.comment).toBe('备用链路核对无误。')
    expect(reloadExecution(exTpl).firstFilledAt).not.toBeNull()
    expect(reloadExecution(exTpl).status).toBe('filling')
  })
})

// ———————————————— 不适用成功路径与理由约束（补验收第 3 条的保存侧） ————————————————

describe('工单 05：不适用的成功路径（理由入库）与理由约束', () => {
  it('结论不适用＋理由：保存并读回一致；理由入库后清空理由被库拒绝（ck_assessment_na_reason 兜底）', () => {
    const key = activeSorted(ex13, 'standard')[0]!.itemKey
    const saved = saveAssessment(db, ZHANG, ex13, key, {
      updatedRevision: itemRow(ex13, key).updatedRevision,
      checklistVersionId: stdChecklist('ORG 1.3').versionId,
      conclusion: 'not_applicable', notApplicableReason: '本条不适用于南京分公司（无相关运行）', assessedOn: '2027-03-12',
    }, NOW)
    expect(saved.conclusion).toBe('not_applicable')
    expect(saved.notApplicableReason).toBe('本条不适用于南京分公司（无相关运行）')
    const row = itemRow(ex13, key)
    expect(() => db.update(assessment).set({ notApplicableReason: null }).where(eq(assessment.id, row.id)).run())
      .toThrow(/CHECK|constraint/)
  })
})

// ———————————————— 版本清单消费（验收第 11 条） ————————————————

describe('工单 05：版本清单消费（M1（里程碑 1，检查单）读模型）', () => {
  it('换版判断与「当前执行版本」都用 GET /api/checklists/[id]/versions 背后的 listChecklistVersions', () => {
    // ORG（组织）1.2：清单最新在前，生效是第 2 版；未锁版实例加载后与生效版本一致
    const versions = listChecklistVersions(reloadExecution(ex12).checklistId)!
    expect(versions[0]!.revisionNo).toBe(2)
    expect(versions.find((v) => v.status === 'effective')!.revisionNo).toBe(2)
    expect(getExecutionDetail(db, ex12, { refreshVersion: true }, ZHANG, NOW).version.revisionNo).toBe(2)
    // 已锁版的 ORG（组织）1.1：清单生效是第 2 版，实例钉在第 1 版——详情给出 newerVersionAvailable 供页面提示
    const detail11 = getExecutionDetail(db, ex11, { refreshVersion: true }, SHI, NOW)
    expect(detail11.version.revisionNo).toBe(1)
    expect(detail11.newerVersionAvailable).toBe(true)
    // 键不是 T:/C: 形状时显示编号原样显示键（不冒充）
    expect(temporaryDisplayNo('weird')).toBe('weird')
  })
})

// ———————————————— 队列列对齐原型 m4（审计检查实施）：完成期限/实施日期、发现/观察 ————————————————

describe('队列行：完成期限、实施日期与发现/观察计数（原型 m4 列）', () => {
  it('实施日期取最晚的实际评估日期；问题草稿类别未判定时计入待判定数，发现/观察为 0', () => {
    const before = listQueue(db, { view: 'pending', actor: ACTOR }, NOW).items.find((r) => r.executionId === ex12)!
    expect(before).toMatchObject({ lastAssessedOn: null, findingCount: 0, observationCount: 0, pendingCategoryCount: 0 })
    expect(before).toHaveProperty('taskEndDate')
    const [k1, k2] = activeSorted(ex12, 'standard').map((r) => r.itemKey)
    const versionId = reloadExecution(ex12).checklistVersionId
    saveAssessment(db, ZHANG, ex12, k1!, {
      updatedRevision: itemRow(ex12, k1!).updatedRevision, checklistVersionId: versionId,
      conclusion: 'documented_implemented', assessedOn: '2027-03-11',
    }, NOW)
    saveAssessment(db, ZHANG, ex12, k2 ?? k1!, {
      updatedRevision: itemRow(ex12, k2 ?? k1!).updatedRevision, checklistVersionId: reloadExecution(ex12).checklistVersionId,
      conclusion: 'documented_only', assessedOn: '2027-03-13', draftIssue: { fact: '抽查记录缺签字' },
    }, NOW)
    const after = listQueue(db, { view: 'pending', actor: ACTOR }, NOW).items.find((r) => r.executionId === ex12)!
    expect(after.lastAssessedOn).toBe('2027-03-13')
    expect(after.findingCount + after.observationCount + after.pendingCategoryCount).toBe(1)
  })
})
