// 自制检查单服务（M1（里程碑 1，检查单）工单 07；审批、修订、停用在工单 09 扩展）：
// 空白新建 / 从标准检查单引用 / 复制另一张自制检查单 → 草稿第 1 版；保存草稿（整版替换检查项）；删除从未提交过的草稿。
// 口径（规格「自制检查单」与「数据约定」，待用户裁定 D5/D16/D17/D18 已裁定同意）：
// - 种类 custom_standard，编号 CK（检查单）-<年>-<三位序号>（年按中国时区取），系统生成不可改；
// - 一个版本只引用同一个标准版本的条款（D16）；标准项键 S:<条款编号>、自定义项键 C:<序号>（序号在一张检查单内只增不减）；
// - 只有草稿、退回状态的版本可保存；只有「仅一个草稿版本且从未提交过」的检查单可删（D18）；
// - 每次新建、保存、删除都记业务事件，挂在检查单上（对象类型 checklist；新建事件的快照写来源）；
// - 校验失败抛 ChecklistRejected（接口转 400），不存在抛 ChecklistNotFound（接口转 404），
//   由 http-errors.ts 的共用映射 domainResult 统一转响应（工单 07 抽出的共用函数）；
// - 「校验一份检查项」抽成独立函数 validateChecklistItems，工单 09（提交前再校验一次）与工单 10（模板）复用。
import { and, asc, eq, inArray, like } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appSetting, auditItem, businessEvent, checklist, checklistItem, checklistVersion,
} from '../db/schema'
import { CHINA_OFFSET_MS } from '#shared/utils/china-date'
import { customDisplayNo, type ChecklistScope } from './checklist-query-service'

/** 数据库句柄（普通连接）。事务句柄与之同构，事务回调里用 asDb 收窄后同样按 Dbx 使用（同 standard-checklist-service） */
type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class ChecklistRejected extends Error {}
/** 目标对象不存在（接口层转 404） */
export class ChecklistNotFound extends Error {}

/** 操作人（接口层把当前用户转来；业务事件快照里记账号与姓名） */
export interface ChecklistActor {
  id: number
  account: string
  displayName?: string
}

/** 检查项的写入形状（保存接口请求体里的一项；来源类型用 schema 的词表 standard/internal） */
export interface ChecklistItemInput {
  itemKey?: string | null
  sourceType: string
  standardItemId?: number | null
  requirementText?: string | null
  requirementTextEn?: string | null
  checkInstruction?: string | null
}

/** 校验并分配键之后落库的一项（sortOrder 按清单顺序） */
export interface ChecklistItemNormalized {
  itemKey: string
  sortOrder: number
  sourceType: 'standard' | 'internal'
  standardItemId: number | null
  requirementText: string | null
  requirementTextEn: string | null
  checkInstruction: string | null
}

/** 长度上限（工单 07 做法 1）：自定义项中文正文、英文正文各 2000 字，检查说明 1000 字 */
const REQUIREMENT_TEXT_MAX = 2000
const CHECK_INSTRUCTION_MAX = 1000
/** 检查单名称上限：必填且不超过 100 字（工单 07 验收第 3 条） */
const NAME_MAX = 100

// ---------- 内部工具 ----------

/** 抛「被拒绝」——返回类型 never 让类型检查在调用点收窄（判空之后不必再写非空断言） */
function reject(message: string): never {
  throw new ChecklistRejected(message)
}

/** 校验名称：必填（去首尾空白后非空）且不超过 100 字；返回去首尾空白后的名称 */
function validatedName(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) reject('检查单名称必填')
  const name = raw.trim()
  if (name.length > NAME_MAX) reject(`检查单名称不能超过 ${NAME_MAX} 字（当前 ${name.length} 字）`)
  return name
}

/** 键分配基准：一个键空间（一张检查单的全部版本，或一个模板编码的全部修订）里已用掉的自定义项键与最大序号 */
export interface CustomKeyBasis { used: Set<string>; maxSeq: number }

/** 一张检查单全部版本里已用掉的自定义项键（C:<序号>）与最大序号；键规则「序号在一张检查单内只增不减」的基准 */
function existingCustomKeys(db: Dbx, checklistId: number): CustomKeyBasis {
  const rows = db.select({ itemKey: checklistItem.itemKey })
    .from(checklistItem)
    .innerJoin(checklistVersion, eq(checklistItem.checklistVersionId, checklistVersion.id))
    .where(and(eq(checklistVersion.checklistId, checklistId), like(checklistItem.itemKey, 'C:%')))
    .all()
  const used = new Set(rows.map((r) => r.itemKey))
  let maxSeq = 0
  for (const key of used) {
    const seq = Number(key.slice(2))
    if (Number.isInteger(seq) && seq > maxSeq) maxSeq = seq
  }
  return { used, maxSeq }
}

/** 自定义项的键分配（工单 07 验收第 4 条）：键只在这张检查单的任一版本里出现过才沿用；
 *  其余——没带键的、带的是别的检查单的键的——一律分配新键，序号取这张检查单全部版本里
 *  自定义项键的最大序号加一（并随本次分配继续递增，同批不撞键） */
function allocateCustomKey(candidate: string | null | undefined, used: Set<string>, counter: { maxSeq: number }): string {
  if (candidate && /^C:\d+$/.test(candidate) && used.has(candidate)) return candidate
  counter.maxSeq += 1
  const fresh = `C:${counter.maxSeq}`
  used.add(fresh)
  return fresh
}

/** 一份规范化检查项推出的适用范围：标准版本与专业由被引用条款推出（全是自定义项时为空对象）。
 *  校验已保证至多一个标准版本（D16）；专业按编码排序去重。工单 10 起模板服务也复用（模板的适用范围同样由检查项推出） */
export function scopeOfItems(db: Dbx, items: ChecklistItemNormalized[]): ChecklistScope {
  const ids = [...new Set(items.filter((i) => i.sourceType === 'standard' && i.standardItemId !== null).map((i) => i.standardItemId!))]
  if (!ids.length) return {}
  const rows = db.select({ versionCode: auditItem.versionCode, disciplineCode: auditItem.disciplineCode })
    .from(auditItem).where(inArray(auditItem.id, ids)).all()
  const versions = [...new Set(rows.map((r) => r.versionCode))]
  const disciplines = [...new Set(rows.map((r) => r.disciplineCode))].sort()
  return {
    ...(versions.length === 1 ? { standardVersion: versions[0] } : {}),
    ...(disciplines.length ? { disciplines } : {}),
  }
}

// ---------- 校验一份检查项（工单 09 提交前再校验、工单 10 模板复用同一份） ----------

/**
 * 校验并规范化一份检查项（工单 07 验收第 3、4 条，每条规则一个被拒的用例）：
 * - 清单必须是数组，各项的来源类型只认 standard（标准）/ internal（自定义）；
 * - 标准项：必须引用条款库里存在的条款（发布入库的行），键一律取 S:<条款编号>（请求带来的键以库为准）；
 * - 自定义项：中文正文必填（≤2000 字），英文正文（≤2000 字）与检查说明（≤1000 字）可选；键按分配规则给出；
 * - 各项的检查说明都 ≤1000 字；同一版本内键不重复；一个版本只引用同一个标准版本（D16）。
 * 抛 ChecklistRejected 表示被拒；通过时返回带键与顺序的规范化清单。
 * 键分配基准由调用方传入（工单 10 起模板用自己的键空间：模板编码下全部修订的自定义项键）；
 * 传入一张检查单的基准（customKeyBasisOfChecklist）时与原先按检查单取基准的行为完全一致。
 */
export function validateChecklistItemsWithBasis(db: Dbx, basis: CustomKeyBasis, raw: unknown): ChecklistItemNormalized[] {
  if (!Array.isArray(raw)) reject('检查项清单必须是数组')
  const { used, maxSeq } = basis
  const counter = { maxSeq }
  const normalized: ChecklistItemNormalized[] = []
  for (const [index, entry] of raw.entries()) {
    const item = entry as Partial<ChecklistItemInput> | null
    if (!item || typeof item !== 'object') reject(`第 ${index + 1} 项不是合法的检查项`)
    if (item.sourceType !== 'standard' && item.sourceType !== 'internal')
      reject(`第 ${index + 1} 项的来源类型不合法：${String(item.sourceType)}（只认 standard / internal）`)
    // 检查说明：所有来源都可以带，≤1000 字
    let checkInstruction: string | null = null
    if (item.checkInstruction != null && item.checkInstruction !== '') {
      if (typeof item.checkInstruction !== 'string') reject(`第 ${index + 1} 项的检查说明必须是文字`)
      if (item.checkInstruction.length > CHECK_INSTRUCTION_MAX)
        reject(`第 ${index + 1} 项的检查说明不能超过 ${CHECK_INSTRUCTION_MAX} 字（当前 ${item.checkInstruction.length} 字）`)
      checkInstruction = item.checkInstruction
    }
    if (item.sourceType === 'standard') {
      const id = item.standardItemId
      if (!Number.isInteger(id) || (id as number) <= 0)
        reject(`第 ${index + 1} 项是标准项，必须引用条款库里的条款`)
      const [lib] = db.select().from(auditItem).where(eq(auditItem.id, id as number)).limit(1).all()
      if (!lib) reject(`第 ${index + 1} 项引用的条款（标识 ${String(id)}）在条款库里不存在（只认已发布入库的条款）`)
      // 标准项的键必须是 S:<条款编号>——直接按库里的编号给（数据约定），两个正文列不写内容（字段字典含义是「自定义要求正文」）
      normalized.push({
        itemKey: `S:${lib.code}`, sortOrder: index, sourceType: 'standard',
        standardItemId: lib.id, requirementText: null, requirementTextEn: null, checkInstruction,
      })
      continue
    }
    // 自定义项：中文正文必填，英文正文可选；长度上限见常量
    const zh = item.requirementText
    if (typeof zh !== 'string' || !zh.trim()) reject(`第 ${index + 1} 项是自定义检查项，中文正文必填`)
    if (zh.length > REQUIREMENT_TEXT_MAX)
      reject(`第 ${index + 1} 项的中文正文不能超过 ${REQUIREMENT_TEXT_MAX} 字（当前 ${zh.length} 字）`)
    let en: string | null = null
    if (item.requirementTextEn != null && item.requirementTextEn !== '') {
      if (typeof item.requirementTextEn !== 'string') reject(`第 ${index + 1} 项的英文正文必须是文字`)
      if (item.requirementTextEn.length > REQUIREMENT_TEXT_MAX)
        reject(`第 ${index + 1} 项的英文正文不能超过 ${REQUIREMENT_TEXT_MAX} 字（当前 ${item.requirementTextEn.length} 字）`)
      en = item.requirementTextEn
    }
    normalized.push({
      itemKey: allocateCustomKey(item.itemKey ?? null, used, counter),
      sortOrder: index, sourceType: 'internal', standardItemId: null,
      requirementText: zh, requirementTextEn: en, checkInstruction,
    })
  }
  // 同一版本内键不重复（标准项引用同一条款两次也会在这里被拦：键都是 S:<条款编号>）
  const seen = new Set<string>()
  for (const item of normalized) {
    if (seen.has(item.itemKey)) reject(`同一版本内检查项键重复：${item.itemKey}（标准项不能引用同一条款两次）`)
    seen.add(item.itemKey)
  }
  // 一个版本只引用同一个标准版本（D16）：全部标准项引用的条款必须同版
  const standardItemIds = [...new Set(
    normalized.filter((i) => i.sourceType === 'standard' && i.standardItemId !== null).map((i) => i.standardItemId!),
  )]
  if (standardItemIds.length > 1) {
    const rows = db.select({ versionCode: auditItem.versionCode }).from(auditItem)
      .where(inArray(auditItem.id, standardItemIds)).all()
    const distinct = [...new Set(rows.map((r) => r.versionCode))]
    if (distinct.length > 1)
      reject(`一个版本只引用同一个标准版本的条款（当前混用了 ${distinct.join('、')}）`)
  }
  return normalized
}

/** 一张检查单的键分配基准（existingCustomKeys 的对外出口——工单 10 的模板服务同样需要按「全部版本已用键」取基准） */
export function customKeyBasisOfChecklist(db: Dbx, checklistId: number): CustomKeyBasis {
  return existingCustomKeys(db, checklistId)
}

/** 校验一张检查单的检查项（键基准＝这张检查单全部版本已用键）：工单 07 各调用点的原签名，行为不变 */
export function validateChecklistItems(db: Dbx, checklistId: number, raw: unknown): ChecklistItemNormalized[] {
  return validateChecklistItemsWithBasis(db, existingCustomKeys(db, checklistId), raw)
}

// ---------- 事件 ----------

/** 记一条挂在检查单上的业务事件（对象类型 checklist；快照按动作给）；意见（comment）可选随行直接写入——
 *  审批意见、停用原因由本参数落列，不再「插入后按 desc(id) 回查补写」（R18 规范轴建议 3，里程碑末专项清理） */
function recordChecklistEvent(db: Dbx, event: {
  checklistId: number
  action: string
  revisionNo: number | null
  actor: ChecklistActor
  now: string
  snapshot?: unknown
  state?: 'pending' | 'completed'
  comment?: string | null
}): void {
  db.insert(businessEvent).values({
    objectType: 'checklist',
    objectId: event.checklistId,
    action: event.action,
    contentRevision: event.revisionNo,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: event.state ?? 'completed',
    comment: event.comment ?? null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

// ---------- 新建 ----------

/** 新建来源：空白；或引用 / 复制另一张检查单的某个版本（不给修订号取生效版本，没有生效版本取最新版本） */
export interface CreateChecklistSource {
  checklistId: number
  revisionNo?: number | null
}

export interface CreateChecklistInput {
  name?: unknown
  source?: Partial<CreateChecklistSource> | null
}

/** 新建结果：检查单标识、编号与第 1 版修订号 */
export interface CreatedChecklist {
  checklistId: number
  code: string
  revisionNo: number
}

/** 下一个自制检查单编号 CK（检查单）-<年>-<三位序号>：年按中国时区取，序号同年内递增、按已有最大序号加一（D17）。
 *  工单 10 起模板服务生成检查单（instantiate）也用同一编号规则，导出复用 */
export function nextCustomCode(db: Dbx, now: string): string {
  const year = new Date(new Date(now).getTime() + CHINA_OFFSET_MS).toISOString().slice(0, 4)
  const rows = db.select({ code: checklist.code }).from(checklist).where(like(checklist.code, `CK-${year}-%`)).all()
  let maxSeq = 0
  for (const row of rows) {
    const seq = Number(row.code.slice(`CK-${year}-`.length))
    if (Number.isInteger(seq) && seq > maxSeq) maxSeq = seq
  }
  return `CK-${year}-${String(maxSeq + 1).padStart(3, '0')}`
}

/**
 * 新建自制检查单（工单 07 验收第 1、7 条）：三种来源都生成种类 custom_standard 的新检查单、草稿第 1 版。
 * 引用 / 复制时来源版本的检查项逐条照搬（标准项照搬条款标识，自定义项照搬正文与键——来源版本的键原样带走），
 * 适用范围由照搬的检查项推出。新建事件快照写来源：空白 / 引用的标准检查单 / 被复制的检查单及其版本。
 * 单事务：检查单、版本、检查项、事件一起写成，中途出错全部回滚。
 */
export function createChecklist(db: Dbx, actor: ChecklistActor, input: CreateChecklistInput, now: string): CreatedChecklist {
  const name = validatedName(input.name)
  return db.transaction((tx) => {
    const d = asDb(tx)
    // 来源解析：空白不给来源；给了就先找到源检查单与源版本
    let sourceVersion: typeof checklistVersion.$inferSelect | null = null
    let sourceRow: typeof checklist.$inferSelect | null = null
    let sourceKind: 'blank' | 'standard_checklist' | 'custom_copy' = 'blank'
    if (input.source) {
      const sourceId = input.source.checklistId
      if (!Number.isInteger(sourceId) || (sourceId as number) <= 0)
        reject('来源检查单标识必须是正整数')
      sourceRow = d.select().from(checklist).where(eq(checklist.id, sourceId as number)).limit(1).all()[0] ?? null
      if (!sourceRow) throw new ChecklistNotFound(`来源检查单 ${String(sourceId)} 不存在`)
      if (sourceRow.kind !== 'standard' && sourceRow.kind !== 'custom_standard')
        reject('来源检查单的种类不支持引用（只认标准检查单与自制检查单）')
      const versions = d.select().from(checklistVersion)
        .where(eq(checklistVersion.checklistId, sourceRow.id)).orderBy(asc(checklistVersion.revisionNo)).all()
      if (input.source.revisionNo != null) {
        const wanted = input.source.revisionNo
        if (!Number.isInteger(wanted) || (wanted as number) <= 0) reject('来源修订号必须是正整数')
        sourceVersion = versions.find((v) => v.revisionNo === wanted) ?? null
        if (!sourceVersion) throw new ChecklistNotFound(`来源检查单 ${sourceRow.code} 没有第 ${String(wanted)} 版`)
      } else {
        // 不给修订号：取生效版本，没有生效版本取最新版本（修订号最大者）
        sourceVersion = versions.find((v) => v.status === 'effective') ?? versions.at(-1) ?? null
        if (!sourceVersion) reject(`来源检查单 ${sourceRow.code} 没有任何版本，无法引用`)
      }
      sourceKind = sourceRow.kind === 'standard' ? 'standard_checklist' : 'custom_copy'
    }

    const code = nextCustomCode(d, now)
    const [created] = d.insert(checklist).values({
      code,
      name,
      kind: 'custom_standard',
      autoGroupKey: null, // 自制检查单不是发布组单产物，没有自动分组键
      status: 'active',
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    }).returning({ id: checklist.id }).all()
    const checklistId = created!.id

    // 来源版本检查项照搬（不给修订号取生效版本、没有生效版本取最新版本；空白新建没有检查项）
    const copied = sourceVersion
      ? d.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, sourceVersion.id))
          .orderBy(asc(checklistItem.sortOrder)).all()
      : []
    const items: ChecklistItemNormalized[] = copied.map((c) => ({
      itemKey: c.itemKey,
      sortOrder: c.sortOrder,
      sourceType: c.sourceType as 'standard' | 'internal',
      standardItemId: c.standardItemId,
      requirementText: c.requirementText,
      requirementTextEn: c.requirementTextEn,
      checkInstruction: c.checkInstruction,
    }))

    const [version] = d.insert(checklistVersion).values({
      checklistId,
      revisionNo: 1,
      status: 'draft',
      applicableScopeJson: JSON.stringify(scopeOfItems(d, items)),
      fieldConfigJson: '{}',
      workflowSnapshotJson: '{}',
      createdBy: actor.id,
      createdAt: now,
    }).returning({ id: checklistVersion.id }).all()
    for (const item of items) {
      d.insert(checklistItem).values({ checklistVersionId: version!.id, ...item }).run()
    }

    // 新建事件：快照写来源（空白 / 引用的标准检查单 / 被复制的检查单及其版本）
    recordChecklistEvent(d, {
      checklistId,
      action: 'created',
      revisionNo: 1,
      actor,
      now,
      snapshot: {
        source: sourceRow && sourceVersion
          ? { kind: sourceKind, checklistId: sourceRow.id, code: sourceRow.code, revisionNo: sourceVersion.revisionNo }
          : { kind: 'blank' },
        itemCount: items.length,
      },
    })
    return { checklistId, code, revisionNo: 1 }
  })
}

// ---------- 保存草稿 ----------

/** 保存草稿的输入：名称（写回检查单）＋整版检查项清单 */
export interface SaveDraftInput {
  name?: unknown
  items?: unknown
}

/** 保存结果：检查单标识、修订号与保存后的检查项数 */
export interface SavedDraft {
  checklistId: number
  revisionNo: number
  itemCount: number
}

/**
 * 保存草稿版本（工单 07 验收第 3—6 条）：先校验（名称＋检查项），再在一个事务里删掉该版本原有检查项、
 * 整批写入；名称写回检查单、更新时间刷新、适用范围按新检查项重推。只有草稿、退回状态的版本可保存，
 * 其他状态（含对标准检查单）得「被拒绝」——接口转 400 并说明原因。每次保存记一条业务事件（修订号随事件带出）。
 */
export function saveDraftVersion(db: Dbx, actor: ChecklistActor, checklistId: number, revisionNo: number, input: SaveDraftInput, now: string): SavedDraft {
  if (!Number.isInteger(checklistId) || checklistId <= 0) reject('检查单标识必须是正整数')
  if (!Number.isInteger(revisionNo) || revisionNo <= 0) reject('修订号必须是正整数')
  const name = validatedName(input.name)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = d.select().from(checklist).where(eq(checklist.id, checklistId)).limit(1).all()[0]
    if (!row) throw new ChecklistNotFound(`检查单 ${checklistId} 不存在`)
    if (row.kind !== 'custom_standard') reject(`${row.code} 是标准检查单，不可编制保存（只有自制检查单走草稿保存）`)
    if (row.status !== 'active') reject(`检查单已${row.status === 'inactive' ? '停用' : '归档'}，不可编制保存`)
    const version = d.select().from(checklistVersion)
      .where(and(eq(checklistVersion.checklistId, checklistId), eq(checklistVersion.revisionNo, revisionNo)))
      .limit(1).all()[0]
    if (!version) throw new ChecklistNotFound(`检查单 ${row.code} 没有第 ${revisionNo} 版`)
    if (version.status !== 'draft' && version.status !== 'returned')
      reject(`只有草稿或已退回的版本可以保存；第 ${revisionNo} 版当前状态是「${version.status}」`)

    const items = validateChecklistItems(d, checklistId, input.items)

    // 整版替换：先删该版本原有检查项，再整批写入（顺序按清单序）
    d.delete(checklistItem).where(eq(checklistItem.checklistVersionId, version.id)).run()
    for (const item of items) {
      d.insert(checklistItem).values({ checklistVersionId: version.id, ...item }).run()
    }
    d.update(checklistVersion).set({ applicableScopeJson: JSON.stringify(scopeOfItems(d, items)) })
      .where(eq(checklistVersion.id, version.id)).run()
    d.update(checklist).set({ name, updatedAt: now }).where(eq(checklist.id, checklistId)).run()

    recordChecklistEvent(d, {
      checklistId, action: 'saved', revisionNo, actor, now,
      snapshot: { itemCount: items.length },
    })
    return { checklistId, revisionNo, itemCount: items.length }
  })
}

// ---------- 删除 ----------

/**
 * 删除检查单（工单 07 验收第 6 条）：只有「仅一个草稿版本且从未提交过」的检查单可删（D18），
 * 连同检查项、版本、业务事件一起删（删除事件随对象一并移除，不留孤儿事件）；否则「被拒绝」——接口转 400。
 * 单事务，中途出错全部回滚。
 */
export function deleteChecklist(db: Dbx, actor: ChecklistActor, checklistId: number, now: string): { deleted: true } {
  if (!Number.isInteger(checklistId) || checklistId <= 0) reject('检查单标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = d.select().from(checklist).where(eq(checklist.id, checklistId)).limit(1).all()[0]
    if (!row) throw new ChecklistNotFound(`检查单 ${checklistId} 不存在`)
    if (row.kind !== 'custom_standard') reject(`${row.code} 是标准检查单，不可删除（标准检查单随标准发布维护）`)
    const versions = d.select().from(checklistVersion).where(eq(checklistVersion.checklistId, checklistId)).all()
    const deletable = versions.length === 1
      && versions[0]!.status === 'draft'
      && versions[0]!.submittedAt === null // 从未提交过（提交会记提交时间并转审批中）
    if (!deletable)
      reject('只有「仅一个草稿版本且从未提交过」的检查单可以删除；已提交或已有其他版本的检查单不可删')

    // 统一记一条删除事件（与其他动作同一条通路），随后连同该检查单的全部业务事件一起删——不留孤儿事件
    recordChecklistEvent(d, { checklistId, action: 'deleted', revisionNo: versions[0]!.revisionNo, actor, now })
    const versionIds = versions.map((v) => v.id)
    d.delete(checklistItem).where(inArray(checklistItem.checklistVersionId, versionIds)).run()
    d.delete(checklistVersion).where(eq(checklistVersion.checklistId, checklistId)).run()
    d.delete(businessEvent).where(and(eq(businessEvent.objectType, 'checklist'), eq(businessEvent.objectId, checklistId))).run()
    d.delete(checklist).where(eq(checklist.id, checklistId)).run()
    return { deleted: true }
  })
}

// ---------- 提交审批（M1（里程碑 1，检查单）工单 09） ----------

/** 流程快照（workflow_snapshot_json 的形状，工单 09 做法 1）：提交时把配置标识、修订号、节点写进版本 */
export interface WorkflowSnapshot {
  settingId: number
  revisionNo: number
  nodes: { code: string; name: string; permission: string }[]
}

/** 读当前生效的审批流程配置 checklist_workflow：没有生效配置或不是单节点时给出可读原因 */
function loadActiveWorkflow(db: Dbx): { settingId: number; revisionNo: number; nodes: WorkflowSnapshot['nodes'] } | string {
  const [setting] = db.select().from(appSetting)
    .where(and(eq(appSetting.code, 'checklist_workflow'), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!setting) return '还没有生效的审批流程配置（checklist_workflow）：请先在参数配置里启用流程，或重跑种子装入流程配置'
  let nodes: WorkflowSnapshot['nodes'] = []
  try {
    const value = JSON.parse(setting.valueJson) as { nodes?: WorkflowSnapshot['nodes'] }
    nodes = Array.isArray(value.nodes) ? value.nodes : []
  } catch {
    return `审批流程配置（checklist_workflow 修订 ${setting.revisionNo}）的取值不是合法的 JSON（JavaScript 对象表示法），无法提交`
  }
  if (nodes.length !== 1 || !nodes[0]?.code || !nodes[0]?.permission)
    return `审批流程配置（checklist_workflow 修订 ${setting.revisionNo}）不是单节点（本切片只支持提交 → 审批的单节点流程），无法提交`
  return { settingId: setting.id, revisionNo: setting.revisionNo, nodes }
}

/** 加载一张自制检查单；不存在抛「找不到」、种类不对抛「被拒绝」 */
function loadChecklistOrThrow(db: Dbx, checklistId: number): typeof checklist.$inferSelect {
  if (!Number.isInteger(checklistId) || checklistId <= 0) reject('检查单标识必须是正整数')
  const row = db.select().from(checklist).where(eq(checklist.id, checklistId)).limit(1).all()[0]
  if (!row) throw new ChecklistNotFound(`检查单 ${checklistId} 不存在`)
  if (row.kind !== 'custom_standard')
    reject(`${row.code} 是标准检查单，不经这套编制审批流程（标准检查单随标准发布维护）`)
  return row
}

/** 按旧状态条件更新：更新行数为 0 就拒绝（版本表没有并发修订号列，靠这个防重复提交、重复审批——设计文档第 3.1、10 节） */
function conditionalUpdate(db: Dbx, id: number, from: string[], set: Partial<typeof checklistVersion.$inferInsert>): void {
  const result = db.update(checklistVersion).set(set)
    .where(and(eq(checklistVersion.id, id), inArray(checklistVersion.status, from)))
    .run()
  if (result.changes === 0) {
    const [current] = db.select({ status: checklistVersion.status }).from(checklistVersion)
      .where(eq(checklistVersion.id, id)).limit(1).all()
    reject(`版本状态已变化（当前是「${current?.status ?? '未知'}」），请刷新后重试`)
  }
}

/** 加载一个版本；不存在抛「找不到」 */
function loadVersionOrThrow(db: Dbx, checklistId: number, revisionNo: number): typeof checklistVersion.$inferSelect {
  const version = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, checklistId), eq(checklistVersion.revisionNo, revisionNo)))
    .limit(1).all()[0]
  if (!version) throw new ChecklistNotFound(`检查单没有第 ${revisionNo} 版`)
  return version
}

/** 把库里已存的检查项拼回「写入形状」用于再校验（提交前逐项通过工单 07 的校验） */
function storedItemsAsInput(db: Dbx, versionId: number): ChecklistItemInput[] {
  return db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, versionId))
    .orderBy(asc(checklistItem.sortOrder)).all()
    .map((row) => ({
      itemKey: row.itemKey,
      sourceType: row.sourceType,
      standardItemId: row.standardItemId,
      requirementText: row.requirementText,
      requirementTextEn: row.requirementTextEn,
      checkInstruction: row.checkInstruction,
    }))
}

/** 提交结果 */
export interface SubmittedVersion {
  checklistId: number
  revisionNo: number
  status: 'under_review'
  workflow: WorkflowSnapshot
}

/**
 * 提交审批（工单 09 验收第 1、2 条）：只有最新修订号、且状态为草稿或退回的版本可提交；
 * 检查项至少一项且逐项通过工单 07 的校验；提交后状态 under_review、记提交时间，
 * 并把当前生效的流程配置（checklist_workflow）写成版本的流程快照（配置标识、修订号、节点）。
 * 提交事件先记为待办（state pending），审批办结时置为完成。状态流转一律按旧状态条件更新，
 * 重复提交被状态条件挡住、不产生第二条事件。停用后的检查单不可提交。
 */
export function submitVersion(db: Dbx, actor: ChecklistActor, checklistId: number, revisionNo: number, now: string): SubmittedVersion {
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadChecklistOrThrow(d, checklistId)
    if (row.status !== 'active') reject(`检查单已${row.status === 'inactive' ? '停用' : '归档'}，不可提交审批`)
    const version = loadVersionOrThrow(d, checklistId, revisionNo)
    const versions = d.select({ revisionNo: checklistVersion.revisionNo }).from(checklistVersion)
      .where(eq(checklistVersion.checklistId, checklistId)).all()
    const latest = Math.max(...versions.map((v) => v.revisionNo))
    if (revisionNo !== latest) reject(`只有最新修订号（第 ${latest} 版）可以提交；第 ${revisionNo} 版不是最新版本`)
    if (version.status !== 'draft' && version.status !== 'returned')
      reject(`只有草稿或已退回的版本可以提交；第 ${revisionNo} 版当前状态是「${version.status}」`)
    // 检查项至少一项且逐项通过工单 07 的校验（提交前再校验一次）
    const items = validateChecklistItems(d, checklistId, storedItemsAsInput(d, version.id))
    if (!items.length) reject('检查项至少一项：空白检查单不能提交审批')
    // 流程配置：提交时读当前生效配置并写成快照
    const workflow = loadActiveWorkflow(d)
    if (typeof workflow === 'string') reject(workflow)

    // 按旧状态条件更新（防重复提交）；提交时间与流程快照只在这一步写
    conditionalUpdate(d, version.id, ['draft', 'returned'], {
      status: 'under_review',
      submittedAt: now,
      workflowSnapshotJson: JSON.stringify(workflow),
    })
    d.update(checklist).set({ updatedAt: now }).where(eq(checklist.id, checklistId)).run()
    // 提交事件先记为待办（state pending）——给工作台待办留落点；审批办结时置为完成
    recordChecklistEvent(d, {
      checklistId, action: 'submitted', revisionNo, actor, now, state: 'pending',
      snapshot: { itemCount: items.length },
    })
    return { checklistId, revisionNo, status: 'under_review' as const, workflow }
  })
}

// ---------- 审批（通过 / 退回） ----------

/** 审批决定：通过（生效）或退回（意见必填） */
export interface ReviewDecision {
  decision: 'approve' | 'return'
  comment?: string | null
}

/** 审批要求的权限码（工单 09 做法 1）：以版本上的流程快照为准——取快照里第一节点的权限；
 *  快照为空时退回读当前生效配置；都取不到时兜底为 checklist.custom.approve（接口层再用 PERMISSIONS 校验） */
export function approvePermissionOf(db: Dbx, checklistId: number, revisionNo: number): string {
  const version = db.select({ workflowSnapshotJson: checklistVersion.workflowSnapshotJson })
    .from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, checklistId), eq(checklistVersion.revisionNo, revisionNo)))
    .limit(1).all()[0]
  if (version?.workflowSnapshotJson && version.workflowSnapshotJson !== '{}') {
    try {
      const snapshot = JSON.parse(version.workflowSnapshotJson) as WorkflowSnapshot
      const permission = snapshot.nodes?.[0]?.permission
      if (permission) return permission
    } catch { /* 快照坏了走回退 */ }
  }
  const workflow = loadActiveWorkflow(db)
  if (typeof workflow !== 'string' && workflow.nodes[0]?.permission) return workflow.nodes[0]!.permission
  return 'checklist.custom.approve'
}

/**
 * 审批（工单 09 验收第 3、4、8 条）：通过 → 版本转 effective、记生效时间，同检查单原有生效版本转 historical
 * （全程只有一个生效版本，库里唯一索引兜底）；退回 → 意见必填、版本转 returned。
 * 权限在接口层按快照判（approvePermissionOf）；重复审批、对已不在审批中的版本审批被状态条件挡住，
 * 不产生第二条事件。审批办结时把该版本的待办提交事件置为完成，并追加一条审批事件（人、时间、意见、修订号）。
 */
export function reviewVersion(db: Dbx, actor: ChecklistActor, checklistId: number, revisionNo: number, decision: ReviewDecision, now: string): { checklistId: number; revisionNo: number; status: 'effective' | 'returned' } {
  if (decision.decision !== 'approve' && decision.decision !== 'return')
    reject(`审批决定只认 approve（通过）/ return（退回），收到「${String(decision.decision)}」`)
  if (decision.decision === 'return' && (!decision.comment || !decision.comment.trim()))
    reject('退回必须填写意见')
  return db.transaction((tx) => {
    const d = asDb(tx)
    loadChecklistOrThrow(d, checklistId)
    const version = loadVersionOrThrow(d, checklistId, revisionNo)
    if (version.status !== 'under_review')
      reject(`只有审批中的版本可以审批；第 ${revisionNo} 版当前状态是「${version.status}」`)

    const comment = decision.comment?.trim() || null
    if (decision.decision === 'approve') {
      // 先把原有生效版本转历史（唯一索引 uq_checklist_effective：同检查单只允许一个生效版本），再提升本版本
      const [previous] = d.select({ id: checklistVersion.id }).from(checklistVersion)
        .where(and(eq(checklistVersion.checklistId, checklistId), eq(checklistVersion.status, 'effective')))
        .limit(1).all()
      if (previous) {
        const demoted = d.update(checklistVersion).set({ status: 'historical' })
          .where(and(eq(checklistVersion.id, previous.id), eq(checklistVersion.status, 'effective'))).run()
        if (demoted.changes === 0) reject('生效版本状态已变化，请刷新后重试')
      }
      conditionalUpdate(d, version.id, ['under_review'], { status: 'effective', effectiveAt: now })
    } else {
      conditionalUpdate(d, version.id, ['under_review'], { status: 'returned' })
    }
    d.update(checklist).set({ updatedAt: now }).where(eq(checklist.id, checklistId)).run()

    // 待办的提交事件置为完成（办结）；再追加一条审批事件（人、时间、意见、修订号随行带出）
    const [pending] = d.select({ id: businessEvent.id }).from(businessEvent)
      .where(and(
        eq(businessEvent.objectType, 'checklist'),
        eq(businessEvent.objectId, checklistId),
        eq(businessEvent.action, 'submitted'),
        eq(businessEvent.contentRevision, revisionNo),
        eq(businessEvent.state, 'pending'),
      )).limit(1).all()
    if (pending) {
      d.update(businessEvent).set({ state: 'completed' }).where(eq(businessEvent.id, pending.id)).run()
    }
    const action = decision.decision === 'approve' ? 'approved' : 'returned'
    recordChecklistEvent(d, {
      checklistId,
      action,
      revisionNo,
      actor,
      now,
      snapshot: { decision: decision.decision },
      state: 'completed',
      // 意见随事件直接写入（版本表没有审批意见列——按设计由业务事件承载）；为空时写空列
      comment,
    })
    return {
      checklistId,
      revisionNo,
      status: decision.decision === 'approve' ? 'effective' as const : 'returned' as const,
    }
  })
}

// ---------- 修订（基于生效版本新建草稿版本） ----------

/** 修订结果：新草稿版本的修订号与检查项数 */
export interface CreatedRevision {
  checklistId: number
  revisionNo: number
  itemCount: number
}

/**
 * 修订（工单 09 验收第 6 条）：生效中的检查单可基于生效版本新建草稿版本（修订号加一，检查项与键照搬）；
 * 已有草稿、退回或审批中的版本时拒绝（同一时刻只允许一个在办版本）。停用后的检查单不可修订。
 * 记一条「新建修订版本」业务事件（变更记录页签的动作之一）。
 */
export function createRevision(db: Dbx, actor: ChecklistActor, checklistId: number, now: string): CreatedRevision {
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadChecklistOrThrow(d, checklistId)
    if (row.status !== 'active') reject(`检查单已${row.status === 'inactive' ? '停用' : '归档'}，不可修订`)
    const versions = d.select().from(checklistVersion)
      .where(eq(checklistVersion.checklistId, checklistId)).all()
    const effective = versions.find((v) => v.status === 'effective')
    if (!effective) reject('只有生效中的检查单可以修订：这张检查单还没有生效版本')
    const open = versions.find((v) => v.status === 'draft' || v.status === 'returned' || v.status === 'under_review')
    if (open) reject(`已有草稿、退回或审批中的版本（第 ${open.revisionNo} 版，状态「${open.status}」），同一时刻只允许一个在办版本`)
    const items = d.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, effective.id))
      .orderBy(asc(checklistItem.sortOrder)).all()
    const nextRevision = Math.max(...versions.map((v) => v.revisionNo)) + 1
    const [version] = d.insert(checklistVersion).values({
      checklistId,
      revisionNo: nextRevision,
      status: 'draft',
      applicableScopeJson: effective.applicableScopeJson,
      fieldConfigJson: '{}',
      workflowSnapshotJson: '{}',
      createdBy: actor.id,
      createdAt: now,
    }).returning({ id: checklistVersion.id }).all()
    for (const item of items) {
      d.insert(checklistItem).values({
        checklistVersionId: version!.id,
        itemKey: item.itemKey, // 检查项与键照搬（跨修订沿用、不复用）
        sortOrder: item.sortOrder,
        sourceType: item.sourceType,
        standardItemId: item.standardItemId,
        requirementText: item.requirementText,
        requirementTextEn: item.requirementTextEn,
        checkInstruction: item.checkInstruction,
      }).run()
    }
    d.update(checklist).set({ updatedAt: now }).where(eq(checklist.id, checklistId)).run()
    recordChecklistEvent(d, {
      checklistId, action: 'revision_created', revisionNo: nextRevision, actor, now,
      snapshot: { basedOnRevisionNo: effective.revisionNo, itemCount: items.length },
    })
    return { checklistId, revisionNo: nextRevision, itemCount: items.length }
  })
}

// ---------- 停用与启用 ----------

/** 停用 / 启用的输入：动作与原因（都必填原因，D18） */
export interface ChecklistStatusInput {
  action?: unknown
  reason?: unknown
}

/**
 * 停用与启用（工单 09 验收第 7 条；需 checklist.custom.disable，权限在接口层判）：
 * 停用要求有生效版本且没有审批中的版本；停用后不可编制、提交、修订（保存 / 提交 / 修订的入口
 * 都先看检查单是否在用），生效版本原样保留供历史查看；启用后恢复。原因必填。
 * 按旧状态条件更新，重复停用、重复启用被挡。
 */
export function setChecklistStatus(db: Dbx, actor: ChecklistActor, checklistId: number, input: ChecklistStatusInput, now: string): { checklistId: number; status: 'active' | 'inactive' } {
  if (input.action !== 'disable' && input.action !== 'enable')
    reject(`动作只认 disable（停用）/ enable（启用），收到「${String(input.action)}」`)
  if (typeof input.reason !== 'string' || !input.reason.trim()) reject('原因必填：请说明停用或启用的原因')
  const reason = input.reason.trim()
  const disabling = input.action === 'disable'
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadChecklistOrThrow(d, checklistId)
    if (disabling) {
      const versions = d.select().from(checklistVersion).where(eq(checklistVersion.checklistId, checklistId)).all()
      if (!versions.some((v) => v.status === 'effective'))
        reject('停用要求检查单有生效版本')
      const reviewing = versions.find((v) => v.status === 'under_review')
      if (reviewing) reject(`有审批中的版本（第 ${reviewing.revisionNo} 版）时不能停用，等审批办结后再停用`)
      // 按旧状态条件更新：已停用的再停用、已归档的停用都会在这里被挡住
      const result = d.update(checklist).set({ status: 'inactive', updatedAt: now })
        .where(and(eq(checklist.id, checklistId), eq(checklist.status, 'active'))).run()
      if (result.changes === 0) reject('检查单状态已变化（可能已停用或已归档），请刷新后重试')
    } else {
      const result = d.update(checklist).set({ status: 'active', updatedAt: now })
        .where(and(eq(checklist.id, checklistId), eq(checklist.status, 'inactive'))).run()
      if (result.changes === 0) reject('检查单状态已变化（可能已在用或已归档），请刷新后重试')
    }
    recordChecklistEvent(d, {
      checklistId,
      action: disabling ? 'disabled' : 'enabled',
      revisionNo: null,
      actor,
      now,
      snapshot: { reason },
      // 原因也记在事件的 comment 列（事件清单里直接可看），随事件直接写入
      comment: reason,
    })
    return { checklistId, status: (disabling ? 'inactive' : 'active') as 'inactive' | 'active' }
  })
}

// ---------- 版本差异（按键匹配，五类） ----------

/** 差异一行的类别：新增 / 移除 / 内容或检查说明变化 / 顺序变化 / 未变（工单 09 验收第 9 条） */
export type DiffKind = 'added' | 'removed' | 'changed' | 'order' | 'unchanged'

/** 差异一行：键、显示编号、来源、类别、变化字段、两侧序号（顺序变化用序号对照说明） */
export interface DiffRow {
  itemKey: string
  displayNo: string
  sourceType: 'standard' | 'internal'
  kind: DiffKind
  /** 变化字段（changed 时）：指向条款 / 中文正文 / 英文正文 / 检查说明 */
  fields: string[]
  /** 在 A 版里的序号（1 起；A 里没有为空） */
  indexA: number | null
  /** 在 B 版里的序号（1 起；B 里没有为空） */
  indexB: number | null
}

/** 两个版本的差异：行按 B 版顺序在前（B 里没有的移除项按 A 版顺序跟在后面），附五类计数 */
export interface VersionsDiff {
  revisionA: number
  revisionB: number
  rows: DiffRow[]
  counts: { added: number; removed: number; changed: number; order: number; unchanged: number }
}

/** 两个版本检查项的内容比较：标准项比指向条款，两边都比两个正文与检查说明 */
function itemContentFields(a: typeof checklistItem.$inferSelect, b: typeof checklistItem.$inferSelect): string[] {
  const fields: string[] = []
  if (a.sourceType === 'standard' && b.sourceType === 'standard' && a.standardItemId !== b.standardItemId) fields.push('指向条款')
  if ((a.requirementText ?? null) !== (b.requirementText ?? null)) fields.push('中文正文')
  if ((a.requirementTextEn ?? null) !== (b.requirementTextEn ?? null)) fields.push('英文正文')
  if ((a.checkInstruction ?? null) !== (b.checkInstruction ?? null)) fields.push('检查说明')
  return fields
}

/**
 * 比较任意两个版本的检查项（工单 09 验收第 9 条）：按键匹配——
 * 只在一边的是新增或移除；两边都有但标准项指向的条款、正文或检查说明不同的记为内容变化；
 * 都在且内容相同、但相对顺序改变的记为顺序变化（内容变化优先于顺序变化）；其余未变。
 * 读取时现算、不另存。行序：按 B 版顺序，B 里没有的移除项按 A 版顺序跟在后面。
 */
export function diffVersions(db: Dbx, checklistId: number, revisionA: number, revisionB: number): VersionsDiff {
  loadChecklistOrThrow(db, checklistId)
  const versionA = loadVersionOrThrow(db, checklistId, revisionA)
  const versionB = loadVersionOrThrow(db, checklistId, revisionB)
  const itemsA = db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, versionA.id))
    .orderBy(asc(checklistItem.sortOrder)).all()
  const itemsB = db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, versionB.id))
    .orderBy(asc(checklistItem.sortOrder)).all()

  const byKeyA = new Map(itemsA.map((item) => [item.itemKey, item]))
  const indexAOf = new Map(itemsA.map((item, index) => [item.itemKey, index + 1]))
  const displayNoOf = (item: typeof checklistItem.$inferSelect) =>
    item.sourceType === 'internal' ? customDisplayNo(item.itemKey) : item.itemKey.slice(2)

  const rows: DiffRow[] = []
  const changed: DiffRow[] = []
  const orderChanged: DiffRow[] = []
  const added: DiffRow[] = []
  const removed: DiffRow[] = []
  const unchanged: DiffRow[] = []

  for (const item of itemsB) {
    const positionB = itemsB.findIndex((x) => x.itemKey === item.itemKey) + 1
    const counterpart = byKeyA.get(item.itemKey)
    if (!counterpart) {
      added.push({ itemKey: item.itemKey, displayNo: displayNoOf(item), sourceType: item.sourceType as 'standard' | 'internal', kind: 'added', fields: [], indexA: null, indexB: positionB })
      continue
    }
    const fields = itemContentFields(counterpart, item)
    const base = {
      itemKey: item.itemKey,
      displayNo: displayNoOf(item),
      sourceType: item.sourceType as 'standard' | 'internal',
      indexA: indexAOf.get(item.itemKey) ?? null,
      indexB: positionB,
    }
    if (fields.length) changed.push({ ...base, kind: 'changed', fields })
    else unchanged.push({ ...base, kind: 'unchanged', fields: [] })
  }
  for (const item of itemsA) {
    if (!itemsB.some((x) => x.itemKey === item.itemKey)) {
      removed.push({
        itemKey: item.itemKey, displayNo: displayNoOf(item),
        sourceType: item.sourceType as 'standard' | 'internal',
        kind: 'removed', fields: [], indexA: indexAOf.get(item.itemKey) ?? null, indexB: null,
      })
    }
  }

  // 顺序变化：内容相同的那部分共同项，相对顺序在两版之间变了
  const stableKeys = unchanged.map((r) => r.itemKey)
  const stableInA = itemsA.filter((item) => stableKeys.includes(item.itemKey)).map((item) => item.itemKey)
  const movedKeys = new Set(stableInA.filter((key, index) => stableKeys[index] !== key))
  for (const row of unchanged) {
    if (movedKeys.has(row.itemKey)) orderChanged.push({ ...row, kind: 'order' })
    else rows.push(row)
  }

  rows.push(...changed, ...orderChanged, ...added, ...removed)
  return {
    revisionA,
    revisionB,
    rows,
    counts: {
      added: added.length,
      removed: removed.length,
      changed: changed.length,
      order: orderChanged.length,
      unchanged: unchanged.length - orderChanged.length,
    },
  }
}

// ---------- 业务事件清单 ----------

/** 业务事件清单的一行（工单 09 验收第 10 条：动作、操作人、时间、意见、修订号；state 供待办分辨） */
export interface ChecklistEventRow {
  id: number
  action: string
  revisionNo: number | null
  actorName: string
  occurredAt: string
  comment: string | null
  state: 'pending' | 'completed' | 'cancelled'
}

/** 一张检查单的业务事件清单（按发生顺序）；检查单不存在返回空（接口层给 404） */
export function listChecklistEvents(db: Dbx, checklistId: number): ChecklistEventRow[] | null {
  if (!Number.isInteger(checklistId) || checklistId <= 0) reject('检查单标识必须是正整数')
  const [row] = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.id, checklistId)).limit(1).all()
  if (!row) return null
  const events = db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'checklist'), eq(businessEvent.objectId, checklistId)))
    .orderBy(asc(businessEvent.id)).all()
  return events.map((event) => {
    let actorName = ''
    try {
      actorName = (JSON.parse(event.actorSnapshotJson) as { displayName?: string }).displayName ?? ''
    } catch {
      actorName = ''
    }
    return {
      id: event.id,
      action: event.action,
      revisionNo: event.contentRevision,
      actorName,
      occurredAt: event.occurredAt,
      comment: event.comment,
      state: event.state as ChecklistEventRow['state'],
    }
  })
}
