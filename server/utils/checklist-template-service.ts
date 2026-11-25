// 检查单模板服务（原 M1（里程碑 1，检查单）工单 10、11，按 decision-log 的 process-001 移入 M2（里程碑 2，计划与执行）首单元）：
// 模板的建立（空白 / 从自制检查单另存 / 复制另一张模板 / 基于已发布修订新建下一修订）、编辑草稿、发布、停用、
// 生成检查单（instantiate，落点接口）、导入导出（JSON（JavaScript 对象表示法）文件）与两个读模型（列表、修订详情）。
// 口径（规格「检查单模板」一节，待用户裁定 D17—D20 已裁定同意）：
// - 只做自制检查单模板：种类 kind 恒为 custom_standard，编号 TP（模板）-<三位序号>（全库递增，不带年份），系统生成不可改；
// - 一行是一个修订：草稿 draft → 发布 published；同编码原发布修订转 historical；停用 inactive（只有停用、没有删除，D18/D19）；
// - 已发布修订不可直接改：「编辑已发布模板」＝以它为底在同一编码下新建草稿修订（修订号加一），该编码已有草稿时拒绝；
// - content_json 存组成项（{ structureVersion: 1, items: [...] }，检查项形状与检查单相同）；applicable_scope_json 存
//   { standardVersionCode, disciplineCodes }（由检查项推出，没有标准项时两者为空）；
// - 检查项校验与键规则复用自制检查单服务抽出的函数（validateChecklistItemsWithBasis，键空间换成模板编码的全部修订）；
// - 生成检查单：只有已发布修订可用；新检查单为独立身份（草稿第 1 版、种类 custom_standard、sourceTemplateId 记该发布修订），
//   之后修改并发布模板的新修订不影响已生成的检查单；生成只记一条业务事件（挂在新生成的检查单上，快照写来源模板编码与修订号），
//   模板自身不另记；模板自身的新建、保存、发布、停用记在模板上（对象类型 checklist_template）；
// - 权限在接口层判（新建、编辑、发布、停用、导入导出需 checklist.template.manage；生成检查单需 checklist.custom.write）。
// 报错映射走共用函数 domainResult：被拒绝 400（TemplateRejected）、找不到 404（TemplateNotFound），原因放响应体 message。
import { and, asc, desc, eq, inArray, like } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, auditItem, businessEvent, checklist, checklistItem, checklistTemplate, checklistVersion,
} from '../db/schema'
import {
  type ChecklistActor, type ChecklistItemNormalized,
  validateChecklistItemsWithBasis, type CustomKeyBasis,
  nextCustomCode, scopeOfItems,
} from './custom-checklist-service'
import { customDisplayNo } from './checklist-query-service'

/** 数据库句柄（普通连接）。事务句柄与之同构，事务回调里用 asDb 收窄后同样按 Dbx 使用（同 custom-checklist-service） */
type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message；导入校验带上逐条原因清单） */
export class TemplateRejected extends Error {
  /** 导入校验的逐条原因清单（响应体 data.errors 带出；其他被拒场景为空） */
  readonly errors?: string[]
  constructor(message: string, errors?: string[]) {
    super(message)
    this.errors = errors
  }
}
/** 目标对象不存在（接口层转 404） */
export class TemplateNotFound extends Error {}

/** 模板种类：本切片只做自制检查单模板（表约束允许的 standard / internal 不用，D19） */
export const TEMPLATE_KIND = 'custom_standard' as const

/** 导出文件的格式标记与结构版本号（原型 sms-frame.js 的外层标记沿用，EXPORT-06：导入时不把它当别的数据） */
export const TEMPLATE_EXPORT_FORMAT = 'audit-checklist-template'
export const TEMPLATE_EXPORT_VERSION = 1

/** 检查单名称上限：与自制检查单同一口径（必填且不超过 100 字） */
const NAME_MAX = 100

// ---------- 内部工具 ----------

/** 抛「被拒绝」——返回类型 never 让类型检查在调用点收窄 */
function reject(message: string): never {
  throw new TemplateRejected(message)
}

/** 校验模板名称：必填（去首尾空白后非空）且不超过 100 字；返回去首尾空白后的名称 */
function validatedName(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) reject('模板名称必填')
  const name = raw.trim()
  if (name.length > NAME_MAX) reject(`模板名称不能超过 ${NAME_MAX} 字（当前 ${name.length} 字）`)
  return name
}

/** content_json 的形状：结构版本号＋检查项清单（检查项形状与检查单组成项相同，工单 10 做法 2） */
interface TemplateContent {
  structureVersion: 1
  items: ChecklistItemNormalized[]
}

const parseContent = (json: string): TemplateContent => {
  try {
    const parsed = JSON.parse(json) as TemplateContent
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) return parsed
  } catch { /* 坏形状按空处理，下面各调用点自行兜底 */ }
  return { structureVersion: 1, items: [] }
}

/** 模板的适用范围（applicable_scope_json 的形状，工单 10 做法 2：standardVersionCode / disciplineCodes） */
export interface TemplateScope {
  standardVersionCode?: string
  disciplineCodes?: string[]
}

const parseScope = (json: string): TemplateScope => {
  try {
    const parsed = JSON.parse(json) as TemplateScope
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/** 检查项清单 → 模板适用范围（键名按工单 10 做法 2；由检查项推出，没有标准项时为空对象） */
function templateScopeOf(db: Dbx, items: ChecklistItemNormalized[]): TemplateScope {
  const scope = scopeOfItems(db, items) // 复用自制检查单的推导（标准版本与专业由被引用条款推出）
  return {
    ...(scope.standardVersion ? { standardVersionCode: scope.standardVersion } : {}),
    ...(scope.disciplines?.length ? { disciplineCodes: scope.disciplines } : {}),
  }
}

/** 一个模板编码全部修订里已用掉的自定义项键（C:<序号>）与最大序号——模板自己的键空间（键规则同检查单：只增不减） */
function templateKeyBasis(db: Dbx, code: string): CustomKeyBasis {
  const rows = db.select({ contentJson: checklistTemplate.contentJson }).from(checklistTemplate)
    .where(eq(checklistTemplate.code, code)).all()
  const used = new Set<string>()
  let maxSeq = 0
  for (const row of rows) {
    for (const item of parseContent(row.contentJson).items) {
      if (!item.itemKey.startsWith('C:')) continue
      used.add(item.itemKey)
      const seq = Number(item.itemKey.slice(2))
      if (Number.isInteger(seq) && seq > maxSeq) maxSeq = seq
    }
  }
  return { used, maxSeq }
}

/** 下一个模板编号 TP（模板）-<三位序号>：全库递增（不带年份，D17），按已有最大序号加一 */
export function nextTemplateCode(db: Dbx): string {
  const rows = db.select({ code: checklistTemplate.code }).from(checklistTemplate)
    .where(like(checklistTemplate.code, 'TP-%')).all()
  let maxSeq = 0
  for (const row of rows) {
    const seq = Number(row.code.slice(3))
    if (Number.isInteger(seq) && seq > maxSeq) maxSeq = seq
  }
  return `TP-${String(maxSeq + 1).padStart(3, '0')}`
}

/** 记一条挂在模板修订上的业务事件（对象类型 checklist_template；快照按动作给） */
function recordTemplateEvent(db: Dbx, event: {
  templateId: number
  action: string
  revisionNo: number
  actor: ChecklistActor
  now: string
  snapshot?: unknown
  comment?: string | null
}): void {
  db.insert(businessEvent).values({
    objectType: 'checklist_template',
    objectId: event.templateId,
    action: event.action,
    contentRevision: event.revisionNo,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: 'completed',
    comment: event.comment ?? null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

/** 加载一个模板修订行；不存在抛「找不到」 */
function loadTemplateOrThrow(db: Dbx, templateId: number): typeof checklistTemplate.$inferSelect {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('模板修订标识必须是正整数')
  const row = db.select().from(checklistTemplate).where(eq(checklistTemplate.id, templateId)).limit(1).all()[0]
  if (!row) throw new TemplateNotFound(`模板修订 ${templateId} 不存在`)
  return row
}

/** 一个编码下的全部修订（修订号升序） */
const revisionsOfCode = (db: Dbx, code: string) =>
  db.select().from(checklistTemplate).where(eq(checklistTemplate.code, code))
    .orderBy(asc(checklistTemplate.revisionNo)).all()

// ---------- 新建（四种来源） ----------

/** 新建来源：空白；从自制检查单另存（可指定版本）；复制另一张模板（可指定修订，不给取已发布修订、没有取最新修订） */
export interface CreateTemplateSource {
  type: 'checklist' | 'template'
  id: number
  revisionNo?: number | null
}

export interface CreateTemplateInput {
  name?: unknown
  source?: Partial<CreateTemplateSource> | null
  /** 为真时在来源模板的编码下建下一修订号（「编辑已发布模板」的入口，工单 10 验收第 3 条）；否则新编码 */
  asNewRevision?: unknown
}

/** 新建结果：模板修订标识、编码与修订号 */
export interface CreatedTemplate {
  templateId: number
  code: string
  revisionNo: number
}

/** 来源版本的检查项照搬为模板检查项（键、顺序、检查说明照搬——与检查单间复制同一口径） */
function itemsFromChecklistVersion(db: Dbx, versionId: number): ChecklistItemNormalized[] {
  return db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, versionId))
    .orderBy(asc(checklistItem.sortOrder)).all()
    .map((row) => ({
      itemKey: row.itemKey,
      sortOrder: row.sortOrder,
      sourceType: row.sourceType as 'standard' | 'internal',
      standardItemId: row.standardItemId,
      requirementText: row.requirementText,
      requirementTextEn: row.requirementTextEn,
      checkInstruction: row.checkInstruction,
    }))
}

/**
 * 新建模板（工单 10 验收第 1、3 条）：四种来源都生成草稿修订——
 * 空白 / 从自制检查单另存（检查项照搬该版本，适用范围由检查项推出）/ 复制另一张模板 / 基于来源模板新建下一修订
 * （asNewRevision：同一编码、修订号加一、以来源修订为底；该编码已有草稿修订时拒绝）。
 * 单事务：修订行、事件一起写成，中途出错全部回滚。编号 TP（模板）-<三位序号>，修订号 1，种类 custom_standard。
 */
export function createTemplate(db: Dbx, actor: ChecklistActor, input: CreateTemplateInput, now: string): CreatedTemplate {
  const name = validatedName(input.name)
  return db.transaction((tx) => {
    const d = asDb(tx)
    let items: ChecklistItemNormalized[] = []
    // 来源解析与检查项照搬
    let sourceSnapshot: Record<string, unknown> = { kind: 'blank' }
    let code = ''
    let revisionNo = 1
    if (input.source) {
      const source = input.source
      if (source.type !== 'checklist' && source.type !== 'template')
        reject(`来源类型只认 checklist（自制检查单）/ template（模板），收到「${String(source.type)}」`)
      const sourceId = source.id
      if (!Number.isInteger(sourceId) || (sourceId as number) <= 0)
        reject(source.type === 'checklist' ? '来源检查单标识必须是正整数' : '来源模板修订标识必须是正整数')

      if (source.type === 'checklist') {
        // 从自制检查单另存：可另存任一版本（不给修订号取生效版本，没有生效版本取最新版本）
        const row = d.select().from(checklist).where(eq(checklist.id, sourceId as number)).limit(1).all()[0]
        if (!row) throw new TemplateNotFound(`来源检查单 ${String(sourceId)} 不存在`)
        if (row.kind !== 'custom_standard')
          reject(`${row.code} 是${row.kind === 'standard' ? '标准检查单' : '非自制检查单'}，不能另存为模板（只认自制检查单）`)
        const versions = d.select().from(checklistVersion).where(eq(checklistVersion.checklistId, row.id))
          .orderBy(asc(checklistVersion.revisionNo)).all()
        let sourceVersion: typeof checklistVersion.$inferSelect | null = null
        if (source.revisionNo != null) {
          const wanted = source.revisionNo
          if (!Number.isInteger(wanted) || (wanted as number) <= 0) reject('来源修订号必须是正整数')
          sourceVersion = versions.find((v) => v.revisionNo === wanted) ?? null
          if (!sourceVersion) throw new TemplateNotFound(`来源检查单 ${row.code} 没有第 ${String(wanted)} 版`)
        } else {
          sourceVersion = versions.find((v) => v.status === 'effective') ?? versions.at(-1) ?? null
          if (!sourceVersion) reject(`来源检查单 ${row.code} 没有任何版本，无法另存为模板`)
        }
        items = itemsFromChecklistVersion(d, sourceVersion.id)
        sourceSnapshot = { kind: 'checklist', checklistId: row.id, code: row.code, revisionNo: sourceVersion.revisionNo }
      } else {
        // 复制另一张模板 / 基于来源模板新建下一修订
        const row = loadTemplateOrThrow(d, sourceId as number)
        if (source.revisionNo != null && (!Number.isInteger(source.revisionNo) || (source.revisionNo as number) <= 0))
          reject('来源修订号必须是正整数')
        const revisions = revisionsOfCode(d, row.code)
        const wanted = source.revisionNo != null
          ? revisions.find((r) => r.revisionNo === source.revisionNo)
          : undefined
        if (source.revisionNo != null && !wanted)
          throw new TemplateNotFound(`模板 ${row.code} 没有第 ${String(source.revisionNo)} 修订`)
        if (input.asNewRevision) {
          // 同一编码、修订号加一（以来源修订为底，不给修订号以已发布修订为底）；该编码已有草稿修订时拒绝（工单 10 验收第 3 条）
          code = row.code
          const draft = revisions.find((r) => r.status === 'draft')
          if (draft) reject(`模板 ${code} 已有草稿修订（第 ${draft.revisionNo} 版），同一时刻只允许一个草稿修订`)
          const base = wanted ?? revisions.find((r) => r.status === 'published') ?? revisions.at(-1)!
          revisionNo = Math.max(...revisions.map((r) => r.revisionNo)) + 1
          items = parseContent(base.contentJson).items
          sourceSnapshot = { kind: 'template_revision', basedOnTemplateId: base.id, code: base.code, revisionNo: base.revisionNo }
        } else {
          // 复制：新编码、修订号 1（不给修订号取已发布修订，没有取最新修订）
          const sourceRevision = wanted ?? revisions.find((r) => r.status === 'published') ?? revisions.at(-1)
          if (!sourceRevision) reject(`模板 ${row.code} 没有任何修订，无法复制`)
          items = parseContent(sourceRevision.contentJson).items
          sourceSnapshot = { kind: 'template_copy', basedOnTemplateId: sourceRevision.id, code: sourceRevision.code, revisionNo: sourceRevision.revisionNo }
        }
      }
    }
    if (!code) code = nextTemplateCode(d)

    const [created] = d.insert(checklistTemplate).values({
      code,
      revisionNo,
      name,
      kind: TEMPLATE_KIND,
      contentJson: JSON.stringify({ structureVersion: 1, items } satisfies TemplateContent),
      status: 'draft',
      applicableScopeJson: JSON.stringify(templateScopeOf(d, items)),
      createdBy: actor.id,
      createdAt: now,
    }).returning({ id: checklistTemplate.id }).all()
    const templateId = created!.id

    recordTemplateEvent(d, {
      templateId,
      action: 'created',
      revisionNo,
      actor,
      now,
      snapshot: { source: sourceSnapshot, itemCount: items.length },
    })
    return { templateId, code, revisionNo }
  })
}

// ---------- 保存草稿 ----------

export interface SaveTemplateDraftInput {
  name?: unknown
  items?: unknown
}

/**
 * 保存草稿修订（工单 10 验收第 2 条）：只有草稿修订可保存——名称与检查项先过同一份校验
 * （validateChecklistItemsWithBasis，键空间＝该编码全部修订），再整版替换 content_json、
 * 适用范围按新检查项重推、名称写回。已发布、历史、停用的修订保存得「被拒绝」（接口转 400）。
 */
export function saveTemplateDraft(db: Dbx, actor: ChecklistActor, templateId: number, input: SaveTemplateDraftInput, now: string)
  : { templateId: number; code: string; revisionNo: number; itemCount: number } {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('模板修订标识必须是正整数')
  const name = validatedName(input.name)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadTemplateOrThrow(d, templateId)
    if (row.status !== 'draft') {
      const label = row.status === 'published' ? '已发布' : row.status === 'historical' ? '历史' : '已停用'
      reject(`${row.code} 第 ${row.revisionNo} 修订是${label}修订，不可编辑（已发布模板的修改走「编辑新修订」＝新建草稿修订）`)
    }
    const items = validateChecklistItemsWithBasis(d, templateKeyBasis(d, row.code), input.items)
    d.update(checklistTemplate).set({
      name,
      contentJson: JSON.stringify({ structureVersion: 1, items } satisfies TemplateContent),
      applicableScopeJson: JSON.stringify(templateScopeOf(d, items)),
    }).where(eq(checklistTemplate.id, templateId)).run()

    recordTemplateEvent(d, {
      templateId, action: 'saved', revisionNo: row.revisionNo, actor, now,
      snapshot: { itemCount: items.length },
    })
    return { templateId, code: row.code, revisionNo: row.revisionNo, itemCount: items.length }
  })
}

// ---------- 发布 ----------

/**
 * 发布草稿修订（工单 10 验收第 4 条）：草稿转 published 并记发布时间；同编码原发布修订先转 historical
 * （唯一索引 uq_checklist_template_published 兜底：同编码始终最多一个已发布修订）。
 * 已发布、历史、停用的修订发布得「被拒绝」。按旧状态条件更新，重复发布被挡。
 */
export function publishTemplate(db: Dbx, actor: ChecklistActor, templateId: number, now: string)
  : { templateId: number; code: string; revisionNo: number; status: 'published' } {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('模板修订标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadTemplateOrThrow(d, templateId)
    if (row.status !== 'draft') {
      const label = row.status === 'published' ? '已发布' : row.status === 'historical' ? '历史' : '已停用'
      reject(`${row.code} 第 ${row.revisionNo} 修订是${label}修订，只有草稿修订可以发布`)
    }
    // 先把同编码原发布修订转历史（同编码始终最多一个已发布修订），再提升本修订
    const [previous] = d.select({ id: checklistTemplate.id, revisionNo: checklistTemplate.revisionNo })
      .from(checklistTemplate)
      .where(and(eq(checklistTemplate.code, row.code), eq(checklistTemplate.status, 'published')))
      .limit(1).all()
    if (previous) {
      const demoted = d.update(checklistTemplate).set({ status: 'historical' })
        .where(and(eq(checklistTemplate.id, previous.id), eq(checklistTemplate.status, 'published'))).run()
      if (demoted.changes === 0) reject('模板状态已变化，请刷新后重试')
    }
    const promoted = d.update(checklistTemplate).set({ status: 'published', publishedAt: now })
      .where(and(eq(checklistTemplate.id, templateId), eq(checklistTemplate.status, 'draft'))).run()
    if (promoted.changes === 0) reject('模板状态已变化，请刷新后重试')

    recordTemplateEvent(d, {
      templateId, action: 'published', revisionNo: row.revisionNo, actor, now,
      snapshot: { itemCount: parseContent(row.contentJson).items.length, replacedRevisionNo: previous?.revisionNo ?? null },
    })
    return { templateId, code: row.code, revisionNo: row.revisionNo, status: 'published' as const }
  })
}

// ---------- 停用 ----------

/**
 * 停用模板（工单 10 验收第 5 条）：原因必填；作用于整个编码——该编码下已发布与草稿修订一并转 inactive
 * （历史修订保持历史）。停用后不能再编辑（草稿已不存在）、发布、生成检查单（无已发布修订）。
 * 编码下没有任何已发布或草稿修订时（只剩历史／已停用）拒绝。
 */
export function disableTemplate(db: Dbx, actor: ChecklistActor, templateId: number, reason: unknown, now: string)
  : { code: string; disabled: true } {
  if (typeof reason !== 'string' || !reason.trim()) reject('停用原因必填：请说明停用原因')
  const trimmed = reason.trim()
  if (!Number.isInteger(templateId) || templateId <= 0) reject('模板修订标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadTemplateOrThrow(d, templateId)
    const revisions = revisionsOfCode(d, row.code)
    const affected = revisions.filter((r) => r.status === 'published' || r.status === 'draft')
    if (!affected.length)
      reject(`模板 ${row.code} 没有已发布或草稿修订（当前全部是历史或已停用），无需停用`)
    for (const revision of affected) {
      const result = d.update(checklistTemplate).set({ status: 'inactive' })
        .where(and(
          eq(checklistTemplate.id, revision.id),
          inArray(checklistTemplate.status, ['published', 'draft']),
        )).run()
      if (result.changes === 0) reject('模板状态已变化，请刷新后重试')
    }
    for (const revision of affected) {
      recordTemplateEvent(d, {
        templateId: revision.id,
        action: 'disabled',
        revisionNo: revision.revisionNo,
        actor,
        now,
        snapshot: { reason: trimmed, disabledRevisions: affected.map((r) => r.revisionNo) },
        comment: trimmed,
      })
    }
    return { code: row.code, disabled: true as const }
  })
}

// ---------- 生成检查单（instantiate，落点接口） ----------

/**
 * 从已发布模板生成检查单（工单 10 验收第 6—7 条；M2（里程碑 2，计划与执行）落点接口背后的函数）：
 * 只有已发布修订可用；生成种类 custom_standard 的新检查单（独立身份：草稿第 1 版、编号 CK（检查单）-年-序号、
 * 检查项照搬——键照搬，新检查单之后新增的自定义项从照搬来的最大序号之后继续编号）、sourceTemplateId 记该发布修订。
 * 只记一条业务事件：挂在新生成的检查单上（对象类型 checklist、动作 created，快照写来源模板的编码与修订号），模板自身不另记。
 * 之后修改并发布模板的新修订，已生成的检查单不受影响（互为独立身份，读回不依赖模板）。
 */
export function instantiateTemplate(db: Dbx, actor: ChecklistActor, templateId: number, name: unknown, now: string)
  : { checklistId: number; code: string; revisionNo: number; templateCode: string; templateRevisionNo: number } {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('模板修订标识必须是正整数')
  const checklistName = (() => {
    if (typeof name !== 'string' || !name.trim()) reject('生成的检查单名称必填')
    const trimmed = name.trim()
    if (trimmed.length > 100) reject(`生成的检查单名称不能超过 100 字（当前 ${trimmed.length} 字）`)
    return trimmed
  })()
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadTemplateOrThrow(d, templateId)
    if (row.status !== 'published')
      reject(`${row.code} 第 ${row.revisionNo} 修订不是已发布修订（当前是「${row.status}」），只有已发布模板可以生成检查单`)
    const items = parseContent(row.contentJson).items

    const code = nextCustomCode(d, now) // 编号规则与自制检查单同一份（CK-年-序号）
    const [created] = d.insert(checklist).values({
      code,
      name: checklistName,
      kind: 'custom_standard',
      sourceTemplateId: row.id,
      autoGroupKey: null,
      status: 'active',
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    }).returning({ id: checklist.id }).all()
    const checklistId = created!.id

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

    // 唯一一条事件：挂在新检查单上；快照写来源模板的编码与修订号（模板自身不另记）
    d.insert(businessEvent).values({
      objectType: 'checklist',
      objectId: checklistId,
      action: 'created',
      contentRevision: 1,
      actorId: actor.id,
      actorSnapshotJson: JSON.stringify({ account: actor.account, displayName: actor.displayName ?? actor.account }),
      occurredAt: now,
      state: 'completed',
      contentSnapshotJson: JSON.stringify({
        source: { kind: 'template', templateId: row.id, code: row.code, revisionNo: row.revisionNo },
        itemCount: items.length,
      }),
    }).run()
    return { checklistId, code, revisionNo: 1, templateCode: row.code, templateRevisionNo: row.revisionNo }
  })
}

// ---------- 读模型：列表与修订详情 ----------

/** 模板列表的一行（按编码汇总，工单 10 验收第 8 条）：最新修订号与状态、已发布修订号与标识、检查项数、创建人、创建与发布时间 */
export interface TemplateListRow {
  /** 最新修订的行标识（行内动作的默认落点） */
  id: number
  code: string
  name: string
  kind: string
  latestRevisionNo: number
  latestRevisionStatus: string
  /** 已发布修订的行标识（生成检查单、导出、预挂用；没有已发布修订为空） */
  publishedRevisionId: number | null
  publishedRevisionNo: number | null
  itemCount: number
  createdByName: string | null
  createdAt: string
  publishedAt: string | null
}

/** 已发布修订的返回形状（落点查询 GET /api/checklist-templates?published=true，工单 11 验收第 5 条） */
export interface PublishedTemplateRow {
  id: number
  code: string
  revisionNo: number
  name: string
  itemCount: number
  standardVersion: string | null
  disciplines: string[]
  publishedAt: string | null
}

/** 模板列表的筛选：关键词（编号或名称包含）；published=true 时改按已发布修订返回（落点形状） */
export interface TemplateListFilter {
  q?: string
  published?: boolean
}

/** 模板列表：按编码汇总（一个编码一行，最新修订为该行的代表）；published 模式只返回已发布修订（落点形状）。
 *  内存筛选排序分页（演示规模），排序按编码自然序 */
export function listTemplates(db: Dbx, filter: TemplateListFilter, rawPage: unknown = 1, rawSize: unknown = 20)
  : { total: number; items: TemplateListRow[] } | { total: number; items: PublishedTemplateRow[] } {
  const rows = db.select().from(checklistTemplate).orderBy(asc(checklistTemplate.code), asc(checklistTemplate.revisionNo)).all()
  const needle = filter.q?.trim().toLowerCase() ?? ''
  // 创建人姓名一批查出（演示规模）
  const creatorIds = [...new Set(rows.map((r) => r.createdBy))]
  const creatorNames = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
      .where(inArray(appUser.id, creatorIds)).all().map((u) => [u.id, u.displayName]),
  )

  if (filter.published) {
    const published = rows.filter((r) => r.status === 'published')
      .filter((r) => !needle || `${r.code} ${r.name}`.toLowerCase().includes(needle))
      .map((r) => {
        const scope = parseScope(r.applicableScopeJson)
        return {
          id: r.id,
          code: r.code,
          revisionNo: r.revisionNo,
          name: r.name,
          itemCount: parseContent(r.contentJson).items.length,
          standardVersion: scope.standardVersionCode ?? null,
          disciplines: scope.disciplineCodes ?? [],
          publishedAt: r.publishedAt,
        }
      })
    published.sort((a, z) => a.code.localeCompare(z.code, undefined, { numeric: true }))
    const { page, size } = clamp(rawPage, rawSize)
    return { total: published.length, items: published.slice((page - 1) * size, page * size) }
  }

  // 按编码汇总：一个编码一行，最新修订为该行的代表
  const byCode = new Map<string, typeof rows>()
  for (const row of rows) {
    const list = byCode.get(row.code) ?? []
    list.push(row)
    byCode.set(row.code, list)
  }
  const items: TemplateListRow[] = []
  for (const [code, revisions] of byCode) {
    const latest = revisions.at(-1)!
    const published = revisions.find((r) => r.status === 'published') ?? null
    if (needle && !`${code} ${latest.name}`.toLowerCase().includes(needle)) continue
    items.push({
      id: latest.id,
      code,
      name: latest.name,
      kind: latest.kind,
      latestRevisionNo: latest.revisionNo,
      latestRevisionStatus: latest.status,
      publishedRevisionId: published?.id ?? null,
      publishedRevisionNo: published?.revisionNo ?? null,
      itemCount: parseContent(latest.contentJson).items.length,
      createdByName: creatorNames.get(latest.createdBy) ?? null,
      createdAt: latest.createdAt,
      publishedAt: published?.publishedAt ?? null,
    })
  }
  items.sort((a, z) => a.code.localeCompare(z.code, undefined, { numeric: true }))
  const { page, size } = clamp(rawPage, rawSize)
  return { total: items.length, items: items.slice((page - 1) * size, page * size) }
}

/** 分页夹取（与操作日志服务同一口径，不引入对其他服务的依赖） */
function clamp(rawPage: unknown, rawSize: unknown): { page: number; size: number } {
  const page = Math.floor(Number(rawPage)) || 1
  const size = Math.floor(Number(rawSize)) || 20
  return { page: Math.max(1, page), size: Math.min(100, Math.max(1, size)) }
}

/** 模板检查项的读取形状：标准项带条款编号与版本（及显示用内容），自定义项带两个正文 */
export interface TemplateItemView {
  itemKey: string
  sourceType: 'standard' | 'internal'
  standardItemId: number | null
  /** 标准项引用的条款编号（自定义项为空） */
  code: string | null
  /** 标准项引用的标准版本（自定义项为空） */
  versionCode: string | null
  displayNo: string
  requirementText: string | null
  requirementTextEn: string | null
  checkInstruction: string | null
  /** 标准项的显示内容（英文原文、性质、标记——读现行条款，模板不冻结内容，D23） */
  textEn: string | null
  nature: string | null
  markers: string[]
}

/** 模板修订详情（工单 10 验收第 8 条）：修订行＋检查项清单＋适用范围 */
export interface TemplateRevisionDetail {
  id: number
  code: string
  revisionNo: number
  name: string
  kind: string
  status: string
  scope: TemplateScope
  itemCount: number
  createdByName: string | null
  createdAt: string
  publishedAt: string | null
  items: TemplateItemView[]
}

/** 取一个模板修订的详情（含检查项）；不存在抛「找不到」 */
export function getTemplateRevision(db: Dbx, templateId: number): TemplateRevisionDetail {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('模板修订标识必须是正整数')
  const row = db.select().from(checklistTemplate).where(eq(checklistTemplate.id, templateId)).limit(1).all()[0]
  if (!row) throw new TemplateNotFound(`模板修订 ${templateId} 不存在`)
  const items = parseContent(row.contentJson).items
  // 标准项的显示内容按需取现行条款（模板不冻结内容：条款被覆盖发布后显示会跟着变，D23）
  const standardIds = [...new Set(items.filter((i) => i.sourceType === 'standard' && i.standardItemId !== null).map((i) => i.standardItemId!))]
  const libRows = standardIds.length
    ? db.select().from(auditItem).where(inArray(auditItem.id, standardIds)).all()
    : []
  const libById = new Map(libRows.map((r) => [r.id, r]))
  const creator = db.select({ displayName: appUser.displayName }).from(appUser)
    .where(eq(appUser.id, row.createdBy)).limit(1).all()[0]
  return {
    id: row.id,
    code: row.code,
    revisionNo: row.revisionNo,
    name: row.name,
    kind: row.kind,
    status: row.status,
    scope: parseScope(row.applicableScopeJson),
    itemCount: items.length,
    createdByName: creator?.displayName ?? null,
    createdAt: row.createdAt,
    publishedAt: row.publishedAt,
    items: items.map((item) => {
      if (item.sourceType === 'internal') {
        return {
          itemKey: item.itemKey, sourceType: 'internal', standardItemId: null, code: null, versionCode: null,
          displayNo: customDisplayNo(item.itemKey),
          requirementText: item.requirementText, requirementTextEn: item.requirementTextEn,
          checkInstruction: item.checkInstruction, textEn: null, nature: null, markers: [],
        }
      }
      const lib = item.standardItemId !== null ? libById.get(item.standardItemId) : undefined
      return {
        itemKey: item.itemKey, sourceType: 'standard', standardItemId: item.standardItemId,
        code: lib?.code ?? null, versionCode: lib?.versionCode ?? null,
        displayNo: lib?.code ?? item.itemKey.slice(2),
        requirementText: null, requirementTextEn: null, checkInstruction: item.checkInstruction,
        textEn: lib?.textEn ?? null, nature: lib?.nature ?? null,
        markers: lib ? (JSON.parse(lib.markersJson) as string[]) : [],
      }
    }),
  }
}

// ---------- 导出与导入（工单 11） ----------

/** 导出文件里一个标准项的形状：条款编号＋标准版本，不带库内标识（EXPORT-04/06） */
export interface ExportedStandardItem {
  itemKey: string
  sourceType: 'standard'
  standardItem: { code: string; versionCode: string }
  checkInstruction: string | null
}

/** 导出文件里一个自定义项的形状 */
export interface ExportedInternalItem {
  itemKey: string
  sourceType: 'internal'
  requirementText: string
  requirementTextEn: string | null
  checkInstruction: string | null
}

export interface ExportedTemplateFile {
  format: typeof TEMPLATE_EXPORT_FORMAT
  version: typeof TEMPLATE_EXPORT_VERSION
  template: {
    name: string
    kind: string
    applicableScope: TemplateScope
    items: (ExportedStandardItem | ExportedInternalItem)[]
  }
  exportedAt: string
  exportedBy: string
}

/**
 * 把一个模板修订组装成导出文件（工单 11 验收第 1 条）：外层带格式标记 audit-checklist-template、
 * 结构版本号 1 与模板种类；标准项按「条款编号＋标准版本」写（不带库内标识），自定义项带两个正文与检查说明。
 */
export function buildTemplateExport(db: Dbx, templateId: number, exportedBy: string, now: string): ExportedTemplateFile {
  const row = loadTemplateOrThrow(db, templateId)
  const items = parseContent(row.contentJson).items
  const standardIds = [...new Set(items.filter((i) => i.sourceType === 'standard' && i.standardItemId !== null).map((i) => i.standardItemId!))]
  const libRows = standardIds.length
    ? db.select().from(auditItem).where(inArray(auditItem.id, standardIds)).all()
    : []
  const libById = new Map(libRows.map((r) => [r.id, r]))
  const exported = items.map((item): ExportedStandardItem | ExportedInternalItem => {
    if (item.sourceType === 'internal') {
      return {
        itemKey: item.itemKey,
        sourceType: 'internal',
        requirementText: item.requirementText ?? '',
        requirementTextEn: item.requirementTextEn,
        checkInstruction: item.checkInstruction,
      }
    }
    const lib = item.standardItemId !== null ? libById.get(item.standardItemId) : undefined
    if (!lib) reject(`${row.code} 第 ${row.revisionNo} 修订的检查项 ${item.itemKey} 引用的条款已不在条款库里，无法导出`)
    return {
      itemKey: item.itemKey,
      sourceType: 'standard',
      standardItem: { code: lib.code, versionCode: lib.versionCode },
      checkInstruction: item.checkInstruction,
    }
  })
  return {
    format: TEMPLATE_EXPORT_FORMAT,
    version: TEMPLATE_EXPORT_VERSION,
    template: {
      name: row.name,
      kind: row.kind,
      applicableScope: parseScope(row.applicableScopeJson),
      items: exported,
    },
    exportedAt: now,
    exportedBy,
  }
}

/** 导入结果：新模板的标识、编码与检查项数 */
export interface ImportedTemplate {
  templateId: number
  code: string
  revisionNo: number
  itemCount: number
}

/**
 * 导入模板文件（工单 11 验收第 2 条）：请求体就是导出文件的 JSON（JavaScript 对象表示法）。
 * 校验规则逐条过——格式标记、结构版本号、名称、种类（只认 custom_standard）、条款能否在本库解析
 * （按「条款编号＋标准版本」在已发布条款里解析）、是否同一标准版本、自定义项正文；任何一项不符整体拒绝（400），
 * 原因逐条列出（message 用「；」连接，errors 清单随响应体 data.errors 带出）。
 * 通过后生成新草稿模板（新编号、修订号 1），记一条 imported 业务事件。文件不入存档（D20）。
 */
export function importTemplate(db: Dbx, actor: ChecklistActor, raw: unknown, now: string): ImportedTemplate {
  const errors: string[] = []
  const fail = (message: string) => {
    errors.push(message)
  }
  const file = (raw ?? null) as Partial<ExportedTemplateFile> | null
  if (!file || typeof file !== 'object' || Array.isArray(file)) {
    throw new TemplateRejected('模板文件必须是 JSON（JavaScript 对象表示法）对象', ['模板文件必须是 JSON（JavaScript 对象表示法）对象'])
  }
  if (file.format !== TEMPLATE_EXPORT_FORMAT)
    fail(`格式标记不合法：${String(file.format)}（只认 ${TEMPLATE_EXPORT_FORMAT}，不把它当别的数据导入）`)
  if (file.version !== TEMPLATE_EXPORT_VERSION)
    fail(`结构版本号不合法：${String(file.version)}（只认 ${TEMPLATE_EXPORT_VERSION}）`)
  const template = file.template
  if (!template || typeof template !== 'object' || Array.isArray(template)) {
    fail('文件里没有 template（模板内容）对象')
  } else {
    if (typeof template.name !== 'string' || !template.name.trim())
      fail('模板名称必填（不能为空）')
    else if (template.name.trim().length > NAME_MAX)
      fail(`模板名称不能超过 ${NAME_MAX} 字（当前 ${template.name.trim().length} 字）`)
    if (template.kind !== TEMPLATE_KIND)
      fail(`模板种类不合法：${String(template.kind)}（只认 ${TEMPLATE_KIND}——本切片只做自制检查单模板）`)
  }
  const rawItems = template && !Array.isArray(template) ? template.items : undefined
  if (!Array.isArray(rawItems)) {
    fail('模板检查项清单必须是数组')
  } else if (!rawItems.length) {
    fail('模板检查项至少一项')
  }

  // 条款解析：按「条款编号＋标准版本」在本库（已发布入库的条款）里解析
  type Resolved = { index: number; id: number; versionCode: string; checkInstruction: unknown }
  const resolved: Resolved[] = []
  const internalDrafts: { index: number; itemKey: unknown; requirementText: unknown; requirementTextEn: unknown; checkInstruction: unknown }[] = []
  if (Array.isArray(rawItems)) {
    for (const [index, entry] of rawItems.entries()) {
      const item = entry as
        | { sourceType?: unknown; standardItem?: unknown; itemKey?: unknown; requirementText?: unknown; requirementTextEn?: unknown; checkInstruction?: unknown }
        | null
      if (!item || typeof item !== 'object') {
        fail(`第 ${index + 1} 项不是合法的检查项`)
        continue
      }
      if (item.sourceType === 'standard') {
        const standardItem = item.standardItem as { code?: unknown; versionCode?: unknown } | null | undefined
        if (!standardItem || typeof standardItem !== 'object'
          || typeof standardItem.code !== 'string' || !standardItem.code.trim()
          || typeof standardItem.versionCode !== 'string' || !standardItem.versionCode.trim()) {
          fail(`第 ${index + 1} 项是标准项，必须带「条款编号＋标准版本」（standardItem.code / standardItem.versionCode）`)
          continue
        }
        const [lib] = db.select().from(auditItem).where(and(
          eq(auditItem.code, standardItem.code.trim()),
          eq(auditItem.versionCode, standardItem.versionCode.trim()),
        )).limit(1).all()
        if (!lib) {
          fail(`第 ${index + 1} 项引用的条款 ${standardItem.code.trim()}（版本 ${standardItem.versionCode.trim()}）在本库条款库里解析不到`)
          continue
        }
        resolved.push({ index, id: lib.id, versionCode: lib.versionCode, checkInstruction: item.checkInstruction })
      } else if (item.sourceType === 'internal') {
        internalDrafts.push({
          index,
          itemKey: item.itemKey,
          requirementText: item.requirementText,
          requirementTextEn: item.requirementTextEn,
          checkInstruction: item.checkInstruction,
        })
        if (typeof item.requirementText !== 'string' || !item.requirementText.trim())
          fail(`第 ${index + 1} 项是自定义检查项，中文正文必填`)
      } else {
        fail(`第 ${index + 1} 项的来源类型不合法：${String(item.sourceType)}（只认 standard / internal）`)
      }
    }
    // 是否同一标准版本（与自制检查单同一口径，D16）
    const versions = [...new Set(resolved.map((r) => r.versionCode))]
    if (versions.length > 1) fail(`一个模板只引用同一个标准版本的条款（文件里混用了 ${versions.join('、')}）`)
  }

  if (errors.length) throw new TemplateRejected(errors.join('；'), errors)

  // 组装成检查项写入形状，走与自制检查单同一份校验（长度上限、键规则、同版本约束）
  // 键空间基准＝文件自己的自定义项键（合法形状的照搬，缺键的由校验分配新键）
  const basis: CustomKeyBasis = { used: new Set(), maxSeq: 0 }
  for (const draft of internalDrafts) {
    if (typeof draft.itemKey === 'string' && /^C:\d+$/.test(draft.itemKey)) {
      basis.used.add(draft.itemKey)
      const seq = Number(draft.itemKey.slice(2))
      if (seq > basis.maxSeq) basis.maxSeq = seq
    }
  }
  const asInput = new Map<number, Record<string, unknown>>()
  for (const r of resolved) asInput.set(r.index, { sourceType: 'standard', standardItemId: r.id, checkInstruction: r.checkInstruction ?? null })
  for (const draft of internalDrafts) {
    asInput.set(draft.index, {
      ...(typeof draft.itemKey === 'string' && draft.itemKey ? { itemKey: draft.itemKey } : {}),
      sourceType: 'internal',
      requirementText: draft.requirementText ?? null,
      requirementTextEn: draft.requirementTextEn ?? null,
      checkInstruction: draft.checkInstruction ?? null,
    })
  }
  const items = validateChecklistItemsWithBasis(db, basis, [...asInput.keys()].sort((a, z) => a - z).map((i) => asInput.get(i)!))

  const name = (template as { name: string }).name.trim()
  return db.transaction((tx) => {
    const d = asDb(tx)
    const code = nextTemplateCode(d)
    const [created] = d.insert(checklistTemplate).values({
      code,
      revisionNo: 1,
      name,
      kind: TEMPLATE_KIND,
      contentJson: JSON.stringify({ structureVersion: 1, items } satisfies TemplateContent),
      status: 'draft',
      applicableScopeJson: JSON.stringify(templateScopeOf(d, items)),
      createdBy: actor.id,
      createdAt: now,
    }).returning({ id: checklistTemplate.id }).all()
    recordTemplateEvent(d, {
      templateId: created!.id,
      action: 'imported',
      revisionNo: 1,
      actor,
      now,
      snapshot: { itemCount: items.length, exportedBy: (file as ExportedTemplateFile).exportedBy ?? null },
    })
    return { templateId: created!.id, code, revisionNo: 1, itemCount: items.length }
  })
}

// ---------- 模板修订的业务事件清单（页面「变更记录」用，与检查单的清单同一形状） ----------

/** 模板业务事件清单的一行（动作、修订号、操作人、时间、说明） */
export interface TemplateEventRow {
  id: number
  action: string
  revisionNo: number | null
  actorName: string
  occurredAt: string
  comment: string | null
}

/** 一个模板编码全部修订的业务事件清单（按发生顺序，最新修订的标识定位编码）；不存在抛「找不到」 */
export function listTemplateEvents(db: Dbx, templateId: number): TemplateEventRow[] {
  const row = db.select({ code: checklistTemplate.code }).from(checklistTemplate)
    .where(eq(checklistTemplate.id, templateId)).limit(1).all()[0]
  if (!row) throw new TemplateNotFound(`模板修订 ${templateId} 不存在`)
  const ids = db.select({ id: checklistTemplate.id }).from(checklistTemplate)
    .where(eq(checklistTemplate.code, row.code)).all().map((r) => r.id)
  const events = db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'checklist_template'), inArray(businessEvent.objectId, ids)))
    .orderBy(desc(businessEvent.id)).all()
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
    }
  })
}
