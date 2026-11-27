// 标准检查单生成服务的服务层测试（M1（里程碑 1）工单 06，验收里服务层能验的各条）：
// 生成结构（22 张 / 77 项 / 编号 / 分组键 / 适用范围 / 事件快照全文）、幂等、组成换版、
// 内容换版（覆盖发布改正文 / 性质 / 标记 / 审计行动 / 成熟度判据各一条，另加直接改测试库中文正文一条）、
// 旧版本内容冻结（快照是旧版本显示内容的出处）、找不到生成事件按有变化处理、一次生成一个事务整体回滚。
//
// 期望值来自独立真值源：Python 基准 JSON（JavaScript 对象表示法）（77 条九字段、22 组）与
// .scratch/checklist-m1/spec.md 的「签名口径」。用例顺序敏感（每个动作都改库），按文件内顺序执行。
// 覆盖发布的做法：再发布一个同版本、含同编号条款但单一字段不同的构造批次（其余字段按库里现行值忠实重建，
// 保证变化只落在目标字段上），带覆盖标志——与 test/publish-diff-pdf.test.ts 的覆盖发布同一服务函数。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m1-std-service.db 与存档目录 data/test-m1-std-service-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import * as schema from '../server/db/schema'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  auditItem, businessEvent, checklist, checklistItem, checklistVersion, maturityCriteria,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch } from '../server/utils/publish-service'
import { listChecklistGroups } from '../server/utils/item-library-service'
import { syncStandardChecklists, standardChecklistStatus } from '../server/utils/standard-checklist-service'
import {
  getChecklistVersionItems, listChecklists,
} from '../server/utils/checklist-query-service'
import { buildDocx, headRows, main, maturityRow, p, subsectionHeading, tc, tr } from './helpers/docx-fixture'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对，join 出的绝对路径在 Windows 上是反斜杠
const TEST_DB = 'data/test-m1-std-service.db'
const UPLOADS = 'data/test-m1-std-service-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m1-std）：真实数据的快照与指纹在 afterAll 里比对
const { removeTestPath, snapshot, fileStamp } = createTestIsolation('data/test-m1-std')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子（生成要有操作人）；
// 连库命令一律显式指向专属库——导入 / 校核 / 发布服务内部经 useDb() 取 DATABASE_URL
mkdirSync(join(repoRoot, 'data'), { recursive: true }) // data 目录通常已存在，稳妥起见确保一次
for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
  if (existsSync(f)) rmSync(f)
}
removeTestPath(UPLOADS)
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

/** 独立真值源：Python 基准（顶层数组，77 条九字段），按显示编号建索引 */
const spike = JSON.parse(readFileSync(join(repoRoot, '.scratch/spike-org-result.json'), 'utf-8')) as {
  code: string; text: string; nature: string; markers: string[]; actions: string[]
  guidance: string | null
  maturity?: { desired?: string; suitability?: string; tiers?: { level: string; items: { seq: string; text: string }[] }[] } | null
}[]
const spikeByCode = new Map(spike.map((x) => [`ORG ${x.code}`, x]))
/** 已知正确值：真实分册的组单 22 组、条款 77 条（T4/T5 实测与 Python 基准一致） */
const GOLDEN_GROUPS = 22
const GOLDEN_ITEMS = 77

// 生成动作的操作人：种子里的演示管理员（持有 standard.checklist.sync 的质量审计管理人员）
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const REVIEW_ACTOR = { name: '演示管理员', userId: adminId }
const NOW = '2026-11-25T08:00:00.000Z'

// ---------- 数据准备与夹具 ----------

/** XML（可扩展标记语言）转义：正文、指导材料、判据文本来自库里的真实值，可能带 & < > */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 取库里的现行条款行（生成 / 重建夹具都以库为基准） */
const libRow = (code: string) => {
  const [row] = db.select().from(auditItem).where(and(eq(auditItem.code, code), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
  if (!row) throw new Error(`库里没有条款 ${code}`)
  return row
}

/** 按库里现行值忠实重建一条条款的表格行（保证覆盖发布后变化只落在 override 指定的字段上）。
 *  注意标记回填：库里的正文已剥掉标记，重建时把标记追加回正文末尾——解析器剥离后正文与标记都能复原 */
function rebuiltRows(code: string, override: { text?: string } = {}) {
  const row = libRow(code)
  const markers = JSON.parse(row.markersJson) as string[]
  const base = override.text ?? row.textEn
  const fullText = markers.length ? `${base} ${markers.join(' ')}` : base
  const rows = headRows(code, esc(fullText))
  // 第 5 行审计行动：库里 actionsJson 的每一条重建为一个勾选行
  const actions = JSON.parse(row.actionsJson) as string[]
  rows[4] = tr([tc(p('Auditor Actions') + actions.map((a) => p(`☐ ${esc(a)}`)).join(''))])
  // 第 6 行指导材料：按换行分段重建（解析器按段落 join('\n')）
  rows[5] = tr([tc(p('Guidance') + (row.guidance ?? '').split('\n').filter((x) => x !== '').map((g) => p(esc(g))).join(''))])
  // 第 7 行成熟度（有则按库里的判据行重建；档内续行档名留空，与真实版式一致）
  const criteria = db.select().from(maturityCriteria)
    .where(and(eq(maturityCriteria.itemCode, code), eq(maturityCriteria.versionCode, 'Ed18R1'))).all()
    .sort((a, z) => a.sortOrder - z.sortOrder)
  if (criteria.length) {
    const list = criteria.map((c, i) => [i === 0 || criteria[i - 1]!.tierLevel !== c.tierLevel ? c.tierLevel : '', c.seq, esc(c.text)] as [string, string, string])
    rows.push(maturityRow(esc(row.maturityDesired ?? ''), esc(row.maturitySuitability ?? ''), list))
  }
  return { rows, subsectionCode: row.subsectionCode }
}

/** 上传一个构造批次（挂在指定子部分下）并校核完成；返回批次标识 */
async function uploadFixture(tag: string, body: string): Promise<number> {
  const out = await importDocx(`fixture-m1-06-${tag}.docx`, await buildDocx(body), ACTOR)
  if (out.batchId === undefined) throw new Error(`样本 ${tag} 没有生成新批次`)
  const confirmed = confirmMany(out.batchId, REVIEW_ACTOR)
  if (!confirmed?.confirmed) throw new Error(`样本 ${tag} 校核失败：${JSON.stringify(confirmed)}`)
  return out.batchId
}

/** 发布真实分册（首个数据源） */
let published = false
async function publishGolden() {
  if (published) return
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, REVIEW_ACTOR)
  const outcome = publishBatch(out.batchId!, {})
  expect(outcome.status).toBe('published')
  expect(outcome.summary?.itemsPublished).toBe(GOLDEN_ITEMS)
  published = true
}

/** 找一张标准检查单（按分组键） */
const checklistByGroup = (groupKey: string) => {
  const [row] = db.select().from(checklist).where(eq(checklist.autoGroupKey, groupKey)).limit(1).all()
  if (!row) throw new Error(`没有分组键为 ${groupKey} 的检查单`)
  return row
}
const versionsOf = (checklistId: number) =>
  db.select().from(checklistVersion).where(eq(checklistVersion.checklistId, checklistId))
    .orderBy(checklistVersion.revisionNo).all()
const itemsOf = (versionId: number) =>
  db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, versionId))
    .orderBy(checklistItem.sortOrder).all()
const eventsOf = (checklistId: number) =>
  db.select().from(businessEvent).where(and(eq(businessEvent.objectType, 'checklist'), eq(businessEvent.objectId, checklistId)))
    .orderBy(businessEvent.id).all()

// ———————————————— 用例（顺序敏感） ————————————————

describe('M1（里程碑 1）工单 06 服务层：生成与结构', () => {
  it('发布真实分册后生成：22 张检查单、检查项合计 77 条，字段与派生分组逐组一致（验收 1、2）', async () => {
    await publishGolden()
    const result = syncStandardChecklists(db, ACTOR, NOW)
    expect(result).toEqual({ created: GOLDEN_GROUPS, updated: 0, unchanged: 0 })

    const rows = db.select().from(checklist).all()
    expect(rows).toHaveLength(GOLDEN_GROUPS)
    expect(rows.every((r) => r.kind === 'standard' && r.status === 'active')).toBe(true)
    // 编号「专业码 子部分码」、分组键「专业码|子部分码」、名称取子部分标题
    const first = checklistByGroup('ORG|1.1')
    expect(first.code).toBe('ORG 1.1')
    expect(first.name).toBe('Management System Overview')
    // 每张恰一个第 1 版且生效；适用范围记标准版本、专业与子部分
    let itemCount = 0
    for (const row of rows) {
      const versions = versionsOf(row.id)
      expect(versions).toHaveLength(1)
      expect(versions[0]).toMatchObject({ revisionNo: 1, status: 'effective' })
      expect(versions[0]!.effectiveAt).toBe(NOW)
      expect(JSON.parse(versions[0]!.applicableScopeJson)).toEqual({
        standardVersion: 'Ed18R1', disciplines: ['ORG'], subsection: row.autoGroupKey!.split('|')[1],
      })
      itemCount += itemsOf(versions[0]!.id).length
    }
    expect(itemCount).toBe(GOLDEN_ITEMS)
    // 组成项：键 S:<条款编号>、按编号自然序、引用条款行
    const items11 = itemsOf(versionsOf(checklistByGroup('ORG|1.1').id)[0]!.id)
    expect(items11.map((i) => i.itemKey)).toEqual(['S:ORG 1.1.1', 'S:ORG 1.1.2', 'S:ORG 1.1.3', 'S:ORG 1.1.4'])
    expect(items11.every((i) => i.sourceType === 'standard' && i.standardItemId !== null)).toBe(true)
    // 与派生视图逐组一致（条数与当前标准版本）
    const derived = listChecklistGroups({}).groups.map((g) => `${g.disciplineCode}|${g.subsectionCode}:${g.itemCount}`)
    const controlled = listChecklists({ kind: 'standard' }, 1, 100).items
      .map((r) => `${r.code.replace(' ', '|')}:${r.itemCount}`)
    expect(controlled).toEqual(derived)
    // 内容不写进组成项的两个正文列（字段字典含义是「自定义要求正文」）
    expect(items11.every((i) => i.requirementText === null && i.requirementTextEn === null)).toBe(true)
  })

  it('生成事件带内容快照全文（七个比较值、中文正文、成熟度判据清单）——它是冻结内容的出处（验收 1、5）', async () => {
    const cl = checklistByGroup('ORG|1.1')
    const events = eventsOf(cl.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ action: 'generated', contentRevision: 1, state: 'completed', actorId: adminId })
    const snap = JSON.parse(events[0]!.contentSnapshotJson!) as {
      standardVersion: string; discipline: string; subsection: string
      items: { itemKey: string; code: string; content: { compared: Record<string, string | null>; textZh: string | null; criteria: unknown[] } }[]
    }
    expect(snap).toMatchObject({ standardVersion: 'Ed18R1', discipline: 'ORG', subsection: '1.1' })
    const first = snap.items[0]!
    expect(first.itemKey).toBe('S:ORG 1.1.1')
    // 七个比较值与中文正文（演示期发布只写英文，中文为空）
    expect(first.content.compared['标准要求']).toBe(spikeByCode.get('ORG 1.1.1')!.text)
    expect(first.content.compared['性质']).toBe('S')
    expect(first.content.compared['指导材料']).toBe(spikeByCode.get('ORG 1.1.1')!.guidance)
    expect(first.content.compared['审计行动']).toBe(spikeByCode.get('ORG 1.1.1')!.actions.join('\n'))
    expect(first.content.compared['条款标记']).toBe(spikeByCode.get('ORG 1.1.1')!.markers.join(' '))
    expect(first.content.compared['期望结果']).toBe(spikeByCode.get('ORG 1.1.1')!.maturity?.desired ?? null)
    expect(first.content.compared['适用性考虑']).toBe(spikeByCode.get('ORG 1.1.1')!.maturity?.suitability ?? null)
    expect(first.content.textZh).toBeNull()
    // 成熟度判据清单（每条带档名、序号、文本）——覆盖发布删掉重建后，旧版本只能从快照取
    expect(first.content.criteria).toEqual(
      spikeByCode.get('ORG 1.1.1')!.maturity!.tiers!.flatMap((t) => t.items.map((i) => ({ tierLevel: t.level, seq: i.seq, text: i.text }))))
  })

  it('幂等：重复生成不新增检查单、不新增版本、不新增事件（验收 3）', async () => {
    const before = {
      checklists: db.select().from(checklist).all().length,
      versions: db.select().from(checklistVersion).all().length,
      items: db.select().from(checklistItem).all().length,
      events: db.select().from(businessEvent).where(eq(businessEvent.objectType, 'checklist')).all().length,
    }
    expect(syncStandardChecklists(db, ACTOR, NOW)).toEqual({ created: 0, updated: 0, unchanged: GOLDEN_GROUPS })
    expect({
      checklists: db.select().from(checklist).all().length,
      versions: db.select().from(checklistVersion).all().length,
      items: db.select().from(checklistItem).all().length,
      events: db.select().from(businessEvent).where(eq(businessEvent.objectType, 'checklist')).all().length,
    }).toEqual(before)
    // 状态接口同一口径：全部最新
    expect(standardChecklistStatus(db)).toEqual({ publishedGroups: GOLDEN_GROUPS, generated: GOLDEN_GROUPS, pending: 0 })
  })
})

describe('M1（里程碑 1）工单 06 服务层：换版（组成变了）', () => {
  it('某子部分条款新增 → 该检查单出下一修订号并生效、原生效版本转历史、记事件；其他检查单不动（验收 4）', async () => {
    const batchId = await uploadFixture('composition', subsectionHeading('1.1', 'Management System Overview') +
      main(headRows('ORG 1.1.9', 'The Operator shall be a newly composed clause for composition change.')))
    const outcome = publishBatch(batchId, {})
    expect(outcome.status).toBe('published')

    const result = syncStandardChecklists(db, ACTOR, NOW)
    expect(result).toEqual({ created: 0, updated: 1, unchanged: GOLDEN_GROUPS - 1 })

    const cl = checklistByGroup('ORG|1.1')
    const versions = versionsOf(cl.id)
    expect(versions.map((v) => [v.revisionNo, v.status])).toEqual([[1, 'historical'], [2, 'effective']])
    expect(itemsOf(versions[1]!.id).map((i) => i.itemKey)).toEqual(
      ['S:ORG 1.1.1', 'S:ORG 1.1.2', 'S:ORG 1.1.3', 'S:ORG 1.1.4', 'S:ORG 1.1.9'])
    // 同一检查单始终只有一个生效版本（库里唯一索引 + 事实核对）
    expect(versions.filter((v) => v.status === 'effective')).toHaveLength(1)
    // 事件：动作 standard_updated、修订号 2、快照里列新增项
    const events = eventsOf(cl.id)
    expect(events).toHaveLength(2)
    expect(events[1]).toMatchObject({ action: 'standard_updated', contentRevision: 2 })
    const snap = JSON.parse(events[1]!.contentSnapshotJson!) as { changes?: { added: string[]; removed: string[]; content: unknown[] } }
    expect(snap.changes).toMatchObject({ added: ['S:ORG 1.1.9'], removed: [], content: [] })
    // 状态接口：该组需更新 → 生成后回到 0（与生成用同一个比较）
    expect(standardChecklistStatus(db)).toEqual({ publishedGroups: GOLDEN_GROUPS, generated: GOLDEN_GROUPS, pending: 0 })
  })
})

describe('M1（里程碑 1）工单 06 服务层：换版（内容变了·覆盖发布）', () => {
  /** 覆盖发布一条条款（其余字段按库里现行值忠实重建，变化只落在 override 上）后同步，返回该次换版事件的变化清单 */
  async function overwriteAndSync(code: string, override: { text?: string }, tag: string) {
    const { rows, subsectionCode } = rebuiltRows(code, override)
    const batchId = await uploadFixture(tag, subsectionHeading(subsectionCode, 'Fixture') + main(rows))
    const outcome = publishBatch(batchId, { overwrite: true })
    expect(outcome.status).toBe('published')
    const result = syncStandardChecklists(db, ACTOR, NOW)
    expect(result).toEqual({ created: 0, updated: 1, unchanged: GOLDEN_GROUPS - 1 })
    const row = libRow(code)
    const events = eventsOf(checklistByGroup(`${row.disciplineCode}|${row.subsectionCode}`).id)
    return JSON.parse(events.at(-1)!.contentSnapshotJson!) as {
      changes?: { added: string[]; removed: string[]; content: { itemKey: string; code: string; fields: string[] }[] }
    }
  }

  it('正文：只改标准要求 → 该检查单换版，事件快照列出变化条款与变化项（验收 5）', async () => {
    const snap = await overwriteAndSync('ORG 4.2.1', { text: `${libRow('ORG 4.2.1').textEn} Revised for content signature.` }, 'text')
    expect(snap.changes?.added).toEqual([])
    expect(snap.changes?.removed).toEqual([])
    expect(snap.changes?.content).toEqual([
      { itemKey: 'S:ORG 4.2.1', code: 'ORG 4.2.1', fields: ['标准要求'] },
    ])
  })

  it('性质：shall 改 should → 变化项含「性质」（性质由正文推断，正文一并变化，如实列出）（验收 5）', async () => {
    const original = libRow('ORG 1.1.3').textEn
    expect(original).toMatch(/\bshall\b/) // 前置：真实条款是强制标准
    const snap = await overwriteAndSync('ORG 1.1.3', { text: original.replace(/\bshall\b/, 'should') }, 'nature')
    const fields = snap.changes?.content.find((c) => c.code === 'ORG 1.1.3')?.fields
    expect(fields).toContain('性质')
    expect(fields).toContain('标准要求')
    expect(fields).not.toContain('成熟度判据')
  })

  it('标记：正文追加 [SMS]（安全管理体系标记，剥离后正文不变）→ 变化项恰为「条款标记」（验收 5）', async () => {
    const original = libRow('ORG 1.3.2').textEn
    expect((JSON.parse(libRow('ORG 1.3.2').markersJson) as string[]).includes('[SMS]')).toBe(false) // 前置：原本不带 [SMS]（安全管理体系标记）
    const snap = await overwriteAndSync('ORG 1.3.2', { text: `${original} [SMS]` }, 'marker')
    expect(snap.changes?.content).toEqual([
      { itemKey: 'S:ORG 1.3.2', code: 'ORG 1.3.2', fields: ['条款标记'] },
    ])
  })

  it('审计行动：换一个勾选行动 → 变化项恰为「审计行动」（验收 5）', async () => {
    // 重建时把最后一条行动文本改掉：直接改库里的行动值再重建会污染库，这里手动重建
    const code = 'ORG 1.1.4'
    const { rows, subsectionCode } = rebuiltRows(code)
    const actions = JSON.parse(libRow(code).actionsJson) as string[]
    actions[actions.length - 1] = `${actions[actions.length - 1]} (changed)`
    rows[4] = tr([tc(p('Auditor Actions') + actions.map((a) => p(`☐ ${esc(a)}`)).join(''))])
    const batchId = await uploadFixture('actions', subsectionHeading(subsectionCode, 'Fixture') + main(rows))
    expect(publishBatch(batchId, { overwrite: true }).status).toBe('published')
    expect(syncStandardChecklists(db, ACTOR, NOW)).toEqual({ created: 0, updated: 1, unchanged: GOLDEN_GROUPS - 1 })
    const row = libRow(code)
    const events = eventsOf(checklistByGroup(`${row.disciplineCode}|${row.subsectionCode}`).id)
    const snap = JSON.parse(events.at(-1)!.contentSnapshotJson!) as { changes?: { content: { code: string; fields: string[] }[] } }
    expect(snap.changes?.content).toEqual([{ itemKey: `S:${code}`, code, fields: ['审计行动'] }])
  })

  it('成熟度判据：判据文本变化（判据行被整组删掉重建）→ 变化项恰为「成熟度判据」（验收 5）', async () => {
    const code = 'ORG 1.1.1'
    const { rows, subsectionCode } = rebuiltRows(code)
    // 第 7 行是判据表：按库里的判据行重建，把最后一格判据文本改掉（档名 / 序号不变）
    const criteria = db.select().from(maturityCriteria)
      .where(and(eq(maturityCriteria.itemCode, code), eq(maturityCriteria.versionCode, 'Ed18R1'))).all()
      .sort((a, z) => a.sortOrder - z.sortOrder)
    const list = criteria.map((c, i) => {
      const text = i === criteria.length - 1 ? `${esc(c.text)} (revised)` : esc(c.text)
      return [i === 0 || criteria[i - 1]!.tierLevel !== c.tierLevel ? c.tierLevel : '', c.seq, text] as [string, string, string]
    })
    rows[rows.length - 1] = maturityRow(esc(libRow(code).maturityDesired ?? ''), esc(libRow(code).maturitySuitability ?? ''), list)
    const batchId = await uploadFixture('criteria', subsectionHeading(subsectionCode, 'Fixture') + main(rows))
    expect(publishBatch(batchId, { overwrite: true }).status).toBe('published')
    // 覆盖发布把判据整组删掉重建（行标识全换）
    const afterRows = db.select().from(maturityCriteria)
      .where(and(eq(maturityCriteria.itemCode, code), eq(maturityCriteria.versionCode, 'Ed18R1'))).all()
    expect(afterRows.some((r) => r.text.endsWith('(revised)'))).toBe(true)
    expect(syncStandardChecklists(db, ACTOR, NOW)).toEqual({ created: 0, updated: 1, unchanged: GOLDEN_GROUPS - 1 })
    const row = libRow(code)
    const events = eventsOf(checklistByGroup(`${row.disciplineCode}|${row.subsectionCode}`).id)
    const snap = JSON.parse(events.at(-1)!.contentSnapshotJson!) as { changes?: { content: { code: string; fields: string[] }[] } }
    expect(snap.changes?.content).toEqual([{ itemKey: `S:${code}`, code, fields: ['成熟度判据'] }])
  })

  it('中文正文：直接改测试库的值（演示期发布只写英文）→ 变化项恰为「中文正文」（验收 5）', async () => {
    sqlite.prepare("update audit_item set text_zh = '组织应保持经批准的中文正文样例。' where code = ? and version_code = 'Ed18R1'").run('ORG 4.3.1')
    expect(syncStandardChecklists(db, ACTOR, NOW)).toEqual({ created: 0, updated: 1, unchanged: GOLDEN_GROUPS - 1 })
    const events = eventsOf(checklistByGroup('ORG|4.3').id)
    const snap = JSON.parse(events.at(-1)!.contentSnapshotJson!) as { changes?: { content: { code: string; fields: string[] }[] } }
    expect(snap.changes?.content).toEqual([{ itemKey: 'S:ORG 4.3.1', code: 'ORG 4.3.1', fields: ['中文正文'] }])
  })
})

describe('M1（里程碑 1）工单 06 服务层：旧版本的内容冻结（验收 6）', () => {
  it('换版之后：旧版本的检查项仍是生成时的内容（含成熟度判据全文），新版本是当前内容（验收 6）', () => {
    // ORG 4.2 的第 1 版：正文是真实分册原文（后来被覆盖发布改掉）；第 2 版（现行生效）是新正文
    const cl = checklistByGroup('ORG|4.2')
    const [v1, v2] = versionsOf(cl.id)
    const oldText = spikeByCode.get('ORG 4.2.1')!.text
    const newText = libRow('ORG 4.2.1').textEn
    expect(newText).not.toBe(oldText)
    const r1 = getChecklistVersionItems(cl.id, v1!.revisionNo)
    const r2 = getChecklistVersionItems(cl.id, v2!.revisionNo)
    expect(r1.ok && r2.ok).toBe(true)
    if (!r1.ok || !r2.ok) return
    expect(r1.result.version).toMatchObject({ revisionNo: 1, status: 'historical', frozen: true })
    expect(r2.result.version).toMatchObject({ revisionNo: 2, status: 'effective', frozen: true })
    const oldItem = r1.result.items.find((i) => i.code === 'ORG 4.2.1')!
    const newItem = r2.result.items.find((i) => i.code === 'ORG 4.2.1')!
    expect(oldItem.content!.textEn).toBe(oldText)
    expect(newItem.content!.textEn).toBe(newText)
    // 判据全文：ORG 1.1 的旧版本判据清单仍是基准原文（覆盖发布已把判据行重建为带 (revised) 的）
    const cl11 = checklistByGroup('ORG|1.1')
    const first = versionsOf(cl11.id)[0]!
    const r11 = getChecklistVersionItems(cl11.id, first.revisionNo)
    expect(r11.ok).toBe(true)
    if (!r11.ok) return
    const item111 = r11.result.items.find((i) => i.code === 'ORG 1.1.1')!
    expect(item111.content!.criteria).toEqual(
      spikeByCode.get('ORG 1.1.1')!.maturity!.tiers!.flatMap((t) => t.items.map((i) => ({ tierLevel: t.level, seq: i.seq, text: i.text }))))
    const latest = getChecklistVersionItems(cl11.id, versionsOf(cl11.id).at(-1)!.revisionNo)
    expect(latest.ok).toBe(true)
    if (latest.ok) {
      const nowItem = latest.result.items.find((i) => i.code === 'ORG 1.1.1')!
      expect(nowItem.content!.criteria.some((c) => c.text.endsWith('(revised)'))).toBe(true)
    }
  })
})

describe('M1（里程碑 1）工单 06 服务层：事件缺失与事务', () => {
  it('找不到生效版本的生成事件时按「有变化」处理：出新版本并补上事件（验收 8）', async () => {
    const cl = checklistByGroup('ORG|2.1')
    const before = versionsOf(cl.id).at(-1)!.revisionNo
    sqlite.prepare("delete from business_event where object_type = 'checklist' and object_id = ?").run(cl.id)
    expect(eventsOf(cl.id)).toHaveLength(0)
    expect(syncStandardChecklists(db, ACTOR, NOW)).toEqual({ created: 0, updated: 1, unchanged: GOLDEN_GROUPS - 1 })
    const versions = versionsOf(cl.id)
    expect(versions.at(-1)!.revisionNo).toBe(before + 1)
    expect(versions.at(-1)!.status).toBe('effective')
    const events = eventsOf(cl.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ action: 'standard_updated', contentRevision: before + 1 })
  })

  it('一次生成在一个事务里：中途出错全部回滚，不留半截；之后正常生成照常成功（验收 9）', async () => {
    const counts = () => ({
      checklists: db.select().from(checklist).all().length,
      versions: db.select().from(checklistVersion).all().length,
      items: db.select().from(checklistItem).all().length,
      events: db.select().from(businessEvent).where(eq(businessEvent.objectType, 'checklist')).all().length,
    })
    const before = counts()
    let caught: unknown = null
    try {
      syncStandardChecklists(db, ACTOR, NOW, { interruptTx: () => { throw new Error('模拟生成事务中途失败') } })
    } catch (e) { caught = e }
    expect((caught as Error | null)?.message).toContain('模拟生成事务中途失败')
    expect(counts()).toEqual(before) // 全部回滚：检查单 / 版本 / 组成项 / 事件都没有半截写入
    expect(syncStandardChecklists(db, ACTOR, NOW)).toEqual({ created: 0, updated: 0, unchanged: GOLDEN_GROUPS })
    expect(standardChecklistStatus(db)).toEqual({ publishedGroups: GOLDEN_GROUPS, generated: GOLDEN_GROUPS, pending: 0 })
  })
})
