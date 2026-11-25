// 检查单模板服务的服务层测试（原 M1（里程碑 1，检查单）工单 10、11，按 process-001 移入 M2（里程碑 2，计划与执行）首单元）。
// 覆盖票面验收里服务层能验的各条：
// - 三种来源新建（空白 / 从自制检查单另存 / 复制另一张模板）：编号 TP（模板）-三位序号、修订号 1、草稿、种类 custom_standard、
//   检查项（键、顺序、检查说明）照搬、适用范围取自来源；
// - 编辑草稿（校验与自制检查单相同）；已发布、历史、停用的修订不可编辑（TemplateRejected）；
// - 「编辑已发布模板」＝同一编码下新建草稿修订（修订号加一），原发布修订保持已发布；已有草稿修订时拒绝；
// - 发布：草稿转 published 并记发布时间，同编码原发布修订转 historical（同编码始终最多一个已发布修订）；
// - 停用：原因必填；该编码下已发布与草稿修订一并转 inactive；停用后不能再编辑、发布、生成检查单；
// - 生成检查单：只有已发布修订可用；生成独立身份的检查单（草稿第 1 版、检查项照搬、sourceTemplateId 记该发布修订）；
//   之后修改并发布模板的新修订，已生成的检查单不变；自定义项键照搬、新检查单的新增自定义项从最大序号后续编号；
// - 业务事件的归属：模板自身的新建、保存、发布、停用记在模板上（checklist_template）；生成检查单只记一条事件、
//   挂在新检查单上（checklist / created，快照写来源模板编码与修订号），模板自身不另记；
// - 查询（listTemplates 按编码汇总、published 模式、getTemplateRevision 修订详情）；
// - 导入导出：导出文件形状（格式标记、结构版本、种类、条款编号＋版本、不带库内标识）、
//   导入校验规则逐条被拒（每条一个用例）、导出再导入的往返一致、导入成功记业务事件。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m1-tpl-service.db 与存档目录 data/test-m1-tpl-service-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据：发布真实 ORG（组织）分册并生成标准检查单（自制检查单引用其条款）——做法同 test/custom-checklist-service.test.ts。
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
  auditItem, businessEvent, checklist, checklistItem, checklistTemplate, checklistVersion,
  standardSubsection, standardVersion,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createChecklist, saveDraftVersion, submitVersion, reviewVersion } from '../server/utils/custom-checklist-service'
import {
  buildTemplateExport, createTemplate, disableTemplate, getTemplateRevision, importTemplate,
  instantiateTemplate, listTemplates, publishTemplate, saveTemplateDraft,
  TemplateNotFound, TemplateRejected,
} from '../server/utils/checklist-template-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m1-tpl-service.db'
const UPLOADS = 'data/test-m1-tpl-service-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m1-tpl）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m1-tpl')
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

// 操作人：种子里的演示管理员（质量审计管理人员，持 checklist.template.manage 与 checklist.custom.write）
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const REVIEW_ACTOR = { name: '演示管理员', userId: adminId }
const NOW = '2026-11-26T08:00:00.000Z'

// ---------- 数据准备：发布真实分册、生成标准检查单、编制一张生效的自制检查单 ----------

/** 条款库里的一个条款行标识（标准项引用用） */
const libItemId = (code: string) => {
  const [row] = db.select().from(auditItem).where(and(eq(auditItem.code, code), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
  if (!row) throw new Error(`条款库里没有 ${code}`)
  return row.id
}

let sourceChecklistId = 0
let sourceStdItemId = 0
/** 第一个模板的期望编号（数据准备后的第一个空号，TP（模板）-001） */
let firstTemplateCode = 'TP-001'

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, REVIEW_ACTOR)
  expect(publishBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  // 一张生效的自制检查单（一个标准项＋一个自定义项）：另存为模板与全链用例的来源
  const created = createChecklist(db, ACTOR, { name: '模板测试来源单', source: null }, NOW)
  sourceStdItemId = libItemId('ORG 1.1.1')
  saveDraftVersion(db, ACTOR, created.checklistId, 1, {
    name: '模板测试来源单',
    items: [
      { sourceType: 'standard', standardItemId: sourceStdItemId, checkInstruction: '来源单的检查说明。' },
      { sourceType: 'internal', requirementText: '来源单的自定义项。' },
    ],
  }, NOW)
  submitVersion(db, ACTOR, created.checklistId, 1, NOW)
  reviewVersion(db, ACTOR, created.checklistId, 1, { decision: 'approve' }, NOW)
  sourceChecklistId = created.checklistId
  const codes = db.select({ code: checklistTemplate.code }).from(checklistTemplate).all()
  firstTemplateCode = `TP-${String(codes.length + 1).padStart(3, '0')}`
})

const caughtReason = (e: unknown) => (e instanceof Error ? e.message : String(e))
const caughtErrors = (e: unknown): string[] | undefined => (e instanceof TemplateRejected ? e.errors : undefined)
const templateRow = (id: number) => {
  const [row] = db.select().from(checklistTemplate).where(eq(checklistTemplate.id, id)).limit(1).all()
  if (!row) throw new Error(`没有标识为 ${id} 的模板修订`)
  return row
}
const templateEvents = (templateId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'checklist_template'), eq(businessEvent.objectId, templateId)))
    .orderBy(businessEvent.id).all()
const checklistEvents = (checklistId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'checklist'), eq(businessEvent.objectId, checklistId)))
    .orderBy(businessEvent.id).all()

// ———————————————— 用例（顺序敏感） ————————————————

describe('工单 10：新建的三种来源', () => {
  it('空白新建：编号 TP（模板）-三位序号、修订号 1、草稿、种类 custom_standard；适用范围为空', () => {
    const created = createTemplate(db, ACTOR, { name: '空白模板' }, NOW)
    expect(created.code).toBe(firstTemplateCode)
    expect(created.revisionNo).toBe(1)
    const row = templateRow(created.templateId)
    expect(row.status).toBe('draft')
    expect(row.kind).toBe('custom_standard')
    expect(JSON.parse(row.contentJson)).toEqual({ structureVersion: 1, items: [] })
    expect(JSON.parse(row.applicableScopeJson)).toEqual({})
    // 新建事件记在模板上（对象类型 checklist_template），快照写来源
    const events = templateEvents(created.templateId)
    expect(events.map((e) => e.action)).toEqual(['created'])
    expect(JSON.parse(events[0]!.contentSnapshotJson!)).toMatchObject({ source: { kind: 'blank' }, itemCount: 0 })
  })

  it('从自制检查单另存：检查项（键、顺序、检查说明）照搬，适用范围（标准版本、专业）取自来源', () => {
    const created = createTemplate(db, ACTOR, {
      name: '另存模板',
      source: { type: 'checklist', id: sourceChecklistId },
    }, NOW)
    const detail = getTemplateRevision(db, created.templateId)
    expect(detail.items.map((i) => [i.itemKey, i.displayNo, i.checkInstruction])).toEqual([
      ['S:ORG 1.1.1', 'ORG 1.1.1', '来源单的检查说明。'],
      ['C:1', 'CUS-1', null],
    ])
    expect(detail.scope).toEqual({ standardVersionCode: 'Ed18R1', disciplineCodes: ['ORG'] })
    // 快照写来源：自制检查单的编号与版本（来源单是数据准备里新建的第一张，编号 CK（检查单）-年-001）
    const [sourceRow] = db.select().from(checklist).where(eq(checklist.id, sourceChecklistId)).limit(1).all()
    expect(JSON.parse(templateEvents(created.templateId)[0]!.contentSnapshotJson!))
      .toMatchObject({ source: { kind: 'checklist', code: sourceRow!.code, revisionNo: 1 } })
  })

  it('复制另一张模板：新编码、修订号 1，检查项照搬', () => {
    const origin = createTemplate(db, ACTOR, {
      name: '被复制模板', source: { type: 'checklist', id: sourceChecklistId },
    }, NOW)
    const copy = createTemplate(db, ACTOR, {
      name: '复制出的模板', source: { type: 'template', id: origin.templateId },
    }, NOW)
    expect(copy.code).not.toBe(origin.code)
    expect(copy.revisionNo).toBe(1)
    const originItems = getTemplateRevision(db, origin.templateId).items
    const copyItems = getTemplateRevision(db, copy.templateId).items
    expect(copyItems.map((i) => [i.itemKey, i.checkInstruction])).toEqual(originItems.map((i) => [i.itemKey, i.checkInstruction]))
  })

  it('编号全库递增；名称必填；来源对象不存在抛 TemplateNotFound', () => {
    const first = createTemplate(db, ACTOR, { name: '编号观察一' }, NOW)
    const second = createTemplate(db, ACTOR, { name: '编号观察二' }, NOW)
    expect(Number(second.code.slice(3))).toBe(Number(first.code.slice(3)) + 1)
    expect(() => createTemplate(db, ACTOR, { name: '  ' }, NOW)).toThrow(TemplateRejected)
    expect(() => createTemplate(db, ACTOR, { name: 'x', source: { type: 'checklist', id: 999999 } }, NOW)).toThrow(TemplateNotFound)
  })
})

describe('工单 10：编辑草稿与状态约束', () => {
  it('编辑草稿：可改名称与检查项；校验与自制检查单相同（自定义项中文正文必填）；键空间是模板自己的', () => {
    const created = createTemplate(db, ACTOR, { name: '编辑用模板' }, NOW)
    const saved = saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '编辑用模板（改名）',
      items: [
        { sourceType: 'standard', standardItemId: sourceStdItemId },
        { sourceType: 'internal', requirementText: '模板自定义项。', checkInstruction: '模板检查说明。' },
      ],
    }, NOW)
    expect(saved.itemCount).toBe(2)
    const detail = getTemplateRevision(db, created.templateId)
    expect(detail.name).toBe('编辑用模板（改名）')
    expect(detail.items[1]).toMatchObject({ itemKey: 'C:1', displayNo: 'CUS-1', requirementText: '模板自定义项。' })
    expect(templateEvents(created.templateId).map((e) => e.action)).toEqual(['created', 'saved'])
    // 校验规则与自制检查单同一份：缺中文正文被拒
    expect(() => saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '编辑用模板（改名）', items: [{ sourceType: 'internal' }],
    }, NOW)).toThrow(/中文正文必填/)
    // 键空间是模板自己的：保存时新自定义项的键接着模板已有序号往后排（C:1 → C:2）
    saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '编辑用模板（改名）',
      items: [
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '模板自定义项。' },
        { sourceType: 'internal', requirementText: '第二个自定义项。' },
      ],
    }, NOW)
    expect(getTemplateRevision(db, created.templateId).items.map((i) => i.itemKey)).toEqual(['C:1', 'C:2'])
  })

  it('已发布修订不可编辑；「编辑已发布模板」＝同一编码新建草稿修订（修订号加一），原发布修订保持已发布；已有草稿时拒绝', () => {
    const created = createTemplate(db, ACTOR, { name: '修订链模板' }, NOW)
    saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '修订链模板', items: [{ sourceType: 'internal', requirementText: '第一版内容。' }],
    }, NOW)
    publishTemplate(db, ACTOR, created.templateId, NOW)
    // 已发布修订保存得「被拒绝」
    expect(() => saveTemplateDraft(db, ACTOR, created.templateId, {
      name: 'x', items: [],
    }, NOW)).toThrow(/已发布修订，不可编辑/)
    // 「编辑新修订」：以已发布修订为底、同一编码下新建草稿修订（修订号加一），原发布修订保持已发布
    const next = createTemplate(db, ACTOR, {
      name: '修订链模板（第二修订）',
      source: { type: 'template', id: created.templateId },
      asNewRevision: true,
    }, NOW)
    expect(next.code).toBe(created.code)
    expect(next.revisionNo).toBe(2)
    expect(templateRow(created.templateId).status).toBe('published') // 原发布修订保持已发布
    expect(templateRow(next.templateId).status).toBe('draft')
    expect(getTemplateRevision(db, next.templateId).items[0]).toMatchObject({ itemKey: 'C:1', requirementText: '第一版内容。' })
    // 该编码已有草稿修订时再建下一修订得「被拒绝」
    expect(() => createTemplate(db, ACTOR, {
      name: '修订链模板（第三修订）', source: { type: 'template', id: created.templateId }, asNewRevision: true,
    }, NOW)).toThrow(/已有草稿修订/)
  })

  it('发布：草稿转 published 并记发布时间；同编码原发布修订转 historical（始终最多一个已发布）；历史修订不可编辑、不可再发布', () => {
    const created = createTemplate(db, ACTOR, { name: '发布链模板' }, NOW)
    saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '发布链模板', items: [{ sourceType: 'internal', requirementText: '发布链第一修订。' }],
    }, NOW)
    const published = publishTemplate(db, ACTOR, created.templateId, '2026-11-26T09:00:00.000Z')
    expect(published.status).toBe('published')
    expect(templateRow(created.templateId).publishedAt).toBe('2026-11-26T09:00:00.000Z')
    // 新修订再发布：原发布修订转 historical
    const second = createTemplate(db, ACTOR, {
      name: '发布链模板（第二修订）', source: { type: 'template', id: created.templateId }, asNewRevision: true,
    }, NOW)
    publishTemplate(db, ACTOR, second.templateId, '2026-11-26T10:00:00.000Z')
    expect(templateRow(created.templateId).status).toBe('historical')
    expect(templateRow(second.templateId).status).toBe('published')
    // 历史修订不可编辑、不可再发布
    expect(() => saveTemplateDraft(db, ACTOR, created.templateId, { name: 'x', items: [] }, NOW)).toThrow(/历史修订/)
    expect(() => publishTemplate(db, ACTOR, created.templateId, NOW)).toThrow(/历史修订/)
    // 发布模板的事件记在模板上
    expect(templateEvents(second.templateId).map((e) => e.action)).toEqual(['created', 'published'])
  })

  it('停用：原因必填；该编码下已发布与草稿修订一并转 inactive；停用后不能再编辑、发布、生成检查单', () => {
    const created = createTemplate(db, ACTOR, { name: '停用链模板' }, NOW)
    saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '停用链模板', items: [{ sourceType: 'internal', requirementText: '停用链内容。' }],
    }, NOW)
    publishTemplate(db, ACTOR, created.templateId, NOW)
    const draft = createTemplate(db, ACTOR, {
      name: '停用链模板（草稿）', source: { type: 'template', id: created.templateId }, asNewRevision: true,
    }, NOW)
    // 原因必填
    expect(() => disableTemplate(db, ACTOR, created.templateId, '  ', NOW)).toThrow(/停用原因必填/)
    const result = disableTemplate(db, ACTOR, created.templateId, '业务调整，不再使用', NOW)
    expect(result.disabled).toBe(true)
    expect(templateRow(created.templateId).status).toBe('inactive')
    expect(templateRow(draft.templateId).status).toBe('inactive')
    // 停用后不能再编辑、发布、生成检查单
    expect(() => saveTemplateDraft(db, ACTOR, draft.templateId, { name: 'x', items: [] }, NOW)).toThrow(/已停用修订/)
    expect(() => publishTemplate(db, ACTOR, draft.templateId, NOW)).toThrow(/已停用修订/)
    expect(() => instantiateTemplate(db, ACTOR, created.templateId, '停用后的生成', NOW)).toThrow(/不是已发布修订/)
    // 停用事件记在模板上（每个受影响修订一条），原因写在 comment
    const events = templateEvents(created.templateId)
    expect(events.at(-1)!.action).toBe('disabled')
    expect(events.at(-1)!.comment).toBe('业务调整，不再使用')
    // 只剩历史/已停用修订时再停用得「被拒绝」
    expect(() => disableTemplate(db, ACTOR, created.templateId, '再停一次', NOW)).toThrow(/没有已发布或草稿修订/)
  })
})

describe('工单 10：生成检查单（instantiate）', () => {
  it('只有已发布修订可用；生成独立身份的检查单，之后修改并发布模板的新修订，已生成的检查单不变', () => {
    // 草稿修订不能生成
    const draftOnly = createTemplate(db, ACTOR, { name: '未发布模板' }, NOW)
    saveTemplateDraft(db, ACTOR, draftOnly.templateId, {
      name: '未发布模板', items: [{ sourceType: 'internal', requirementText: '未发布内容。' }],
    }, NOW)
    expect(() => instantiateTemplate(db, ACTOR, draftOnly.templateId, '未发布生成', NOW)).toThrow(/不是已发布修订/)

    // 已发布修订生成：种类 custom_standard、草稿第 1 版、检查项照搬、来源模板记为该发布修订
    const created = createTemplate(db, ACTOR, { name: '生成链模板' }, NOW)
    saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '生成链模板',
      items: [
        { sourceType: 'standard', standardItemId: sourceStdItemId, checkInstruction: '生成链的检查说明。' },
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '生成链自定义项。' },
      ],
    }, NOW)
    publishTemplate(db, ACTOR, created.templateId, NOW)
    const generated = instantiateTemplate(db, ACTOR, created.templateId, '从模板生成的检查单', NOW)
    expect(generated.templateCode).toBe(created.code)
    expect(generated.revisionNo).toBe(1)
    const [row] = db.select().from(checklist).where(eq(checklist.id, generated.checklistId)).limit(1).all()
    expect(row).toMatchObject({ kind: 'custom_standard', status: 'active', sourceTemplateId: created.templateId })
    const [version] = db.select().from(checklistVersion).where(eq(checklistVersion.checklistId, generated.checklistId)).all()
    expect(version!.status).toBe('draft')
    const items = db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, version!.id))
      .orderBy(checklistItem.sortOrder).all()
    expect(items.map((i) => [i.itemKey, i.checkInstruction])).toEqual([
      ['S:ORG 1.1.1', '生成链的检查说明。'],
      ['C:1', null],
    ])

    // 业务事件归属：生成只记一条事件、挂在新检查单上（快照写来源模板编码与修订号），模板自身不另记
    const templateEventCountBefore = templateEvents(created.templateId).length
    const events = checklistEvents(generated.checklistId)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ action: 'created', contentRevision: 1 })
    expect(JSON.parse(events[0]!.contentSnapshotJson!))
      .toMatchObject({ source: { kind: 'template', code: created.code, revisionNo: 1 } })
    expect(templateEvents(created.templateId)).toHaveLength(templateEventCountBefore)

    // 修改模板并发布新修订：已生成的检查单不变（来源、内容与版本数都不变）
    const second = createTemplate(db, ACTOR, {
      name: '生成链模板（第二修订）', source: { type: 'template', id: created.templateId }, asNewRevision: true,
    }, NOW)
    saveTemplateDraft(db, ACTOR, second.templateId, {
      name: '生成链模板（第二修订）',
      items: [
        { sourceType: 'standard', standardItemId: sourceStdItemId, checkInstruction: '第二修订改过的检查说明。' },
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '生成链自定义项。' },
        { sourceType: 'internal', requirementText: '第二修订新增项。' },
      ],
    }, NOW)
    publishTemplate(db, ACTOR, second.templateId, NOW)
    const [afterRow] = db.select().from(checklist).where(eq(checklist.id, generated.checklistId)).limit(1).all()
    expect(afterRow!.sourceTemplateId).toBe(created.templateId) // 来源模板仍记当时那个发布修订
    const afterItems = db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, version!.id))
      .orderBy(checklistItem.sortOrder).all()
    expect(afterItems.map((i) => i.checkInstruction)).toEqual(['生成链的检查说明。', null]) // 内容不变
    expect(db.select().from(checklistVersion).where(eq(checklistVersion.checklistId, generated.checklistId)).all()).toHaveLength(1)

    // 新检查单之后新增的自定义项，从照搬来的最大序号之后继续编号（C:1 → C:2）
    saveDraftVersion(db, ACTOR, generated.checklistId, 1, {
      name: '从模板生成的检查单',
      items: [
        { sourceType: 'standard', standardItemId: sourceStdItemId },
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '生成链自定义项。' },
        { sourceType: 'internal', requirementText: '生成后新增的自定义项。' },
      ],
    }, NOW)
    const renewed = db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, version!.id))
      .orderBy(checklistItem.sortOrder).all()
    expect(renewed.map((i) => i.itemKey)).toEqual(['S:ORG 1.1.1', 'C:1', 'C:2'])
  })

  it('生成的检查单名称必填', () => {
    const created = createTemplate(db, ACTOR, { name: '名称校验模板' }, NOW)
    saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '名称校验模板', items: [{ sourceType: 'internal', requirementText: '内容。' }],
    }, NOW)
    publishTemplate(db, ACTOR, created.templateId, NOW)
    expect(() => instantiateTemplate(db, ACTOR, created.templateId, ' ', NOW)).toThrow(/名称必填/)
  })
})

describe('工单 10/11：读模型（列表与详情）', () => {
  it('列表按编码汇总：最新修订号与状态、已发布修订号、检查项数、创建人；published 模式只返回已发布修订', () => {
    const list = listTemplates(db, {}, 1, 100)
    expect(list.total).toBeGreaterThan(0)
    const row = list.items.find((r) => r.name === '生成链模板（第二修订）')!
    expect(row).toBeDefined()
    expect(row.code).toMatch(/^TP-\d{3}$/)
    expect(row).toMatchObject({ latestRevisionNo: 2, latestRevisionStatus: 'published', publishedRevisionNo: 2 })
    expect(row.publishedRevisionId).toBe(row.id)
    expect(row.createdByName).toBe('演示管理员')
    expect(row.itemCount).toBe(3)
    // 有关键词筛选
    expect(listTemplates(db, { q: '生成链模板' }, 1, 100).total).toBeGreaterThanOrEqual(1)
    // published 模式：只返回已发布修订，带落点字段（标准版本、专业、发布时间）
    const published = listTemplates(db, { published: true }, 1, 100)
    expect(published.items.every((r) => r.publishedAt !== null && typeof r.itemCount === 'number')).toBe(true)
    const publishedRow = published.items.find((r) => r.code === row.code)!
    expect(publishedRow).toMatchObject({ revisionNo: 2, standardVersion: 'Ed18R1', disciplines: ['ORG'] })
    // 详情：修订不存在抛 TemplateNotFound
    expect(() => getTemplateRevision(db, 999999)).toThrow(TemplateNotFound)
  })
})

describe('工单 11：导出与导入', () => {
  // 一张带标准项＋自定义项的已发布模板作往返对象（describe 级 beforeAll：在文件级数据准备之后建）
  let built: { templateId: number; code: string; revisionNo: number }
  beforeAll(() => {
    const created = createTemplate(db, ACTOR, { name: '往返模板' }, NOW)
    saveTemplateDraft(db, ACTOR, created.templateId, {
      name: '往返模板',
      items: [
        { sourceType: 'standard', standardItemId: sourceStdItemId, checkInstruction: '往返的检查说明。' },
        { itemKey: 'C:1', sourceType: 'internal', requirementText: '往返自定义项。', requirementTextEn: 'Roundtrip item.' },
      ],
    }, NOW)
    publishTemplate(db, ACTOR, created.templateId, NOW)
    built = created
  })

  it('导出文件形状：格式标记、结构版本、种类、条款编号＋版本（不带库内标识）、自定义项正文', () => {
    const file = buildTemplateExport(db, built.templateId, '演示管理员', NOW)
    expect(file.format).toBe('audit-checklist-template')
    expect(file.version).toBe(1)
    expect(file.template.kind).toBe('custom_standard')
    expect(file.template.name).toBe('往返模板')
    expect(file.exportedBy).toBe('演示管理员')
    expect(file.template.items).toEqual([
      {
        itemKey: 'S:ORG 1.1.1',
        sourceType: 'standard',
        standardItem: { code: 'ORG 1.1.1', versionCode: 'Ed18R1' },
        checkInstruction: '往返的检查说明。',
      },
      {
        itemKey: 'C:1',
        sourceType: 'internal',
        requirementText: '往返自定义项。',
        requirementTextEn: 'Roundtrip item.',
        checkInstruction: null,
      },
    ])
    // 不带库内标识：整个文件里不出现条款库行标识字段
    expect(JSON.stringify(file)).not.toContain('"standardItemId"')
    expect(JSON.stringify(file)).not.toContain(`"id":${String(sourceStdItemId)}`)
  })

  it('导入校验规则逐条被拒（每条一个用例），原因逐条列出', () => {
    const good = buildTemplateExport(db, built.templateId, '演示管理员', NOW)
    // 「混用多个标准版本」的用例要两个都能解析、但版本不同：直接在测试库里补一个第二版本的条款行
    db.insert(standardVersion).values({ code: 'Ed18R2', name: '测试第二版', status: 'published' }).run()
    db.insert(standardSubsection).values({ disciplineCode: 'ORG', versionCode: 'Ed18R2', code: '1.1', title: '测试第二版的子部分' }).run()
    db.insert(auditItem).values({
      code: 'ORG 1.1.1', versionCode: 'Ed18R2', disciplineCode: 'ORG', subsectionCode: '1.1',
      textEn: 'Second version text for the mixed-version case.', nature: 'S',
    }).run()
    const cases: { label: string; mutate: (file: Record<string, unknown>) => void; pattern: RegExp }[] = [
      { label: '格式标记不符', mutate: (f) => { f.format = 'something-else' }, pattern: /格式标记不合法/ },
      { label: '结构版本号不符', mutate: (f) => { f.version = 2 }, pattern: /结构版本号不合法/ },
      { label: '名称缺失', mutate: (f) => { (f.template as Record<string, unknown>).name = ' ' }, pattern: /模板名称必填/ },
      { label: '种类不符', mutate: (f) => { (f.template as Record<string, unknown>).kind = 'standard' }, pattern: /模板种类不合法/ },
      {
        label: '条款解析不到',
        mutate: (f) => {
          const items = (f.template as { items: Record<string, unknown>[] }).items
          items[0]!.standardItem = { code: 'ORG 9.9.9', versionCode: 'Ed18R1' }
        },
        pattern: /在本库条款库里解析不到/,
      },
      {
        label: '混用多个标准版本',
        mutate: (f) => {
          const items = (f.template as { items: Record<string, unknown>[] }).items
          items.push({ ...items[0]!, standardItem: { code: 'ORG 1.1.1', versionCode: 'Ed18R2' } })
        },
        pattern: /只引用同一个标准版本/,
      },
      {
        label: '自定义项正文缺失',
        mutate: (f) => {
          const items = (f.template as { items: Record<string, unknown>[] }).items
          items[1] = { itemKey: 'C:1', sourceType: 'internal', requirementText: '', checkInstruction: null }
        },
        pattern: /中文正文必填/,
      },
    ]
    for (const { label, mutate, pattern } of cases) {
      const file = JSON.parse(JSON.stringify(good)) as Record<string, unknown>
      mutate(file)
      let caught: unknown
      try {
        importTemplate(db, ACTOR, file, NOW)
      } catch (e) {
        caught = e
      }
      expect(caught, label).toBeInstanceOf(TemplateRejected)
      expect(caughtReason(caught)).toMatch(pattern)
      expect(caughtErrors(caught)).toBeDefined()
    }
    // 不是对象 / 没有检查项
    expect(() => importTemplate(db, ACTOR, '不是对象', NOW)).toThrow(/JSON（JavaScript 对象表示法）对象/)
    const emptyItems = JSON.parse(JSON.stringify(good)) as Record<string, unknown>
    ;(emptyItems.template as Record<string, unknown>).items = []
    expect(() => importTemplate(db, ACTOR, emptyItems, NOW)).toThrow(/至少一项/)
  })

  it('导出再导入：名称、种类与检查项（来源、条款编号、顺序、检查说明、自定义项正文）与原模板一致；导入记业务事件', () => {
    const file = buildTemplateExport(db, built.templateId, '演示管理员', NOW)
    const imported = importTemplate(db, ACTOR, JSON.parse(JSON.stringify(file)), NOW)
    expect(imported.revisionNo).toBe(1)
    expect(imported.itemCount).toBe(2)
    expect(imported.code).not.toBe(built.code) // 新编号
    const detail = getTemplateRevision(db, imported.templateId)
    expect(detail.name).toBe('往返模板')
    expect(detail.kind).toBe('custom_standard')
    expect(detail.status).toBe('draft') // 新草稿模板
    expect(detail.items.map((i) => [i.itemKey, i.code, i.versionCode, i.checkInstruction])).toEqual([
      ['S:ORG 1.1.1', 'ORG 1.1.1', 'Ed18R1', '往返的检查说明。'],
      ['C:1', null, null, null],
    ])
    expect(detail.items[1]).toMatchObject({ requirementText: '往返自定义项。', requirementTextEn: 'Roundtrip item.' })
    expect(detail.scope).toEqual({ standardVersionCode: 'Ed18R1', disciplineCodes: ['ORG'] })
    // 导入成功记业务事件（动作 imported，快照带导出人）
    const events = templateEvents(imported.templateId)
    expect(events.map((e) => e.action)).toEqual(['imported'])
    expect(JSON.parse(events[0]!.contentSnapshotJson!)).toMatchObject({ itemCount: 2, exportedBy: '演示管理员' })
  })
})
