// 检查单读模型（M1（里程碑 1）工单 06 起，后面几张票共用）：列表、详情（含版本清单）、某版本的检查项。
// 口径：
// - 标准检查单的版本内容优先读该版本的生成事件快照（内容冻结，D23）——旧版本因此显示生成时的全部内容，
//   取不到快照才回退现行条款；回退与快照的判别随行带出（frozen 标记）；
// - 自定义项（internal 来源）读组成项的两个正文列与检查说明（工单 07 起使用，本票先具备读取能力）；
// - 筛选（种类、专业、标准版本、关键词）本票只做这四种，字段形状一次定好，别的筛选等用到的票再加；
// - 演示规模（单册 22 张）列表在内存里筛选排序分页，不为此建复合索引。
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { useDb } from '../db'
import { appUser, auditItem, checklist, checklistItem, checklistVersion, maturityCriteria } from '../db/schema'
import { clampPage } from './import-service'
import { loadGenerationSnapshot, type StandardItemContent } from './standard-checklist-service'
import { libraryComparedValues } from './publish-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

// ---------- 展示类型 ----------

/** 版本适用范围（applicable_scope_json 的形状：标准检查单记标准版本、专业与子部分） */
export interface ChecklistScope {
  standardVersion?: string
  disciplines?: string[]
  subsection?: string
}

/** 检查单列表的一行：编号、名称、种类、检查单状态、最新修订号与状态、生效修订号、检查项数、标准版本、专业码清单、更新时间 */
export interface ChecklistListRow {
  id: number
  code: string
  name: string
  kind: string
  status: string
  latestRevisionNo: number | null
  latestRevisionStatus: string | null
  effectiveRevisionNo: number | null
  itemCount: number
  standardVersion: string | null
  disciplines: string[]
  /** 更新时间（零时区时间串；界面按中国时区显示）——自制检查单列表页的「更新时间」列（工单 07） */
  updatedAt: string
}

/** 版本清单的一行（M1（里程碑 1，检查单）工单 09 起带提交时间与编制人，供自制检查单的版本历史页签） */
export interface ChecklistVersionSummary {
  revisionNo: number
  status: string
  createdAt: string
  /** 提交审批时间（未提交过为空） */
  submittedAt: string | null
  effectiveAt: string | null
  /** 编制人姓名（该版本创建者的显示姓名） */
  createdByName: string | null
  itemCount: number
}

/** 检查单详情：列表行的字段加版本清单（最新在前）；编制人姓名供自制检查单详情页头部显示（工单 07） */
export interface ChecklistDetail extends ChecklistListRow {
  autoGroupKey: string | null
  createdAt: string
  updatedAt: string
  /** 编制人姓名（created_by 的显示姓名；历史数据没有编制人时为空） */
  createdByName: string | null
  versions: ChecklistVersionSummary[]
}

/** 标准项的显示内容（签名口径九项的展开形状；冻结时来自快照，否则来自现行条款） */
export interface ChecklistItemContentView {
  textEn: string
  textZh: string | null
  nature: string
  guidance: string | null
  actions: string[]
  markers: string[]
  maturityDesired: string | null
  maturitySuitability: string | null
  criteria: { tierLevel: string; seq: string; text: string }[]
}

/** 某个版本的一个检查项 */
export interface ChecklistVersionItemRow {
  itemKey: string
  sourceType: 'standard' | 'internal'
  /** 标准项引用的条款编号（自定义项为空） */
  code: string | null
  /** 标准项引用的条款库行标识（自定义项为空）——编辑器保存回写与「已引用置灰」用（工单 08 起） */
  standardItemId: number | null
  /** 检查项显示编号：标准项＝条款编号，自定义项＝CUS（自定义）-<序号>（工单 07 起带出，数据约定的显示编号） */
  displayNo: string
  /** 检查说明（工单 08 起可编辑，本票先具备读取能力） */
  checkInstruction: string | null
  /** 是否为生成时的冻结内容（标准项取到该版本的生成事件快照时为真） */
  frozen: boolean
  /** 标准项内容（签名口径九项） */
  content: ChecklistItemContentView | null
  /** 自定义项的中文正文 */
  requirementText: string | null
  /** 自定义项的英文正文 */
  requirementTextEn: string | null
}

/** 某个版本的检查项的返回形状：检查单与版本的头部信息＋检查项清单 */
export interface ChecklistVersionItemsResult {
  checklist: { id: number; code: string; name: string; kind: string; status: string }
  version: ChecklistVersionSummary & { scope: ChecklistScope; frozen: boolean }
  items: ChecklistVersionItemRow[]
}

/** 取某版本检查项的结果：查不到时区分检查单不存在与版本不存在（接口层据此给 404 的原因） */
export type VersionItemsLookup =
  | { ok: true; result: ChecklistVersionItemsResult }
  | { ok: false; reason: 'checklist' | 'version' }

// ---------- 内部工具 ----------

/** 编号的自然顺序（ORG（组织）1.2 排在 1.10 之前，与条款库查询同一比较） */
const byNaturalCode = (a: string, z: string) => a.localeCompare(z, undefined, { numeric: true })

/** 一张检查单的版本行（最新在前） */
const loadVersions = (db: Dbx, checklistId: number) =>
  db.select().from(checklistVersion).where(eq(checklistVersion.checklistId, checklistId))
    .orderBy(desc(checklistVersion.revisionNo)).all()

/** 若干版本的全部组成项（按各版本内的顺序） */
const loadVersionItemRows = (db: Dbx, versionIds: number[]) =>
  versionIds.length
    ? db.select().from(checklistItem).where(inArray(checklistItem.checklistVersionId, versionIds))
        .orderBy(asc(checklistItem.sortOrder)).all()
    : []

/** 一张检查单的版本清单（最新在前），各带检查项数、提交时间与编制人姓名（工单 09 起版本历史页签用） */
function versionSummaries(db: Dbx, checklistId: number): ChecklistVersionSummary[] {
  const versions = loadVersions(db, checklistId)
  const counts = new Map(versions.map((v) => [v.id, 0]))
  for (const row of loadVersionItemRows(db, versions.map((v) => v.id)))
    counts.set(row.checklistVersionId, (counts.get(row.checklistVersionId) ?? 0) + 1)
  // 编制人姓名：本单各版本的创建者一批查出（演示规模每单几个版本，不为它建缓存）
  const creatorIds = [...new Set(versions.map((v) => v.createdBy).filter((id): id is number => id !== null))]
  const creatorNames = new Map(
    creatorIds.length
      ? db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
          .where(inArray(appUser.id, creatorIds)).all()
          .map((u) => [u.id, u.displayName])
      : [],
  )
  return versions.map((v) => ({
    revisionNo: v.revisionNo,
    status: v.status,
    createdAt: v.createdAt,
    submittedAt: v.submittedAt,
    effectiveAt: v.effectiveAt,
    createdByName: v.createdBy === null ? null : (creatorNames.get(v.createdBy) ?? null),
    itemCount: counts.get(v.id) ?? 0,
  }))
}

const parseScope = (json: string): ChecklistScope => {
  try {
    const parsed = JSON.parse(json) as ChecklistScope
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** 自定义项的键 C:<序号> 里的序号；键不是这个形状返回空（标准项的键 S:<条款编号> 走另一支） */
export function customKeySeq(itemKey: string): number | null {
  const m = /^C:(\d+)$/.exec(itemKey)
  return m ? Number(m[1]) : null
}

/** 自定义项的显示编号：CUS（自定义）-<序号>（数据约定）；键不合形状时原样显示键（不冒充） */
export const customDisplayNo = (itemKey: string) => {
  const seq = customKeySeq(itemKey)
  return seq === null ? itemKey : `CUS-${seq}`
}

/** 签名口径内容的展开（快照与现行条款两侧共用一个视图形状） */
const viewOf = (c: StandardItemContent): ChecklistItemContentView => ({
  textEn: c.compared['标准要求'] ?? '',
  textZh: c.textZh,
  nature: c.compared['性质'] ?? '',
  guidance: c.compared['指导材料'] ?? null,
  actions: c.actions,
  markers: c.markers,
  maturityDesired: c.compared['期望结果'] ?? null,
  maturitySuitability: c.compared['适用性考虑'] ?? null,
  criteria: c.criteria,
})

/** 现行条款侧的内容（回退路径用）：七个比较值与判据清单按同一口径从条款库行取 */
function currentContentOf(row: typeof auditItem.$inferSelect, criteria: (typeof maturityCriteria.$inferSelect)[]): StandardItemContent {
  return {
    compared: libraryComparedValues(row),
    textZh: row.textZh,
    actions: JSON.parse(row.actionsJson) as string[],
    markers: JSON.parse(row.markersJson) as string[],
    criteria: criteria.map((c) => ({ tierLevel: c.tierLevel, seq: c.seq, text: c.text })),
  }
}

// ---------- 列表 ----------

/** 检查单列表的筛选：种类、专业、标准版本、关键词（编号或名称包含）、最新版本状态
 *  （M1（里程碑 1，检查单）工单 07 起自制检查单列表页按状态筛选——筛的是「最新版本的状态」）；
 *  另两个落点筛选（工单 11，规格「M2（里程碑 2，计划与执行）的落点」）：
 *  - selectable：只留「在用且有生效版本」的检查单（标准检查单与生效的自制检查单），供计划预挂；
 *  - standardItemId：只留生效版本里引用了该条款的检查单，给条款详情的「关联检查单」（需求 ITEM-04）。 */
export interface ChecklistListFilter {
  kind?: string
  discipline?: string
  standardVersion?: string
  status?: string
  q?: string
  /** 只返回在用（active）且有生效版本的检查单（落点 selectable=true） */
  selectable?: boolean
  /** 只返回生效版本里引用了该条款（条款库行标识）的检查单（落点 standardItemId=） */
  standardItemId?: number
}

/** 检查单列表：每行带版本与状态汇总；按编号自然序排序后内存分页（演示规模单册 22 张）。
 *  专业与标准版本：有生效版本取生效版本的适用范围（标准检查单恒走这条路，行为不变），
 *  没有则回退最新版本的自制检查单适用范围——自制检查单的适用范围由检查项推出（保存时写入，全是自定义项时为空），
 *  草稿期也有专业与标准版本可看；检查项数同理（有生效版本数生效版本，否则数最新版本） */
export function listChecklists(filter: ChecklistListFilter, rawPage: unknown = 1, rawSize: unknown = 20)
  : { total: number; items: ChecklistListRow[] } {
  const db = useDb()
  const rows = db.select().from(checklist)
    .where(filter.kind ? eq(checklist.kind, filter.kind) : undefined)
    .all()
  const needle = filter.q?.trim().toLowerCase() ?? ''
  const list: ChecklistListRow[] = []
  for (const row of rows) {
    const versions = loadVersions(db, row.id)
    const latest = versions[0]
    const effective = versions.find((v) => v.status === 'effective')
    const effectiveItems = effective ? loadVersionItemRows(db, [effective.id]) : []
    // 落点筛选（工单 11）：selectable＝在用且有生效版本；standardItemId＝生效版本里引用了该条款
    if (filter.selectable && !(row.status === 'active' && effective)) continue
    if (filter.standardItemId !== undefined
      && !effectiveItems.some((item) => item.standardItemId === filter.standardItemId)) continue
    const scopeVersion = effective ?? latest // 标准检查单恒有生效版本，走 effective（行为不变）
    const scope = scopeVersion ? parseScope(scopeVersion.applicableScopeJson) : {}
    const disciplines = scope.disciplines ?? []
    if (filter.discipline && !disciplines.includes(filter.discipline)) continue
    if (filter.standardVersion && (scope.standardVersion ?? '') !== filter.standardVersion) continue
    if (filter.status && (latest?.status ?? '') !== filter.status) continue
    if (needle && !`${row.code} ${row.name}`.toLowerCase().includes(needle)) continue
    list.push({
      id: row.id, code: row.code, name: row.name, kind: row.kind, status: row.status,
      latestRevisionNo: latest?.revisionNo ?? null,
      latestRevisionStatus: latest?.status ?? null,
      effectiveRevisionNo: effective?.revisionNo ?? null,
      itemCount: effective
        ? effectiveItems.length
        : (latest ? loadVersionItemRows(db, [latest.id]).length : 0),
      standardVersion: scope.standardVersion ?? null,
      disciplines,
      updatedAt: row.updatedAt,
    })
  }
  list.sort((a, z) => byNaturalCode(a.code, z.code))
  const { page, size } = clampPage(rawPage, rawSize)
  const start = (page - 1) * size
  return { total: list.length, items: list.slice(start, start + size) }
}

// ---------- 详情与版本清单 ----------

/** 一张检查单的详情（含版本清单，最新在前）；不存在返回空。版本清单与逐版计数直接用
 *  versionSummaries（R16 规范轴建议 1 的收敛：原先这里手写了一份同样的循环）。
 *  适用范围与检查项数：有生效版本取生效版本（标准检查单恒走这条路），否则回退最新版本（自制检查单草稿期，工单 07） */
export function getChecklistDetail(id: number): ChecklistDetail | null {
  const db = useDb()
  const [row] = db.select().from(checklist).where(eq(checklist.id, id)).limit(1).all()
  if (!row) return null
  const versions = loadVersions(db, row.id)
  const latest = versions[0]
  const effective = versions.find((v) => v.status === 'effective')
  const scopeVersion = effective ?? latest
  const scope = scopeVersion ? parseScope(scopeVersion.applicableScopeJson) : {}
  const summaries = versionSummaries(db, row.id)
  const effectiveCount = summaries.find((s) => s.revisionNo === effective?.revisionNo)?.itemCount
    ?? summaries.find((s) => s.revisionNo === latest?.revisionNo)?.itemCount ?? 0
  // 编制人姓名：created_by 指向的用户显示姓名（自制检查单详情页头部，工单 07）
  const creator = row.createdBy
    ? db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, row.createdBy)).limit(1).all()[0]
    : undefined
  return {
    id: row.id, code: row.code, name: row.name, kind: row.kind, status: row.status,
    autoGroupKey: row.autoGroupKey,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
    createdByName: creator?.displayName ?? null,
    latestRevisionNo: latest?.revisionNo ?? null,
    latestRevisionStatus: latest?.status ?? null,
    effectiveRevisionNo: effective?.revisionNo ?? null,
    itemCount: effectiveCount,
    standardVersion: scope.standardVersion ?? null,
    disciplines: scope.disciplines ?? [],
    versions: summaries,
  }
}

/** 一张检查单的版本清单（最新在前）；检查单不存在返回空 */
export function listChecklistVersions(checklistId: number): ChecklistVersionSummary[] | null {
  const db = useDb()
  const [row] = db.select().from(checklist).where(eq(checklist.id, checklistId)).limit(1).all()
  if (!row) return null
  return versionSummaries(db, checklistId)
}

// ---------- 某版本的检查项 ----------

/** 取某个版本的检查项：标准项先找该版本的内容快照（生成事件），找得到用快照并标记「冻结内容」，
 *  找不到（或某项不在快照里）回退现行条款；自定义项读正文列。检查单或版本不存在时返回原因 */
export function getChecklistVersionItems(checklistId: number, revisionNo: number): VersionItemsLookup {
  const db = useDb()
  const [row] = db.select().from(checklist).where(eq(checklist.id, checklistId)).limit(1).all()
  if (!row) return { ok: false, reason: 'checklist' }
  const version = loadVersions(db, checklistId).find((v) => v.revisionNo === revisionNo)
  if (!version) return { ok: false, reason: 'version' }
  const composition = loadVersionItemRows(db, [version.id])

  // 标准检查单：该版本的生成事件快照（内容冻结的出处）
  const snapshot = row.kind === 'standard' ? loadGenerationSnapshot(db, checklistId, revisionNo) : null
  const snapByKey = new Map((snapshot?.items ?? []).map((s) => [s.itemKey, s]))

  // 回退路径的现行条款内容按需取（只在有取不到快照的标准项时查一次库）
  const fallbackIds = composition.filter((c) => c.sourceType === 'standard' && c.standardItemId !== null && !snapByKey.has(c.itemKey))
    .map((c) => c.standardItemId!)
  const libRows = fallbackIds.length
    ? db.select().from(auditItem).where(inArray(auditItem.id, fallbackIds)).all()
    : []
  const libById = new Map(libRows.map((r) => [r.id, r]))
  const libCriteria = libRows.length
    ? db.select().from(maturityCriteria).where(and(
        inArray(maturityCriteria.itemCode, libRows.map((r) => r.code)),
        inArray(maturityCriteria.versionCode, [...new Set(libRows.map((r) => r.versionCode))]),
      )).all()
    : []

  const items: ChecklistVersionItemRow[] = composition.map((c) => {
    if (c.sourceType === 'internal') {
      return {
        itemKey: c.itemKey, sourceType: 'internal', code: null, standardItemId: null,
        displayNo: customDisplayNo(c.itemKey),
        checkInstruction: c.checkInstruction, frozen: false, content: null,
        requirementText: c.requirementText, requirementTextEn: c.requirementTextEn,
      }
    }
    const snap = snapByKey.get(c.itemKey)
    if (snap) {
      return {
        itemKey: c.itemKey, sourceType: 'standard', code: snap.code, standardItemId: c.standardItemId,
        displayNo: snap.code, // 标准项的显示编号就是条款编号
        checkInstruction: c.checkInstruction, frozen: true, content: viewOf(snap.content),
        requirementText: null, requirementTextEn: null,
      }
    }
    const lib = c.standardItemId !== null ? libById.get(c.standardItemId) : undefined
    return {
      itemKey: c.itemKey, sourceType: 'standard', code: lib?.code ?? null, standardItemId: c.standardItemId,
      displayNo: lib?.code ?? c.itemKey,
      checkInstruction: c.checkInstruction, frozen: false,
      content: lib
        ? viewOf(currentContentOf(lib, libCriteria.filter((k) => k.itemCode === lib.code && k.versionCode === lib.versionCode)))
        : null,
      requirementText: null, requirementTextEn: null,
    }
  })
  return {
    ok: true,
    result: {
      checklist: { id: row.id, code: row.code, name: row.name, kind: row.kind, status: row.status },
      version: {
        revisionNo: version.revisionNo,
        status: version.status,
        createdAt: version.createdAt,
        submittedAt: version.submittedAt,
        effectiveAt: version.effectiveAt,
        createdByName: version.createdBy === null
          ? null
          : (db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, version.createdBy)).limit(1).all()[0]?.displayName ?? null),
        itemCount: items.length,
        scope: parseScope(version.applicableScopeJson),
        frozen: snapshot !== null,
      },
      items,
    },
  }
}
