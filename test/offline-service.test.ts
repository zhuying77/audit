// 离线导出与回传服务的服务层测试（M2（里程碑 2，计划与执行）工单 08）。
// 覆盖票面验收里服务层能验的各条：
// - 导出（OFFLINE-01—03、EXPORT-06）：文件形状（格式标记 audit-offline-package、结构版本 1、逐项字段清单、
//   条目元数据＝基线快照的任务/检查单与版本/条款范围/导出时间/操作者/逐项 updated_revision；不含附件实体与
//   问题草稿）、offline_transfer 行（transfer_key 唯一、baseline_snapshot_json、export_file_id、exported_by/at、
//   status=exported）、stored_file＋存档文件落位（offline/<实例标识>/<年-月-日>/）、导出不锁版（不写
//   first_filled_at、不改评估修订）、每次导出一行新记录；
// - 导出前懒换版（D9）：未锁版实例在导出时换到最新生效版本（基线带新版本修订号、记换版事件）；
// - 范围裁剪（D15）：负责人整单、成员本人分工项；非任务成员 403；成员无分工项 403；
// - 回传预览（OFFLINE-04、05）：格式错、结构版本错、实例不匹配、任务不匹配、未知检查项、越权项、冲突项
//   （导出后在线已变化）、重复条款、不认识的字段、基线缺修订号各一个用例；预览不写库；
// - 应用（OFFLINE-06—08）：重验后事务内写入（走工单 05 的保存路径——修订号加一、锁版、草稿问题派生）、
//   offline_transfer 记 returned_hash/by/at/status/result_json、不触发提交（不建提交记录、不写
//   first_submitted_at）、同一文件（同哈希）重复导入被拒、预览后在线又变化的项被拒绝（其余照常采用）、
//   导出后线上换版 → 整包冲突、全部冲突（status=conflict）、全部被拒（status=rejected、不写内容）、
//   已锁定实例 400 且记录转 rejected、成员只写本人分工项／负责人整单可写（D15）、临时项离线往返。
// 隔离：全程只用本文件专属的隔离库 data/test-m2-offline.db 与存档目录 data/test-m2-offline-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 与 UPLOAD_DIR 两个环境变量显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据照工单 04 的下发链构造（同 test/execution-service.test.ts 的写法）：发布真实 ORG（组织）分册并生成
// 标准检查单（22 张）→ 建批次（预挂 ORG（组织）1.1/1.2/1.3）走完审批发布 → 任务、成员、负责人 → 下发三张实例。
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
  appUser, assessment, auditItem, businessEvent, checklist, checklistExecution, checklistVersion,
  executionSubmission, issue, offlineTransfer, organization, planChecklist, storedFile,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createTemplate, publishTemplate, saveTemplateDraft } from '../server/utils/checklist-template-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import {
  appendTemporaryItem, refreshToEffectiveVersion, reassignItem, saveAssessment,
  ExecutionDenied, ExecutionRejected,
} from '../server/utils/execution-service'
import { review, submit as submitExecution } from '../server/utils/submission-service'
import {
  applyOfflineReturn, exportOfflinePackage, previewOfflineReturn,
  OFFLINE_PACKAGE_FORMAT, OFFLINE_PACKAGE_VERSION,
} from '../server/utils/offline-service'
import type { OfflinePackage, OfflineReturnPayload } from '../server/utils/offline-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m2-offline.db'
const UPLOADS = 'data/test-m2-offline-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m2-offline）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m2-offline')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——DATABASE_URL 与 UPLOAD_DIR 两个环境变量同时设置（2026-11-26 险后铁律）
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

// 操作人与分工人（种子账号）：史国向是组长兼 ORG（组织）1.1 负责人（有 ORG（组织）授权）；
// 张志明有 ORG（组织）授权（1.2/1.3 负责人）；于晓晨是任务成员但只有 FLT（飞行）授权；
// 何佳是与任务无关的审计员（审计员角色带 offline.transfer——权限码在接口层判，这里验任务成员校验）。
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
const stdChecklistId = (code: string) => {
  const [row] = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()
  if (!row) throw new Error(`检查单 ${code} 不存在`)
  return row.id
}
/** 深拷贝辅助：改文件字段用（JSON（JavaScript 对象表示法）往返即深拷贝） */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** 服务函数都是同步的：捕异常断言类型与原因片段 */
const expectRejected = (run: () => unknown, messagePart: string) => {
  let caught: unknown
  try {
    run()
  } catch (e) {
    caught = e
  }
  expect(caught).toBeInstanceOf(ExecutionRejected)
  expect((caught as Error).message).toContain(messagePart)
}
const expectDenied = (run: () => unknown, messagePart: string) => {
  let caught: unknown
  try {
    run()
  } catch (e) {
    caught = e
  }
  expect(caught).toBeInstanceOf(ExecutionDenied)
  expect((caught as Error).message).toContain(messagePart)
}

const reloadExecution = (executionId: number) => {
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 不存在`)
  return row
}
const itemsOf = (executionId: number) =>
  db.select().from(assessment).where(eq(assessment.executionId, executionId)).orderBy(assessment.sortOrder).all()
const activeItemsOf = (executionId: number) => itemsOf(executionId).filter((r) => r.isActive)
const transfersOf = (executionId: number) =>
  db.select().from(offlineTransfer).where(eq(offlineTransfer.executionId, executionId)).orderBy(offlineTransfer.id).all()
const eventsOf = (transferId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'offline_transfer'), eq(businessEvent.objectId, transferId)))
    .orderBy(businessEvent.id).all()

/** 回传请求体：离线包对象本身就是请求体（接口层把解析后的 JSON（JavaScript 对象表示法）原样传来） */
const asPayload = (pkg: OfflinePackage): OfflineReturnPayload => clone(pkg as unknown as OfflineReturnPayload)

// ---------- 数据准备（照工单 04 的下发链） ----------

const NJ = 'NJFGS' // 南京分公司
let ex11 = 0
let ex12 = 0
let ex13 = 0
let taskId = 0

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  // 内部项模板（占任务预挂的一类来源；本文件的离线用例都走标准单）
  const tpl = createTemplate(db, ACTOR, { name: '离线用内部项模板' }, NOW)
  saveTemplateDraft(db, ACTOR, tpl.templateId, {
    name: '离线用内部项模板',
    items: [{ sourceType: 'internal', requirementText: '离线链路用内部检查项。' }],
  }, NOW)
  publishTemplate(db, ACTOR, tpl.templateId, NOW)

  // 主链批次（2027-03）：南京 SA（系统审计）ORG（组织），预挂 3 张标准检查单
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（离线）' }, NOW).batchId
  const e1Id = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（离线）', auditedUnitId: orgIdByCode(NJ),
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1Id, [
    { checklistId: stdChecklistId('ORG 1.1') },
    { checklistId: stdChecklistId('ORG 1.2') },
    { checklistId: stdChecklistId('ORG 1.3') },
  ], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)
  const rows = db.select().from(planChecklist).where(eq(planChecklist.planEntryId, e1Id)).orderBy(planChecklist.id).all()

  taskId = ensureTask(db, ACTOR, e1Id, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id, YU.id], NOW)
  updateSchedule(db, ACTOR, taskId, {
    leaderId: SHI.id,
    dates: { [String(rows[0]!.id)]: '2027-03-10', [String(rows[1]!.id)]: '2027-03-11', [String(rows[2]!.id)]: '2027-03-12' },
  }, NOW)
  assignOwner(db, ACTOR, taskId, rows[0]!.id, SHI.id, NOW)
  assignOwner(db, ACTOR, taskId, rows[1]!.id, ZHANG.id, NOW)
  assignOwner(db, ACTOR, taskId, rows[2]!.id, ZHANG.id, NOW)
  expect(dispatch(db, ACTOR, taskId, [rows[0]!.id, rows[1]!.id, rows[2]!.id], NOW).dispatchedCount).toBe(3)
  const executionOf = (planChecklistId: number) => {
    const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, planChecklistId)).limit(1).all()
    if (!row) throw new Error('计划行没有实例')
    return row.id
  }
  ex11 = executionOf(rows[0]!.id)
  ex12 = executionOf(rows[1]!.id)
  ex13 = executionOf(rows[2]!.id)
})

// ———————————————— 导出（OFFLINE-01—03） ————————————————

describe('工单 08：导出——文件形状、留痕与不锁版', () => {
  let firstTransferId = 0

  it('负责人整单导出：文件形状（格式标记、结构版本、逐项字段、条目元数据）、offline_transfer 与存档落位、导出不锁版', () => {
    const before = reloadExecution(ex11)
    const outcome = exportOfflinePackage(db, SHI, ex11, NOW)
    firstTransferId = outcome.transferId

    // 文件形状：格式标记、结构版本（EXPORT-06）、transferKey、范围（负责人整单）
    expect(outcome.pkg.format).toBe(OFFLINE_PACKAGE_FORMAT)
    expect(outcome.pkg.version).toBe(OFFLINE_PACKAGE_VERSION)
    expect(outcome.pkg.transferKey).not.toBe('')
    expect(outcome.pkg.scope).toBe('owner')
    // 条目元数据（基线快照）：任务、实例、检查单与版本、条款范围、导出时间、操作者、逐项修订号
    expect(outcome.pkg.baseline).toMatchObject({
      executionId: ex11, taskId, taskCode: expect.stringMatching(/^AP-\d{4}-\d{3}$/),
      checklistCode: 'ORG 1.1', versionRevisionNo: 1,
      exportedAt: NOW, exportedById: SHI.id, exportedByName: '史国向',
    })
    expect(outcome.pkg.baseline.standardCodes).toContain('ORG 1.1.1')
    expect(outcome.fileName).toBe(`${outcome.pkg.baseline.taskCode}-ORG-1.1-offline.json`)
    const rows = activeItemsOf(ex11)
    expect(Object.keys(outcome.pkg.baseline.items).sort()).toEqual(rows.map((r) => r.itemKey).sort())
    expect(Object.values(outcome.pkg.baseline.items)).toEqual(rows.map((r) => r.updatedRevision))
    // 逐项字段清单精确（不含附件实体、不含问题草稿、不含追加留痕）
    expect(outcome.pkg.items).toHaveLength(rows.length)
    for (const item of outcome.pkg.items) {
      expect(Object.keys(item).sort()).toEqual([
        'actions', 'assessedOn', 'comment', 'conclusion', 'displayNo', 'itemKey',
        'maturity', 'notApplicableReason', 'referenceDocuments',
      ])
      const flat = JSON.stringify(item)
      expect(flat).not.toContain('draftIssue')
      expect(flat).not.toContain('evidence')
      expect(flat).not.toContain('appendReason')
    }
    // 导出不锁版（设计 6.3）：不写 first_filled_at、不改评估修订、实例状态不变
    const after = reloadExecution(ex11)
    expect(after.firstFilledAt).toBeNull()
    expect(after.status).toBe('not_started')
    expect(after.updatedRevision).toBe(before.updatedRevision)

    // offline_transfer 行：transfer_key 唯一、基线快照、导出文件、人员与时间、状态 exported
    const transfers = transfersOf(ex11)
    expect(transfers).toHaveLength(1)
    const transfer = transfers[0]!
    expect(transfer.transferKey).toBe(outcome.pkg.transferKey)
    expect(transfer.structureVersion).toBe(OFFLINE_PACKAGE_VERSION)
    expect(JSON.parse(transfer.baselineSnapshotJson)).toMatchObject({ format: OFFLINE_PACKAGE_FORMAT, transferKey: outcome.pkg.transferKey })
    expect(transfer.exportFileId).not.toBeNull()
    expect(transfer.exportedBy).toBe(SHI.id)
    expect(transfer.exportedAt).toBe(NOW)
    expect(transfer.status).toBe('exported')
    expect(transfer.returnedHash).toBeNull()
    // 导出文件：stored_file 行与存档文件本体（offline/<实例标识>/<年-月-日>/，内容＝返回给下载的同一份文本）
    const [file] = db.select().from(storedFile).where(eq(storedFile.id, transfer.exportFileId!)).all()
    expect(file).toBeDefined()
    expect(file!.storagePath).toContain(`offline/${ex11}/`)
    expect(file!.storagePath.endsWith('.json')).toBe(true)
    const absolute = join(repoRoot, UPLOADS, file!.storagePath)
    expect(existsSync(absolute)).toBe(true)
    expect(readFileSync(absolute, 'utf8')).toBe(outcome.packageJson)
    // 业务事件：exported（对象类型 offline_transfer）
    expect(eventsOf(transfer.id)).toHaveLength(1)
    expect(eventsOf(transfer.id)[0]).toMatchObject({ objectType: 'offline_transfer', action: 'exported', actorId: SHI.id })
  })

  it('每次导出一行新记录：transfer_key 各不相同、文件各一份', () => {
    // 第二次导出用晚 1 毫秒的时刻（transfer_key 与文件名都含导出时间——同一毫秒同操作者两次导出属异常形态，
    // 服务层有撞键重试兜底，这里走正常时刻差）
    const nextMs = new Date(Date.parse(NOW) + 1).toISOString()
    const outcome = exportOfflinePackage(db, SHI, ex11, nextMs)
    const transfers = transfersOf(ex11)
    expect(transfers).toHaveLength(2)
    expect(outcome.transferId).not.toBe(firstTransferId)
    expect(transfers[0]!.transferKey).not.toBe(transfers[1]!.transferKey)
    expect(transfers[0]!.exportFileId).not.toBe(transfers[1]!.exportFileId)
  })
})

describe('工单 08：导出前懒换版（D9）与范围裁剪（D15）', () => {
  it('未锁版实例导出时先换到最新生效版本：基线带新版本修订号、记换版事件', () => {
    // 让 ORG（组织）1.1 出新版（直改测试库条款指导材料后重新生成——覆盖发布产生第 2 版）
    db.update(auditItem).set({ guidance: 'offline 测试哨兵：换版后的指导材料。' }).where(eq(auditItem.code, 'ORG 1.1.1')).run()
    expect(syncStandardChecklists(db, ACTOR, NOW).updated).toBe(1)
    const [effective] = db.select().from(checklistVersion)
      .where(and(eq(checklistVersion.checklistId, stdChecklistId('ORG 1.1')), eq(checklistVersion.status, 'effective'))).all()
    expect(effective!.revisionNo).toBe(2)

    const outcome = exportOfflinePackage(db, SHI, ex11, NOW)
    expect(outcome.pkg.baseline.versionRevisionNo).toBe(2)
    expect(reloadExecution(ex11).checklistVersionId).toBe(effective!.id)
    // 换版事件（执行服务记；导出触发懒换版）
    const [event] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'checklist_execution'), eq(businessEvent.objectId, ex11), eq(businessEvent.action, 'version_updated'))).all()
    expect(event).toBeDefined()
    // 换版后的文件：条目集合＝当前在范围行（换版重建后的行）
    expect(outcome.pkg.items.map((i) => i.itemKey).sort()).toEqual(activeItemsOf(ex11).map((r) => r.itemKey).sort())
  })

  it('成员只导出本人分工项（D15）：改派一项给张志明后，他的文件只有那一项；非任务成员 403、无分工成员 403', () => {
    // 组长把 S:ORG 1.1.2 改派给张志明（任务成员且 ORG（组织）授权有效——义务④）
    const target = activeItemsOf(ex11).find((r) => r.itemKey === 'S:ORG 1.1.2')!
    reassignItem(db, SHI, ex11, target.itemKey, ZHANG.id, NOW)

    const memberExport = exportOfflinePackage(db, ZHANG, ex11, NOW)
    expect(memberExport.pkg.scope).toBe('member')
    expect(memberExport.pkg.items.map((i) => i.itemKey)).toEqual(['S:ORG 1.1.2'])
    // 成员文件的基线仍覆盖整单（冲突比对用），但可编辑内容只有本人分工项
    expect(Object.keys(memberExport.pkg.baseline.items).length).toBeGreaterThan(1)

    // 非任务成员（何佳）导出 403；任务成员但没有分工（于晓晨）导出 403
    expectDenied(() => exportOfflinePackage(db, HEJIA, ex11, NOW), '不是这张检查单所在任务的成员')
    expectDenied(() => exportOfflinePackage(db, YU, ex11, NOW), '没有分工的检查项')
  })
})

// ———————————————— 回传预览（OFFLINE-04、05） ————————————————

describe('工单 08：回传预览——结构校验与逐项分类', () => {
  it('将采用清单：新导出的文件全部采用；预览不写库（导出记录状态不变、评估修订不变）', () => {
    const outcome = exportOfflinePackage(db, SHI, ex11, NOW)
    const preview = previewOfflineReturn(db, SHI, ex11, asPayload(outcome.pkg))
    expect(preview).toMatchObject({
      executionId: ex11, adoptCount: outcome.pkg.items.length, rejectCount: 0,
      baselineVersionRevisionNo: 2, currentVersionRevisionNo: 2,
    })
    expect(preview.items.every((i) => i.outcome === 'adopt' && i.category === 'ok')).toBe(true)
    // 预览不写库
    expect(transfersOf(ex11).every((t) => t.status === 'exported' && t.returnedHash === null)).toBe(true)
  })

  it('格式错、结构版本错、实例不匹配、任务不匹配各 400（可读原因）', () => {
    const outcome = exportOfflinePackage(db, SHI, ex11, NOW)
    const badFormat = asPayload(outcome.pkg)
    badFormat.format = 'not-an-offline-package'
    expectRejected(() => previewOfflineReturn(db, SHI, ex11, badFormat), '格式标记')
    const badVersion = asPayload(outcome.pkg)
    badVersion.version = 99
    expectRejected(() => previewOfflineReturn(db, SHI, ex11, badVersion), '结构版本不受支持')
    // 实例不匹配：ex12 的文件拿到 ex11 上预览
    const other = exportOfflinePackage(db, ZHANG, ex12, NOW)
    expectRejected(() => previewOfflineReturn(db, SHI, ex11, asPayload(other.pkg)), '不是这张检查单实例的离线包')
    // 任务不匹配：改基线里的任务标识
    const badTask = asPayload(outcome.pkg)
    ;(badTask.baseline as { taskId: number }).taskId = 999999
    expectRejected(() => previewOfflineReturn(db, SHI, ex11, badTask), '任务')
  })

  it('未知检查项、越权项、重复条款、不认识的字段、基线缺修订号——逐项拒绝或 400', () => {
    const outcome = exportOfflinePackage(db, SHI, ex11, NOW)
    // 未知检查项：塞一个不存在的键
    const unknownKey = asPayload(outcome.pkg)
    ;(unknownKey.items as { itemKey: string }[]).push({
      itemKey: 'S:NOPE 9.9.9', displayNo: 'NOPE 9.9.9', conclusion: null, notApplicableReason: null,
      comment: null, referenceDocuments: [], actions: [], maturity: null, assessedOn: null,
    })
    const previewUnknown = previewOfflineReturn(db, SHI, ex11, unknownKey)
    expect(previewUnknown.items.find((i) => i.itemKey === 'S:NOPE 9.9.9')).toMatchObject({ outcome: 'reject', category: 'unknown' })
    // 越权项：张志明的成员文件里手工塞进负责人（史国向）分工的项
    const memberFile = exportOfflinePackage(db, ZHANG, ex11, NOW)
    const shiItem = activeItemsOf(ex11).find((r) => r.assigneeId === SHI.id)!
    const forbidden = asPayload(memberFile.pkg)
    ;(forbidden.items as { itemKey: string }[]).push({
      itemKey: shiItem.itemKey, displayNo: shiItem.itemKey, conclusion: null, notApplicableReason: null,
      comment: null, referenceDocuments: [], actions: [], maturity: null, assessedOn: null,
    })
    const previewForbidden = previewOfflineReturn(db, ZHANG, ex11, forbidden)
    expect(previewForbidden.items.find((i) => i.itemKey === shiItem.itemKey))
      .toMatchObject({ outcome: 'reject', category: 'forbidden' })
    // 重复条款：同一键出现两次 → 400
    const dup = asPayload(outcome.pkg)
    ;(dup.items as unknown[]).push(clone((dup.items as unknown[])[0]))
    expectRejected(() => previewOfflineReturn(db, SHI, ex11, dup), '重复')
    // 不认识的字段（拼写错误不做静默忽略）
    const typo = asPayload(outcome.pkg)
    const firstItem = (typo.items as Record<string, unknown>[])[0]!
    firstItem.conlusion = 'documented_implemented'
    const previewTypo = previewOfflineReturn(db, SHI, ex11, typo)
    expect(previewTypo.items.find((i) => i.itemKey === firstItem.itemKey)).toMatchObject({ outcome: 'reject', category: 'invalid' })
    // 基线缺修订号（结构被手工改动）
    const noRev = asPayload(outcome.pkg)
    delete (noRev.baseline as { items: Record<string, number> }).items[(noRev.items as { itemKey: string }[])[0]!.itemKey]
    const previewNoRev = previewOfflineReturn(db, SHI, ex11, noRev)
    expect(previewNoRev.items.find((i) => i.itemKey === (noRev.items as { itemKey: string }[])[0]!.itemKey))
      .toMatchObject({ outcome: 'reject', category: 'invalid' })
  })

  it('冲突项（OFFLINE-05）：导出后在线改过一项 → 该项冲突拒绝并给可读原因，其余照常采用', () => {
    const outcome = exportOfflinePackage(db, SHI, ex11, NOW)
    const item = outcome.pkg.items[0]!
    // 在线改一次（负责人保存该项）
    saveAssessment(db, SHI, ex11, item.itemKey, {
      updatedRevision: outcome.pkg.baseline.items[item.itemKey]!,
      checklistVersionId: reloadExecution(ex11).checklistVersionId,
      comment: '线上先改了说明（导出之后）',
    }, NOW)
    const preview = previewOfflineReturn(db, SHI, ex11, asPayload(outcome.pkg))
    const conflicted = preview.items.find((i) => i.itemKey === item.itemKey)!
    expect(conflicted).toMatchObject({ outcome: 'reject', category: 'conflict' })
    expect(conflicted.reason).toContain('已被更新')
    expect(preview.adoptCount).toBe(outcome.pkg.items.length - 1)
  })
})

// ———————————————— 应用（OFFLINE-06—08） ————————————————

describe('工单 08：回传应用——写入、锁版、草稿派生与留痕', () => {
  it('应用主链：编辑两项回传 → 采用写入（走工单 05 保存路径：修订号加一、锁版、不符合项派生草稿问题）、'
    + 'offline_transfer 记哈希与明细、不触发提交', () => {
    const outcome = exportOfflinePackage(db, SHI, ex11, NOW)
    const pkg = asPayload(outcome.pkg)
    const items = pkg.items as Array<Record<string, unknown>>
    // 第一项：仅文件化未实施（不符合 → 派生草稿问题），第二项：已文件化且已实施
    items[0]!.conclusion = 'documented_only'
    items[0]!.assessedOn = '2027-03-10'
    items[0]!.comment = '离线填写的说明（工单 08）'
    items[0]!.referenceDocuments = ['ISM Ed18 §ORG 1.1']
    items[0]!.actions = ['离线回传的行动']
    items[0]!.maturity = { tier: 'Established', note: '离线判据对照' }
    items[1]!.conclusion = 'documented_implemented'
    items[1]!.assessedOn = '2027-03-10'

    const beforeRevisions = Object.fromEntries(activeItemsOf(ex11).map((r) => [r.itemKey, r.updatedRevision]))
    const result = applyOfflineReturn(db, SHI, ex11, pkg, JSON.stringify(pkg), NOW)
    expect(result.status).toBe('imported')
    expect(result.adoptCount).toBe(items.length)
    expect(result.failedCount).toBe(0)

    // 在线记录已变化（走工单 05 保存路径：修订号各加一、内容写库）
    for (const row of activeItemsOf(ex11)) {
      expect(row.updatedRevision).toBe(beforeRevisions[row.itemKey]! + 1)
    }
    const saved0 = activeItemsOf(ex11).find((r) => r.itemKey === items[0]!.itemKey)!
    expect(saved0).toMatchObject({
      conclusion: 'documented_only', assessedOn: '2027-03-10',
      comment: '离线填写的说明（工单 08）', updatedBy: SHI.id,
    })
    expect(JSON.parse(saved0.referenceDocumentsJson)).toEqual(['ISM Ed18 §ORG 1.1'])
    expect(JSON.parse(saved0.actionsJson)).toEqual(['离线回传的行动'])
    expect(JSON.parse(saved0.maturityJson!)).toMatchObject({ tier: 'Established' })
    // 锁版（D8 走同一条路径）：首次实质保存写 first_filled_at 并转 filling
    expect(reloadExecution(ex11)).toMatchObject({ status: 'filling', firstFilledAt: NOW })
    // 草稿问题派生（回传写不符合走同一派生——工单 07 的 ensureDraftIssue）
    const [draft] = db.select().from(issue).where(eq(issue.assessmentId, saved0.id)).all()
    expect(draft).toBeDefined()
    expect(draft!.ledgerStatus).toBe('draft')
    expect(draft!.number).toMatch(/^\d{6}-SA-FO-NJFGS-\d{3}$/)
    expect(draft!.discoveredBy).toBe(saved0.assigneeId)
    // 不触发提交（OFFLINE-08）：没有提交记录、没有 first_submitted_at、没有 submitted 事件
    expect(db.select().from(executionSubmission).where(eq(executionSubmission.executionId, ex11)).all()).toHaveLength(0)
    expect(reloadExecution(ex11).firstSubmittedAt).toBeNull()
    expect(db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'checklist_execution'), eq(businessEvent.objectId, ex11), eq(businessEvent.action, 'submitted'))).all())
      .toHaveLength(0)

    // 留痕：offline_transfer 记 returned_hash/by/at、status=imported、result_json（采用与失败明细）
    const applied = transfersOf(ex11).find((t) => t.id === result.transferId)!
    expect(applied).toMatchObject({ status: 'imported', returnedBy: SHI.id, returnedAt: NOW })
    expect(applied.returnedHash).toMatch(/^[0-9a-f]{64}$/)
    const detail = JSON.parse(applied.resultJson) as { status: string; adopted: unknown[]; failed: unknown[] }
    expect(detail.status).toBe('imported')
    expect(detail.adopted).toHaveLength(items.length)
    expect(detail.failed).toHaveLength(0)
    // 业务事件：returned（对象类型 offline_transfer，每次回传一条）
    expect(eventsOf(result.transferId).map((e) => e.action)).toEqual(['exported', 'returned'])
  })

  it('同一文件（同哈希）重复导入被拒（OFFLINE-07、NFR-03）；无实质内容的回传不锁版', () => {
    const outcome = exportOfflinePackage(db, ZHANG, ex13, NOW)
    const pkg = asPayload(outcome.pkg)
    // 原样回传（各字段都是空——不构成实质填写，不锁版，但每次回传都落账）
    const first = applyOfflineReturn(db, ZHANG, ex13, pkg, JSON.stringify(pkg), NOW)
    expect(first.status).toBe('imported')
    expect(reloadExecution(ex13).firstFilledAt).toBeNull()
    // 同一文件原样再导一次：可读 400（先查给原因，uq_offline_return 唯一索引兜底并发）
    expectRejected(() => applyOfflineReturn(db, ZHANG, ex13, pkg, JSON.stringify(pkg), NOW), '已经导入过')
  })

  it('导出后线上换版 → 回传整包冲突（不把旧内容套到新版检查项——D9 的离线面）', () => {
    // ex13 未锁版：先导出（基线钉当前版本），再让 ORG（组织）1.3 出新版并懒换版，然后回传旧文件
    const file13 = exportOfflinePackage(db, ZHANG, ex13, NOW)
    const baselineRevision = file13.pkg.baseline.versionRevisionNo
    const firstStd = activeItemsOf(ex13).find((r) => r.sourceType === 'standard' && r.standardItemId !== null)!
    db.update(auditItem).set({ guidance: 'offline 测试哨兵：1.3 换版。' }).where(eq(auditItem.id, firstStd.standardItemId!)).run()
    expect(syncStandardChecklists(db, ACTOR, NOW).updated).toBe(1)
    const [effective] = db.select().from(checklistVersion)
      .where(and(eq(checklistVersion.checklistId, stdChecklistId('ORG 1.3')), eq(checklistVersion.status, 'effective'))).all()
    expect(effective!.revisionNo).toBe(baselineRevision + 1)
    refreshToEffectiveVersion(db, reloadExecution(ex13), NOW, ZHANG)
    expect(reloadExecution(ex13).checklistVersionId).toBe(effective!.id)

    const result = applyOfflineReturn(db, ZHANG, ex13, asPayload(file13.pkg), JSON.stringify(file13.pkg), NOW)
    expect(result.status).toBe('conflict')
    expect(result.adoptCount).toBe(0)
    expect(result.items.every((i) => i.category === 'conflict' && i.reason.includes('换版'))).toBe(true)
    const applied = transfersOf(ex13).find((t) => t.id === result.transferId)!
    expect(applied.status).toBe('conflict')
  })

  it('OFFLINE-06：预览后在线又变化的项在应用时被拒绝（其余照常采用），明细进 result_json', () => {
    const outcome = exportOfflinePackage(db, ZHANG, ex13, NOW)
    const pkg = asPayload(outcome.pkg)
    const items = pkg.items as Array<Record<string, unknown>>
    for (const [index, item] of items.entries()) {
      item.conclusion = 'documented_implemented'
      item.assessedOn = '2027-03-12'
      item.comment = `离线填写第 ${index + 1} 项`
    }
    expect(previewOfflineReturn(db, ZHANG, ex13, pkg).adoptCount).toBe(items.length)
    // 预览之后、应用之前：在线又改了第一项（负责人张志明本人——ex13 的负责人与分工人都是他）
    const firstKey = items[0]!.itemKey as string
    saveAssessment(db, ZHANG, ex13, firstKey, {
      updatedRevision: outcome.pkg.baseline.items[firstKey]!,
      checklistVersionId: reloadExecution(ex13).checklistVersionId,
      comment: '预览后线上又改了',
    }, NOW)
    const result = applyOfflineReturn(db, ZHANG, ex13, pkg, JSON.stringify(pkg), NOW)
    expect(result.status).toBe('imported')
    expect(result.adoptCount).toBe(items.length - 1)
    const failedItem = result.items.find((i) => i.itemKey === firstKey)!
    expect(failedItem).toMatchObject({ outcome: 'reject', category: 'conflict' })
    expect(failedItem.reason).toContain('已被更新')
    // 被拒项的在线内容保持线上版本（不被过期内容覆盖）
    const kept = activeItemsOf(ex13).find((r) => r.itemKey === firstKey)!
    expect(kept.comment).toBe('预览后线上又改了')
    const detail = JSON.parse(transfersOf(ex13).find((t) => t.id === result.transferId)!.resultJson) as { failed: { itemKey: string }[] }
    expect(detail.failed.map((f) => f.itemKey)).toEqual([firstKey])
  })

  it('全部冲突：导出后在线把每一项都改一遍 → 回传 status=conflict、不写任何评估内容', () => {
    const outcome = exportOfflinePackage(db, SHI, ex11, NOW)
    const pkg = asPayload(outcome.pkg)
    const versionId = reloadExecution(ex11).checklistVersionId
    // 在线改写按每行的当前分工人保存（S:ORG 1.1.2 此前改派给了张志明——保存权限按分工人判）
    const assigneeActor = (id: number) => {
      const [row] = db.select({ account: appUser.account, displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()
      return { id, account: row?.account ?? `user-${id}`, displayName: row?.displayName ?? `用户 ${id}` }
    }
    for (const item of pkg.items as Array<Record<string, unknown>>) {
      const row = activeItemsOf(ex11).find((r) => r.itemKey === item.itemKey)!
      saveAssessment(db, assigneeActor(row.assigneeId), ex11, item.itemKey as string, {
        updatedRevision: outcome.pkg.baseline.items[item.itemKey as string]!,
        checklistVersionId: versionId,
        comment: '线上逐项都动过',
      }, NOW)
    }
    const beforeRevisions = Object.fromEntries(activeItemsOf(ex11).map((r) => [r.itemKey, r.updatedRevision]))
    const result = applyOfflineReturn(db, SHI, ex11, pkg, JSON.stringify(pkg), NOW)
    expect(result.status).toBe('conflict')
    expect(result.adoptCount).toBe(0)
    expect(result.items.every((i) => i.category === 'conflict')).toBe(true)
    // 不写任何评估内容（修订号保持线上值）
    for (const row of activeItemsOf(ex11)) {
      expect(row.updatedRevision).toBe(beforeRevisions[row.itemKey]!)
    }
    const applied = transfersOf(ex11).find((t) => t.id === result.transferId)!
    expect(applied).toMatchObject({ status: 'conflict', returnedHash: expect.stringMatching(/^[0-9a-f]{64}$/) })
  })

  it('全部被拒：成员的分工被改走后回传 → status=rejected、不写内容；导出记录转 rejected', () => {
    // 张志明只有改派来的一项（S:ORG 1.1.2）——导出后把这项改派给组长史国向（于晓晨没有 ORG（组织）授权，
    // 改派给她会被义务④的专业授权校验拦住）
    const memberFile = exportOfflinePackage(db, ZHANG, ex11, NOW)
    reassignItem(db, SHI, ex11, 'S:ORG 1.1.2', SHI.id, NOW)
    const pkg = asPayload(memberFile.pkg)
    ;(pkg.items as Array<Record<string, unknown>>)[0]!.comment = '越权后的回传不该写入'
    const before = activeItemsOf(ex11).find((r) => r.itemKey === 'S:ORG 1.1.2')!
    const result = applyOfflineReturn(db, ZHANG, ex11, pkg, JSON.stringify(pkg), NOW)
    expect(result.status).toBe('rejected')
    expect(result.adoptCount).toBe(0)
    expect(result.items[0]).toMatchObject({ outcome: 'reject', category: 'forbidden' })
    // 不写任何评估内容
    const after = activeItemsOf(ex11).find((r) => r.itemKey === 'S:ORG 1.1.2')!
    expect(after.updatedRevision).toBe(before.updatedRevision)
    expect(after.comment).toBe(before.comment)
    const applied = transfersOf(ex11).find((t) => t.id === result.transferId)!
    expect(applied.status).toBe('rejected')
  })

  it('成员回传只写本人分工项；负责人的整单回传可以写非本人分工的项（D15）', () => {
    // 把 S:ORG 1.1.2 改回张志明（上一用例改给了组长），他的成员文件就只有这一项
    reassignItem(db, SHI, ex11, 'S:ORG 1.1.2', ZHANG.id, NOW)
    const memberFile = exportOfflinePackage(db, ZHANG, ex11, NOW)
    expect(memberFile.pkg.items.map((i) => i.itemKey)).toEqual(['S:ORG 1.1.2'])
    const pkg = asPayload(memberFile.pkg)
    ;(pkg.items as Array<Record<string, unknown>>)[0]!.conclusion = 'documented_implemented'
    ;(pkg.items as Array<Record<string, unknown>>)[0]!.assessedOn = '2027-03-10'
    const before = Object.fromEntries(activeItemsOf(ex11).map((r) => [r.itemKey, r.updatedRevision]))
    const result = applyOfflineReturn(db, ZHANG, ex11, pkg, JSON.stringify(pkg), NOW)
    expect(result.status).toBe('imported')
    const after = activeItemsOf(ex11).find((r) => r.itemKey === 'S:ORG 1.1.2')!
    expect(after.conclusion).toBe('documented_implemented')
    expect(after.updatedRevision).toBe(before['S:ORG 1.1.2']! + 1)

    // 负责人整单回传可以写非本人分工的项（D15：负责人＝整单）——把 ex13 的一项改派给史国向后，
    // 负责人张志明整单导出（文件含这一项）、修改并回传；写入走 D15 的负责人整单口径（allowAnyAssignee）
    const other = activeItemsOf(ex13).find((r) => r.sourceType === 'standard')!
    reassignItem(db, ZHANG, ex13, other.itemKey, SHI.id, NOW)
    const ownerFile = exportOfflinePackage(db, ZHANG, ex13, NOW)
    expect(ownerFile.pkg.scope).toBe('owner')
    const shiItemInFile = (ownerFile.pkg.items as Array<Record<string, unknown>>)
      .find((i) => i.itemKey === other.itemKey)!
    expect(shiItemInFile).toBeDefined()
    shiItemInFile!.conclusion = 'implemented_only'
    shiItemInFile!.assessedOn = '2027-03-12'
    const ownerResult = applyOfflineReturn(db, ZHANG, ex13, asPayload(ownerFile.pkg), JSON.stringify(ownerFile.pkg), NOW)
    expect(ownerResult.status).toBe('imported')
    const written = activeItemsOf(ex13).find((r) => r.itemKey === other.itemKey)!
    expect(written.conclusion).toBe('implemented_only')
    expect(written.updatedBy).toBe(ZHANG.id)
  })

  it('已锁定（approved）实例回传 400 且导出记录转 rejected；临时项可离线往返（键 T:<序号>）', () => {
    // 张志明导出 ex12（负责人整单）→ 追加临时项并在线填完全单 → 提交 → 组长通过 → 回传旧文件得 400
    const memberFile = exportOfflinePackage(db, ZHANG, ex12, NOW)
    const temp = appendTemporaryItem(db, ZHANG, ex12, { requirementText: '离线链路临时项。', appendReason: '现场补充核对' }, NOW)
    expect(temp.itemKey).toBe('T:1')
    const versionId = reloadExecution(ex12).checklistVersionId
    for (const row of activeItemsOf(ex12)) {
      saveAssessment(db, ZHANG, ex12, row.itemKey, {
        updatedRevision: row.updatedRevision, checklistVersionId: versionId,
        conclusion: row.sourceType === 'temporary' ? 'conforming' : 'documented_implemented',
        assessedOn: '2027-03-11',
      }, NOW)
    }
    submitExecution(db, ZHANG, ex12, NOW)
    review(db, SHI, ex12, { decision: 'approve' }, NOW)
    expect(reloadExecution(ex12).status).toBe('approved')

    const pkg = asPayload(memberFile.pkg)
    expectRejected(() => applyOfflineReturn(db, ZHANG, ex12, pkg, JSON.stringify(pkg), NOW), '只读')
    const applied = transfersOf(ex12).find((t) => t.id === memberFile.transferId)!
    expect(applied.status).toBe('rejected')
    expect((JSON.parse(applied.resultJson) as { reason: string }).reason).toContain('只读')

    // 临时项的离线往返：ex13 追加临时项 → 导出 → 文件里改临时项结论 → 回传采用（键 T:1 随包往返）
    appendTemporaryItem(db, ZHANG, ex13, { requirementText: '第二张单的临时项。', appendReason: '现场补充' }, NOW)
    const file13 = exportOfflinePackage(db, ZHANG, ex13, NOW)
    const temp13 = (file13.pkg.items as Array<Record<string, unknown>>).find((i) => i.itemKey === 'T:1')!
    expect(temp13).toBeDefined()
    temp13!.conclusion = 'conforming'
    temp13!.assessedOn = '2027-03-12'
    const result13 = applyOfflineReturn(db, ZHANG, ex13, asPayload(file13.pkg), JSON.stringify(file13.pkg), NOW)
    expect(result13.status).toBe('imported')
    const tempRow = activeItemsOf(ex13).find((r) => r.itemKey === 'T:1')!
    expect(tempRow).toMatchObject({ conclusion: 'conforming', assessedOn: '2027-03-12' })
  })
})
