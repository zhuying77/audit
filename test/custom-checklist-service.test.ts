// 自制检查单服务的服务层测试（M1（里程碑 1，检查单）工单 07，验收里服务层能验的各条）：
// 三种来源新建（空白 / 从标准检查单引用 / 复制自制检查单——键、顺序、检查说明照搬）、编号同年递增不重复、
// 保存草稿（整版替换＋逐条校验规则一个被拒用例）、自定义项键分配（沿用 / 新分配 / 序号只增不减）、
// 可保存状态（草稿、退回）与不可删的标准检查单、删除（可删 / 不可删、不留孤儿行）、业务事件（新建快照写来源、保存、删除随之清除）。
// 读模型（列表的自制种类与状态筛选、详情、版本检查项的显示编号 CUS（自定义）-<序号>）一并覆盖。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m1-custom-service.db 与存档目录 data/test-m1-custom-service-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据：发布真实 ORG（组织）分册并生成标准检查单（作为引用来源）——做法同 test/checklist-standard-service.test.ts。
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
  auditItem, businessEvent, checklist, checklistItem, checklistVersion, standardSubsection, standardVersion,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  ChecklistNotFound, ChecklistRejected, createChecklist, createRevision, deleteChecklist, diffVersions,
  listChecklistEvents, reviewVersion, saveDraftVersion, setChecklistStatus, submitVersion,
  validateChecklistItems,
} from '../server/utils/custom-checklist-service'
import { getChecklistDetail, getChecklistVersionItems, listChecklists } from '../server/utils/checklist-query-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m1-custom-service.db'
const UPLOADS = 'data/test-m1-custom-service-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m1-custom）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m1-custom')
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

// 操作人：种子里的演示管理员（质量审计管理人员，持 checklist.custom.write）
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const REVIEW_ACTOR = { name: '演示管理员', userId: adminId }
const NOW = '2026-11-25T08:00:00.000Z'

// ---------- 数据准备 ----------

/** 发布真实分册并生成 22 张标准检查单（作为「从标准检查单引用」的来源）；只做一次 */
let standardReady = false
async function prepareStandardSource() {
  if (standardReady) return
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, REVIEW_ACTOR)
  const outcome = publishBatch(out.batchId!, {})
  expect(outcome.status).toBe('published')
  const sync = syncStandardChecklists(db, ACTOR, NOW)
  expect(sync.created).toBe(22)
  standardReady = true
}

const checklistRow = (id: number) => {
  const [row] = db.select().from(checklist).where(eq(checklist.id, id)).limit(1).all()
  if (!row) throw new Error(`没有标识为 ${id} 的检查单`)
  return row
}
const standardChecklistByCode = (code: string) => {
  const [row] = db.select().from(checklist).where(eq(checklist.code, code)).limit(1).all()
  if (!row) throw new Error(`没有编号为 ${code} 的标准检查单`)
  return row
}
const versionsOf = (checklistId: number) =>
  db.select().from(checklistVersion).where(eq(checklistVersion.checklistId, checklistId))
    .orderBy(checklistVersion.revisionNo).all()
const itemsOf = (versionId: number) =>
  db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, versionId))
    .orderBy(checklistItem.sortOrder).all()
const eventsOf = (checklistId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'checklist'), eq(businessEvent.objectId, checklistId)))
    .orderBy(businessEvent.id).all()
/** 条款库里的一个条款行标识（标准项引用用） */
const libItemId = (code: string) => {
  const [row] = db.select().from(auditItem).where(and(eq(auditItem.code, code), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
  if (!row) throw new Error(`条款库里没有 ${code}`)
  return row.id
}
const caughtReason = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ———————————————— 用例（顺序敏感） ————————————————

describe('M1（里程碑 1）工单 07 服务层：三种来源新建与编号', () => {
  it('空白新建：草稿第 1 版、种类 custom_standard、编号 CK-2026-001；新建事件快照写来源「空白」（验收 1、7）', async () => {
    await prepareStandardSource()
    const created = createChecklist(db, ACTOR, { name: '运行手册自查单' }, NOW)
    expect(created.code).toBe('CK-2026-001')
    const row = checklistRow(created.checklistId)
    expect(row).toMatchObject({ code: 'CK-2026-001', name: '运行手册自查单', kind: 'custom_standard', status: 'active' })
    const versions = versionsOf(row.id)
    expect(versions).toHaveLength(1)
    expect(versions[0]).toMatchObject({ revisionNo: 1, status: 'draft' })
    expect(JSON.parse(versions[0]!.applicableScopeJson)).toEqual({}) // 全是自定义项前没有标准版本与专业
    expect(itemsOf(versions[0]!.id)).toHaveLength(0)
    const events = eventsOf(row.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ action: 'created', contentRevision: 1, state: 'completed', actorId: adminId })
    expect(JSON.parse(events[0]!.contentSnapshotJson!)).toMatchObject({ source: { kind: 'blank' }, itemCount: 0 })
  })

  it('从标准检查单引用：来源版本（ORG 1.1 生效版 4 项）的键、顺序、条款标识照搬；适用范围由检查项推出（验收 1）', async () => {
    await prepareStandardSource()
    const source = standardChecklistByCode('ORG 1.1')
    const created = createChecklist(db, ACTOR, {
      name: '组织管理引用单',
      source: { checklistId: source.id },
    }, NOW)
    expect(created.code).toBe('CK-2026-002') // 编号同年内递增、不重复（验收 2）
    const row = checklistRow(created.checklistId)
    const version = versionsOf(row.id)[0]!
    expect(version).toMatchObject({ revisionNo: 1, status: 'draft' })
    const items = itemsOf(version.id)
    expect(items.map((i) => i.itemKey)).toEqual(['S:ORG 1.1.1', 'S:ORG 1.1.2', 'S:ORG 1.1.3', 'S:ORG 1.1.4'])
    expect(items.every((i) => i.sourceType === 'standard' && i.standardItemId !== null)).toBe(true)
    expect(JSON.parse(version.applicableScopeJson)).toEqual({ standardVersion: 'Ed18R1', disciplines: ['ORG'] })
    // 新建事件快照写来源：引用的标准检查单及其版本（验收 7）
    const snap = JSON.parse(eventsOf(row.id)[0]!.contentSnapshotJson!) as { source: { kind: string; checklistId: number; code: string; revisionNo: number } }
    expect(snap.source).toMatchObject({ kind: 'standard_checklist', checklistId: source.id, code: 'ORG 1.1', revisionNo: 1 })
  })

  it('复制自制检查单：自定义项的正文与键照搬、检查说明照搬；不给修订号取生效版本、没有生效版本取最新版本（验收 1）', async () => {
    // 先造一张带自定义项与检查说明的底单（保存草稿顺带覆盖整版替换的通路径，验收 3）
    const base = createChecklist(db, ACTOR, { name: '底稿单' }, NOW)
    saveDraftVersion(db, ACTOR, base.checklistId, 1, {
      name: '底稿单（已编制）',
      items: [
        { sourceType: 'internal', requirementText: '飞行前准备文件齐全。', checkInstruction: '核对放行文件签署。' },
        { sourceType: 'standard', standardItemId: libItemId('ORG 1.1.1'), checkInstruction: '对照手册原文。' },
        { sourceType: 'internal', requirementText: '训练记录在有效期内。' },
      ],
    }, NOW)
    // 复制（不给修订号 → 底稿单没有生效版本，取最新版本即第 1 版）
    const copy = createChecklist(db, ACTOR, { name: '复制单', source: { checklistId: base.checklistId } }, NOW)
    expect(copy.code).toBe('CK-2026-004')
    const copyItems = itemsOf(versionsOf(copy.checklistId)[0]!.id)
    const baseItems = itemsOf(versionsOf(base.checklistId)[0]!.id)
    // 键、顺序、检查说明照搬（自定义项键与正文、标准项条款标识）
    expect(copyItems.map((i) => [i.itemKey, i.sourceType, i.requirementText, i.checkInstruction]))
      .toEqual(baseItems.map((i) => [i.itemKey, i.sourceType, i.requirementText, i.checkInstruction]))
    expect(copyItems.map((i) => i.itemKey)).toEqual(['C:1', 'S:ORG 1.1.1', 'C:2'])
    // 复制事件快照写被复制的检查单及其版本（验收 7）
    const snap = JSON.parse(eventsOf(copy.checklistId)[0]!.contentSnapshotJson!) as { source: { kind: string; code: string; revisionNo: number } }
    expect(snap.source).toMatchObject({ kind: 'custom_copy', code: 'CK-2026-003', revisionNo: 1 })
    // 指定修订号引用标准检查单：与不给修订号同结果（生效版本）
    const source = standardChecklistByCode('ORG 1.1')
    const byRevision = createChecklist(db, ACTOR, {
      name: '指定修订引用单', source: { checklistId: source.id, revisionNo: 1 },
    }, NOW)
    expect(itemsOf(versionsOf(byRevision.checklistId)[0]!.id).map((i) => i.itemKey))
      .toEqual(['S:ORG 1.1.1', 'S:ORG 1.1.2', 'S:ORG 1.1.3', 'S:ORG 1.1.4'])
  })

  it('来源检查单不存在得「找不到」（接口转 404）；名称空被拒（验收 3）', async () => {
    expect(() => createChecklist(db, ACTOR, { name: '无源单', source: { checklistId: 999999 } }, NOW))
      .toThrow(ChecklistNotFound)
    expect(() => createChecklist(db, ACTOR, { name: '   ' }, NOW)).toThrow(ChecklistRejected)
  })
})

describe('M1（里程碑 1）工单 07 服务层：保存草稿的校验（每条规则一个被拒的用例）', () => {
  // 一张专用的草稿单：每条规则的被拒用例打在它上面（beforeAll 建单，避免 describe 收集期碰库打乱编号顺序）
  let draftId = 0
  let ORG_1_1_1 = 0
  let OTHER_VERSION_ITEM_ID = 0 // 另一个标准版本 Ed17R1 的同名条款（本测试库构造的夹具，用于混版被拒用例）
  beforeAll(async () => {
    await prepareStandardSource()
    draftId = createChecklist(db, ACTOR, { name: '校验用草稿单' }, NOW).checklistId
    ORG_1_1_1 = libItemId('ORG 1.1.1')
    // 构造「另一个标准版本」：补标准版本行、子部分行，再在条款库插一行 Ed17R1 的条款（仅本测试库；
    // 条款编号用 1.1.90，避免与现行条款同号先撞「键重复」——本用例针对的是混版）
    db.insert(standardVersion).values({ code: 'Ed17R1', name: '第 17 版（夹具）', status: 'published' }).run()
    db.insert(standardSubsection).values({ versionCode: 'Ed17R1', disciplineCode: 'ORG', code: '1.1', title: 'Fixture subsection' }).run()
    const row = db.select().from(auditItem).where(eq(auditItem.id, ORG_1_1_1)).limit(1).all()[0]!
    const [inserted] = db.insert(auditItem).values({
      code: 'ORG 1.1.90', versionCode: 'Ed17R1', disciplineCode: row.disciplineCode, subsectionCode: row.subsectionCode,
      textEn: 'Ed17 fixture clause for mixed-version rejection.', nature: 'S',
    }).returning({ id: auditItem.id }).all()
    OTHER_VERSION_ITEM_ID = inserted!.id
  })
  const draft = () => draftId

  it('名称超过 100 字被拒（验收 3）', () => {
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, { name: '长'.repeat(101), items: [] }, NOW))
      .toThrow(/不能超过 100 字/)
  })

  it('标准项引用不存在的条款被拒（验收 3）', () => {
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单',
      items: [{ sourceType: 'standard', standardItemId: 999999 }],
    }, NOW)).toThrow(/在条款库里不存在/)
  })

  it('一个版本混用两个标准版本被拒（D16，验收 3）——同一标准版本的不同专业条款可以混', () => {
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单',
      items: [
        { sourceType: 'standard', standardItemId: ORG_1_1_1 },
        { sourceType: 'standard', standardItemId: OTHER_VERSION_ITEM_ID },
      ],
    }, NOW)).toThrow(/只引用同一个标准版本/)
  })

  it('自定义项中文正文缺失被拒（验收 3）', () => {
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单',
      items: [{ sourceType: 'internal', requirementText: '   ' }],
    }, NOW)).toThrow(/中文正文必填/)
  })

  it('中文正文超过 2000 字被拒（长度上限，做法 1）', () => {
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单',
      items: [{ sourceType: 'internal', requirementText: '长'.repeat(2001) }],
    }, NOW)).toThrow(/中文正文不能超过 2000 字/)
  })

  it('检查说明超过 1000 字被拒（长度上限，做法 1）', () => {
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单',
      items: [{ sourceType: 'internal', requirementText: '正文', checkInstruction: '长'.repeat(1001) }],
    }, NOW)).toThrow(/检查说明不能超过 1000 字/)
  })

  it('同一版本内键不重复：引用同一条款两次被拒（验收 3）', () => {
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单',
      items: [
        { sourceType: 'standard', standardItemId: ORG_1_1_1 },
        { sourceType: 'standard', standardItemId: ORG_1_1_1 },
      ],
    }, NOW)).toThrow(/键重复/)
  })

  it('来源类型不合法被拒（词表 standard / internal）', () => {
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单',
      items: [{ sourceType: 'temporary', requirementText: '正文' }],
    }, NOW)).toThrow(/来源类型不合法/)
  })

  it('正常保存：整版替换检查项、名称写回检查单、适用范围重推、保存事件带修订号（验收 3、7）', () => {
    const saved = saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单（改名）',
      items: [
        { sourceType: 'standard', standardItemId: ORG_1_1_1, checkInstruction: '对照原文。' },
        { sourceType: 'internal', requirementText: '自定义正文一。', requirementTextEn: 'Custom text one.', checkInstruction: '说明一' },
      ],
    }, NOW)
    expect(saved).toMatchObject({ checklistId: draft(), revisionNo: 1, itemCount: 2 })
    const row = checklistRow(draft())
    expect(row.name).toBe('校验用草稿单（改名）')
    const version = versionsOf(draft())[0]!
    expect(JSON.parse(version.applicableScopeJson)).toEqual({ standardVersion: 'Ed18R1', disciplines: ['ORG'] })
    expect(itemsOf(version.id).map((i) => [i.itemKey, i.sourceType, i.checkInstruction])).toEqual([
      ['S:ORG 1.1.1', 'standard', '对照原文。'],
      ['C:1', 'internal', '说明一'],
    ])
    const events = eventsOf(draft())
    expect(events.map((e) => e.action)).toEqual(['created', 'saved'])
    expect(events[1]).toMatchObject({ contentRevision: 1 })
    // 整版替换：再存一次只剩自定义项，旧的标准项消失、键从已有最大序号接着排
    const again = saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单（改名）',
      items: [
        { sourceType: 'internal', requirementText: '自定义正文二。', itemKey: 'C:1' }, // 这张检查单出现过的键：沿用
        { sourceType: 'internal', requirementText: '自定义正文三。' }, // 没带键：新分配
      ],
    }, NOW)
    expect(again.itemCount).toBe(2)
    expect(itemsOf(versionsOf(draft())[0]!.id).map((i) => i.itemKey)).toEqual(['C:1', 'C:2'])
  })

  it('带别的检查单的键被拒之外——一律分配新键（不沿用他单的键）；序号只增不减（验收 4）', () => {
    // 当前草稿单版本里已有 C:1、C:2；带入「别的检查单的键」C:9（本单没出现过）→ 分配新键 C:3
    const saved = saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单（改名）',
      items: [
        { sourceType: 'internal', requirementText: '沿用项。', itemKey: 'C:1' }, // 本单出现过的键：沿用
        { sourceType: 'internal', requirementText: '外来键项。', itemKey: 'C:9' }, // 他单的键：不沿用
      ],
    }, NOW)
    expect(saved.itemCount).toBe(2)
    expect(itemsOf(versionsOf(draft())[0]!.id).map((i) => i.itemKey)).toEqual(['C:1', 'C:3'])
    // 序号只增不减：删掉现有项后，新项接着最大序号往后排（不复用 C:2）
    const after = saveDraftVersion(db, ACTOR, draft(), 1, {
      name: '校验用草稿单（改名）',
      items: [{ sourceType: 'internal', requirementText: '重新开始的一项。' }],
    }, NOW)
    expect(after.itemCount).toBe(1)
    expect(itemsOf(versionsOf(draft())[0]!.id).map((i) => i.itemKey)).toEqual(['C:4'])
  })

  it('只有草稿、退回状态的版本可保存：直接改库把版本置为审批中后保存得「被拒绝」（验收 5）', () => {
    sqlite.prepare('update checklist_version set status = ? where checklist_id = ? and revision_no = 1')
      .run('under_review', draft())
    expect(() => saveDraftVersion(db, ACTOR, draft(), 1, { name: '任意', items: [] }, NOW))
      .toThrow(/只有草稿或已退回的版本可以保存/)
    sqlite.prepare('update checklist_version set status = ? where checklist_id = ? and revision_no = 1')
      .run('returned', draft())
    // 退回状态可保存
    expect(saveDraftVersion(db, ACTOR, draft(), 1, { name: '校验用草稿单（改名）', items: [] }, NOW).itemCount).toBe(0)
    sqlite.prepare('update checklist_version set status = ? where checklist_id = ? and revision_no = 1')
      .run('draft', draft())
  })

  it('对标准检查单调保存、删除得「被拒绝」（接口转 400，验收 5）', async () => {
    await prepareStandardSource()
    const standard = standardChecklistByCode('ORG 1.1')
    expect(() => saveDraftVersion(db, ACTOR, standard.id, 1, { name: '改标准单', items: [] }, NOW))
      .toThrow(/标准检查单，不可编制保存/)
    expect(() => deleteChecklist(db, ACTOR, standard.id, NOW)).toThrow(/标准检查单，不可删除/)
  })
})

describe('M1（里程碑 1）工单 07 服务层：删除', () => {
  it('仅一个草稿版本且从未提交过：可删，连同检查项、版本、业务事件一起删，不留孤儿行（验收 6、7）', async () => {
    const victim = createChecklist(db, ACTOR, { name: '待删除单' }, NOW)
    saveDraftVersion(db, ACTOR, victim.checklistId, 1, {
      name: '待删除单', items: [{ sourceType: 'internal', requirementText: '有一项。' }],
    }, NOW)
    const victimVersionId = versionsOf(victim.checklistId)[0]!.id
    expect(eventsOf(victim.checklistId).length).toBeGreaterThan(0)
    expect(deleteChecklist(db, ACTOR, victim.checklistId, NOW)).toEqual({ deleted: true })
    expect(db.select().from(checklist).where(eq(checklist.id, victim.checklistId)).all()).toHaveLength(0)
    expect(db.select().from(checklistVersion).where(eq(checklistVersion.checklistId, victim.checklistId)).all()).toHaveLength(0)
    expect(db.select().from(checklistItem)
      .where(eq(checklistItem.checklistVersionId, victimVersionId)).all()).toHaveLength(0)
    expect(eventsOf(victim.checklistId)).toHaveLength(0) // 业务事件一起删（含删除事件自身）
  })

  it('已提交过（直接改库记提交时间）、或有第二个版本的检查单不可删（验收 6）', async () => {
    const submitted = createChecklist(db, ACTOR, { name: '提交过的草稿单' }, NOW)
    sqlite.prepare('update checklist_version set submitted_at = ? where checklist_id = ?')
      .run(NOW, submitted.checklistId)
    expect(() => deleteChecklist(db, ACTOR, submitted.checklistId, NOW)).toThrow(/从未提交过/)

    const multi = createChecklist(db, ACTOR, { name: '多版本单' }, NOW)
    db.insert(checklistVersion).values({
      checklistId: multi.checklistId, revisionNo: 2, status: 'draft', createdAt: NOW,
    }).run()
    expect(() => deleteChecklist(db, ACTOR, multi.checklistId, NOW)).toThrow(/仅一个草稿版本/)
  })

  it('删除不存在的检查单得「找不到」（接口转 404）', () => {
    try {
      deleteChecklist(db, ACTOR, 999999, NOW)
      expect.unreachable('应当抛出找不到')
    } catch (e) {
      expect(e).toBeInstanceOf(ChecklistNotFound)
      expect(caughtReason(e)).toContain('不存在')
    }
  })
})

describe('M1（里程碑 1）工单 07 服务层：读模型（列表、详情、版本检查项）', () => {
  it('列表支持自制检查单：按种类、状态、关键词筛选；标准版本与专业由检查项推出（验收 8）', async () => {
    const custom = listChecklists({ kind: 'custom_standard' }, 1, 100)
    expect(custom.items.every((r) => r.code.startsWith('CK-'))).toBe(true)
    expect(custom.items.length).toBeGreaterThanOrEqual(4)
    // 状态筛选（最新版本状态）：草稿状态的单子含「校验用草稿单（改名）」
    const draftOnly = listChecklists({ kind: 'custom_standard', status: 'draft' }, 1, 100)
    expect(draftOnly.items.every((r) => r.latestRevisionStatus === 'draft')).toBe(true)
    const byKeyword = listChecklists({ kind: 'custom_standard', q: '校验用草稿单' }, 1, 100)
    expect(byKeyword.items.some((r) => r.name === '校验用草稿单（改名）')).toBe(true)
    // 专业与标准版本由检查项推出；全是自定义项的为空
    const withStandard = custom.items.find((r) => r.name === '组织管理引用单')!
    expect(withStandard.standardVersion).toBe('Ed18R1')
    expect(withStandard.disciplines).toEqual(['ORG'])
    const customOnly = custom.items.find((r) => r.name === '校验用草稿单（改名）')!
    expect(customOnly.standardVersion).toBeNull()
    expect(customOnly.disciplines).toEqual([])
    expect(customOnly.itemCount).toBe(0) // 没有生效版本：数最新版本（0 项）
  })

  it('详情带版本清单与编制人姓名；某版本检查项能分辨来源并带显示编号（验收 8）', async () => {
    expect(getChecklistDetail(standardChecklistByCode('ORG 1.1').id)).not.toBeNull() // 标准检查单详情不受本票影响（对照）
    const [custom] = listChecklists({ kind: 'custom_standard', q: '底稿单' }, 1, 10).items
    const d = getChecklistDetail(custom.id)
    expect(d).not.toBeNull()
    if (!d) return
    expect(d).toMatchObject({ kind: 'custom_standard', createdByName: '演示管理员' })
    expect(d.versions.map((v) => [v.revisionNo, v.status, v.itemCount])).toEqual([[1, 'draft', 3]])

    const lookup = getChecklistVersionItems(custom.id, 1)
    expect(lookup.ok).toBe(true)
    if (!lookup.ok) return
    const { items } = lookup.result
    // 标准项带条款编号与英文原文、性质、标记；自定义项带中英文正文；都带检查说明与显示编号
    const std = items.find((i) => i.sourceType === 'standard')!
    expect(std).toMatchObject({ code: 'ORG 1.1.1', displayNo: 'ORG 1.1.1', checkInstruction: '对照手册原文。' })
    expect(std.content?.textEn).toBeTruthy()
    expect(std.content?.nature).toBe('S')
    const custom1 = items.find((i) => i.itemKey === 'C:1')!
    expect(custom1).toMatchObject({
      displayNo: 'CUS-1', requirementText: '飞行前准备文件齐全。', checkInstruction: '核对放行文件签署。',
    })
    expect(custom1.code).toBeNull()
    const custom2 = items.find((i) => i.itemKey === 'C:2')!
    expect(custom2.displayNo).toBe('CUS-2')
    expect(custom2.requirementTextEn).toBeNull()
  })

  it('validateChecklistItems 可独立复用（工单 09 提交前再校验、工单 10 模板用同一份）', () => {
    const id = createChecklist(db, ACTOR, { name: '独立校验单' }, NOW).checklistId
    const items = validateChecklistItems(db, id, [
      { sourceType: 'internal', requirementText: '独立校验的一项。' },
      { sourceType: 'standard', standardItemId: libItemId('ORG 1.1.2') },
    ])
    expect(items.map((i) => i.itemKey)).toEqual(['C:1', 'S:ORG 1.1.2'])
    expect(items[1]!.checkInstruction).toBeNull()
  })
})

describe('M1（里程碑 1）工单 08 服务层：编辑器保存的键稳定性', () => {
  it('连续两次保存，自定义项键与显示编号（CUS（自定义）-<序号>）不变（验收 5）', async () => {
    const id = createChecklist(db, ACTOR, { name: '编辑器键稳定单' }, NOW).checklistId
    // 第一次保存：一个标准项＋两个自定义项（不带键，服务端分配 C:1、C:2）
    saveDraftVersion(db, ACTOR, id, 1, {
      name: '编辑器键稳定单',
      items: [
        { sourceType: 'standard', standardItemId: libItemId('ORG 1.1.1'), checkInstruction: '对照原文。' },
        { sourceType: 'internal', requirementText: '自定义项一。', checkInstruction: '说明一。' },
        { sourceType: 'internal', requirementText: '自定义项二。' },
      ],
    }, NOW)
    const read1 = getChecklistVersionItems(id, 1)
    expect(read1.ok).toBe(true)
    if (!read1.ok) return
    const custom1 = read1.result.items.filter((i) => i.sourceType === 'internal')
    expect(custom1.map((i) => [i.displayNo, i.checkInstruction])).toEqual([['CUS-1', '说明一。'], ['CUS-2', null]])

    // 第二次保存：编辑器把已有键原样带回（页面的编辑器模型保留 itemKey）＋调整顺序＋改检查说明
    saveDraftVersion(db, ACTOR, id, 1, {
      name: '编辑器键稳定单',
      items: [
        { itemKey: 'C:2', sourceType: 'internal', requirementText: '自定义项二（改）。', checkInstruction: '说明二。' },
        { itemKey: 'S:ORG 1.1.1', sourceType: 'standard', standardItemId: libItemId('ORG 1.1.1'), checkInstruction: '对照原文（改）。' },
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '自定义项一（改）。' },
      ],
    }, NOW)
    const read2 = getChecklistVersionItems(id, 1)
    expect(read2.ok).toBe(true)
    if (!read2.ok) return
    // 键与显示编号跨保存不变（顺序可调整）；检查说明按保存的值读回
    expect(read2.result.items.map((i) => [i.itemKey, i.displayNo, i.checkInstruction])).toEqual([
      ['C:2', 'CUS-2', '说明二。'],
      ['S:ORG 1.1.1', 'ORG 1.1.1', '对照原文（改）。'],
      ['C:1', 'CUS-1', null],
    ])
  })

  it('新增自定义项的序号接着这张检查单已有键的最大序号往后排（验收 5）', async () => {
    const id = createChecklist(db, ACTOR, { name: '序号递增单' }, NOW).checklistId
    saveDraftVersion(db, ACTOR, id, 1, {
      name: '序号递增单',
      items: [{ sourceType: 'internal', requirementText: '第一项。' }],
    }, NOW)
    // 再加两项：不带键的新增项接着 C:1 往后排（C:2、C:3），已有项的键沿用
    saveDraftVersion(db, ACTOR, id, 1, {
      name: '序号递增单',
      items: [
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '第一项。' },
        { sourceType: 'internal', requirementText: '第二项。' },
        { sourceType: 'internal', requirementText: '第三项。' },
      ],
    }, NOW)
    const read = getChecklistVersionItems(id, 1)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.result.items.map((i) => i.displayNo)).toEqual(['CUS-1', 'CUS-2', 'CUS-3'])
  })
})

describe('M1（里程碑 1）工单 09 服务层：提交审批', () => {
  let flowId = 0
  beforeAll(async () => {
    await prepareStandardSource()
    // 一张走完整生命周期的单：编制 → 提交 → 退回 → 重提 → 通过 → 修订 → 再通过 → 停用 → 启用
    flowId = createChecklist(db, ACTOR, { name: '生命周期单' }, NOW).checklistId
    saveDraftVersion(db, ACTOR, flowId, 1, {
      name: '生命周期单',
      items: [
        { sourceType: 'standard', standardItemId: libItemId('ORG 1.1.1') },
        { sourceType: 'internal', requirementText: '生命周期自定义项。' },
      ],
    }, NOW)
  })

  it('提交：状态转审批中、记提交时间、流程快照写配置标识与修订号与节点；提交事件先记为待办（验收 1、2、5）', () => {
    const submitted = submitVersion(db, ACTOR, flowId, 1, NOW)
    expect(submitted.status).toBe('under_review')
    const version = versionsOf(flowId).find((v) => v.revisionNo === 1)!
    expect(version.status).toBe('under_review')
    expect(version.submittedAt).toBe(NOW)
    const snapshot = JSON.parse(version.workflowSnapshotJson) as { settingId: number; revisionNo: number; nodes: { code: string; permission: string }[] }
    expect(snapshot.revisionNo).toBe(1)
    expect(snapshot.nodes).toEqual([{ code: 'approve', name: '审批', permission: 'checklist.custom.approve' }])
    expect(snapshot.settingId).toBeGreaterThan(0)
    // 提交事件：state pending（待办）
    const events = eventsOf(flowId)
    const submitEvent = events.find((e) => e.action === 'submitted')!
    expect(submitEvent).toMatchObject({ state: 'pending', contentRevision: 1, actorId: adminId })
  })

  it('重复提交被状态条件挡住：得「被拒绝」，不产生第二条提交事件（验收 8）', () => {
    expect(() => submitVersion(db, ACTOR, flowId, 1, NOW)).toThrow(/只有草稿或已退回的版本可以提交/)
    expect(eventsOf(flowId).filter((e) => e.action === 'submitted')).toHaveLength(1)
  })

  it('空白检查单不能提交；提交前逐项再校验（库里的项被改坏后提交被拒）（验收 1）', async () => {
    const blank = createChecklist(db, ACTOR, { name: '空白提交单' }, NOW).checklistId
    expect(() => submitVersion(db, ACTOR, blank, 1, NOW)).toThrow(/检查项至少一项/)
    // 直接改测试库把已保存项的中文正文改超长：提交（再校验）被拒，保存接口同样拦
    const withItem = createChecklist(db, ACTOR, { name: '再校验单' }, NOW).checklistId
    saveDraftVersion(db, ACTOR, withItem, 1, {
      name: '再校验单',
      items: [{ sourceType: 'internal', requirementText: '正文。' }],
    }, NOW)
    sqlite.prepare(`update checklist_item set requirement_text = ? where checklist_version_id = ?`)
      .run('长'.repeat(2001), versionsOf(withItem)[0]!.id)
    expect(() => submitVersion(db, ACTOR, withItem, 1, NOW)).toThrow(/中文正文不能超过 2000 字/)
  })

  it('库里没有生效的流程配置、或配置不是单节点时拒绝提交（验收 2）', () => {
    // 用一张新的草稿单打配置用例（生命周期单此刻已在审批中，状态检查会先拦）
    const draft = createChecklist(db, ACTOR, { name: '流程配置用例单' }, NOW).checklistId
    saveDraftVersion(db, ACTOR, draft, 1, {
      name: '流程配置用例单',
      items: [{ sourceType: 'internal', requirementText: '有一项。' }],
    }, NOW)
    const activeId = (sqlite.prepare("select id from app_setting where code = 'checklist_workflow' and status = 'active'").get() as { id: number }).id
    const originalValue = (sqlite.prepare('select value_json from app_setting where id = ?').get(activeId) as { value_json: string }).value_json
    try {
      // 配置不是单节点：拒绝
      sqlite.prepare('update app_setting set value_json = ? where id = ?').run(
        JSON.stringify({ nodes: [{ code: 'a', name: '甲', permission: 'checklist.custom.approve' }, { code: 'b', name: '乙', permission: 'checklist.custom.approve' }] }), activeId)
      expect(() => submitVersion(db, ACTOR, draft, 1, NOW)).toThrow(/不是单节点/)
      // 库里没有生效配置：拒绝
      sqlite.prepare("update app_setting set status = 'historical' where id = ?").run(activeId)
      expect(() => submitVersion(db, ACTOR, draft, 1, NOW)).toThrow(/还没有生效的审批流程配置/)
    } finally {
      sqlite.prepare('update app_setting set value_json = ?, status = ? where id = ?').run(originalValue, 'active', activeId)
    }
  })

  it('退回：意见必填；版本转退回、提交事件办结、追加退回事件（人、时间、意见、修订号）（验收 4、5）', () => {
    expect(() => reviewVersion(db, ACTOR, flowId, 1, { decision: 'return' }, NOW)).toThrow(/退回必须填写意见/)
    const reviewed = reviewVersion(db, ACTOR, flowId, 1, { decision: 'return', comment: '检查说明太笼统，请补充。' }, NOW)
    expect(reviewed.status).toBe('returned')
    expect(versionsOf(flowId)[0]!.status).toBe('returned')
    const events = eventsOf(flowId)
    expect(events.find((e) => e.action === 'submitted')!.state).toBe('completed') // 办结
    const returnEvent = events.find((e) => e.action === 'returned')!
    expect(returnEvent).toMatchObject({ state: 'completed', contentRevision: 1, actorId: adminId, comment: '检查说明太笼统，请补充。' })
  })

  it('重提后通过：版本生效、记生效时间；重复审批被状态条件挡住不产生第二条事件（验收 3、8）', () => {
    submitVersion(db, ACTOR, flowId, 1, NOW) // 重提（退回状态可提交）
    const approved = reviewVersion(db, ACTOR, flowId, 1, { decision: 'approve' }, NOW)
    expect(approved.status).toBe('effective')
    const version = versionsOf(flowId)[0]!
    expect(version.status).toBe('effective')
    expect(version.effectiveAt).toBe(NOW)
    expect(db.select().from(checklistVersion).where(eq(checklistVersion.checklistId, flowId)).all()
      .filter((v) => v.status === 'effective')).toHaveLength(1)
    // 重复审批：状态条件挡住
    expect(() => reviewVersion(db, ACTOR, flowId, 1, { decision: 'approve' }, NOW)).toThrow(/只有审批中的版本可以审批/)
    expect(eventsOf(flowId).filter((e) => e.action === 'approved')).toHaveLength(1)
  })

  it('修订：基于生效版本新建草稿（修订号加一、检查项与键照搬）；对非最新修订号提交被拒（验收 6）', () => {
    // 在办版本不存在才可修订；生效中的单可修订
    const revision = createRevision(db, ACTOR, flowId, NOW)
    expect(revision).toMatchObject({ checklistId: flowId, revisionNo: 2, itemCount: 2 })
    const v2 = versionsOf(flowId).find((v) => v.revisionNo === 2)!
    expect(v2.status).toBe('draft')
    expect(itemsOf(v2.id).map((i) => i.itemKey)).toEqual(['S:ORG 1.1.1', 'C:1']) // 检查项与键照搬
    // 旧版本（第 1 版）不再是最新：不可提交
    expect(() => submitVersion(db, ACTOR, flowId, 1, NOW)).toThrow(/最新/)
    // 已有在办版本（第 2 版草稿）时不可再修订
    expect(() => createRevision(db, ACTOR, flowId, NOW)).toThrow(/只允许一个在办版本/)
  })

  it('再次通过：原生效版本转历史，全程只有一个生效版本（验收 3）', () => {
    submitVersion(db, ACTOR, flowId, 2, NOW)
    expect(reviewVersion(db, ACTOR, flowId, 2, { decision: 'approve' }, NOW).status).toBe('effective')
    const versions = versionsOf(flowId)
    expect(versions.map((v) => [v.revisionNo, v.status])).toEqual([[1, 'historical'], [2, 'effective']])
    expect(versions.filter((v) => v.status === 'effective')).toHaveLength(1)
  })

  it('停用与启用：原因必填；停用后不可编制、提交、修订，生效版本保留；启用恢复；重复停用被挡（验收 7）', () => {
    expect(() => setChecklistStatus(db, ACTOR, flowId, { action: 'disable' }, NOW)).toThrow(/原因必填/)
    expect(setChecklistStatus(db, ACTOR, flowId, { action: 'disable', reason: '演示期暂不使用' }, NOW))
      .toEqual({ checklistId: flowId, status: 'inactive' })
    // 生效版本原样保留
    expect(versionsOf(flowId).find((v) => v.revisionNo === 2)!.status).toBe('effective')
    // 停用后不可编制、提交、修订
    expect(() => saveDraftVersion(db, ACTOR, flowId, 2, { name: 'x', items: [] }, NOW)).toThrow(/已停用/)
    expect(() => submitVersion(db, ACTOR, flowId, 2, NOW)).toThrow(/已停用/)
    expect(() => createRevision(db, ACTOR, flowId, NOW)).toThrow(/已停用/)
    // 重复停用被挡；启用恢复
    expect(() => setChecklistStatus(db, ACTOR, flowId, { action: 'disable', reason: '再停一次' }, NOW)).toThrow(/状态已变化/)
    expect(setChecklistStatus(db, ACTOR, flowId, { action: 'enable', reason: '演示恢复使用' }, NOW))
      .toEqual({ checklistId: flowId, status: 'active' })
    // 事件：停用与启用各一条，意见列记原因
    const events = eventsOf(flowId)
    expect(events.find((e) => e.action === 'disabled')!.comment).toBe('演示期暂不使用')
    expect(events.find((e) => e.action === 'enabled')!.comment).toBe('演示恢复使用')
  })

  it('事件清单：动作、操作人、时间、意见、修订号齐全，按发生顺序；检查单不存在返回空（验收 10）', () => {
    const events = listChecklistEvents(db, flowId)
    expect(events).not.toBeNull()
    expect(events!.map((e) => e.action)).toEqual([
      'created', 'saved', 'submitted', 'returned', 'submitted', 'approved',
      'revision_created', 'submitted', 'approved', 'disabled', 'enabled',
    ])
    expect(events!.every((e) => e.actorName === '演示管理员')).toBe(true)
    expect(events!.every((e) => e.occurredAt === NOW)).toBe(true)
    expect(events!.find((e) => e.action === 'returned')!.comment).toContain('检查说明太笼统')
    expect(listChecklistEvents(db, 999999)).toBeNull()
  })
})

describe('M1（里程碑 1）工单 09 服务层：版本差异（五类）', () => {
  it('按键匹配：新增、移除、内容或检查说明变化、顺序变化、未变各归各类（验收 9）', async () => {
    await prepareStandardSource()
    const id = createChecklist(db, ACTOR, { name: '差异对比单' }, NOW).checklistId
    saveDraftVersion(db, ACTOR, id, 1, {
      name: '差异对比单',
      items: [
        { sourceType: 'standard', standardItemId: libItemId('ORG 1.1.1') }, // S:a——两版都在、未变
        { sourceType: 'internal', requirementText: '正文一。' }, // C:1——B 版改检查说明：内容变化
        { sourceType: 'internal', requirementText: '正文二。' }, // C:2——B 版移到最前：顺序变化
        { sourceType: 'standard', standardItemId: libItemId('ORG 1.1.2') }, // S:b——B 版移除
      ],
    }, NOW)
    submitVersion(db, ACTOR, id, 1, NOW)
    reviewVersion(db, ACTOR, id, 1, { decision: 'approve' }, NOW)
    createRevision(db, ACTOR, id, NOW)
    saveDraftVersion(db, ACTOR, id, 2, {
      name: '差异对比单',
      items: [
        { itemKey: 'C:2', sourceType: 'internal', requirementText: '正文二。' }, // 移到最前
        { itemKey: 'S:ORG 1.1.1', sourceType: 'standard', standardItemId: libItemId('ORG 1.1.1') },
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '正文一。', checkInstruction: '补充检查说明。' },
        { sourceType: 'standard', standardItemId: libItemId('ORG 1.1.3') }, // 新增（键 C:1 之后分配的是标准键）
      ],
    }, NOW)
    const diff = diffVersions(db, id, 1, 2)
    expect(diff.revisionA).toBe(1)
    expect(diff.revisionB).toBe(2)
    expect(diff.counts).toEqual({ added: 1, removed: 1, changed: 1, order: 2, unchanged: 0 })
    const byKind = (kind: string) => diff.rows.filter((r) => r.kind === kind)
    expect(byKind('added').map((r) => r.itemKey)).toEqual(['S:ORG 1.1.3'])
    expect(byKind('removed').map((r) => r.itemKey)).toEqual(['S:ORG 1.1.2'])
    expect(byKind('changed')).toEqual([
      expect.objectContaining({ itemKey: 'C:1', displayNo: 'CUS-1', fields: ['检查说明'], indexA: 2, indexB: 3 }),
    ])
    // 顺序变化：相对顺序变了的两项，两侧序号对照（A 版序号 → B 版序号）
    expect(byKind('order').map((r) => [r.itemKey, r.indexA, r.indexB])).toEqual([
      ['C:2', 3, 1],
      ['S:ORG 1.1.1', 1, 2],
    ])
  })
})
