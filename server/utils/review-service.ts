// 人工校核服务（T3）：逐条对照原文修正、处置残余、确认。
// 原则：解析原值（parsedJson）入库后永不改动，作为留痕；人工修正写在 revisedJson。
// 有未处置残余或必填缺失的条款不能被确认——批量确认也不会绕过这一点。
import { and, asc, eq } from 'drizzle-orm'
import { useDb } from '../db'
import { importItemResult } from '../db/schema'
import { batchExists, currentProvision, DEMO_ACTOR, type Confidence } from './import-service'
import { MARKER_CODES, REQUIRED_FIELDS, type Maturity, type MaturityTier, type Provision } from './ism-parser'

export type ReviewStatus = 'pending' | 'confirmed' | 'corrected'
export type ResidualAction = 'absorbed' | 'ignored'
/** 残余补录的目标字段 */
export const RESIDUAL_TARGETS = ['text', 'actions', 'guidance', 'desired', 'suitability', 'criteria'] as const
export type ResidualTarget = (typeof RESIDUAL_TARGETS)[number]

const TARGET_LABEL: Record<ResidualTarget, string> = {
  text: '正文', actions: '审计行动', guidance: '指导材料',
  desired: '期望结果', suitability: '适用性考虑', criteria: '成熟度判据',
}

export interface ResidualDisposition {
  index: number
  action: ResidualAction
  /** 补录：补到了哪个字段（可附说明）；忽略：原因 */
  note: string
  by: string
  at: string
}

/** 校核操作被拒绝，附带给用户看的原因 */
export class ReviewRejected extends Error {}
/** 条款或批次不存在 */
export class ReviewNotFound extends Error {}

type Row = typeof importItemResult.$inferSelect
/** 校核操作人（M1（里程碑 1）工单 03）：姓名与身份标识，由接口层从当前登录用户转来，服务端不取客户端请求体。
 *  不传时保持演示期现状（姓名「演示账号」、身份列为空）——直接调用服务函数的测试走这条路 */
export interface ReviewActor {
  /** 姓名列 reviewer 与残余处置记录的经手人写的名字 */
  name: string
  /** 身份列 reviewer_user_id 写的标识；演示期默认为空 */
  userId: number | null
}
const DEMO_REVIEWER: ReviewActor = { name: DEMO_ACTOR, userId: null }
const actorOf = (actor?: ReviewActor): ReviewActor => actor ?? DEMO_REVIEWER
/** 把当前登录用户转成校核操作人（M1（里程碑 1）工单 03；四个校核接口共用，收敛各自一行的重复） */
export function reviewActorOf(user: { displayName: string; id: number }): ReviewActor {
  return { name: user.displayName, userId: user.id }
}
/** 当前值里必须齐全的字段（与解析器 fillRate、置信标记同一份清单；code 实际不会缺，列进来保持口径统一） */
const REQUIRED = REQUIRED_FIELDS
type RequiredField = (typeof REQUIRED)[number]
const FIELD_LABEL: Record<RequiredField, string> = { code: '条款编号', subsection: '子部分', text: '正文', nature: '性质' }

export interface ResidualView { index: number; where: string; line: string; disposition: ResidualDisposition | null }

export interface ReviewItemView {
  id: number
  code: string
  subsectionCode: string
  confidence: Confidence
  reviewStatus: ReviewStatus
  reviewer: string | null
  reviewedAt: string | null
  /** 当前值：有人工修正取修正值，否则取解析原值 */
  provision: Provision
  /** 解析原值（留痕，永不改动） */
  parsed: Provision
  revised: boolean
  residuals: ResidualView[]
  /** 未处置的残余行数 */
  openResiduals: number
  /** 不能确认的原因；可以确认为 null */
  confirmBlocker: string | null
  /** 条款主表含图片或嵌入对象（只标记，未提取内容） */
  hasAnnex: boolean
}

/** 「需关注」：解析时置信不是正常，或有未处置残余——用于列表置顶与筛选 */
const needsAttention = (v: Pick<ReviewItemView, 'confidence' | 'openResiduals'>) =>
  v.confidence !== 'ok' || v.openResiduals > 0

function toView(row: Row): ReviewItemView {
  const parsed = JSON.parse(row.parsedJson) as Provision
  const { provision, revised } = currentProvision(row)
  const dispositions = JSON.parse(row.residualDispositionsJson) as ResidualDisposition[]
  const residuals: ResidualView[] = parsed.residuals.map((r, index) => ({
    index, where: r.where, line: r.line, disposition: dispositions.find((d) => d.index === index) ?? null,
  }))
  const openResiduals = residuals.filter((r) => !r.disposition).length
  const missing = REQUIRED.filter((f) => !provision[f]).map((f) => FIELD_LABEL[f])
  return {
    id: row.id, code: row.code, subsectionCode: row.subsectionCode,
    confidence: row.confidence as Confidence, reviewStatus: row.reviewStatus as ReviewStatus,
    reviewer: row.reviewer, reviewedAt: row.reviewedAt,
    provision, parsed, revised, residuals, openResiduals,
    confirmBlocker: openResiduals
      ? `还有 ${openResiduals} 行未识别残余未处置`
      : missing.length ? `必填内容缺失：${missing.join('、')}` : null,
    hasAnnex: row.hasAnnex,
  }
}

function loadRows(batchId: number, itemId?: number): Row[] {
  const where = itemId === undefined
    ? eq(importItemResult.batchId, batchId)
    : and(eq(importItemResult.batchId, batchId), eq(importItemResult.id, itemId))
  return useDb().select().from(importItemResult).where(where).orderBy(asc(importItemResult.id)).all()
}
function loadRow(batchId: number, itemId: number): Row {
  const row = loadRows(batchId, itemId)[0]
  if (!row) throw new ReviewNotFound('条款不存在')
  return row
}
function readView(batchId: number, itemId: number): ReviewItemView {
  return toView(loadRow(batchId, itemId))
}
type Writer = ReturnType<typeof useDb> | Parameters<Parameters<ReturnType<typeof useDb>['transaction']>[0]>[0]
/** 写入一条校核结果，并记下校核人与时间（姓名列取操作人，身份列一并写上；M1（里程碑 1）工单 03 起不再取常量）。
 *  Drizzle 的同步驱动里 update 是惰性查询，必须 .run() 才执行 */
function recordReview(db: Writer, batchId: number, itemId: number, patch: Partial<Row>, actor: ReviewActor, reviewedAt = new Date().toISOString()): void {
  db.update(importItemResult)
    .set({ ...patch, reviewer: actor.name, reviewerUserId: actor.userId, reviewedAt })
    .where(and(eq(importItemResult.batchId, batchId), eq(importItemResult.id, itemId)))
    .run()
}

// ---- 校核台首页 ----

export interface ReviewListItem {
  id: number
  code: string
  subsectionCode: string
  confidence: Confidence
  reviewStatus: ReviewStatus
  revised: boolean
  openResiduals: number
  needsAttention: boolean
  /** 现在就可以被确认：待校核，且没有未处置残余、必填内容齐全。批量确认的口径以它为准 */
  confirmable: boolean
  hasAnnex: boolean
  textPreview: string
}

export interface ReviewOverview {
  total: number
  byStatus: Record<ReviewStatus, number>
  byConfidence: Record<Confidence, number>
  /** 批次内未处置残余的总行数 */
  openResiduals: number
  /** 需关注的条款数（置信标记非正常，或有未处置残余） */
  attentionCount: number
  /** 含附件（图片或嵌入对象）的条款数 */
  annexCount: number
  /** 需关注置顶，其次待校核，再按编号顺序 */
  items: ReviewListItem[]
}

export function getReviewOverview(batchId: number): ReviewOverview | null {
  if (!batchExists(batchId)) return null
  const views = loadRows(batchId).map(toView)
  const byStatus: Record<ReviewStatus, number> = { pending: 0, confirmed: 0, corrected: 0 }
  const byConfidence: Record<Confidence, number> = { ok: 0, residual: 0, structural: 0, incomplete: 0 }
  for (const v of views) {
    byStatus[v.reviewStatus] += 1
    byConfidence[v.confidence] += 1
  }
  const rank = (v: ReviewItemView) => (needsAttention(v) ? 0 : 2) + (v.reviewStatus === 'pending' ? 0 : 1)
  const sorted = [...views].sort((a, b) => rank(a) - rank(b) || a.id - b.id)
  return {
    total: views.length,
    byStatus,
    byConfidence,
    openResiduals: views.reduce((s, v) => s + v.openResiduals, 0),
    attentionCount: views.filter(needsAttention).length,
    annexCount: views.filter((v) => v.hasAnnex).length,
    items: sorted.map((v) => ({
      id: v.id, code: v.code, subsectionCode: v.subsectionCode, confidence: v.confidence,
      reviewStatus: v.reviewStatus, revised: v.revised, openResiduals: v.openResiduals,
      needsAttention: needsAttention(v), confirmable: v.reviewStatus === 'pending' && v.confirmBlocker === null,
      hasAnnex: v.hasAnnex, textPreview: (v.provision.text ?? '').slice(0, 80),
    })),
  }
}

// ---- 单条详情 ----

export interface ReviewItemDetail extends ReviewItemView {
  /** 条款主表内的原文段落行（含模板行），供「左源文」对照 */
  sourceLines: string[]
}

export function getReviewItem(batchId: number, itemId: number): ReviewItemDetail | null {
  if (!batchExists(batchId)) return null
  const row = loadRow(batchId, itemId)
  return { ...toView(row), sourceLines: JSON.parse(row.sourceJson) as string[] }
}

// ---- 修正 ----

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : [])

/** 读取并校验提交的修正值；专业码、条款号与残余清单沿用解析原值 */
function readProvision(input: unknown, base: Provision): Provision {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const subsection = str(o.subsection)
  const text = str(o.text)
  const nature = o.nature === 'S' || o.nature === 'RP' ? o.nature : null
  const missing = [!subsection && FIELD_LABEL.subsection, !text && FIELD_LABEL.text, !nature && FIELD_LABEL.nature].filter(Boolean)
  if (missing.length) throw new ReviewRejected(`修正值缺少必填内容：${missing.join('、')}`)
  return {
    discipline: base.discipline, subsection, code: base.code, text, nature,
    // 只接受解析器认识的标记代码，别的字符串不收
    markers: strList(o.markers).filter((m): m is string => (MARKER_CODES as readonly string[]).includes(m)),
    actions: strList(o.actions),
    guidance: str(o.guidance) || null, maturity: readMaturity(o.maturity),
    residuals: base.residuals, // 残余清单由解析产生，修正不改变它；处置走 disposeResidual
  }
}

/** 读取成熟度判据：期望结果、适用性考虑、三档判据（只保留有判据的档）；全空视为不适用 */
function readMaturity(input: unknown): Maturity | null {
  if (!input || typeof input !== 'object') return null
  const m = input as Record<string, unknown>
  const desired = str(m.desired) || null
  const suitability = str(m.suitability) || null
  const tiers: MaturityTier[] = []
  for (const raw of Array.isArray(m.tiers) ? m.tiers : []) {
    if (!raw || typeof raw !== 'object') continue
    const t = raw as Record<string, unknown>
    const items: MaturityTier['items'] = []
    for (const rawItem of Array.isArray(t.items) ? t.items : []) {
      if (!rawItem || typeof rawItem !== 'object') continue
      const it = rawItem as Record<string, unknown>
      const text = str(it.text)
      if (text) items.push({ seq: str(it.seq) || 'C?', text })
    }
    if (items.length) tiers.push({ level: str(t.level) || '未命名档', items })
  }
  return tiers.length || desired || suitability ? { desired, suitability, tiers } : null
}

/**
 * 保存人工修正：覆盖当前值，解析原值保留不动；状态置为「已修正」。
 * 已确认的条款也允许再修正（校核员发现已确认的有错时还能改），状态随之回到「已修正」并更新校核人与时间。
 * actor（操作人）由接口层传当前登录用户；不传时保持演示期现状。
 */
export function saveRevision(batchId: number, itemId: number, input: unknown, actor?: ReviewActor): ReviewItemView {
  const row = loadRow(batchId, itemId)
  const provision = readProvision(input, JSON.parse(row.parsedJson) as Provision)
  recordReview(useDb(), batchId, itemId, {
    revisedJson: JSON.stringify(provision),
    subsectionCode: (provision.subsection ?? '').split(' ')[0] ?? '',
    reviewStatus: 'corrected',
  }, actorOf(actor))
  return readView(batchId, itemId)
}

// ---- 残余处置 ----

const LEAD_SYMBOLS = /^[\ue000-\uf8ff\s]*\u2610?\s*/ // 行首的私有区符号与勾选框

/** 把残余行补进当前值的某个字段（返回新对象，不改入参） */
function appendToField(provision: Provision, target: ResidualTarget, line: string): Provision {
  const text = line.replace(LEAD_SYMBOLS, '').trim()
  switch (target) {
    case 'text':
      return { ...provision, text: `${provision.text ?? ''} ${text}`.trim() }
    case 'actions':
      return { ...provision, actions: [...provision.actions, text] }
    case 'guidance':
      return { ...provision, guidance: provision.guidance ? `${provision.guidance}\n${text}` : text }
    case 'desired':
    case 'suitability':
    case 'criteria': {
      const m: Maturity = provision.maturity ?? { desired: null, suitability: null, tiers: [] }
      if (target === 'desired') return { ...provision, maturity: { ...m, desired: `${m.desired ?? ''} ${text}`.trim() } }
      if (target === 'suitability') return { ...provision, maturity: { ...m, suitability: `${m.suitability ?? ''} ${text}`.trim() } }
      const last: MaturityTier = m.tiers.at(-1) ?? { level: '未命名档', items: [] }
      const tiers = m.tiers.length ? m.tiers : [last]
      const maxNo = Math.max(0, ...last.items.map((i) => Number(/^C(\d+)$/.exec(i.seq)?.[1]) || 0))
      return { ...provision, maturity: { ...m, tiers: [...tiers.slice(0, -1), { ...last, items: [...last.items, { seq: `C${maxNo + 1}`, text }] }] } }
    }
  }
}

/**
 * 处置一行残余：补录到某个字段（服务端把该行追加进当前值），或忽略（必须写原因）。
 * 一行残余只能处置一次：已处置的不能更改，也不能撤销（演示版没有做撤销）。
 * 这样也保证了补录不会重复追加同一段内容。
 * actor（操作人）由接口层传当前登录用户：校核人与处置记录的「经手人」都取它；不传时保持演示期现状。
 */
export function disposeResidual(batchId: number, itemId: number, input: unknown, actor?: ReviewActor): ReviewItemView {
  const row = loadRow(batchId, itemId)
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const parsed = JSON.parse(row.parsedJson) as Provision
  const index = Number(o.index)
  const residual = Number.isInteger(index) ? parsed.residuals[index] : undefined
  if (!residual) throw new ReviewRejected('残余序号无效')
  const dispositions = JSON.parse(row.residualDispositionsJson) as ResidualDisposition[]
  if (dispositions.some((d) => d.index === index)) throw new ReviewRejected('这一行残余已经处置过，不能重复处置')

  const note = str(o.note)
  const at = new Date().toISOString()
  const action = o.action
  const who = actorOf(actor)

  if (action === 'absorbed') {
    const target = RESIDUAL_TARGETS.find((t) => t === o.target)
    if (!target) throw new ReviewRejected('补录时必须指定补到哪个字段')
    const { provision } = currentProvision(row)
    recordReview(useDb(), batchId, itemId, {
      revisedJson: JSON.stringify(appendToField(provision, target, residual.line)),
      reviewStatus: 'corrected',
      residualDispositionsJson: JSON.stringify([...dispositions, {
        index, action, note: `已补录到：${TARGET_LABEL[target]}${note ? `（${note}）` : ''}`, by: who.name, at,
      }]),
    }, who, at)
  } else if (action === 'ignored') {
    if (!note) throw new ReviewRejected('忽略残余必须填写原因')
    // 忽略不改动条款内容，只留下处置记录（谁、何时、为何）
    recordReview(useDb(), batchId, itemId, {
      residualDispositionsJson: JSON.stringify([...dispositions, { index, action, note, by: who.name, at }]),
    }, who, at)
  } else {
    throw new ReviewRejected('未知的处置方式')
  }
  return readView(batchId, itemId)
}

// ---- 确认 ----

/** 确认一条：有未处置残余或必填缺失时拒绝。actor（操作人）由接口层传当前登录用户；不传时保持演示期现状 */
export function confirmItem(batchId: number, itemId: number, actor?: ReviewActor): ReviewItemView {
  const row = loadRow(batchId, itemId)
  const view = toView(row)
  if (view.confirmBlocker) throw new ReviewRejected(view.confirmBlocker)
  recordReview(useDb(), batchId, itemId, { reviewStatus: row.revisedJson ? 'corrected' : 'confirmed' }, actorOf(actor))
  return readView(batchId, itemId)
}

export interface ConfirmManyResult {
  confirmed: number
  /** 没有被确认的条款及原因——批量确认不会悄悄跳过它们 */
  skipped: { id: number; code: string; reason: string }[]
}

/**
 * 批量确认整批：只确认「待校核且可确认」的条款；其余逐条返回原因。
 * 先算好全部结论，再在一个事务里写入：要么全部生效，要么全部不生效。
 * actor（操作人）由接口层传当前登录用户，只写进被确认的那些行；不传时保持演示期现状。
 */
export function confirmMany(batchId: number, actor?: ReviewActor): ConfirmManyResult | null {
  if (!batchExists(batchId)) return null
  const plan: { id: number; status: ReviewStatus }[] = []
  const skipped: ConfirmManyResult['skipped'] = []
  for (const row of loadRows(batchId)) {
    const v = toView(row)
    if (v.reviewStatus !== 'pending') skipped.push({ id: v.id, code: v.code, reason: '不是待校核状态' })
    else if (v.confirmBlocker) skipped.push({ id: v.id, code: v.code, reason: v.confirmBlocker })
    else plan.push({ id: v.id, status: row.revisedJson ? 'corrected' : 'confirmed' })
  }
  const reviewedAt = new Date().toISOString()
  const who = actorOf(actor)
  useDb().transaction((tx) => {
    for (const { id, status } of plan)
      recordReview(tx, batchId, id, { reviewStatus: status }, who, reviewedAt)
  })
  return { confirmed: plan.length, skipped }
}
