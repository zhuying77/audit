// 条款库查询服务（T5）：已发布条款的只读查询、条款详情与标准检查单组单视图。
// 口径：
// - 数据来源 = 发布事务写入的 audit_item / maturity_criteria（本服务不做任何写入；条款只读控制 ITEM-04 在业务层兑现）；
// - 检索用 SQLite（嵌入式单文件数据库）LIKE（模糊查询；ADR（架构决策记录第 2 号）边界：FTS（全文检索）扩展列正式版），
//   用户输入按字面匹配（% 与 _ 转义，不把检索词当通配符）；
// - 标准检查单 = 已发布条款按（版本, 专业, 子部分）聚合的只读视图，与 T4 发布摘要的组单派生同一口径，不建检查单表。
import { and, asc, eq, like, or, sql, type SQL } from 'drizzle-orm'
import { useDb } from '../db'
import {
  auditItem, importBatch, importItemResult, maturityCriteria, standardDiscipline,
  standardSubsection, standardVersion,
} from '../db/schema'
import { clampPage, splitStatsJson } from './import-service'
import { chapterTableNo, referencedTableNos, type ChapterTable } from './ism-parser'
import { DISCIPLINE_CODES, disciplineDisplayName } from './disciplines'

// ---------- 查询与展示类型 ----------

export interface LibraryItemRow {
  id: number
  code: string // 显示编号，如 ORG（组织）1.1.1
  versionCode: string
  disciplineCode: string
  subsectionCode: string
  subsectionTitle: string | null
  textEn: string
  nature: string // S（强制标准）/ RP（建议措施）
  markers: string[]
  translationStatus: string // D3：演示版只入库英文原文，pending = 待翻译
}

export interface LibraryQuery {
  version?: string
  discipline?: string
  subsection?: string
  /** 条款编号 / 正文关键词（LIKE（模糊查询）包含匹配，编号与正文任一命中即返回） */
  q?: string
  nature?: string
  /** 标记集筛选：命中任一选中标记即返回（OR 语义） */
  markers?: string[]
}

export interface ItemDetail extends LibraryItemRow {
  versionName: string
  disciplineName: string
  textZh: string | null
  actions: string[]
  guidance: string | null
  maturity: {
    desired: string | null
    suitability: string | null
    tiers: { level: string; items: { seq: string; text: string }[] }[]
  } | null
  /** 附件引用（D7：只标记，不提取内容；下载走标准导入页的批次原件） */
  annex: { hasAnnex: boolean; batchId: number | null }
  /** 正文或指导材料里提到的「Table x.y」对应的章节级表原文（同一批次；找不到的表号也列出、lines 为空） */
  referencedTables: { no: string; title: string | null; lines: string[] }[]
}

export interface ChecklistGroup {
  versionCode: string
  disciplineCode: string
  disciplineName: string
  subsectionCode: string
  subsectionTitle: string | null
  itemCount: number
}

export interface ChecklistContent {
  versionCode: string
  disciplineCode: string
  disciplineName: string
  subsectionCode: string
  subsectionTitle: string | null
  itemCount: number
  items: { id: number; code: string; textEn: string; nature: string; markers: string[] }[]
}

// ---------- 工具 ----------

/** LIKE（模糊查询）里的用户输入按字面匹配：\ % _ 前加转义符，配合查询里的 escape '\' */
function likeContains(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

/** 专业显示顺序（分册惯用顺序；字典外编码排最后） */
const disciplineOrder = (code: string) => {
  const at = (DISCIPLINE_CODES as readonly string[]).indexOf(code)
  return at === -1 ? DISCIPLINE_CODES.length : at
}

/** 编号的自然顺序：ORG（组织）1.2.1 排在 ORG（组织）1.10.1 之前（纯字典序会排反） */
const byNaturalCode = (a: string, z: string) => a.localeCompare(z, undefined, { numeric: true })

/** 子部分表与条款表的关联条件（复合外键的三列） */
const subsectionJoin = () => and(
  eq(standardSubsection.versionCode, auditItem.versionCode),
  eq(standardSubsection.disciplineCode, auditItem.disciplineCode),
  eq(standardSubsection.code, auditItem.subsectionCode),
)

// ---------- 条款查询（多维筛选） ----------

/** 已发布条款列表：多维筛选 + 分页。结果按（版本, 专业, 编号自然序）排序后内存分页（演示规模单册 77 条） */
export function listPublishedItems(query: LibraryQuery, rawPage: unknown = 1, rawSize: unknown = 20)
  : { total: number; items: LibraryItemRow[] } {
  const { page, size } = clampPage(rawPage, rawSize)
  const db = useDb()

  const conds: SQL[] = []
  if (query.version) conds.push(eq(auditItem.versionCode, query.version))
  if (query.discipline) conds.push(eq(auditItem.disciplineCode, query.discipline))
  if (query.subsection) conds.push(eq(auditItem.subsectionCode, query.subsection))
  if (query.nature) conds.push(eq(auditItem.nature, query.nature))
  if (query.q) {
    // 检索词在编号或英文正文任一命中；ASCII（英文字母）不区分大小写是 SQLite（嵌入式单文件数据库）LIKE（模糊查询）的默认行为
    const kw = likeContains(query.q)
    conds.push(or(
      sql`${auditItem.code} like ${kw} escape '\\'`,
      sql`${auditItem.textEn} like ${kw} escape '\\'`,
    )!)
  }
  if (query.markers?.length) {
    // markersJson 形如 ["[MA]","(GM)"]：按含任一选中标记过滤（标记值是受控枚举，无 LIKE 通配符）
    conds.push(or(...query.markers.map((m) => like(auditItem.markersJson, `%"${m}"%`)))!)
  }

  const rows = db.select({
    id: auditItem.id,
    code: auditItem.code,
    versionCode: auditItem.versionCode,
    disciplineCode: auditItem.disciplineCode,
    subsectionCode: auditItem.subsectionCode,
    subsectionTitle: standardSubsection.title,
    textEn: auditItem.textEn,
    nature: auditItem.nature,
    markersJson: auditItem.markersJson,
    translationStatus: auditItem.translationStatus,
  }).from(auditItem)
    .leftJoin(standardSubsection, subsectionJoin())
    .where(conds.length ? and(...conds) : undefined)
    .all()

  rows.sort((a, z) => a.versionCode.localeCompare(z.versionCode)
    || disciplineOrder(a.disciplineCode) - disciplineOrder(z.disciplineCode)
    || byNaturalCode(a.code, z.code))

  const start = (page - 1) * size
  return {
    total: rows.length,
    items: rows.slice(start, start + size).map((r) => ({
      id: r.id, code: r.code, versionCode: r.versionCode, disciplineCode: r.disciplineCode,
      subsectionCode: r.subsectionCode, subsectionTitle: r.subsectionTitle,
      textEn: r.textEn, nature: r.nature,
      markers: JSON.parse(r.markersJson) as string[],
      translationStatus: r.translationStatus,
    })),
  }
}

// ---------- 条款详情 ----------

/** 一条已发布条款的完整详情（九字段 + 判据三档 + 附件引用）；不存在返回 null */
export function getItemDetail(id: number): ItemDetail | null {
  const db = useDb()
  const [row] = db.select({
    id: auditItem.id,
    code: auditItem.code,
    versionCode: auditItem.versionCode,
    disciplineCode: auditItem.disciplineCode,
    subsectionCode: auditItem.subsectionCode,
    textEn: auditItem.textEn,
    textZh: auditItem.textZh,
    translationStatus: auditItem.translationStatus,
    nature: auditItem.nature,
    markersJson: auditItem.markersJson,
    actionsJson: auditItem.actionsJson,
    guidance: auditItem.guidance,
    maturityDesired: auditItem.maturityDesired,
    maturitySuitability: auditItem.maturitySuitability,
    sourceResultId: auditItem.sourceResultId,
    subsectionTitle: standardSubsection.title,
  }).from(auditItem)
    .leftJoin(standardSubsection, subsectionJoin())
    .where(eq(auditItem.id, id))
    .limit(1)
    .all()
  if (!row) return null
  const it = row

  const [ver] = db.select().from(standardVersion).where(eq(standardVersion.code, it.versionCode)).limit(1).all()
  const [disc] = db.select().from(standardDiscipline).where(eq(standardDiscipline.code, it.disciplineCode)).limit(1).all()

  // 成熟度判据：三档分组（档内按发布时的顺序）
  const criteria = db.select().from(maturityCriteria)
    .where(and(eq(maturityCriteria.itemCode, it.code), eq(maturityCriteria.versionCode, it.versionCode)))
    .orderBy(asc(maturityCriteria.sortOrder)).all()
  const tiers: { level: string; items: { seq: string; text: string }[] }[] = []
  for (const c of criteria) {
    let tier = tiers.at(-1)
    if (!tier || tier.level !== c.tierLevel) {
      tier = { level: c.tierLevel, items: [] }
      tiers.push(tier)
    }
    tier.items.push({ seq: c.seq, text: c.text })
  }

  // 附件引用（D7）：从入库时追溯的校核结果取「带附件」标记与批次号
  let annex: ItemDetail['annex'] = { hasAnnex: false, batchId: null }
  if (it.sourceResultId) {
    const [result] = db.select().from(importItemResult)
      .where(eq(importItemResult.id, it.sourceResultId)).limit(1).all()
    if (result) annex = { hasAnnex: result.hasAnnex, batchId: result.batchId }
  }

  // 引用的章节级表（需求 ITEM-06）：正文/指导材料里的「Table x.y」→ 章节级表原文。
  // ISM（IOSA 标准手册）的表号全书唯一（表号首位＝分册的章号：1 组织、2 飞行、3 签派、4 维修、5 客舱、6 地面保障、7 货运、8 安保），
  // 条款常引用别的分册的表（如货运 1.5.3 引用组织的 Table 1.1），所以在同一标准版本已发布的全部批次里找；
  // 9.x 等指向 DGR（危险品规则）等外部文件的表号找不到，照实返回空内容
  const tableNos = referencedTableNos(it.textEn, it.guidance)
  let chapterTables: ChapterTable[] = []
  if (tableNos.length) {
    const batches = db.select({ statsJson: importBatch.statsJson }).from(importBatch)
      .where(and(eq(importBatch.versionCode, it.versionCode), eq(importBatch.status, 'published'))).all()
    chapterTables = batches.flatMap((b) => splitStatsJson(b.statsJson).chapterTables)
  }
  const referencedTables = tableNos.map((no) => {
    const t = chapterTables.find((c) => chapterTableNo(c.title) === no)
    return { no, title: t?.title ?? null, lines: t?.lines ?? [] }
  })

  return {
    id: it.id, code: it.code, versionCode: it.versionCode,
    disciplineCode: it.disciplineCode,
    disciplineName: disciplineDisplayName(it.disciplineCode, disc?.name),
    subsectionCode: it.subsectionCode, subsectionTitle: row.subsectionTitle ?? null,
    textEn: it.textEn, textZh: it.textZh, translationStatus: it.translationStatus,
    nature: it.nature, markers: JSON.parse(it.markersJson) as string[],
    actions: JSON.parse(it.actionsJson) as string[],
    guidance: it.guidance,
    maturity: (it.maturityDesired ?? it.maturitySuitability ?? tiers.length)
      ? { desired: it.maturityDesired, suitability: it.maturitySuitability, tiers }
      : null,
    versionName: ver?.name ?? it.versionCode,
    annex,
    referencedTables,
  }
}

// ---------- 标准检查单（组单派生视图，D1） ----------

/** 组单清单：已发布条款按（版本, 专业, 子部分）聚合；q 命中「专业码 子部分码 标题」任一片段 */
export function listChecklistGroups(query: { version?: string; discipline?: string; q?: string })
  : { total: number; groups: ChecklistGroup[] } {
  const db = useDb()
  const conds: SQL[] = []
  if (query.version) conds.push(eq(auditItem.versionCode, query.version))
  if (query.discipline) conds.push(eq(auditItem.disciplineCode, query.discipline))

  const rows = db.select({
    versionCode: auditItem.versionCode,
    disciplineCode: auditItem.disciplineCode,
    subsectionCode: auditItem.subsectionCode,
    subsectionTitle: standardSubsection.title,
    disciplineName: standardDiscipline.name,
    itemCount: sql<number>`count(*)`.mapWith(Number),
  }).from(auditItem)
    .leftJoin(standardSubsection, subsectionJoin())
    .leftJoin(standardDiscipline, eq(standardDiscipline.code, auditItem.disciplineCode))
    .where(conds.length ? and(...conds) : undefined)
    .groupBy(auditItem.versionCode, auditItem.disciplineCode, auditItem.subsectionCode)
    .all()

  const needle = query.q?.trim().toLowerCase() ?? ''
  const groups = rows
    .filter((r) => !needle
      || `${r.disciplineCode} ${r.subsectionCode} ${r.subsectionTitle ?? ''}`.toLowerCase().includes(needle))
    .map((r) => ({ ...r, disciplineName: disciplineDisplayName(r.disciplineCode, r.disciplineName) }))
    .sort((a, z) => a.versionCode.localeCompare(z.versionCode)
      || disciplineOrder(a.disciplineCode) - disciplineOrder(z.disciplineCode)
      || byNaturalCode(a.subsectionCode, z.subsectionCode))
  return { total: groups.length, groups }
}

/** 一张标准检查单的内容（该版本该专业该子部分下的全部条款，按编号自然序）；没有已发布条款返回 null */
export function getChecklistContent(target: { version: string; discipline: string; subsection: string })
  : ChecklistContent | null {
  const db = useDb()
  const rows = db.select({
    id: auditItem.id, code: auditItem.code, textEn: auditItem.textEn,
    nature: auditItem.nature, markersJson: auditItem.markersJson,
  }).from(auditItem)
    .where(and(
      eq(auditItem.versionCode, target.version),
      eq(auditItem.disciplineCode, target.discipline),
      eq(auditItem.subsectionCode, target.subsection),
    )).all()
  if (!rows.length) return null

  const [disc] = db.select().from(standardDiscipline)
    .where(eq(standardDiscipline.code, target.discipline)).limit(1).all()
  const [sub] = db.select().from(standardSubsection)
    .where(and(
      eq(standardSubsection.versionCode, target.version),
      eq(standardSubsection.disciplineCode, target.discipline),
      eq(standardSubsection.code, target.subsection),
    )).limit(1).all()

  return {
    versionCode: target.version,
    disciplineCode: target.discipline,
    disciplineName: disciplineDisplayName(target.discipline, disc?.name),
    subsectionCode: target.subsection,
    subsectionTitle: sub?.title ?? null,
    itemCount: rows.length,
    items: rows
      .sort((a, z) => byNaturalCode(a.code, z.code))
      .map((r) => ({
        id: r.id, code: r.code, textEn: r.textEn, nature: r.nature,
        markers: JSON.parse(r.markersJson) as string[],
      })),
  }
}

/** 已发布的标准版本（查询页版本下拉的选项来源；M4（里程碑 4，报告）工单 01 起附带行标识——
 *  注册期目标版本与报告模板适用版本的表单提交用标识，既有消费方只读 code/name 不受影响） */
export function listPublishedVersions(): { id: number; code: string; name: string }[] {
  return useDb().select({ id: standardVersion.id, code: standardVersion.code, name: standardVersion.name })
    .from(standardVersion)
    .where(eq(standardVersion.status, 'published'))
    .orderBy(asc(standardVersion.code)).all()
}
