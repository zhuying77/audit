// CR（符合性报告）生成与编辑服务（M4（里程碑 4，报告）工单 03，义务③④、CR-01/02/03/07/09/10/11）：
// 口径唯一全列处＝.scratch/report-m4/spec.md「CR（符合性报告）生成与编辑（工单 03）」节，此处只摘服务侧行为：
// - 创建草稿（CR-01）：注册期限 active（在用）、模板限 conformance（符合性报告）且 published（已发布）、
//   语言 zh/en（中文/英文，默认 en〔英文〕——D4）、统计截止日默认今天可改（评估按五门槛自然过滤）、
//   报告名称必填；模板适用版本与注册期目标版本不一致给提示、不拦截（判定复用工单 01 模板服务的
//   templateApplicabilityHint）；selection_parameters_json（取数参数快照）存当时参数（注册期、目标版本、
//   专业范围、截止日、语言——后续变化不改旧报告）；同注册期已有 final（有效）时新建＝修订号递增的新草稿
//   （uq_report_period_revision 唯一兜底）、原草稿保留为已废弃历史不覆盖（「已废弃」按「存在更高修订号草稿」
//   派生标识——ck_report_final_complete 要求 historical（历史）行必须齐写定稿人/时间，被替代不是定稿动作，
//   故不改旧行状态、只派生标注）；创建即跑引擎（工单 02 的 selectPerTarget——本票的取数核心，不另写第二套
//   取数）写采用行与 selection_trace_json（取数轨迹）、coverage_snapshot_json（覆盖快照——aggregateCoverage
//   同一引擎聚合）与 source_fingerprint（源指纹，刷新与定稿时更新）；
// - 采用行写入：entry_key（条目键）＝目标条款编号、target_item_id、assessment_id＋submission_id 成对或三空
//   （缺口条款——ck_report_assessment_pair 库层兜底）、mapping_id（经映射沿用时）、source_snapshot_json
//   （条款正文〔从 audit_item 取〕＋结论、实际日期、审计员、参考文件、成熟度等评估侧事实〔从引擎
//   CrAdoptedSource 取〕）、related_issues_snapshot_json（关联未关闭问题）、supplemental_note（报告补充说明，
//   与源评估分开——CR-10）；
// - 正文独立编辑（CR-10）：updateBody 保存正文（运行概况）、声明、公司资料快照、机队、逐条补充说明与
//   输出参数（applyCurrentOutput（套用当前输出参数）为真时取 report_output 当前值重新快照）；保存带
//   updated_revision（修订版本）乐观锁、冲突给可读原因；评估源字段无编辑入口（输入形状里就没有这些键，
//   确需修正回来源办理——退回补充等既有链路）；
// - 刷新取数（CR-11）：重跑引擎→先返回变更影响清单（条款行数、结论变化、新增缺口、关联问题状态变化）
//   →确认后更新采用行；body_json（人工正文）与逐条 supplemental_note（补充说明）按 entryKey（条目键）匹配
//   保留——不提示不覆盖；source_fingerprint（源指纹）与 issue_state_captured_at（问题状态取数时间）随刷新
//   更新；刷新沿用创建时的取数参数快照（后续参数变化不改旧报告）；
// - 章节预览（CR-09）：八章节照模板快照渲染——封面、符合性声明、审计员名册（app_user 审计员档案＋
//   auditor_authorization 有效授权——专业、等级〔仅档案展示〕、有效期；有效判定按报告的问题状态取数时间
//   当日）、运行概况与机队、参考文件（各条款参考文件汇聚去重）、逐条 ISARP（IOSA 标准与建议措施）表、
//   问题与整改状态、覆盖校验（引擎聚合快照）；
// - 候选下钻（CR-03/07）：逐条款候选清单（采用/排除原因）取自 selection_trace_json，缺口与排除原因如实呈现。
// 汇编与刷新记业务事件（对象类型 audit_report——白名单见 report-object-types.ts）；正文保存不记（规格
// 「操作日志」节：汇编、刷新、定稿等记业务事件，正文编辑不在清单）。报错走共用映射口径：被拒绝 400
// （CrReportRejected）、找不到 404（CrReportNotFound）；原因放消息。
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, auditItem, auditReport, auditorAuthorization,
  businessEvent, organization, registrationPeriod, reportAssessment, standardVersion,
} from '../db/schema'
import {
  aggregateCoverage, selectPerTarget, CrEngineNotFound, CrEngineRejected,
  type CrRelatedIssueSnapshot, type CrSelectionParams, type CrSelectionResult,
  type CrTargetSelection,
} from './cr-selection-engine'
import {
  getReportTemplateRevision, ReportTemplateNotFound, templateApplicabilityHint, type ReportSectionKey,
} from './report-template-service'
import { readReportOutputSetting } from './setting-service'
import { DISCIPLINE_NAMES } from './disciplines'
import { chinaDateOf, isValidCalendarDate, todayInChina } from '#shared/utils/china-date'
import { hasCompanyName } from '#shared/utils/company-info'
import type { ReportActor } from './report-http'

/** 数据库句柄（普通连接）。事务句柄与之同构，事务回调里用 asDb 收窄后同样按 Dbx 使用（照注册期服务先例） */
type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class CrReportRejected extends Error {}
/** 目标报告不存在（接口层转 404） */
export class CrReportNotFound extends Error {}

function reject(message: string): never {
  throw new CrReportRejected(message)
}

/** 报告名称上限（比模板名称宽——封面全称用） */
const NAME_MAX = 200
/** 声明与运行概况正文的长度上限 */
const TEXT_MAX = 5000
/** 逐条补充说明的长度上限 */
const NOTE_MAX = 500
/** 机队条数与单条长度上限 */
const FLEET_MAX_ITEMS = 100
const FLEET_MAX_LEN = 200

// ---------- 取数参数快照（selection_parameters_json 的形状——创建时定格、刷新时沿用） ----------

/** 存进 selection_parameters_json 的当时参数（「后续变化不改旧报告」——刷新重跑引擎以它为准） */
export interface CrSelectionParameters {
  periodId: number
  periodCode: string
  startsOn: string
  endsOn: string
  standardVersionId: number
  standardVersionCode: string
  /** 解析后的专业范围（注册期范围收窄结果；刷新时原样传回引擎） */
  disciplines: string[]
  cutoffOn: string
  language: 'zh' | 'en'
}

/** 从报告行解析取数参数快照；坏形状给可读拒绝（老库或手工改库才会坏） */
function parseStoredParameters(report: typeof auditReport.$inferSelect): CrSelectionParameters {
  try {
    const parsed = JSON.parse(report.selectionParametersJson) as Partial<CrSelectionParameters>
    const periodId = parsed?.periodId
    const standardVersionId = parsed?.standardVersionId
    const disciplines = parsed?.disciplines
    const cutoffOn = parsed?.cutoffOn
    const language = parsed?.language
    if (parsed && typeof parsed === 'object'
      && typeof periodId === 'number' && Number.isInteger(periodId)
      && typeof standardVersionId === 'number'
      && Array.isArray(disciplines) && disciplines.every((d) => typeof d === 'string')
      && typeof cutoffOn === 'string'
      && (language === 'zh' || language === 'en')) {
      return {
        periodId, periodCode: parsed.periodCode ?? '',
        startsOn: parsed.startsOn ?? '', endsOn: parsed.endsOn ?? '',
        standardVersionId, standardVersionCode: parsed.standardVersionCode ?? '',
        disciplines, cutoffOn, language,
      }
    }
  } catch { /* 落到下面的统一拒绝 */ }
  reject(`报告 ${report.id} 的取数参数快照不可解析（selection_parameters_json 坏形状）——请重建草稿`)
}

/** 引擎入参（快照＋取数时刻；专业范围原样传回——注册期被引用后只读，快照范围始终在期内） */
const engineParamsOf = (params: CrSelectionParameters, now: string): CrSelectionParams => ({
  periodId: params.periodId,
  standardVersionId: params.standardVersionId,
  disciplines: params.disciplines,
  cutoffOn: params.cutoffOn,
  now,
})

/** 跑引擎并把 CrEngineRejected（引擎拒绝）折成 CrReportRejected（报告拒绝——接口层共用一个 400 映射） */
function runSelection(db: Dbx, params: CrSelectionParams): CrSelectionResult {
  try {
    return selectPerTarget(db, params)
  } catch (error) {
    if (error instanceof CrEngineRejected) throw new CrReportRejected(error.message)
    if (error instanceof CrEngineNotFound) throw new CrReportNotFound(error.message)
    throw error
  }
}

// ---------- 源指纹（对采用行集合的稳定哈希——条款集＋结论＋日期＋审计员＋关联问题状态摘要） ----------

/** 源指纹条目（稳定序列化的最小字段集）：引擎结果与已存采用行都能折成这一形状——同一份哈希 */
interface FingerprintEntry {
  code: string
  conclusion: string | null
  assessedOn: string | null
  assigneeId: number | null
  issues: Array<[number, string]>
}

/** 稳定序列化＋哈希（sha256（安全散列算法 256 位）——唯一实现）：工单 03/04 的 CR（符合性报告）源指纹
 *  与工单 05 的 AR（审计报告）源指纹共用同一函数（票面「复用工单 04 的指纹函数，不写第二套」）；
 *  两类报告各自的条目形状不同，哈希实现只有这一份 */
export const stableFingerprint = (entries: unknown[]): string =>
  createHash('sha256').update(JSON.stringify(entries), 'utf8').digest('hex')

/** 源指纹哈希（CR（符合性报告）条目形状的包装）：输入只取「源事实」字段（条款、结论、实际日期、
 *  审计员、关联问题状态摘要），人工编辑（正文、补充说明）不参与——人工编辑不该触发「源数据已变化」 */
const fingerprintHash = (entries: FingerprintEntry[]): string => stableFingerprint(entries)

/** 引擎结果 → 源指纹（创建与刷新时写入 source_fingerprint〔源指纹〕列） */
function fingerprintOf(targets: CrTargetSelection[]): string {
  return fingerprintHash(targets.map((t) => ({
    code: t.targetItemCode,
    conclusion: t.adopted?.conclusion ?? null,
    assessedOn: t.adopted?.assessedOn ?? null,
    assigneeId: t.adopted?.source.assigneeId ?? null,
    issues: t.relatedIssues.map((i) => [i.issueId, i.status]),
  })))
}

/** 已存采用行 → 源指纹（定稿时从行集重算定格——与创建/刷新同一份哈希；行按条目键升序，
 *  与引擎目标条款的排序同序〔entryKey＝条款编号〕，源无变化时两值相等） */
function fingerprintOfRows(rows: Pick<typeof reportAssessment.$inferSelect,
  'entryKey' | 'sourceSnapshotJson' | 'relatedIssuesSnapshotJson'>[]): string {
  const sorted = [...rows].sort((a, z) => (a.entryKey < z.entryKey ? -1 : a.entryKey > z.entryKey ? 1 : 0))
  return fingerprintHash(sorted.map((row) => {
    const source = JSON.parse(row.sourceSnapshotJson) as CrSourceSnapshot
    const issues = JSON.parse(row.relatedIssuesSnapshotJson) as CrRelatedIssueSnapshot[]
    return {
      code: row.entryKey,
      conclusion: source.conclusion ?? null,
      assessedOn: source.assessedOn ?? null,
      assigneeId: source.assigneeId ?? null,
      issues: issues.map((i) => [i.issueId, i.status]),
    }
  }))
}

/** 现算指纹（R11（第 11 轮）判断题①收拢：此前三处各写一份「参数快照→跑引擎→指纹」）——
 *  按报告行自己的取数参数现算源指纹；现算失败（如直插行的参数快照坏形状）返回 null
 *  （源比对是增强提示，不拖垮调用方） */
function currentFingerprintOf(d: Dbx, row: Pick<typeof auditReport.$inferSelect, 'selectionParametersJson' | 'sourceFingerprint'> & { id?: number }, now: string): string | null {
  try {
    return fingerprintOf(runSelection(d, engineParamsOf(parseStoredParameters(row as typeof auditReport.$inferSelect), now)).targets)
  } catch {
    return null
  }
}

// ---------- 业务事件（对象类型 audit_report——义务⑨；contentRevision 记报告修订号） ----------

function recordReportEvent(db: Dbx, event: {
  reportId: number
  revisionNo: number
  action: string
  actor: ReportActor
  now: string
  snapshot?: unknown
}): void {
  db.insert(businessEvent).values({
    objectType: 'audit_report',
    objectId: event.reportId,
    action: event.action,
    contentRevision: event.revisionNo,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: 'completed',
    comment: null,
    assignedTo: null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

// ---------- 装载与草稿判定 ----------

/** 加载一份 CR（符合性报告）行；不存在抛「找不到」；非 conformance（符合性报告）行给可读拒绝 */
function loadCrReportOrThrow(db: Dbx, reportId: number): typeof auditReport.$inferSelect {
  if (!Number.isInteger(reportId) || reportId <= 0) reject('报告标识必须是正整数')
  const [row] = db.select().from(auditReport).where(eq(auditReport.id, reportId)).limit(1).all()
  if (!row) throw new CrReportNotFound(`报告 ${reportId} 不存在`)
  if (row.reportType !== 'conformance')
    reject(`报告 ${reportId} 不是 CR（符合性报告）（report_type＝${row.reportType}）——本服务只管注册期报告`)
  return row
}

/** 同注册期的全部 CR（符合性报告）修订（修订号升序） */
const revisionsOfPeriod = (db: Dbx, periodId: number) =>
  db.select().from(auditReport)
    .where(and(eq(auditReport.registrationPeriodId, periodId), eq(auditReport.reportType, 'conformance')))
    .orderBy(asc(auditReport.revisionNo)).all()

/** 该期当前草稿的修订号（修订号最大的草稿；没有草稿为 null） */
function currentDraftRevisionOf(db: Dbx, periodId: number): number | null {
  const drafts = revisionsOfPeriod(db, periodId).filter((r) => r.status === 'draft')
  return drafts.length ? Math.max(...drafts.map((r) => r.revisionNo)) : null
}

/** 编辑/刷新门槛：必须是该期当前草稿（更早草稿＝已废弃历史、final（有效）＝已定稿——都不许再改） */
function assertEditableDraft(db: Dbx, row: typeof auditReport.$inferSelect): void {
  if (row.status !== 'draft') {
    const label = row.status === 'final' ? '已定稿（final〔有效〕）' : row.status === 'historical' ? '历史版本' : row.status
    reject(`报告（第 ${row.revisionNo} 修订）是${label}，不可编辑——已定稿内容冻结，源数据变化请新建修订`)
  }
  const current = currentDraftRevisionOf(db, row.registrationPeriodId as number)
  if (current !== null && current !== row.revisionNo)
    reject(`第 ${row.revisionNo} 修订草稿已被第 ${current} 修订替代（已废弃历史，只读保留）——请编辑最新修订`)
}

// ---------- 采用行构造（引擎结果 → report_assessment 行） ----------

/** source_snapshot_json（源快照）的形状：条款正文（从 audit_item 取）＋评估侧事实（从引擎 CrAdoptedSource 取）
 *  ＋跳转与对拍键（评估标识、提交标识、任务编号——逐条表的「数据库引用」列以评估标识＋任务编号承载） */
export interface CrSourceSnapshot {
  itemCode: string
  itemTextEn: string
  itemTextZh: string | null
  nature: string
  disciplineCode: string
  subsectionCode: string
  /** 缺口条款（无被采用有效评估）为 true——正文等评估侧事实全空 */
  gap: boolean
  conclusion: string | null
  conclusionLabel: string | null
  assessedOn: string | null
  assigneeId: number | null
  assigneeName: string | null
  comment: string | null
  referenceDocuments: string[]
  actions: unknown[]
  maturity: unknown
  notApplicableReason: string | null
  executionId: number | null
  submissionId: number | null
  assessmentId: number | null
  reviewedAt: string | null
  mappingId: number | null
  link: 'direct' | 'mapping' | null
  taskId: number | null
  taskCode: string | null
}

/** 引擎结果 → 采用行插入值（条款正文按 target_item_id 回查 audit_item——条款正文从库里取，不入轨迹冗余） */
function buildEntryValues(db: Dbx, result: CrSelectionResult): {
  entryKey: string
  targetItemId: number
  assessmentId: number | null
  submissionId: number | null
  mappingId: number | null
  sourceSnapshotJson: string
  relatedIssuesSnapshotJson: string
  supplementalNote: string | null
}[] {
  const itemIds = result.targets.map((t) => t.targetItemId)
  const itemRows = itemIds.length
    ? db.select().from(auditItem).where(inArray(auditItem.id, itemIds)).all()
    : []
  const itemById = new Map(itemRows.map((r) => [r.id, r]))
  return result.targets.map((target) => {
    const item = itemById.get(target.targetItemId)
    const winner = target.candidates.find((c) => c.adopted) ?? null
    const snapshot: CrSourceSnapshot = {
      itemCode: target.targetItemCode,
      itemTextEn: item?.textEn ?? '',
      itemTextZh: item?.textZh ?? null,
      nature: target.nature,
      disciplineCode: target.disciplineCode,
      subsectionCode: target.subsectionCode,
      gap: target.adopted === null,
      conclusion: target.adopted?.conclusion ?? null,
      conclusionLabel: target.adopted?.conclusionLabel ?? null,
      assessedOn: target.adopted?.assessedOn ?? null,
      assigneeId: target.adopted?.source.assigneeId ?? null,
      assigneeName: target.adopted?.source.assigneeName ?? null,
      comment: target.adopted?.source.comment ?? null,
      referenceDocuments: Array.isArray(target.adopted?.source.referenceDocuments)
        ? (target.adopted?.source.referenceDocuments as unknown[]).filter((d): d is string => typeof d === 'string')
        : [],
      actions: target.adopted?.source.actions ?? [],
      maturity: target.adopted?.source.maturity ?? null,
      notApplicableReason: target.adopted?.source.notApplicableReason ?? null,
      executionId: target.adopted?.executionId ?? null,
      submissionId: target.adopted?.submissionId ?? null,
      assessmentId: target.adopted?.assessmentId ?? null,
      reviewedAt: target.adopted?.reviewedAt ?? null,
      mappingId: target.adopted?.mappingId ?? null,
      link: target.adopted?.link ?? null,
      taskId: winner?.taskId ?? null,
      taskCode: winner?.taskCode ?? null,
    }
    return {
      entryKey: target.targetItemCode,
      targetItemId: target.targetItemId,
      assessmentId: target.adopted?.assessmentId ?? null,
      submissionId: target.adopted?.submissionId ?? null,
      mappingId: target.adopted?.mappingId ?? null,
      sourceSnapshotJson: JSON.stringify(snapshot),
      relatedIssuesSnapshotJson: JSON.stringify(target.relatedIssues),
      supplementalNote: null,
    }
  })
}

// ---------- 创建草稿（CR-01） ----------

/** 创建草稿的入参（接口层透传 body；形状校验在这里） */
export interface CreateCrDraftInput {
  periodId?: unknown
  templateId?: unknown
  /** 报告语言 zh/en（中文/英文）；缺省 en（英文）——D4 */
  language?: unknown
  /** 统计截止日（「年-月-日」）；缺省＝今天（按 now 的中国时区日） */
  assessmentCutoffOn?: unknown
  name?: unknown
}

/** 创建结果：报告标识、修订号、模板适用版本提示（不一致时有、不拦截）与覆盖计数 */
export interface CreatedCrDraft {
  reportId: number
  periodId: number
  revisionNo: number
  /** 模板适用版本与注册期目标版本不一致的提示（null＝一致或模板不限版本） */
  templateHint: string | null
  /** 新建修订时的源指纹比对（CR-14「新建修订时现算比对」）：该期已有 final（有效）时，按 final 的
   *  取数参数现算与其行内指纹比对——true＝定稿后源数据已变化（新修订已采用现数据，旧定稿需对照）；
   *  首次汇编（无 final）或比对失败（如直插行的参数快照坏形状）为 null */
  previousFinal: { revisionNo: number; sourceChanged: boolean } | null
  totals: {
    totalTargets: number
    validNotApplicable: number
    auditedApplicable: number
    uncovered: number
    nonconforming: number
    coverageLabel: string
  }
}

/**
 * 创建 CR（符合性报告）草稿（工单 03 验收「创建草稿」条）：校验注册期（限 active〔在用〕）与模板
 * （限 conformance〔符合性报告〕且 published〔已发布〕）→ 跑引擎（selectPerTarget＋aggregateCoverage 同一
 * 核心）→ 单事务写报告行（参数快照、轨迹、覆盖快照、源指纹、公司资料快照〔从注册期公司信息带入〕、
 * 输出参数快照〔report_output 当前值〕）与全部采用行（缺口条款三空行）→ 记 created（汇编）业务事件。
 * 修订号＝该期既有最大修订号＋1（uq_report_period_revision 唯一兜底）；原草稿保留为已废弃历史不覆盖
 * （「已废弃」按存在更高修订号草稿派生标识——不改旧行状态，ck_report_final_complete 挡住无定稿事实的
 * historical〔历史〕态）。
 */
export function createCrDraft(db: Dbx, actor: ReportActor, input: CreateCrDraftInput, now: string): CreatedCrDraft {
  // 注册期：存在且限 active（在用）
  const periodId = Number(input.periodId)
  if (!Number.isInteger(periodId) || periodId <= 0) reject(`注册期标识必须是正整数，收到「${String(input.periodId)}」`)
  const [period] = db.select().from(registrationPeriod).where(eq(registrationPeriod.id, periodId)).limit(1).all()
  if (!period) throw new CrReportNotFound(`注册期 ${periodId} 不存在`)
  if (period.status !== 'active')
    reject(`注册期 ${period.code} 已转为历史期（historical），只能在用（active）注册期上汇编 CR（符合性报告）`)

  // 模板：存在、限 conformance（符合性报告）且 published（已发布）
  const templateId = Number(input.templateId)
  if (!Number.isInteger(templateId) || templateId <= 0) reject(`报告模板修订标识必须是正整数，收到「${String(input.templateId)}」`)
  let template: ReturnType<typeof getReportTemplateRevision>
  try {
    template = getReportTemplateRevision(db, templateId)
  } catch (error) {
    // 模板服务的「找不到」折成本服务的 404 形态（接口层只认本服务的异常类）
    if (error instanceof ReportTemplateNotFound) throw new CrReportNotFound(error.message)
    throw error
  }
  if (template.reportType !== 'conformance')
    reject(`模板 ${template.code} 是 task（任务报告）模板——CR（符合性报告）汇编只能选 conformance（符合性报告）模板`)
  if (template.status !== 'published')
    reject(`模板 ${template.code} 第 ${template.revisionNo} 修订是${template.status === 'draft' ? '草稿' : template.status === 'historical' ? '历史' : '已停用'}修订——汇编只能选已发布（published）模板`)

  // 语言（缺省 en〔英文〕——D4）与统计截止日（缺省今天——按 now 的中国时区日）
  if (input.language !== undefined && input.language !== 'zh' && input.language !== 'en')
    reject(`报告语言必须是 zh（中文）或 en（英文），收到「${String(input.language)}」（缺省 en〔英文〕）`)
  const language = (input.language ?? 'en') as 'zh' | 'en'
  const cutoffOn = input.assessmentCutoffOn === undefined || input.assessmentCutoffOn === null
    ? todayInChina(new Date(now))
    : String(input.assessmentCutoffOn)
  if (!isValidCalendarDate(cutoffOn))
    reject(`统计截止日必须是「年-月-日」的真实日历日（如 2027-06-30），收到「${cutoffOn}」`)

  // 报告名称：必填且不超过 200 字
  if (typeof input.name !== 'string' || !input.name.trim()) reject('报告名称必填')
  const name = input.name.trim()
  if (name.length > NAME_MAX) reject(`报告名称不能超过 ${NAME_MAX} 字（当前 ${name.length} 字）`)

  // 跑引擎（缺省目标版本与专业范围取注册期值）；参数快照存解析后的当时参数
  const result = runSelection(db, { periodId, cutoffOn, now })
  const context = result.context
  const parameters: CrSelectionParameters = {
    periodId: context.periodId,
    periodCode: context.periodCode,
    startsOn: context.startsOn,
    endsOn: context.endsOn,
    standardVersionId: context.standardVersionId,
    standardVersionCode: context.standardVersionCode,
    disciplines: context.disciplines,
    cutoffOn,
    language,
  }
  // 模板适用版本提示（判定复用工单 01 模板服务）：不一致给提示、不拦截
  const templateHint = templateApplicabilityHint(template.applicableStandardVersionCode, context.standardVersionCode)
  const coverage = aggregateCoverage(db, { periodId, cutoffOn, now })

  return db.transaction((tx) => {
    const d = asDb(tx)
    const priorRevisions = revisionsOfPeriod(d, periodId)
    const revisionNo = Math.max(0, ...priorRevisions.map((r) => r.revisionNo)) + 1
    const outputSetting = readReportOutputSetting(d)
    // 新修订从上一修订带入人工编辑内容（2026-11-30 走查：原先新修订正文从空白开始，声明、运行概况、机队与
    // 逐条补充说明都要重新录入）：优先当前有效修订、否则修订号最大的一份；公司资料取其编辑过的快照（为空时仍取注册期公司信息）。
    // 只复制到新修订，旧修订的快照不动（CR-13）；带入来源记进创建事件
    const carryFrom = priorRevisions.find((r) => r.status === 'final') ?? priorRevisions.at(-1) ?? null
    const carriedBody = carryFrom ? parseBody(carryFrom.bodyJson) : null
    const carriedCompany = carryFrom && Object.keys(JSON.parse(carryFrom.companySnapshotJson) as object).length > 0
      ? carryFrom.companySnapshotJson : null
    const [created] = d.insert(auditReport).values({
      reportType: 'conformance',
      registrationPeriodId: periodId,
      taskId: null,
      revisionNo,
      name,
      language,
      templateId,
      templateSnapshotJson: JSON.stringify({
        templateId: template.id, code: template.code, revisionNo: template.revisionNo,
        name: template.name, sections: template.sections, validationNote: template.validationNote,
        applicableStandardVersionId: template.applicableStandardVersionId,
        applicableStandardVersionCode: template.applicableStandardVersionCode,
      }),
      assessmentCutoffOn: cutoffOn,
      issueStateCapturedAt: now,
      selectionParametersJson: JSON.stringify(parameters),
      selectionTraceJson: JSON.stringify(result),
      sourceFingerprint: fingerprintOf(result.targets),
      companySnapshotJson: carriedCompany ?? period.companyInfoJson, // 公司资料：上一修订编辑过的快照，否则注册期公司信息（可编辑）
      bodyJson: JSON.stringify(carriedBody ?? { declarationText: null, overviewText: null, fleet: [] }),
      warningsSnapshotJson: '[]',
      coverageSnapshotJson: JSON.stringify({ overall: coverage.overall, groups: coverage.groups }),
      outputParametersJson: outputSetting === null
        ? '{}'
        : JSON.stringify({ settingRevisionNo: outputSetting.revisionNo, value: outputSetting.value }),
      workflowSnapshotJson: '{}',
      status: 'draft',
      createdBy: actor.id,
      createdAt: now,
      finalizedBy: null,
      finalizedAt: null,
      updatedRevision: 1,
    }).returning({ id: auditReport.id }).all()
    const reportId = created!.id

    const entries = buildEntryValues(d, result)
    // 逐条补充说明按条目键从上一修订带入（条款不在新取数范围内的自然丢弃）
    const carriedNotes = new Map<string, string>(carryFrom
      ? d.select({ entryKey: reportAssessment.entryKey, note: reportAssessment.supplementalNote }).from(reportAssessment)
          .where(eq(reportAssessment.reportId, carryFrom.id)).all()
          .filter((r): r is { entryKey: string; note: string } => !!r.note)
          .map((r) => [r.entryKey, r.note])
      : [])
    if (entries.length) {
      d.insert(reportAssessment).values(entries.map((entry) => ({
        reportId, reportType: 'conformance', ...entry,
        ...(carriedNotes.has(entry.entryKey) ? { supplementalNote: carriedNotes.get(entry.entryKey)! } : {}),
      }))).run()
    }
    recordReportEvent(d, {
      reportId, revisionNo, action: 'created', actor, now,
      snapshot: {
        periodCode: context.periodCode, standardVersionCode: context.standardVersionCode,
        disciplines: context.disciplines, cutoffOn, language, templateCode: template.code,
        templateRevisionNo: template.revisionNo, templateHint,
        totals: coverage.overall,
        carriedFromRevisionNo: carryFrom?.revisionNo ?? null,
        carriedNoteCount: carriedNotes.size,
      },
    })
    // 新建修订时的源指纹比对（CR-14）：该期已有 final（有效）时，按 final 自己的取数参数快照现算
    // （同一口径才可比）与其行内指纹比对——比新草稿的参数更诚实（用户本次改了截止日也不会误报）。
    // 比对失败（如直插构造行的参数快照坏形状）不拦汇编——提示降级为 null
    let previousFinal: { revisionNo: number; sourceChanged: boolean } | null = null
    {
      const [existingFinal] = revisionsOfPeriod(d, periodId).filter((r) => r.status === 'final')
      if (existingFinal) {
        const current = currentFingerprintOf(d, existingFinal, now)
        if (current !== null)
          previousFinal = { revisionNo: existingFinal.revisionNo, sourceChanged: current !== existingFinal.sourceFingerprint }
      }
    }
    return {
      reportId, periodId, revisionNo, templateHint, previousFinal,
      totals: {
        totalTargets: coverage.overall.totalTargets,
        validNotApplicable: coverage.overall.validNotApplicable,
        auditedApplicable: coverage.overall.auditedApplicable,
        uncovered: coverage.overall.uncovered,
        nonconforming: coverage.overall.nonconforming,
        coverageLabel: coverage.overall.coverageLabel,
      },
    }
  })
}

// ---------- 读模型：列表与详情 ----------

/** CR（符合性报告）列表的一行（含各修订与历史标识——「已废弃草稿」按存在更高修订号草稿派生） */
export interface CrReportListRow {
  id: number
  periodId: number
  periodCode: string
  periodName: string
  revisionNo: number
  name: string
  language: 'zh' | 'en'
  status: string
  statusLabel: string
  /** 是否该期当前草稿（修订号最大的草稿） */
  isCurrentDraft: boolean
  /** 该期当前有效（final）修订号；没有为 null */
  finalRevisionNo: number | null
  createdAt: string
  createdByName: string | null
  assessmentCutoffOn: string
  updatedRevision: number
  finalizedAt: string | null
  entryCount: number
  adoptedCount: number
  gapCount: number
  /** 源指纹现算比对（CR-14，仅已定稿形态现算）：true＝源数据已变化、false＝一致、null＝草稿或无法现算 */
  sourceChanged: boolean | null
}

/** 状态显示名（草稿细分「当前草稿／已废弃草稿」由 isCurrentDraft 派生） */
function statusLabelOf(status: string): string {
  if (status === 'draft') return '草稿'
  if (status === 'final') return '有效（已定稿）'
  if (status === 'historical') return '历史'
  return status
}

/** CR（符合性报告）列表：按注册期＋修订号排序（新期在前、同期修订新在前），带采用/缺口计数。
 *  已定稿行现算源指纹比对（CR-14 提示条）；now 可传参固定时刻（测试用，缺省当前时刻） */
export function listCrReports(db: Dbx, now: string = new Date().toISOString()): CrReportListRow[] {
  const rows = db.select({ report: auditReport, period: registrationPeriod })
    .from(auditReport)
    .innerJoin(registrationPeriod, eq(auditReport.registrationPeriodId, registrationPeriod.id))
    .where(eq(auditReport.reportType, 'conformance'))
    .orderBy(asc(auditReport.registrationPeriodId), asc(auditReport.revisionNo)).all()
  const counts = new Map<string, { total: number; adopted: number }>(
    db.select({
      reportId: reportAssessment.reportId,
      total: sql<number>`count(*)`,
      adopted: sql<number>`sum(case when ${reportAssessment.assessmentId} is not null then 1 else 0 end)`,
    }).from(reportAssessment)
      .where(eq(reportAssessment.reportType, 'conformance'))
      .groupBy(reportAssessment.reportId)
      .all().map((r) => [String(r.reportId), { total: Number(r.total), adopted: Number(r.adopted) }]),
  )
  const creatorIds = [...new Set(rows.map((r) => r.report.createdBy))]
  const creators = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
      .where(inArray(appUser.id, creatorIds)).all().map((u) => [u.id, u.displayName]),
  )
  // 每期的当前草稿修订号与有效修订号（派生「已废弃」与「有效」标识）
  const byPeriod = new Map<number, typeof rows>()
  for (const row of rows) {
    const list = byPeriod.get(row.report.registrationPeriodId as number) ?? []
    list.push(row)
    byPeriod.set(row.report.registrationPeriodId as number, list)
  }
  const currentDraft = new Map<number, number | null>()
  const finalOf = new Map<number, number | null>()
  for (const [periodId, list] of byPeriod) {
    const drafts = list.filter((r) => r.report.status === 'draft').map((r) => r.report.revisionNo)
    currentDraft.set(periodId, drafts.length ? Math.max(...drafts) : null)
    const finals = list.filter((r) => r.report.status === 'final').map((r) => r.report.revisionNo)
    finalOf.set(periodId, finals.length ? Math.max(...finals) : null)
  }
  // 源比对现算的备忘录（一次列表调用内同参数共用一次引擎结果——缓存的是现算指纹，逐行对各自
  // 行内指纹比对；现算失败〔如直插行的参数快照坏形状〕按 null：提示条是增强信息，不拖垮列表）
  const currentFingerprintCache = new Map<string, string | null>()
  const sourceChangeMemo = (report: typeof auditReport.$inferSelect): boolean | null => {
    if (report.status !== 'final' && report.status !== 'historical') return null
    // R12（第 12 轮）修复：构造缓存键的 parseStoredParameters（参数解析）坏形状时会 reject（业务拒绝），
    // 裸调会从 rows.map 传播拖垮整个列表——整个备忘录纳入降级（单行坏形状按 null，列表照常）
    try {
      const params = parseStoredParameters(report)
      const key = `${params.periodId}|${params.standardVersionId}|${params.disciplines.join(',')}|${params.cutoffOn}`
      let current = currentFingerprintCache.get(key)
      if (current === undefined) {
        current = currentFingerprintOf(db, report, now)
        currentFingerprintCache.set(key, current)
      }
      return current !== null ? current !== report.sourceFingerprint : null
    } catch {
      return null
    }
  }
  const items = rows.map(({ report, period }) => {
    const count = counts.get(String(report.id)) ?? { total: 0, adopted: 0 }
    const isDraft = report.status === 'draft'
    const isCurrentDraft = isDraft && currentDraft.get(report.registrationPeriodId as number) === report.revisionNo
    const label = isDraft && !isCurrentDraft ? '已废弃草稿（历史保留）' : statusLabelOf(report.status)
    return {
      id: report.id,
      periodId: report.registrationPeriodId as number,
      periodCode: period.code,
      periodName: period.name,
      revisionNo: report.revisionNo,
      name: report.name,
      language: report.language as 'zh' | 'en',
      status: report.status,
      statusLabel: label,
      isCurrentDraft,
      finalRevisionNo: finalOf.get(report.registrationPeriodId as number) ?? null,
      createdAt: report.createdAt,
      createdByName: creators.get(report.createdBy) ?? null,
      assessmentCutoffOn: report.assessmentCutoffOn,
      updatedRevision: report.updatedRevision,
      finalizedAt: report.finalizedAt,
      entryCount: count.total,
      adoptedCount: count.adopted,
      gapCount: count.total - count.adopted,
      // 源比对现算（CR-14「列表给提示条」）：同参数的修订共用一次引擎结果（备忘录去重）；
      // 现算失败（如直插行的参数快照坏形状）按 null——提示条是增强信息，不拖垮整个列表
      sourceChanged: sourceChangeMemo(report),
    }
  })
  items.sort((a, z) => (a.periodCode === z.periodCode
    ? z.revisionNo - a.revisionNo
    : z.periodCode.localeCompare(a.periodCode)))
  return items
}

/** 详情里一条采用行的展示形态（源快照解析后） */
export interface CrEntryDetail {
  id: number
  entryKey: string
  targetItemId: number
  assessmentId: number | null
  submissionId: number | null
  mappingId: number | null
  source: CrSourceSnapshot
  relatedIssues: CrRelatedIssueSnapshot[]
  supplementalNote: string | null
}

/** body_json（人工正文）的形状：声明、运行概况正文与机队列表（公司资料快照在独立列） */
export interface CrBody {
  declarationText: string | null
  overviewText: string | null
  fleet: string[]
}

/** 解析 body_json；坏形状回空（老库或手工改库——宽松口径与既有服务的 JSON（JavaScript 对象表示法）列一致） */
function parseBody(json: string): CrBody {
  try {
    const parsed = JSON.parse(json) as Partial<CrBody>
    return {
      declarationText: typeof parsed.declarationText === 'string' ? parsed.declarationText : null,
      overviewText: typeof parsed.overviewText === 'string' ? parsed.overviewText : null,
      fleet: Array.isArray(parsed.fleet) ? parsed.fleet.filter((f): f is string => typeof f === 'string') : [],
    }
  } catch {
    return { declarationText: null, overviewText: null, fleet: [] }
  }
}

/** 报告详情（编辑页的数据源）：报告元信息＋取数参数＋模板快照＋正文＋逐条采用行＋覆盖快照 */
export interface CrReportDetail {
  report: {
    id: number
    periodId: number
    periodCode: string
    periodName: string
    startsOn: string
    endsOn: string
    revisionNo: number
    name: string
    language: 'zh' | 'en'
    status: string
    statusLabel: string
    isCurrentDraft: boolean
    createdAt: string
    createdBy: string | null
    assessmentCutoffOn: string
    issueStateCapturedAt: string
    sourceFingerprint: string | null
    updatedRevision: number
    finalizedAt: string | null
    /** 定稿人姓名（final〔有效〕与 historical〔历史〕态；草稿为 null） */
    finalizedByName: string | null
    /** 定稿时定格的警示快照（缺口清单与源变化提示的回显；未定稿为 null） */
    warnings: CrWarningsSnapshot | null
    /** 源指纹现算比对（CR-14：仅已定稿形态现算；草稿为 null——草稿的源变化走刷新差异预览） */
    sourceChange: CrSourceChange | null
  }
  params: CrSelectionParameters
  template: {
    templateId: number
    code: string
    revisionNo: number
    name: string
    sections: { key: ReportSectionKey; label: string; sortOrder: number; visible: boolean }[]
    validationNote: string | null
    applicableStandardVersionCode: string | null
  }
  /** 模板适用版本与注册期目标版本不一致的提示（null＝无） */
  templateHint: string | null
  body: CrBody
  companySnapshot: Record<string, unknown>
  outputParameters: unknown
  entries: CrEntryDetail[]
  coverage: { overall: Record<string, unknown>; groups: unknown[] } | null
}

/** 取一份报告的详情（编辑页数据源；任何状态可读——final〔有效〕与历史行只读展示）。
 *  已定稿形态现算源指纹比对（CR-14「打开时现算」——不一致提示需新修订，不改写内容）；
 *  now 可传参固定时刻（测试用，缺省当前时刻） */
export function getCrReportDetail(db: Dbx, reportId: number, now: string = new Date().toISOString()): CrReportDetail {
  const row = loadCrReportOrThrow(db, reportId)
  const params = parseStoredParameters(row)
  const [period] = db.select().from(registrationPeriod).where(eq(registrationPeriod.id, row.registrationPeriodId as number)).limit(1).all()
  const creator = db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, row.createdBy)).limit(1).all()[0]
  const finalizer = row.finalizedBy !== null
    ? db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, row.finalizedBy)).limit(1).all()[0]
    : undefined
  const template = JSON.parse(row.templateSnapshotJson) as CrReportDetail['template']
  const entries = db.select().from(reportAssessment).where(eq(reportAssessment.reportId, row.id)).orderBy(asc(reportAssessment.id)).all()
  const isDraft = row.status === 'draft'
  const current = currentDraftRevisionOf(db, row.registrationPeriodId as number)
  return {
    report: {
      id: row.id,
      periodId: row.registrationPeriodId as number,
      periodCode: period?.code ?? params.periodCode,
      periodName: period?.name ?? '',
      startsOn: params.startsOn,
      endsOn: params.endsOn,
      revisionNo: row.revisionNo,
      name: row.name,
      language: row.language as 'zh' | 'en',
      status: row.status,
      statusLabel: isDraft && current !== null && current !== row.revisionNo
        ? '已废弃草稿（历史保留）'
        : statusLabelOf(row.status),
      isCurrentDraft: isDraft && (current === null || current === row.revisionNo),
      createdAt: row.createdAt,
      createdBy: creator?.displayName ?? null,
      assessmentCutoffOn: row.assessmentCutoffOn,
      issueStateCapturedAt: row.issueStateCapturedAt,
      sourceFingerprint: row.sourceFingerprint,
      updatedRevision: row.updatedRevision,
      finalizedAt: row.finalizedAt,
      finalizedByName: finalizer?.displayName ?? null,
      warnings: parseWarnings(row.warningsSnapshotJson),
      sourceChange: sourceChangeOf(db, row, now),
    },
    params,
    template,
    templateHint: templateApplicabilityHint(template.applicableStandardVersionCode, params.standardVersionCode),
    body: parseBody(row.bodyJson),
    companySnapshot: JSON.parse(row.companySnapshotJson) as Record<string, unknown>,
    outputParameters: JSON.parse(row.outputParametersJson) as unknown,
    entries: entries.map((entry) => ({
      id: entry.id,
      entryKey: entry.entryKey,
      targetItemId: entry.targetItemId as number,
      assessmentId: entry.assessmentId,
      submissionId: entry.submissionId,
      mappingId: entry.mappingId,
      source: JSON.parse(entry.sourceSnapshotJson) as CrSourceSnapshot,
      relatedIssues: JSON.parse(entry.relatedIssuesSnapshotJson) as CrRelatedIssueSnapshot[],
      supplementalNote: entry.supplementalNote,
    })),
    coverage: row.coverageSnapshotJson && row.coverageSnapshotJson !== '{}'
      ? JSON.parse(row.coverageSnapshotJson) as { overall: Record<string, unknown>; groups: unknown[] }
      : null,
  }
}

// ---------- 候选下钻（CR-03/07：轨迹取自 selection_trace_json） ----------

/** 候选下钻的返回：目标条款的选择轨迹（候选清单＋排除原因×明细＋关联未关闭问题） */
export function getCrEntryCandidates(db: Dbx, reportId: number, entryKey: string): CrTargetSelection {
  if (typeof entryKey !== 'string' || !entryKey.trim()) reject('条目键（entryKey）必填——候选下钻按目标条款编号查')
  const row = loadCrReportOrThrow(db, reportId)
  const trace = JSON.parse(row.selectionTraceJson) as CrSelectionResult
  const target = trace.targets.find((t) => t.targetItemCode === entryKey.trim())
  if (!target) throw new CrReportNotFound(`报告 ${reportId} 的取数轨迹里没有条目「${entryKey}」（轨迹是创建/刷新时的快照）`)
  return target
}

// ---------- 刷新取数（CR-11：差异预览 → 确认应用两步） ----------

/** 一条结论变化（from/to 的 null＝缺口——「（缺口）」显示由页面处理） */
export interface CrConclusionChange {
  entryKey: string
  from: string | null
  fromLabel: string | null
  to: string | null
  toLabel: string | null
  fromAssessmentId: number | null
  toAssessmentId: number | null
}

/** 一条关联问题状态变化 */
export interface CrIssueChange {
  entryKey: string
  issueId: number
  number: string
  kind: '新增展示' | '不再展示' | '状态变化'
  detail: string
}

/** 刷新的变更影响清单（先返回、确认后才应用——不允许无提示覆盖） */
export interface CrRefreshDiff {
  /** 取数上下文回显（沿用创建时的参数快照） */
  cutoffOn: string
  standardVersionCode: string
  disciplines: string[]
  /** 问题状态取数时间：当前行值 → 刷新后的值（刷新时更新） */
  issueStateCapturedAt: { current: string; after: string }
  rowChanges: {
    before: { total: number; adopted: number; gaps: number }
    after: { total: number; adopted: number; gaps: number }
    addedTargets: string[]
    removedTargets: string[]
  }
  conclusionChanges: CrConclusionChange[]
  /** 新增缺口＝原被采用、重跑后无有效评估（结论变化的子集，单列给确认对话框） */
  newGaps: string[]
  issueChanges: CrIssueChange[]
  /** 源指纹：当前 → 重跑后 */
  sourceFingerprint: { current: string | null; after: string }
}

/** 当前采用行的轻量形态（差异计算的「前」侧） */
interface CurrentEntry {
  conclusion: string | null
  conclusionLabel: string | null
  assessmentId: number | null
  issues: CrRelatedIssueSnapshot[]
}

const currentEntriesOf = (db: Dbx, reportId: number): Map<string, CurrentEntry> => {
  const rows = db.select().from(reportAssessment).where(eq(reportAssessment.reportId, reportId)).all()
  return new Map(rows.map((row) => {
    const source = JSON.parse(row.sourceSnapshotJson) as CrSourceSnapshot
    return [row.entryKey, {
      conclusion: source.conclusion,
      conclusionLabel: source.conclusionLabel,
      assessmentId: source.assessmentId,
      issues: JSON.parse(row.relatedIssuesSnapshotJson) as CrRelatedIssueSnapshot[],
    }]
  }))
}

/** 差异计算（预览与应用共用同一份——两步看到的是同一份差异） */
function diffOf(current: Map<string, CurrentEntry>, after: CrSelectionResult, row: typeof auditReport.$inferSelect, now: string): CrRefreshDiff {
  const beforeTotals = {
    total: current.size,
    adopted: [...current.values()].filter((e) => e.assessmentId !== null).length,
    gaps: [...current.values()].filter((e) => e.assessmentId === null).length,
  }
  const afterCodes = after.targets.map((t) => t.targetItemCode)
  const afterTotals = {
    total: after.targets.length,
    adopted: after.targets.filter((t) => t.adopted !== null).length,
    gaps: after.targets.filter((t) => t.adopted === null).length,
  }
  const conclusionChanges: CrConclusionChange[] = []
  const newGaps: string[] = []
  const issueChanges: CrIssueChange[] = []
  for (const target of after.targets) {
    const before = current.get(target.targetItemCode)
    if (!before) continue
    const beforeAdopted = before.assessmentId !== null
    const afterAdopted = target.adopted !== null
    if (beforeAdopted && !afterAdopted) {
      // 新增缺口：原有有效评估、重跑后没有（评估被改判或失效）
      newGaps.push(target.targetItemCode)
      conclusionChanges.push({
        entryKey: target.targetItemCode,
        from: before.conclusion, fromLabel: before.conclusionLabel,
        to: null, toLabel: null,
        fromAssessmentId: before.assessmentId, toAssessmentId: null,
      })
    } else if (!beforeAdopted && afterAdopted) {
      // 原缺口重新覆盖（结论变化的特例：from 为空＝缺口）
      conclusionChanges.push({
        entryKey: target.targetItemCode,
        from: null, fromLabel: null,
        to: target.adopted!.conclusion, toLabel: target.adopted!.conclusionLabel,
        fromAssessmentId: null, toAssessmentId: target.adopted!.assessmentId,
      })
    } else if (beforeAdopted && afterAdopted && before.conclusion !== target.adopted!.conclusion) {
      conclusionChanges.push({
        entryKey: target.targetItemCode,
        from: before.conclusion, fromLabel: before.conclusionLabel,
        to: target.adopted!.conclusion, toLabel: target.adopted!.conclusionLabel,
        fromAssessmentId: before.assessmentId, toAssessmentId: target.adopted!.assessmentId,
      })
    }
    // 关联问题状态变化：按问题标识比对当前快照与重跑结果（新增展示／不再展示／状态变化）
    const beforeIssues = new Map(before.issues.map((i) => [i.issueId, i]))
    const afterIssues = new Map(target.relatedIssues.map((i) => [i.issueId, i]))
    for (const [issueId, issue] of afterIssues) {
      const existed = beforeIssues.get(issueId)
      if (!existed) {
        issueChanges.push({ entryKey: target.targetItemCode, issueId, number: issue.number, kind: '新增展示', detail: `问题 ${issue.number} 当前未关闭且未撤销，将进入关联问题快照` })
      } else if (existed.status !== issue.status) {
        issueChanges.push({ entryKey: target.targetItemCode, issueId, number: issue.number, kind: '状态变化', detail: `问题 ${issue.number} 办理状态从「${existed.status}」变为「${issue.status}」` })
      }
    }
    for (const [issueId, issue] of beforeIssues) {
      if (!afterIssues.has(issueId)) {
        issueChanges.push({ entryKey: target.targetItemCode, issueId, number: issue.number, kind: '不再展示', detail: `问题 ${issue.number} 已关闭或撤销，将退出关联问题快照（历史保护：本报告快照随之更新，已定稿报告不受影响）` })
      }
    }
  }
  return {
    cutoffOn: after.context.cutoffOn,
    standardVersionCode: after.context.standardVersionCode,
    disciplines: after.context.disciplines,
    issueStateCapturedAt: { current: row.issueStateCapturedAt, after: now },
    rowChanges: {
      before: beforeTotals,
      after: afterTotals,
      addedTargets: afterCodes.filter((code) => !current.has(code)),
      removedTargets: [...current.keys()].filter((code) => !afterCodes.includes(code)),
    },
    conclusionChanges,
    newGaps,
    issueChanges,
    sourceFingerprint: { current: row.sourceFingerprint, after: fingerprintOf(after.targets) },
  }
}

/**
 * 刷新取数·差异预览（CR-11 第一步）：按报告的取数参数快照重跑引擎，现算变更影响清单返回——
 * 不写任何行（「字段撑不住」清单第 3 条：取数差异现算展示不入库）。
 */
export function refreshCrDiffPreview(db: Dbx, reportId: number, now: string): CrRefreshDiff {
  const row = loadCrReportOrThrow(db, reportId)
  const params = parseStoredParameters(row)
  const after = runSelection(db, engineParamsOf(params, now))
  return diffOf(currentEntriesOf(db, row.id), after, row, now)
}

/**
 * 刷新取数·确认应用（CR-11 第二步）：重跑引擎→删除并重建采用行——body_json（人工正文）不动、
 * 逐条 supplemental_note（补充说明）按 entryKey（条目键）匹配保留（不提示不覆盖人工编辑）；
 * selection_trace_json（轨迹）、coverage_snapshot_json（覆盖快照）、source_fingerprint（源指纹）与
 * issue_state_captured_at（问题状态取数时间）随刷新更新；updated_revision（修订版本）加一；
 * 记 refreshed 业务事件。只对该期当前草稿开放（已定稿/已废弃草稿给可读拒绝）。
 */
export function applyCrRefresh(db: Dbx, actor: ReportActor, reportId: number, now: string): { updatedRevision: number; diff: CrRefreshDiff } {
  const row = loadCrReportOrThrow(db, reportId)
  assertEditableDraft(db, row)
  const params = parseStoredParameters(row)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const after = runSelection(d, engineParamsOf(params, now))
    const current = currentEntriesOf(d, row.id)
    const diff = diffOf(current, after, row, now)
    // 补充说明按条目键保留（CR-11：刷新不覆盖人工编辑——正文列 body_json 整列不动）
    const noteByKey = new Map(
      d.select({ entryKey: reportAssessment.entryKey, note: reportAssessment.supplementalNote })
        .from(reportAssessment).where(eq(reportAssessment.reportId, row.id)).all()
        .map((r) => [r.entryKey, r.note]),
    )
    d.delete(reportAssessment).where(eq(reportAssessment.reportId, row.id)).run()
    const entries = buildEntryValues(d, after)
    if (entries.length) {
      d.insert(reportAssessment).values(entries.map((entry) => ({
        reportId: row.id,
        reportType: 'conformance',
        ...entry,
        supplementalNote: noteByKey.get(entry.entryKey) ?? null,
      }))).run()
    }
    const coverage = aggregateCoverage(d, engineParamsOf(params, now))
    const updated = d.update(auditReport).set({
      selectionTraceJson: JSON.stringify(after),
      coverageSnapshotJson: JSON.stringify({ overall: coverage.overall, groups: coverage.groups }),
      sourceFingerprint: diff.sourceFingerprint.after,
      issueStateCapturedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(eq(auditReport.id, row.id)).run()
    if (updated.changes === 0) reject('报告状态已变化，请刷新后重试')
    recordReportEvent(d, {
      reportId: row.id, revisionNo: row.revisionNo, action: 'refreshed', actor, now,
      snapshot: {
        rowChanges: diff.rowChanges,
        conclusionChangeCount: diff.conclusionChanges.length,
        newGaps: diff.newGaps,
        issueChangeCount: diff.issueChanges.length,
        preservedNotes: [...noteByKey.keys()].filter((key) => noteByKey.get(key) !== null && noteByKey.get(key) !== '').length,
      },
    })
    return { updatedRevision: row.updatedRevision + 1, diff }
  })
}

// ---------- 定稿（CR-12/15、CR-13/14：唯一全列处在规格「CR（符合性报告）定稿与历史版本（工单 04）」节） ----------

/** 定稿入参（接口层透传 body；只有乐观锁一个键） */
export interface FinalizeCrInput {
  /** 乐观锁：调用方看到的修订版本号；与当前不符给可读冲突（接口 400） */
  updatedRevision?: unknown
}

/** warnings_snapshot_json（警示快照）在定稿后定格的形状（创建时写 '[]'——解析须宽松，坏形状按无快照处理） */
export interface CrWarningsSnapshot {
  finalizedAt: string
  finalizedBy: { id: number; account: string; displayName: string }
  /** 覆盖缺口清单（定稿时点的缺口条款编号——不拦截，仅定格提示） */
  gapEntryKeys: string[]
  /** 源指纹比对：定稿时现算与报告指纹不一致为 true（不拦截——确认记录第 15 项） */
  sourceChanged: boolean
  /** 定稿时刻按取数参数现算的指纹（与行内 source_fingerprint〔源指纹〕分别表示——后者从采用行重算定格） */
  fingerprintAtFinalize: string | null
  /** 可读提示条目（缺口与源变化的定稿时刻文案——页面据此回显「当时提示了什么」） */
  notes: string[]
}

/** 解析警示快照；非定稿形状（创建时的 '[]' 或坏值）返回 null */
function parseWarnings(json: string): CrWarningsSnapshot | null {
  try {
    const parsed = JSON.parse(json) as Partial<CrWarningsSnapshot>
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      && typeof parsed.finalizedAt === 'string' && parsed.finalizedBy !== null && typeof parsed.finalizedBy === 'object'
      && Array.isArray(parsed.gapEntryKeys) && typeof parsed.sourceChanged === 'boolean') {
      return {
        finalizedAt: parsed.finalizedAt,
        finalizedBy: parsed.finalizedBy,
        gapEntryKeys: parsed.gapEntryKeys.filter((k): k is string => typeof k === 'string'),
        sourceChanged: parsed.sourceChanged,
        fingerprintAtFinalize: typeof parsed.fingerprintAtFinalize === 'string' ? parsed.fingerprintAtFinalize : null,
        notes: Array.isArray(parsed.notes) ? parsed.notes.filter((n): n is string => typeof n === 'string') : [],
      }
    }
  } catch { /* 宽松：坏形状按无警示快照处理 */ }
  return null
}

/** 源指纹比对结果（CR-14：已定稿报告打开与新建修订时现算——不一致提示，不改写内容） */
export interface CrSourceChange {
  /** true＝现算指纹与报告指纹不一致（源数据已变化）；null＝无法现算（原因见 note） */
  changed: boolean | null
  /** 报告行内定格的指纹 */
  stored: string | null
  /** 现算指纹（比对失败为 null） */
  current: string | null
  /** 提示文案（changed 为 true 或比对失败时有值） */
  note: string | null
}

/** 现算源指纹并与报告行内指纹比对（CR-14）：只对已定稿形态（final〔有效〕与 historical〔历史〕）现算——
 *  草稿的源变化走刷新取数的差异预览；比对按报告自己的取数参数快照跑引擎（同一口径才可比）。
 *  现算失败不抛（读模型不因比对故障打不开）——changed 置 null、原因放 note */
function sourceChangeOf(db: Dbx, row: typeof auditReport.$inferSelect, now: string): CrSourceChange | null {
  if (row.status !== 'final' && row.status !== 'historical') return null
  const current = currentFingerprintOf(db, row, now)
  if (current === null)
    return { changed: null, stored: row.sourceFingerprint, current: null, note: '无法现算源比对（参数快照坏形状或引擎拒绝）' }
  return current === row.sourceFingerprint
    ? { changed: false, stored: row.sourceFingerprint, current, note: null }
    : {
      changed: true, stored: row.sourceFingerprint, current,
      note: '源数据已变化，需新修订或重新汇编（已定稿内容不改写）',
    }
}

/** 定稿结果（接口响应与测试断言用） */
export interface FinalizedCrReport {
  reportId: number
  revisionNo: number
  finalizedAt: string
  /** 本次定稿把哪一修订从 final（有效）转成了 historical（历史）；该期首次定稿为 null */
  previousFinalRevisionNo: number | null
  /** 定稿时定格的警示快照（缺口清单与源变化提示的回显） */
  warnings: CrWarningsSnapshot
}

/**
 * 定稿 CR（符合性报告）（工单 04 验收「定稿事务」条，CR-12/15、设计 8.3 与第 10 节事务边界）：
 * 乐观锁核对（事务外先核、事务内复核——跨进程并发时第一道闸）→基础字段完整性（报告名称、公司资料、
 * 声明正文非空——缺项逐项报出、400 可读；覆盖缺口与源变化不在此列，只进警示快照、不拦截）→
 * 缺口清单与源指纹比对定格 warnings_snapshot_json（警示快照：缺口条款、比对提示、定稿人、时间）→
 * 写 finalized_by/finalized_at→原 final（有效）修订转 historical（历史）→当前草稿转 final（有效），
 * **同一事务**。并发口径（R11（第 11 轮）勘正）：同一份草稿重复定稿被事务内复核先拦为可读 400；
 * 跨草稿并发定稿＝后到者生效、先到者转历史（每期一份有效不变）；uq_report_period_final 部分唯一
 * 索引是兜底闸——真撞索引时事务外的捕获把数据库异常转可读 400（ck_report_final_complete 库层
 * 兜底定稿人时间齐写）。定稿不改采用行与正文
 * （内容冻结），source_fingerprint（源指纹）从采用行重算定格（行集是定稿内容的真源）。
 * 定稿记业务事件（对象类型 audit_report，动作 finalized）。
 */
export function finalizeCrReport(db: Dbx, actor: ReportActor, reportId: number, input: FinalizeCrInput, now: string): FinalizedCrReport {
  const updatedRevision = Number(input.updatedRevision)
  if (!Number.isInteger(updatedRevision) || updatedRevision <= 0)
    reject(`修订版本号（updated_revision）必须是正整数，收到「${String(input.updatedRevision)}」`)
  const row = loadCrReportOrThrow(db, reportId)
  assertEditableDraft(db, row) // 非草稿（已定稿/历史）与已废弃草稿都给可读拒绝（400）
  if (updatedRevision !== row.updatedRevision)
    reject(`内容已被他人更新（你看到的是第 ${updatedRevision} 版，当前已是第 ${row.updatedRevision} 版）——请刷新后重试`)

  try {
    return finalizeInTransaction(db, actor, reportId, updatedRevision, now)
  } catch (error) {
    // 兜底闸的可读化（R11（第 11 轮）存疑①处置）：事务内先降级原 final 再定稿，正常路径撞不到
    // uq_report_period_final；若因并发竞态或数据异常真撞索引，把数据库异常转可读 400——不裸抛 500
    if (error instanceof Error && /UNIQUE constraint failed:\s*(?:main\.)?audit_report/i.test(error.message))
      reject('同注册期已存在另一份有效定稿（并发定稿竞态）——请刷新列表后重试')
    throw error
  }
}

/** 定稿的事务体（与 finalizeCrReport 拆开只为兜底闸可读化——事务本体不感知） */
function finalizeInTransaction(db: Dbx, actor: ReportActor, reportId: number, updatedRevision: number, now: string): FinalizedCrReport {
  return db.transaction((tx) => {
    const d = asDb(tx)
    // 事务内复核：状态、当前草稿与乐观锁（同进程串行打不到这里，跨进程并发时第一道闸；
    // 即便绕过，uq_report_period_final 部分唯一索引兜底第二道）
    const [fresh] = d.select().from(auditReport).where(eq(auditReport.id, reportId)).limit(1).all()
    if (!fresh) throw new CrReportNotFound(`报告 ${reportId} 不存在`)
    assertEditableDraft(d, fresh)
    if (fresh.updatedRevision !== updatedRevision)
      reject(`报告状态已变化（你看到的是第 ${updatedRevision} 版，当前已是第 ${fresh.updatedRevision} 版）——请刷新后重试`)

    // 基础字段完整性（设计 8.3「基础正文、公司和声明仍需完整」）：缺项逐项报出、不拼接后续步骤；
    // 覆盖缺口与源变化不拦截（确认记录第 15 项）——它们只进警示快照
    const body = parseBody(fresh.bodyJson)
    const company = JSON.parse(fresh.companySnapshotJson) as Record<string, unknown>
    const missing: string[] = []
    if (!fresh.name.trim()) missing.push('报告名称为空')
    // 公司名称必填（CR-15「公司……完整」）；字段表与旧同义键兼容见 shared/utils/company-info.ts
    if (Object.keys(company).length === 0) missing.push('公司资料快照为空（在「正文编辑」的公司资料里填写，或先在注册期里维护公司信息）')
    else if (!hasCompanyName(company)) missing.push('公司资料缺少公司名称（在「正文编辑」的公司资料里填写）')
    if (body.declarationText === null || !body.declarationText.trim()) missing.push('符合性声明正文为空（正文编辑页签可补）')
    if (missing.length > 0) reject(`定稿前基础字段须完整——${missing.join('；')}`)

    // 警示快照原料：缺口清单（当前采用行的三空行）＋源指纹比对（按取数参数快照现算引擎）
    const entries = d.select().from(reportAssessment).where(eq(reportAssessment.reportId, reportId))
      .orderBy(asc(reportAssessment.entryKey)).all()
    const gapEntryKeys = entries.filter((e) => e.assessmentId === null).map((e) => e.entryKey)
    let currentFingerprint: string | null = null
    let sourceChanged = false
    try {
      currentFingerprint = fingerprintOf(runSelection(d, engineParamsOf(parseStoredParameters(fresh), now)).targets)
      sourceChanged = currentFingerprint !== fresh.sourceFingerprint
    } catch { /* 现算失败不拦截定稿——如实定格（fingerprintAtFinalize 为 null、sourceChanged 为 false） */ }
    const notes: string[] = []
    if (gapEntryKeys.length > 0)
      notes.push(`覆盖缺口 ${gapEntryKeys.length} 条（仅提示不拦截）：${gapEntryKeys.join('、')}——补审经计划编制新建专项条目`)
    if (sourceChanged)
      notes.push('源数据已变化（定稿时现算指纹与报告指纹不一致）——本修订按当前采用行定稿，变化内容经新修订或重新汇编体现')
    const warnings: CrWarningsSnapshot = {
      finalizedAt: now,
      finalizedBy: { id: actor.id, account: actor.account, displayName: actor.displayName ?? actor.account },
      gapEntryKeys, sourceChanged, fingerprintAtFinalize: currentFingerprint, notes,
    }

    // 原 final（有效）修订转 historical（历史）——先降级再定稿（uq_report_period_final 要求
    // 同注册期至多一份 final；两态转换同一事务，任一步失败整体回滚）
    const [previousFinal] = d.select({ id: auditReport.id, revisionNo: auditReport.revisionNo }).from(auditReport)
      .where(and(
        eq(auditReport.registrationPeriodId, fresh.registrationPeriodId as number),
        eq(auditReport.reportType, 'conformance'),
        eq(auditReport.status, 'final'),
      )).limit(1).all()
    if (previousFinal) {
      d.update(auditReport).set({ status: 'historical' }).where(eq(auditReport.id, previousFinal.id)).run()
    }

    // 当前草稿转 final（有效）：定稿人/时间齐写、警示快照定格、源指纹从采用行重算定格
    d.update(auditReport).set({
      status: 'final',
      finalizedBy: actor.id,
      finalizedAt: now,
      warningsSnapshotJson: JSON.stringify(warnings),
      sourceFingerprint: fingerprintOfRows(entries),
    }).where(eq(auditReport.id, reportId)).run()

    recordReportEvent(d, {
      reportId, revisionNo: fresh.revisionNo, action: 'finalized', actor, now,
      snapshot: {
        previousFinalRevisionNo: previousFinal?.revisionNo ?? null,
        gapCount: gapEntryKeys.length,
        sourceChanged,
        fingerprintAtFinalize: currentFingerprint,
      },
    })
    return {
      reportId, revisionNo: fresh.revisionNo, finalizedAt: now,
      previousFinalRevisionNo: previousFinal?.revisionNo ?? null,
      warnings,
    }
  })
}

// ---------- 正文独立保存（CR-10：乐观锁；评估源字段无编辑入口） ----------

/** 正文保存的入参（省略的键＝本次不动；没有结论/日期等评估源字段的键——修正回来源办理） */
export interface UpdateCrBodyInput {
  /** 乐观锁：调用方看到的修订版本号；与当前不符给可读冲突（接口 400） */
  updatedRevision?: unknown
  /** 符合性声明正文（可清空——定稿完整性校验在工单 04） */
  declarationText?: unknown
  /** 运行概况正文 */
  overviewText?: unknown
  /** 公司资料快照（自由对象） */
  companySnapshot?: unknown
  /** 机队列表（字符串数组，可增删） */
  fleet?: unknown
  /** 逐条补充说明（条目键 → 文本；传 null 清空） */
  supplementalNotes?: unknown
  /** 为真时取 report_output 当前值重新快照输出参数（草稿可显式「套用当前参数」——PDF-03） */
  applyCurrentOutput?: unknown
}

/** 可空长文本的校验（声明与运行概况共用）：null/undefined＝清空或不动、字符串限长 */
function optionalText(raw: unknown, current: string | null, label: string, max: number, keepOnUndefined: boolean): string | null {
  if (raw === undefined) return keepOnUndefined ? current : null
  if (raw === null) return null
  if (typeof raw !== 'string') reject(`${label}必须是文本或空`)
  if (raw.length > max) reject(`${label}不能超过 ${max} 字（当前 ${raw.length} 字）`)
  return raw
}

/**
 * 保存 CR（符合性报告）正文（工单 03 验收「编辑」条）：声明、运行概况正文、公司资料快照、机队列表、
 * 逐条补充说明与输出参数（applyCurrentOutput（套用当前输出参数）为真时取 report_output 当前值）。
 * 保存带 updated_revision（修订版本）乐观校验（不符给可读冲突）；只对该期当前草稿开放。
 * 评估源字段（结论、实际日期、审计员、参考文件、成熟度等）没有编辑入口——输入形状里就没有这些键，
 * 多传的未知键一律忽略（确需修正回来源办理：退回补充等既有链路）。
 */
export function updateCrBody(db: Dbx, actor: ReportActor, reportId: number, input: UpdateCrBodyInput, now: string)
  : { updatedRevision: number } {
  const row = loadCrReportOrThrow(db, reportId)
  assertEditableDraft(db, row)
  const updatedRevision = Number(input.updatedRevision)
  if (!Number.isInteger(updatedRevision) || updatedRevision <= 0)
    reject(`修订版本号（updated_revision）必须是正整数，收到「${String(input.updatedRevision)}」`)
  if (updatedRevision !== row.updatedRevision)
    reject(`内容已被他人更新（你看到的是第 ${updatedRevision} 版，当前已是第 ${row.updatedRevision} 版）——请刷新后重试`)

  const body = parseBody(row.bodyJson)
  const declarationText = optionalText(input.declarationText, body.declarationText, '符合性声明正文', TEXT_MAX, true)
  const overviewText = optionalText(input.overviewText, body.overviewText, '运行概况正文', TEXT_MAX, true)

  // 公司资料快照：自由对象（封面公司资料——正式编号、证书等属阶段待办，不预置键）
  let companySnapshot = JSON.parse(row.companySnapshotJson) as Record<string, unknown>
  if (input.companySnapshot !== undefined) {
    if (input.companySnapshot === null || typeof input.companySnapshot !== 'object' || Array.isArray(input.companySnapshot))
      reject('公司资料快照必须是 JSON（JavaScript 对象表示法）对象')
    companySnapshot = input.companySnapshot as Record<string, unknown>
  }

  // 机队列表：字符串数组（每条非空、限长限条数）
  let fleet = body.fleet
  if (input.fleet !== undefined) {
    if (input.fleet === null) fleet = []
    else {
      if (!Array.isArray(input.fleet)) reject('机队列表必须是字符串数组（每条一架/一型，可增删）')
      const cleaned: string[] = []
      for (const entry of input.fleet) {
        if (typeof entry !== 'string' || !entry.trim()) reject('机队条目必须是非空文本（空条目请直接删除）')
        const text = entry.trim()
        if (text.length > FLEET_MAX_LEN) reject(`机队条目不能超过 ${FLEET_MAX_LEN} 字（当前 ${text.length} 字）`)
        cleaned.push(text)
      }
      if (cleaned.length > FLEET_MAX_ITEMS) reject(`机队条目不能超过 ${FLEET_MAX_ITEMS} 条（当前 ${cleaned.length} 条）`)
      fleet = cleaned
    }
  }

  // 逐条补充说明：条目键必须落在该报告的采用行上；文本限长（与源评估分开——CR-10）
  const notesPatch = new Map<string, string | null>()
  if (input.supplementalNotes !== undefined && input.supplementalNotes !== null) {
    if (typeof input.supplementalNotes !== 'object' || Array.isArray(input.supplementalNotes))
      reject('逐条补充说明必须是「条目键 → 文本」的对象')
    const known = new Set(
      db.select({ entryKey: reportAssessment.entryKey }).from(reportAssessment)
        .where(eq(reportAssessment.reportId, row.id)).all().map((r) => r.entryKey),
    )
    for (const [key, value] of Object.entries(input.supplementalNotes as Record<string, unknown>)) {
      if (!known.has(key)) reject(`逐条补充说明的条目键「${key}」不在本报告的条款行里——补充说明只能挂在已汇编的条款上`)
      if (value === null || value === undefined) notesPatch.set(key, null)
      else if (typeof value !== 'string') reject(`条目「${key}」的补充说明必须是文本或空`)
      else if (value.length > NOTE_MAX) reject(`条目「${key}」的补充说明不能超过 ${NOTE_MAX} 字（当前 ${value.length} 字）`)
      else notesPatch.set(key, value)
    }
  }

  const applyCurrentOutput = input.applyCurrentOutput === true
  return db.transaction((tx) => {
    const d = asDb(tx)
    // 套用当前输出参数（草稿可显式套用——PDF-03：全局配置变化不自动改已定稿报告）
    let outputParametersJson: string | null = null
    if (applyCurrentOutput) {
      const setting = readReportOutputSetting(d)
      outputParametersJson = setting === null
        ? '{}'
        : JSON.stringify({ settingRevisionNo: setting.revisionNo, value: setting.value })
    }
    d.update(auditReport).set({
      bodyJson: JSON.stringify({ declarationText, overviewText, fleet } satisfies CrBody),
      companySnapshotJson: JSON.stringify(companySnapshot),
      ...(outputParametersJson !== null ? { outputParametersJson } : {}),
      updatedRevision: row.updatedRevision + 1,
    }).where(eq(auditReport.id, row.id)).run()
    for (const [entryKey, note] of notesPatch) {
      d.update(reportAssessment).set({ supplementalNote: note })
        .where(and(eq(reportAssessment.reportId, row.id), eq(reportAssessment.entryKey, entryKey))).run()
    }
    // 正文编辑不记业务事件（规格「操作日志」节清单里没有它——汇编/刷新/定稿才记）
    return { updatedRevision: row.updatedRevision + 1 }
  })
}

// ---------- 章节预览（CR-09：八章节照模板快照渲染） ----------

/** 审计员名册的一行（app_user 档案＋有效授权；等级仅档案展示——确认记录第 30 项） */
export interface CrRosterRow {
  userId: number
  displayName: string
  jobTitle: string | null
  auditorGrade: string | null
  organizationName: string | null
  authorizations: { disciplineCode: string; disciplineName: string; validFrom: string; validUntil: string }[]
}

/** 预览的逐条 ISARP（IOSA 标准与建议措施）表一行 */
export interface CrPreviewEntry {
  entryKey: string
  nature: string
  disciplineCode: string
  conclusionLabel: string | null
  assessedOn: string | null
  assigneeName: string | null
  comment: string | null
  notApplicableReason: string | null
  referenceDocuments: string[]
  supplementalNote: string | null
  mappingId: number | null
  openIssueCount: number
  /** 数据库引用（对拍样例 Table 1.2〔viii〕）：采用行的评估标识＋任务编号承载 */
  dbReference: string | null
}

/** 预览的「问题与整改状态」一行（跨条款按问题标识去重） */
export interface CrPreviewIssue {
  issueId: number
  number: string
  category: string | null
  discoveredOn: string
  dueOn: string | null
  status: string
  adjustedRiskLevel: number | null
  targetCodes: string[]
}

/** 预览装配的结果（八章节——顺序与显示照模板快照） */
export interface CrPreview {
  sections: { key: ReportSectionKey; label: string; sortOrder: number; visible: boolean }[]
  cover: {
    reportName: string
    periodCode: string
    periodName: string
    startsOn: string
    endsOn: string
    standardVersionCode: string
    language: 'zh' | 'en'
    revisionNo: number
    statusLabel: string
    assessmentCutoffOn: string
    createdAt: string
    /** 定稿信息（草稿态为占位 null——定稿后补齐，工单 04） */
    finalizedAt: string | null
    finalizedBy: string | null
    company: Record<string, unknown>
  }
  declaration: {
    text: string | null
    /** 声明图片占位说明（附件经 file_link 用途 declaration〔声明图片〕——本票不建上传，如实占位） */
    note: string
  }
  roster: CrRosterRow[]
  overview: {
    companySnapshot: Record<string, unknown>
    overviewText: string | null
    fleet: string[]
  }
  references: string[]
  assessments: CrPreviewEntry[]
  issues: CrPreviewIssue[]
  coverage: { overall: Record<string, unknown>; groups: unknown[] } | null
}

/** 审计员名册装配：有效授权（status＝active〔有效〕且 asOf 当日在有效期内的授权）持有人；
 *  asOf 取报告的问题状态取数时间当日（issue_state_captured_at——名册与问题状态同一次取数口径，
 *  刷新时随之更新） */
function buildRoster(db: Dbx, asOf: string): CrRosterRow[] {
  const grants = db.select({ grant: auditorAuthorization, user: appUser, org: organization })
    .from(auditorAuthorization)
    .innerJoin(appUser, eq(auditorAuthorization.userId, appUser.id))
    .leftJoin(organization, eq(appUser.organizationId, organization.id))
    .where(eq(auditorAuthorization.status, 'active')).all()
  const valid = grants.filter(({ grant }) => grant.validFrom <= asOf && asOf <= grant.validUntil)
  const byUser = new Map<number, CrRosterRow>()
  for (const { grant, user, org } of valid) {
    const row = byUser.get(user.id) ?? {
      userId: user.id,
      displayName: user.displayName,
      jobTitle: user.jobTitle,
      auditorGrade: user.auditorGrade,
      organizationName: org?.name ?? null,
      authorizations: [],
    }
    row.authorizations.push({
      disciplineCode: grant.disciplineCode,
      disciplineName: DISCIPLINE_NAMES[grant.disciplineCode as keyof typeof DISCIPLINE_NAMES] ?? grant.disciplineCode,
      validFrom: grant.validFrom,
      validUntil: grant.validUntil,
    })
    byUser.set(user.id, row)
  }
  return [...byUser.values()].map((row) => ({
    ...row,
    authorizations: row.authorizations.sort((a, z) => a.disciplineCode.localeCompare(z.disciplineCode)),
  })).sort((a, z) => a.userId - z.userId)
}

/**
 * 章节预览装配（工单 03 验收「章节预览」条）：八章节照模板快照渲染——封面（注册期、公司、版本、定稿信息
 * 占位）、符合性声明（正文＋声明图片占位）、审计员名册（有效授权者）、运行概况与机队（公司资料快照＋
 * 正文＋机队）、参考文件（各条款参考文件汇聚去重）、逐条 ISARP（IOSA 标准与建议措施）表、问题与整改
 * 状态（跨条款去重）、覆盖校验（创建/刷新时的引擎聚合快照）。任何状态可读。
 */
export function getCrPreview(db: Dbx, reportId: number): CrPreview {
  const detail = getCrReportDetail(db, reportId)
  // 定稿人从报告行回查（finalized_by 只在 final〔有效〕/historical〔历史〕态非空——工单 04 写入）
  const finalizedById = db.select({ fid: auditReport.finalizedBy }).from(auditReport)
    .where(eq(auditReport.id, reportId)).limit(1).all()[0]?.fid ?? null
  const [finalizer] = finalizedById !== null
    ? db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, finalizedById)).limit(1).all()
    : []
  const rosterAsOf = chinaDateOf(detail.report.issueStateCapturedAt)
  const references = [...new Set(detail.entries.flatMap((entry) => entry.source.referenceDocuments))].sort((a, z) => a.localeCompare(z))
  const issueAgg = new Map<number, CrPreviewIssue>()
  for (const entry of detail.entries) {
    for (const issue of entry.relatedIssues) {
      const existing = issueAgg.get(issue.issueId)
      if (existing) existing.targetCodes.push(entry.entryKey)
      else issueAgg.set(issue.issueId, {
        issueId: issue.issueId,
        number: issue.number,
        category: issue.category,
        discoveredOn: issue.discoveredOn,
        dueOn: issue.dueOn,
        status: issue.status,
        adjustedRiskLevel: issue.adjustedRiskLevel,
        targetCodes: [entry.entryKey],
      })
    }
  }
  return {
    sections: detail.template.sections,
    cover: {
      reportName: detail.report.name,
      periodCode: detail.report.periodCode,
      periodName: detail.report.periodName,
      startsOn: detail.report.startsOn,
      endsOn: detail.report.endsOn,
      standardVersionCode: detail.params.standardVersionCode,
      language: detail.report.language,
      revisionNo: detail.report.revisionNo,
      statusLabel: detail.report.statusLabel,
      assessmentCutoffOn: detail.report.assessmentCutoffOn,
      createdAt: detail.report.createdAt,
      finalizedAt: detail.report.finalizedAt,
      finalizedBy: finalizer?.displayName ?? null,
      company: detail.companySnapshot,
    },
    declaration: {
      text: detail.body.declarationText,
      note: '声明的签字盖章图片作为独立附件管理，不合并进报告正文（是否合并属正式报送规范，待公司确认）',
    },
    roster: buildRoster(db, rosterAsOf),
    overview: {
      companySnapshot: detail.companySnapshot,
      overviewText: detail.body.overviewText,
      fleet: detail.body.fleet,
    },
    references,
    assessments: detail.entries.map((entry) => ({
      entryKey: entry.entryKey,
      nature: entry.source.nature,
      disciplineCode: entry.source.disciplineCode,
      conclusionLabel: entry.source.conclusionLabel,
      assessedOn: entry.source.assessedOn,
      assigneeName: entry.source.assigneeName,
      comment: entry.source.comment,
      notApplicableReason: entry.source.notApplicableReason,
      referenceDocuments: entry.source.referenceDocuments,
      supplementalNote: entry.supplementalNote,
      mappingId: entry.source.mappingId,
      openIssueCount: entry.relatedIssues.length,
      dbReference: entry.source.taskCode !== null ? `评估 ${entry.source.assessmentId ?? '—'}／任务 ${entry.source.taskCode}` : null,
    })),
    issues: [...issueAgg.values()].sort((a, z) => a.discoveredOn === z.discoveredOn
      ? a.issueId - z.issueId
      : (a.discoveredOn < z.discoveredOn ? -1 : 1)),
    coverage: detail.coverage,
  }
}

// ---------- 汇编向导的模板适用版本提示（判定复用工单 01 模板服务——不拦截） ----------

/** 按注册期与模板算适用版本提示（汇编向导选完两者后显示；不一致有提示、不拦截） */
export function crAssemblyHint(db: Dbx, periodId: number, templateId: number): string | null {
  if (!Number.isInteger(periodId) || periodId <= 0) reject(`注册期标识必须是正整数，收到「${String(periodId)}」`)
  if (!Number.isInteger(templateId) || templateId <= 0) reject(`报告模板修订标识必须是正整数，收到「${String(templateId)}」`)
  const [period] = db.select().from(registrationPeriod).where(eq(registrationPeriod.id, periodId)).limit(1).all()
  if (!period) throw new CrReportNotFound(`注册期 ${periodId} 不存在`)
  const [version] = db.select({ code: standardVersion.code }).from(standardVersion)
    .where(eq(standardVersion.id, period.standardVersionId)).limit(1).all()
  let template: ReturnType<typeof getReportTemplateRevision>
  try {
    template = getReportTemplateRevision(db, templateId)
  } catch (error) {
    if (error instanceof ReportTemplateNotFound) throw new CrReportNotFound(error.message)
    throw error
  }
  return templateApplicabilityHint(template.applicableStandardVersionCode, version?.code ?? '')
}
