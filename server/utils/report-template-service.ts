// 报告模板服务（M4（里程碑 4，报告）工单 01，REPORT-01—03、义务⑤⑥⑨⑩、D2）：口径唯一全列处＝
// .scratch/report-m4/spec.md「报告地基（工单 01）」节，此处只摘服务侧行为：
// - 两类模板（report_type：conformance〔符合性报告〕/task〔任务〕）；一行是一个修订：
//   草稿 draft → 发布 published；同编码原发布修订自动转 historical（uq_report_template_published
//   部分唯一索引单活跃兜底）；停用 inactive（照检查单模板先例作用于整个编码——已发布与草稿一并转停用）；
// - 创建（空白，编号 RT（报告模板）-三位序号、全库递增）、复制（新编码草稿）、修订（对已发布模板编辑
//   生成新修订号草稿——REPORT-02「已发布模板修订应形成新版本」；同编码已有草稿时拒绝）——三种来源
//   并在一个创建函数里（照检查单模板服务先例）；
// - 编辑仅草稿：名称、章节配置、校核说明、适用标准版本（applicable_standard_version_id 可空＝不限——
//   REPORT-01「记录来源和适用版本」；给了但不存在给可读拒绝）；
// - 章节配置存 content_json：必选章节八项（封面、符合性声明、审计员名册、运行概况与机队、参考文件、
//   逐条评估、问题与整改状态、覆盖校验——CR-09），可调排序与显示；缺章节或未知章节都给可读拒绝；
// - validation_note 存内部校核说明（界面文案明确「内部校核，非 IATA（国际航协）格式认证」——REPORT-03
//   不冒充外部格式认证）；
// - JSON（JavaScript 对象表示法）导入导出（EXPORT-06 机器交换文件先例，照 M2（里程碑 2，计划与执行）
//   离线包/检查单模板）：格式标记 audit-report-template、结构版本 1；导出按「标准版本编码」写不带库内标识；
//   导入校验结构、拒绝未知字段（逐条原因清单），适用版本须能在本库解析；成功生成新编码草稿修订；
// - 模板的动作（创建、修订、发布、停用、导入）记业务事件（对象类型 report_template——白名单见
//   report-object-types.ts）；导出另记操作日志（动作沿用 template.export、对象类型 report_template——接口层落）；
// - 模板适用版本判定（取数判定归本服务，提示落在工单 03 的汇编向导）：templateApplicabilityHint 纯函数
//   ——空＝不限不提示，不一致给可读提示、不拦截；
// - source_file_id 留模板来源文件引用（本票不写；导入文件不入存档——照检查单模板 D20 先例）。
// 报错走共用映射口径：被拒绝 400（ReportTemplateRejected——导入校验带逐条原因清单）、找不到 404
// （ReportTemplateNotFound）；原因放消息。
import { and, asc, eq, inArray, like } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { appUser, businessEvent, reportTemplate, standardVersion } from '../db/schema'
import type { ReportActor } from './report-http'

/** 数据库句柄（普通连接）。事务句柄与之同构，事务回调里用 asDb 收窄后同样按 Dbx 使用（照检查单模板服务） */
type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message；导入校验带上逐条原因清单） */
export class ReportTemplateRejected extends Error {
  /** 导入校验的逐条原因清单（响应体 data.errors 带出；其他被拒场景为空） */
  readonly errors?: string[]
  constructor(message: string, errors?: string[]) {
    super(message)
    this.errors = errors
  }
}
/** 目标对象不存在（接口层转 404） */
export class ReportTemplateNotFound extends Error {}

function reject(message: string): never {
  throw new ReportTemplateRejected(message)
}

/** 模板种类：conformance（符合性报告，即 CR（符合性报告））/task（任务审计报告，即 AR（审计报告）） */
export type ReportTemplateType = 'conformance' | 'task'

/** 导出文件的格式标记与结构版本号（EXPORT-06：导入时不把它当别的数据） */
export const REPORT_TEMPLATE_EXPORT_FORMAT = 'audit-report-template'
export const REPORT_TEMPLATE_EXPORT_VERSION = 1

/** 名称上限：与检查单模板同一口径（必填且不超过 100 字） */
const NAME_MAX = 100
/** 校核说明上限（内部说明，不冒充外部认证） */
const NOTE_MAX = 500

// ---------- 章节配置（content_json：必选章节八项，可调排序与显示） ----------

/** 必选章节八项（CR-09；两类模板共用同一份章节键空间——任务模板不涉及的章节可关闭显示） */
export const REPORT_TEMPLATE_SECTIONS = [
  { key: 'cover', label: '封面' },
  { key: 'declaration', label: '符合性声明' },
  { key: 'roster', label: '审计员名册' },
  { key: 'overview', label: '运行概况与机队' },
  { key: 'references', label: '参考文件' },
  { key: 'assessments', label: '逐条评估' },
  { key: 'issues', label: '问题与整改状态' },
  { key: 'coverage', label: '覆盖校验' },
] as const

/** 章节键（八个之一） */
export type ReportSectionKey = (typeof REPORT_TEMPLATE_SECTIONS)[number]['key']

/** 一个章节的配置：排序（1 起的展示序号）与显示开关 */
export interface ReportSectionConfig {
  sortOrder: number
  visible: boolean
}

/** content_json 的形状：结构版本号＋八项章节配置 */
export interface ReportTemplateContent {
  structureVersion: 1
  sections: Record<ReportSectionKey, ReportSectionConfig>
}

/** 章节键 → 中文名（报错文案与页面共用同一份） */
const SECTION_LABELS: Record<string, string> = Object.fromEntries(
  REPORT_TEMPLATE_SECTIONS.map((s) => [s.key, s.label]),
)

/** 默认章节配置：按规格列出的顺序（1—8）、全部显示 */
export function defaultSectionConfigs(): Record<ReportSectionKey, ReportSectionConfig> {
  const sections = {} as Record<ReportSectionKey, ReportSectionConfig>
  for (const [index, section] of REPORT_TEMPLATE_SECTIONS.entries()) {
    sections[section.key] = { sortOrder: index + 1, visible: true }
  }
  return sections
}

/** 解析 content_json；坏形状（老库或手工改库）回默认配置——章节键不全时按默认补齐显示，写入时仍走校验 */
function parseContent(json: string): Record<ReportSectionKey, ReportSectionConfig> {
  const fallback = defaultSectionConfigs()
  try {
    const parsed = JSON.parse(json) as Partial<ReportTemplateContent>
    if (!parsed || typeof parsed !== 'object' || !parsed.sections || typeof parsed.sections !== 'object') return fallback
    for (const section of REPORT_TEMPLATE_SECTIONS) {
      const entry = (parsed.sections as Record<string, unknown>)[section.key]
      if (entry && typeof entry === 'object' && Number.isInteger((entry as ReportSectionConfig).sortOrder)) {
        fallback[section.key] = {
          sortOrder: (entry as ReportSectionConfig).sortOrder,
          visible: (entry as ReportSectionConfig).visible !== false,
        }
      }
    }
    return fallback
  } catch {
    return fallback
  }
}

/** 校验章节配置入参：必须是对象、键恰为八项（缺章节与未知章节都给可读拒绝）、每项带正整数排序与布尔显示 */
function validatedSections(raw: unknown): Record<ReportSectionKey, ReportSectionConfig> {
  if (raw === undefined || raw === null) return defaultSectionConfigs()
  if (typeof raw !== 'object' || Array.isArray(raw)) reject('章节配置必须是对象（八项必选章节各带排序与显示）')
  const input = raw as Record<string, unknown>
  const known = new Set<string>(REPORT_TEMPLATE_SECTIONS.map((s) => s.key))
  const unknownKeys = Object.keys(input).filter((key) => !known.has(key))
  if (unknownKeys.length) reject(`章节配置里有未知章节：${unknownKeys.join('、')}（必选章节只有八项：${REPORT_TEMPLATE_SECTIONS.map((s) => s.label).join('、')}）`)
  const missing = REPORT_TEMPLATE_SECTIONS.filter((s) => !(s.key in input))
  if (missing.length) reject(`章节配置缺少必选章节：${missing.map((s) => s.label).join('、')}（八项都不可删，只能调排序与显示）`)
  const sections = {} as Record<ReportSectionKey, ReportSectionConfig>
  for (const section of REPORT_TEMPLATE_SECTIONS) {
    const entry = input[section.key]
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) reject(`章节「${section.label}」的配置必须是对象（带 sortOrder（排序）与 visible（显示））`)
    const config = entry as Record<string, unknown>
    const extra = Object.keys(config).filter((key) => key !== 'sortOrder' && key !== 'visible')
    if (extra.length) reject(`章节「${section.label}」的配置里有未知字段：${extra.join('、')}（只认 sortOrder（排序）与 visible（显示））`)
    const sortOrder = Number(config.sortOrder)
    if (!Number.isInteger(sortOrder) || sortOrder <= 0) reject(`章节「${section.label}」的排序必须是正整数，收到「${String(config.sortOrder)}」`)
    if (typeof config.visible !== 'boolean') reject(`章节「${section.label}」的显示开关必须是布尔值（true/false）`)
    sections[section.key] = { sortOrder, visible: config.visible }
  }
  return sections
}

// ---------- 共用校验与工具 ----------

/** 校验模板名称：必填（去首尾空白后非空）且不超过 100 字 */
function validatedName(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) reject('模板名称必填')
  const name = raw.trim()
  if (name.length > NAME_MAX) reject(`模板名称不能超过 ${NAME_MAX} 字（当前 ${name.length} 字）`)
  return name
}

/** 校验校核说明：可空（null/undefined 清空）；给了必须是文本且不超过 500 字 */
function validatedNote(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') reject('校核说明必须是文本（内部校核，非 IATA（国际航协）格式认证）')
  const note = raw.trim()
  if (note.length > NOTE_MAX) reject(`校核说明不能超过 ${NOTE_MAX} 字（当前 ${note.length} 字）`)
  return note || null
}

/** 校验适用标准版本标识：可空（空＝不限——REPORT-01）；给了必须是正整数且指向库里的版本 */
function validatedApplicableVersion(db: Dbx, raw: unknown): number | null {
  if (raw === undefined || raw === null) return null
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) reject(`适用标准版本标识必须是正整数或空（空＝不限），收到「${String(raw)}」`)
  const [version] = db.select().from(standardVersion).where(eq(standardVersion.id, id)).limit(1).all()
  if (!version) reject(`适用标准版本 ${id} 不存在（空＝不限版本；版本清单以标准管理为准）`)
  return id
}

/** 记一条模板业务事件（对象类型 report_template——义务⑨；contentRevision 记修订号） */
function recordReportTemplateEvent(db: Dbx, event: {
  objectId: number
  action: string
  revisionNo: number
  actor: ReportActor
  now: string
  snapshot?: unknown
  comment?: string | null
}): void {
  db.insert(businessEvent).values({
    objectType: 'report_template',
    objectId: event.objectId,
    action: event.action,
    contentRevision: event.revisionNo,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: 'completed',
    comment: event.comment ?? null,
    assignedTo: null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

/** 加载一个模板修订行；不存在抛「找不到」 */
function loadTemplateOrThrow(db: Dbx, templateId: number): typeof reportTemplate.$inferSelect {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('报告模板修订标识必须是正整数')
  const [row] = db.select().from(reportTemplate).where(eq(reportTemplate.id, templateId)).limit(1).all()
  if (!row) throw new ReportTemplateNotFound(`报告模板修订 ${templateId} 不存在`)
  return row
}

/** 一个编码下的全部修订（修订号升序） */
const revisionsOfCode = (db: Dbx, code: string) =>
  db.select().from(reportTemplate).where(eq(reportTemplate.code, code))
    .orderBy(asc(reportTemplate.revisionNo)).all()

/** 下一个模板编号 RT（报告模板）-<三位序号>：全库递增（不带年份），按已有最大序号加一 */
export function nextReportTemplateCode(db: Dbx): string {
  const rows = db.select({ code: reportTemplate.code }).from(reportTemplate)
    .where(like(reportTemplate.code, 'RT-%')).all()
  let maxSeq = 0
  for (const row of rows) {
    const seq = Number(row.code.slice(3))
    if (Number.isInteger(seq) && seq > maxSeq) maxSeq = seq
  }
  return `RT-${String(maxSeq + 1).padStart(3, '0')}`
}

// ---------- 创建（三种来源：空白 / 复制另一张模板 / 基于来源模板修订——照检查单模板先例） ----------

/** 新建来源：复制另一张模板或基于它新建下一修订（可指定修订，不给取已发布修订、没有取最新修订） */
export interface CreateReportTemplateSource {
  type: 'report_template'
  id: number
  revisionNo?: number | null
}

export interface CreateReportTemplateInput {
  reportType?: unknown
  name?: unknown
  source?: Partial<CreateReportTemplateSource> | null
  /** 为真时在来源模板的编码下建下一修订号（「修订」＝对已发布模板编辑生成新修订号草稿）；否则新编码（复制） */
  asNewRevision?: unknown
  sections?: unknown
  validationNote?: unknown
  applicableStandardVersionId?: unknown
}

/** 新建结果：模板修订标识、编码与修订号 */
export interface CreatedReportTemplate {
  templateId: number
  code: string
  revisionNo: number
}

/**
 * 新建报告模板（工单 01 验收「报告模板管理」条）：三种来源都生成草稿修订——
 * 空白（新编码 RT（报告模板）-三位序号）/ 复制另一张模板（新编码、修订号 1）/ 基于来源模板修订
 * （asNewRevision：同一编码、修订号加一——「修订」入口；该编码已有草稿修订时拒绝）。
 * reportType 在空白来源时必填（conformance/task）；带来源时沿用来源修订的种类（种类随编码终身不变）。
 * 单事务：修订行、事件一起写成，中途出错全部回滚。
 */
export function createReportTemplate(db: Dbx, actor: ReportActor, input: CreateReportTemplateInput, now: string): CreatedReportTemplate {
  const name = validatedName(input.name)
  return db.transaction((tx) => {
    const d = asDb(tx)
    let reportType: ReportTemplateType | null = null
    let sections = validatedSections(input.sections)
    let validationNote = validatedNote(input.validationNote)
    let applicableStandardVersionId = validatedApplicableVersion(d, input.applicableStandardVersionId)
    let sourceSnapshot: Record<string, unknown> = { kind: 'blank' }
    let code = ''
    let revisionNo = 1

    if (input.source) {
      const source = input.source
      if (source.type !== 'report_template')
        reject(`来源类型只认 report_template（报告模板），收到「${String(source.type)}」`)
      const sourceId = source.id
      if (!Number.isInteger(sourceId) || (sourceId as number) <= 0) reject('来源模板修订标识必须是正整数')
      const row = loadTemplateOrThrow(d, sourceId as number)
      if (source.revisionNo != null && (!Number.isInteger(source.revisionNo) || (source.revisionNo as number) <= 0))
        reject('来源修订号必须是正整数')
      const revisions = revisionsOfCode(d, row.code)
      const wanted = source.revisionNo != null ? revisions.find((r) => r.revisionNo === source.revisionNo) : undefined
      if (source.revisionNo != null && !wanted)
        throw new ReportTemplateNotFound(`模板 ${row.code} 没有第 ${String(source.revisionNo)} 修订`)
      // 种类与章节配置随来源照搬；显式给了 sections/applicableStandardVersionId 时以给出的为准（修订时顺手调整）
      reportType = row.reportType as ReportTemplateType
      const base = wanted ?? revisions.find((r) => r.status === 'published') ?? revisions.at(-1)!
      if (input.sections === undefined) sections = parseContent(base.contentJson)
      if (input.validationNote === undefined) validationNote = base.validationNote
      if (input.applicableStandardVersionId === undefined) applicableStandardVersionId = base.applicableStandardVersionId
      if (input.asNewRevision) {
        // 修订：同一编码、修订号加一（不给修订号以已发布修订为底）；该编码已有草稿修订时拒绝；
        // 已停用的编码不能再挂新修订（停用后不能再编辑、发布——绕道修订复活属越权，R04（第 4 轮）存疑①补闸）
        code = row.code
        if (revisions.some((r) => r.status === 'inactive'))
          reject(`模板 ${code} 已停用，不能在其下创建新修订；如需沿用内容请复制为新编码`)
        const draft = revisions.find((r) => r.status === 'draft')
        if (draft) reject(`模板 ${code} 已有草稿修订（第 ${draft.revisionNo} 修订），同一时刻只允许一个草稿修订`)
        revisionNo = Math.max(...revisions.map((r) => r.revisionNo)) + 1
        sourceSnapshot = { kind: 'template_revision', basedOnTemplateId: base.id, code: base.code, revisionNo: base.revisionNo }
      } else {
        // 复制：新编码、修订号 1（已停用编码允许作为复制来源——沿用内容建新编码不算复活原编码）
        sourceSnapshot = { kind: 'template_copy', basedOnTemplateId: base.id, code: base.code, revisionNo: base.revisionNo }
      }
    } else {
      // 空白新建：种类必填（带来源时种类随来源，不给种类不报错）
      if (input.reportType !== 'conformance' && input.reportType !== 'task')
        reject('模板种类必须是 conformance（符合性报告）或 task（任务报告）')
      reportType = input.reportType
    }
    if (reportType === null) reject('模板种类必须是 conformance（符合性报告）或 task（任务报告）')
    if (!code) code = nextReportTemplateCode(d)

    const [created] = d.insert(reportTemplate).values({
      code,
      revisionNo,
      reportType,
      name,
      contentJson: JSON.stringify({ structureVersion: 1, sections } satisfies ReportTemplateContent),
      applicableStandardVersionId,
      sourceFileId: null,
      validationNote,
      status: 'draft',
      createdBy: actor.id,
      createdAt: now,
    }).returning({ id: reportTemplate.id }).all()
    const templateId = created!.id

    recordReportTemplateEvent(d, {
      objectId: templateId,
      action: 'created',
      revisionNo,
      actor,
      now,
      snapshot: { source: sourceSnapshot, reportType, name, applicableStandardVersionId, sections },
    })
    return { templateId, code, revisionNo }
  })
}

// ---------- 保存草稿（编辑仅草稿） ----------

export interface SaveReportTemplateDraftInput {
  name?: unknown
  sections?: unknown
  validationNote?: unknown
  applicableStandardVersionId?: unknown
}

/**
 * 保存草稿修订（工单 01 验收「报告模板管理」条）：只有草稿修订可保存——名称、章节配置（八项校验）、
 * 校核说明与适用标准版本选择性修改（省略的键不动；applicableStandardVersionId 显式 null＝清为不限）。
 * 已发布、历史、停用的修订保存得「被拒绝」（接口转 400）——已发布模板的修改走「修订」＝新建草稿修订。
 */
export function saveReportTemplateDraft(db: Dbx, actor: ReportActor, templateId: number, input: SaveReportTemplateDraftInput, now: string)
  : { templateId: number; code: string; revisionNo: number } {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('报告模板修订标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadTemplateOrThrow(d, templateId)
    if (row.status !== 'draft') {
      const label = row.status === 'published' ? '已发布' : row.status === 'historical' ? '历史' : '已停用'
      reject(`${row.code} 第 ${row.revisionNo} 修订是${label}修订，不可编辑（已发布模板的修改走「修订」＝生成新修订号草稿）`)
    }
    const name = input.name === undefined ? row.name : validatedName(input.name)
    const sections = input.sections === undefined ? parseContent(row.contentJson) : validatedSections(input.sections)
    const validationNote = input.validationNote === undefined ? row.validationNote : validatedNote(input.validationNote)
    const applicableStandardVersionId = input.applicableStandardVersionId === undefined
      ? row.applicableStandardVersionId
      : validatedApplicableVersion(d, input.applicableStandardVersionId)
    d.update(reportTemplate).set({
      name,
      contentJson: JSON.stringify({ structureVersion: 1, sections } satisfies ReportTemplateContent),
      validationNote,
      applicableStandardVersionId,
    }).where(eq(reportTemplate.id, templateId)).run()

    recordReportTemplateEvent(d, {
      objectId: templateId,
      action: 'saved',
      revisionNo: row.revisionNo,
      actor,
      now,
      snapshot: { name, sections, validationNote, applicableStandardVersionId },
    })
    return { templateId, code: row.code, revisionNo: row.revisionNo }
  })
}

// ---------- 发布（同编码旧发布版自动转 historical——uq_report_template_published 单活跃兜底） ----------

/**
 * 发布草稿修订：草稿转 published 并记发布时间；同编码原发布修订先转 historical（同编码始终最多一个
 * 已发布修订——uq_report_template_published 部分唯一索引兜底并发，后到者收到可读错误）。
 * 已发布、历史、停用的修订发布得「被拒绝」。按旧状态条件更新，重复发布被挡。
 */
export function publishReportTemplate(db: Dbx, actor: ReportActor, templateId: number, now: string)
  : { templateId: number; code: string; revisionNo: number; status: 'published' } {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('报告模板修订标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadTemplateOrThrow(d, templateId)
    if (row.status !== 'draft') {
      const label = row.status === 'published' ? '已发布' : row.status === 'historical' ? '历史' : '已停用'
      reject(`${row.code} 第 ${row.revisionNo} 修订是${label}修订，只有草稿修订可以发布`)
    }
    // 先把同编码原发布修订转历史，再提升本修订（部分唯一索引兜底并发：两笔同时提升时后到者撞索引）
    const [previous] = d.select({ id: reportTemplate.id, revisionNo: reportTemplate.revisionNo })
      .from(reportTemplate)
      .where(and(eq(reportTemplate.code, row.code), eq(reportTemplate.status, 'published')))
      .limit(1).all()
    if (previous) {
      const demoted = d.update(reportTemplate).set({ status: 'historical' })
        .where(and(eq(reportTemplate.id, previous.id), eq(reportTemplate.status, 'published'))).run()
      if (demoted.changes === 0) reject('模板状态已变化，请刷新后重试')
    }
    const promoted = d.update(reportTemplate).set({ status: 'published', publishedAt: now })
      .where(and(eq(reportTemplate.id, templateId), eq(reportTemplate.status, 'draft'))).run()
    if (promoted.changes === 0) reject('模板状态已变化，请刷新后重试')

    recordReportTemplateEvent(d, {
      objectId: templateId,
      action: 'published',
      revisionNo: row.revisionNo,
      actor,
      now,
      snapshot: { replacedRevisionNo: previous?.revisionNo ?? null },
    })
    return { templateId, code: row.code, revisionNo: row.revisionNo, status: 'published' as const }
  })
}

// ---------- 停用（published→inactive；照检查单模板先例作用于整个编码） ----------

/**
 * 停用模板：原因必填；作用于整个编码——该编码下已发布与草稿修订一并转 inactive（历史修订保持历史；
 * 照检查单模板停用先例，可见效果即「published→inactive」）。停用后不能再编辑、发布；汇编选模板时
 * 不再出现（工单 03 只列已发布修订）。
 */
export function disableReportTemplate(db: Dbx, actor: ReportActor, templateId: number, reason: unknown, now: string)
  : { code: string; disabled: true } {
  if (typeof reason !== 'string' || !reason.trim()) reject('停用原因必填：请说明停用原因')
  const trimmed = reason.trim()
  if (!Number.isInteger(templateId) || templateId <= 0) reject('报告模板修订标识必须是正整数')
  return db.transaction((tx) => {
    const d = asDb(tx)
    const row = loadTemplateOrThrow(d, templateId)
    const revisions = revisionsOfCode(d, row.code)
    const affected = revisions.filter((r) => r.status === 'published' || r.status === 'draft')
    if (!affected.length)
      reject(`模板 ${row.code} 没有已发布或草稿修订（当前全部是历史或已停用），无需停用`)
    for (const revision of affected) {
      const result = d.update(reportTemplate).set({ status: 'inactive' })
        .where(and(
          eq(reportTemplate.id, revision.id),
          inArray(reportTemplate.status, ['published', 'draft']),
        )).run()
      if (result.changes === 0) reject('模板状态已变化，请刷新后重试')
    }
    for (const revision of affected) {
      recordReportTemplateEvent(d, {
        objectId: revision.id,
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

// ---------- 读模型：列表与修订详情 ----------

/** 模板列表的一行（按编码汇总）：最新修订号与状态、已发布修订号与标识、种类、适用版本、创建人 */
export interface ReportTemplateListRow {
  /** 最新修订的行标识（行内动作的默认落点） */
  id: number
  code: string
  name: string
  reportType: ReportTemplateType
  latestRevisionNo: number
  latestRevisionStatus: string
  /** 已发布修订的行标识（汇编选模板用；没有已发布修订为空） */
  publishedRevisionId: number | null
  publishedRevisionNo: number | null
  /** 适用标准版本编码（空＝不限） */
  applicableStandardVersionCode: string | null
  createdByName: string | null
  createdAt: string
  publishedAt: string | null
}

/** 模板列表：按编码汇总（一个编码一行，最新修订为该行的代表），关键词筛编号或名称；演示规模内存分页 */
export function listReportTemplates(db: Dbx, q: string | undefined, rawPage: unknown = 1, rawSize: unknown = 20)
  : { total: number; items: ReportTemplateListRow[] } {
  const rows = db.select().from(reportTemplate).orderBy(asc(reportTemplate.code), asc(reportTemplate.revisionNo)).all()
  const needle = q?.trim().toLowerCase() ?? ''
  const creatorIds = [...new Set(rows.map((r) => r.createdBy))]
  const creatorNames = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
      .where(inArray(appUser.id, creatorIds)).all().map((u) => [u.id, u.displayName]),
  )
  const versionIds = [...new Set(rows.map((r) => r.applicableStandardVersionId).filter((id): id is number => id !== null))]
  const versionCodes = new Map(
    versionIds.length
      ? db.select({ id: standardVersion.id, code: standardVersion.code }).from(standardVersion)
          .where(inArray(standardVersion.id, versionIds)).all().map((v) => [v.id, v.code])
      : [],
  )

  const byCode = new Map<string, typeof rows>()
  for (const row of rows) {
    const list = byCode.get(row.code) ?? []
    list.push(row)
    byCode.set(row.code, list)
  }
  const items: ReportTemplateListRow[] = []
  for (const [code, revisions] of byCode) {
    const latest = revisions.at(-1)!
    if (needle && !`${code} ${latest.name}`.toLowerCase().includes(needle)) continue
    const published = revisions.find((r) => r.status === 'published') ?? null
    items.push({
      id: latest.id,
      code,
      name: latest.name,
      reportType: latest.reportType as ReportTemplateType,
      latestRevisionNo: latest.revisionNo,
      latestRevisionStatus: latest.status,
      publishedRevisionId: published?.id ?? null,
      publishedRevisionNo: published?.revisionNo ?? null,
      applicableStandardVersionCode: latest.applicableStandardVersionId !== null ? versionCodes.get(latest.applicableStandardVersionId) ?? null : null,
      createdByName: creatorNames.get(latest.createdBy) ?? null,
      createdAt: latest.createdAt,
      publishedAt: published?.publishedAt ?? null,
    })
  }
  items.sort((a, z) => a.code.localeCompare(z.code, undefined, { numeric: true }))
  const page = Math.max(1, Math.floor(Number(rawPage)) || 1)
  const size = Math.min(100, Math.max(1, Math.floor(Number(rawSize)) || 20))
  return { total: items.length, items: items.slice((page - 1) * size, page * size) }
}

/** 模板修订详情：修订行＋章节配置（按显示序排好）＋校核说明＋适用版本 */
export interface ReportTemplateRevisionDetail {
  id: number
  code: string
  revisionNo: number
  reportType: ReportTemplateType
  name: string
  status: string
  applicableStandardVersionId: number | null
  applicableStandardVersionCode: string | null
  validationNote: string | null
  createdByName: string | null
  createdAt: string
  publishedAt: string | null
  /** 章节配置按排序号升序（页面的章节清单直接用它） */
  sections: { key: ReportSectionKey; label: string; sortOrder: number; visible: boolean }[]
}

/** 取一个模板修订的详情；不存在抛「找不到」 */
export function getReportTemplateRevision(db: Dbx, templateId: number): ReportTemplateRevisionDetail {
  if (!Number.isInteger(templateId) || templateId <= 0) reject('报告模板修订标识必须是正整数')
  const [row] = db.select().from(reportTemplate).where(eq(reportTemplate.id, templateId)).limit(1).all()
  if (!row) throw new ReportTemplateNotFound(`报告模板修订 ${templateId} 不存在`)
  const creator = db.select({ displayName: appUser.displayName }).from(appUser)
    .where(eq(appUser.id, row.createdBy)).limit(1).all()[0]
  const version = row.applicableStandardVersionId !== null
    ? db.select({ code: standardVersion.code }).from(standardVersion)
        .where(eq(standardVersion.id, row.applicableStandardVersionId)).limit(1).all()[0]
    : undefined
  const sections = parseContent(row.contentJson)
  return {
    id: row.id,
    code: row.code,
    revisionNo: row.revisionNo,
    reportType: row.reportType as ReportTemplateType,
    name: row.name,
    status: row.status,
    applicableStandardVersionId: row.applicableStandardVersionId,
    applicableStandardVersionCode: version?.code ?? null,
    validationNote: row.validationNote,
    createdByName: creator?.displayName ?? null,
    createdAt: row.createdAt,
    publishedAt: row.publishedAt,
    sections: REPORT_TEMPLATE_SECTIONS.map((section) => ({
      key: section.key,
      label: section.label,
      sortOrder: sections[section.key].sortOrder,
      visible: sections[section.key].visible,
    })).sort((a, z) => a.sortOrder - z.sortOrder),
  }
}

// ---------- 适用版本判定（取数判定归本服务；提示落在工单 03 的汇编向导，不拦截） ----------

/**
 * 模板适用版本与注册期目标版本的一致性提示（工单 01 验收「模板适用版本」条）：
 * 空（不限）或一致时返回 null（无提示）；不一致时返回可读提示——只提示、不拦截
 * （REPORT-01「记录来源和适用版本」；汇编向导〔工单 03〕把它显示在选模板之后）。
 */
export function templateApplicabilityHint(applicableVersionCode: string | null, targetVersionCode: string): string | null {
  if (applicableVersionCode === null) return null
  if (applicableVersionCode === targetVersionCode) return null
  return `模板适用标准版本（${applicableVersionCode}）与注册期目标版本（${targetVersionCode}）不一致——不拦截汇编，请确认是否需要先修订模板`
}

// ---------- 导出与导入（EXPORT-06：格式标记＋结构版本，拒绝未知字段） ----------

/** 导出文件的形状（格式标记 audit-report-template、结构版本 1；适用版本按编码写，不带库内标识） */
export interface ExportedReportTemplateFile {
  format: typeof REPORT_TEMPLATE_EXPORT_FORMAT
  version: typeof REPORT_TEMPLATE_EXPORT_VERSION
  template: {
    name: string
    reportType: ReportTemplateType
    applicableStandardVersionCode: string | null
    sections: Record<ReportSectionKey, ReportSectionConfig>
    validationNote: string | null
  }
  exportedAt: string
  exportedBy: string
}

/** 导出文件顶层与 template 层的已知键（导入校验「拒绝未知字段」的口径） */
const EXPORT_FILE_KEYS = ['format', 'version', 'template', 'exportedAt', 'exportedBy'] as const
const EXPORT_TEMPLATE_KEYS = ['name', 'reportType', 'applicableStandardVersionCode', 'sections', 'validationNote'] as const

/** 把一个模板修订组装成导出文件：适用标准版本按「版本编码」写（不带库内标识）；
 *  导出记业务事件（规格「报告地基」节：模板动作含导出——R04（第 4 轮）缺失①补落，对象类型 report_template） */
export function exportReportTemplate(db: Dbx, templateId: number, actor: ReportActor, now: string): ExportedReportTemplateFile {
  const row = loadTemplateOrThrow(db, templateId)
  let applicableStandardVersionCode: string | null = null
  if (row.applicableStandardVersionId !== null) {
    const [version] = db.select({ code: standardVersion.code }).from(standardVersion)
      .where(eq(standardVersion.id, row.applicableStandardVersionId)).limit(1).all()
    if (!version) reject(`${row.code} 第 ${row.revisionNo} 修订的适用标准版本 ${row.applicableStandardVersionId} 已不在版本表里，无法导出`)
    applicableStandardVersionCode = version.code
  }
  // 导出属模板动作（规格「报告地基」节）——记业务事件（对象类型 report_template、修订号绑内容版本）；
  // 操作日志 template.export 由导出接口在发送前另记（两份记录的分工沿既有口径）
  recordReportTemplateEvent(db, {
    objectId: row.id,
    action: 'exported',
    revisionNo: row.revisionNo,
    actor,
    now,
  })
  return {
    format: REPORT_TEMPLATE_EXPORT_FORMAT,
    version: REPORT_TEMPLATE_EXPORT_VERSION,
    template: {
      name: row.name,
      reportType: row.reportType as ReportTemplateType,
      applicableStandardVersionCode,
      sections: parseContent(row.contentJson),
      validationNote: row.validationNote,
    },
    exportedAt: now,
    exportedBy: actor.displayName ?? actor.account,
  }
}

/** 导入结果：新模板的标识、编码与修订号 */
export interface ImportedReportTemplate {
  templateId: number
  code: string
  revisionNo: number
}

/**
 * 导入模板文件：请求体就是导出文件的 JSON（JavaScript 对象表示法）。
 * 校验规则逐条过——格式标记、结构版本号、未知字段（顶层、template 层、章节项逐层拒绝——EXPORT-06）、
 * 名称、种类（只认 conformance/task）、章节八项齐全、适用版本编码能否在本库解析、校核说明长度；
 * 任何一项不符整体拒绝（400），原因逐条列出（message 用「；」连接，errors 清单随响应体 data.errors 带出）。
 * 通过后生成新草稿模板（新编号、修订号 1），记一条 imported 业务事件。文件不入存档（照检查单模板 D20 先例）。
 */
export function importReportTemplate(db: Dbx, actor: ReportActor, raw: unknown, now: string): ImportedReportTemplate {
  const errors: string[] = []
  const fail = (message: string) => {
    errors.push(message)
  }
  const file = (raw ?? null) as Record<string, unknown> | null
  if (!file || typeof file !== 'object' || Array.isArray(file)) {
    throw new ReportTemplateRejected('模板文件必须是 JSON（JavaScript 对象表示法）对象', ['模板文件必须是 JSON（JavaScript 对象表示法）对象'])
  }
  if (file.format !== REPORT_TEMPLATE_EXPORT_FORMAT)
    fail(`格式标记不合法：${String(file.format)}（只认 ${REPORT_TEMPLATE_EXPORT_FORMAT}，不把它当别的数据导入）`)
  if (file.version !== REPORT_TEMPLATE_EXPORT_VERSION)
    fail(`结构版本号不合法：${String(file.version)}（只认 ${REPORT_TEMPLATE_EXPORT_VERSION}）`)
  const unknownTop = Object.keys(file).filter((key) => !(EXPORT_FILE_KEYS as readonly string[]).includes(key))
  if (unknownTop.length) fail(`文件里有未知字段：${unknownTop.join('、')}（只认 ${EXPORT_FILE_KEYS.join('、')}）`)

  const template = file.template as Record<string, unknown> | null | undefined
  if (!template || typeof template !== 'object' || Array.isArray(template)) {
    fail('文件里没有 template（模板内容）对象')
  } else {
    const unknownTemplate = Object.keys(template).filter((key) => !(EXPORT_TEMPLATE_KEYS as readonly string[]).includes(key))
    if (unknownTemplate.length) fail(`template（模板内容）里有未知字段：${unknownTemplate.join('、')}（只认 ${EXPORT_TEMPLATE_KEYS.join('、')}）`)
    if (typeof template.name !== 'string' || !template.name.trim())
      fail('模板名称必填（不能为空）')
    else if (template.name.trim().length > NAME_MAX)
      fail(`模板名称不能超过 ${NAME_MAX} 字（当前 ${template.name.trim().length} 字）`)
    if (template.reportType !== 'conformance' && template.reportType !== 'task')
      fail(`模板种类不合法：${String(template.reportType)}（只认 conformance（符合性报告）/ task（任务报告））`)
    if (template.validationNote !== null && template.validationNote !== undefined && typeof template.validationNote !== 'string')
      fail('校核说明必须是文本或空')
    else if (typeof template.validationNote === 'string' && template.validationNote.trim().length > NOTE_MAX)
      fail(`校核说明不能超过 ${NOTE_MAX} 字（当前 ${template.validationNote.trim().length} 字）`)
    if (template.applicableStandardVersionCode !== null && template.applicableStandardVersionCode !== undefined
      && typeof template.applicableStandardVersionCode !== 'string')
      fail('适用标准版本编码必须是文本或空（空＝不限）')
  }

  // 章节配置：结构校验复用同一份（validatedSections 抛的是单条消息——导入里转成清单里的一条）
  let sections: Record<ReportSectionKey, ReportSectionConfig> | null = null
  if (template && !Array.isArray(template)) {
    try {
      sections = validatedSections(template.sections)
    } catch (error) {
      if (error instanceof ReportTemplateRejected) fail(error.message)
      else throw error
    }
  }

  // 适用版本按编码在本库解析（不带库内标识——EXPORT-06）
  let applicableStandardVersionId: number | null = null
  if (template && !Array.isArray(template) && template.applicableStandardVersionCode != null && template.applicableStandardVersionCode !== undefined) {
    const code = String(template.applicableStandardVersionCode).trim()
    if (!code) {
      fail('适用标准版本编码不能是空白文本（空＝不限请用 null）')
    } else {
      const [version] = db.select().from(standardVersion).where(eq(standardVersion.code, code)).limit(1).all()
      if (!version) fail(`适用标准版本 ${code} 在本库解析不到（版本清单以标准管理为准）`)
      else applicableStandardVersionId = version.id
    }
  }

  if (errors.length) throw new ReportTemplateRejected(errors.join('；'), errors)

  const resolved = template as { name: string; reportType: ReportTemplateType; validationNote?: string | null }
  const name = resolved.name.trim()
  const validationNote = typeof resolved.validationNote === 'string' && resolved.validationNote.trim() ? resolved.validationNote.trim() : null
  return db.transaction((tx) => {
    const d = asDb(tx)
    const code = nextReportTemplateCode(d)
    const [created] = d.insert(reportTemplate).values({
      code,
      revisionNo: 1,
      reportType: resolved.reportType,
      name,
      contentJson: JSON.stringify({ structureVersion: 1, sections: sections! } satisfies ReportTemplateContent),
      applicableStandardVersionId,
      sourceFileId: null,
      validationNote,
      status: 'draft',
      createdBy: actor.id,
      createdAt: now,
    }).returning({ id: reportTemplate.id }).all()
    recordReportTemplateEvent(d, {
      objectId: created!.id,
      action: 'imported',
      revisionNo: 1,
      actor,
      now,
      snapshot: { reportType: resolved.reportType, name, applicableStandardVersionId, exportedBy: (file as { exportedBy?: unknown }).exportedBy ?? null },
    })
    return { templateId: created!.id, code, revisionNo: 1 }
  })
}
