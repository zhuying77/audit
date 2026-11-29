// 数据分析看板的统计服务（M4（里程碑 4，报告）工单 08，ANALYSIS-01—06、义务①②、D10）：
// 口径唯一全列处＝.scratch/report-m4/spec.md「数据分析看板（工单 08）」节，此处只摘服务侧行为：
// - 四组统计全部现算读事实、不建统计台账（「字段撑不住」清单第 6 条；设计 8.3「不另建统计台账」；
//   2.5「当前状态统计」——不自动等同某个历史日期的状态快照）：
//   ① trend（不符合项趋势，6.3.1）：按 issue.discovered_on（发现日期）按月统计新增问题数；样本＝
//      ledger_status='registered'（正式入账——该取值天然排除 withdrawn（已撤销）与 draft（草稿）两种
//      台账状态，即 D10 的「registered 且非 withdrawn」）；发现项/观察项分列（ANALYSIS-03）；每行一个问题
//      行、按唯一问题标识去重（issue.id 唯一——装载后再按标识去重一道，防意外重复计数）；关闭不减少
//      历史发现数（只按发现日期聚合、不看办理状态）；撤销问题单独计数、不入趋势（totals.withdrawnCount）；
//   ② repeatTop（重复问题 TOP10（前十），6.3.2、确认记录第 17 项）：同一标准条款（问题经评估的
//      standard_item_id）在 ≥2 个不同任务出现→「重复候选」；按涉及任务数、问题次数降序前 10（同数按
//      条款编号升序稳定排序）；自制/临时项无条款引用天然排除（standard_item_id 为空不参评）；结果恒带
//      「重复候选——不据此推断事实或根因相同」标注文案；
//   ③ closingStats（平均关闭天数＋整改关闭率，6.3.3、2.5、确认记录第 18 项、D10）：默认已关闭发现项
//      （closed_at 非空、非撤销）、按关闭日期区间筛选（closed_at 是时间串，按中国时区日历日比对）、
//      发现至关闭自然日（discovered_on→关闭日）、不扣延期；可另选观察项；未关闭不进入均值（另行展示
//      当前未关闭数量与按责任单位分组的积压）；整改关闭率区块＝同一样本域（类别与维度筛选一致、
//      不受关闭日期区间影响——当前状态口径，2.5「当前状态统计」）已关闭/（已关闭＋当前未关闭）；
//      分母为零显示「—（无问题样本）」，不显示 0% 或 100%；中位数不做（需求只确认平均）；
//   ④ coverageView（审计覆盖率，6.3.4）：包一层工单 02 引擎的 aggregateCoverage（按注册期、适用标准
//      版本、统计截止日、专业维度分组）——不得另写第二套取数（设计 8.3「查询统一事实」）；未覆盖条款
//      查询与最近有效评估追溯（下钻到评估行——采用行的评估标识＋实例，点击经页面进评估页）；补审安排
//      入口由页面链至计划编制页提示「新建专项条目」，本服务不自动生成任务（设计 8.4）；非完整标准库
//      提示按目标版本实际入库的专业分册现算（缺哪些适用专业就提示哪些——ANALYSIS-06 不以完整库误导）；
// - 筛选（ANALYSIS-02）：时间（发现区间/关闭区间）、责任单位、审计类型、问题类别、检查项来源；
//   不适用的维度不显示为有效筛选（页面按面板取舍：TOP10（前十）页不设来源筛选——只有标准项参评）；
// - 下钻（ANALYSIS-04）：图表与排名点击→来源明细表（问题、条款、评估或任务记录——含编号与关键字段）
//   →进一步打开对应详情页（页面拼路由；明细行带 executionId（实例）/taskId（任务）定位键）；
// - 导出（ANALYSIS-05）：buildAnalysisExportSheet 组装工单 06 exportAnalysisExcel 的入参（列＋行＋口径
//   说明头；全部授权明细、不限当前分页）；权限闸 report.export 与 analysis.export 操作日志都在工单 06
//   的导出函数里复核与落。
// 「今天」「截至」全部由调用方传 now（零时区时间串）换算中国时区日历日（测试可固定日期）。
// 报错走共用映射口径：筛选值不合法 400（AnalysisRejected）、注册期或条款不存在 404（AnalysisNotFound），
// 原因放消息（接口层经 domainResult 转响应）。
import { asc, eq, inArray } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  assessment, auditItem, auditPlanEntry, auditTask, checklistExecution, issue,
  organization, registrationPeriod, standardVersion,
} from '../db/schema'
import {
  aggregateCoverage, CrEngineNotFound, CrEngineRejected, type CrCoverageAggregate, type CrSelectionParams,
} from './cr-selection-engine'
import { APPLICABLE_DISCIPLINES, DISCIPLINE_CODES, DISCIPLINE_NAMES, type DisciplineCode } from './disciplines'
import { chinaDateOf, isValidCalendarDate } from '#shared/utils/china-date'
import { daysBetween } from './plan-derivation'
import { AUDIT_TYPES } from './plan-service'
import { ISSUE_STATUS_LABELS } from './issue-labels'
import {
  AUDIT_TYPE_LABELS, COVERAGE_CATEGORY_LABELS, NO_CLOSING_SAMPLE_LABEL, REPEAT_CANDIDATE_NOTICE, SOURCE_TYPE_LABELS,
} from './analysis-labels'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

/** 筛选值不合法（接口层转 400，原因放响应体 message） */
export class AnalysisRejected extends Error {}
/** 注册期或目标条款不存在（接口层转 404） */
export class AnalysisNotFound extends Error {}

function reject(message: string): never {
  throw new AnalysisRejected(message)
}

// 词表与常量在 analysis-labels.ts（零依赖单文件——页面与服务共用同一份）。此处不转出：转出会与
// analysis-labels 在 Nuxt（前端框架）服务端自动导入里按名撞重名（portal-service 对 plan-derivation
// 同款先例的说明）——需要词表的消费方直接从 analysis-labels 导入。

// ---------- 筛选的校验（四面板共用的统一筛选形状；页面按面板取舍显示哪些维度） ----------

/** 问题侧面板的原始筛选（接口层把查询串原样转来；服务层统一校验并给可读原因） */
export interface AnalysisIssueFilterInput {
  /** 发现日期区间（含两端，年-月-日）——趋势页的时间筛选 */
  discoveredFrom?: unknown
  discoveredTo?: unknown
  /** 关闭日期区间（含两端，年-月-日）——关闭天数页的时间筛选（closed_at 按中国时区日历日比对） */
  closedFrom?: unknown
  closedTo?: unknown
  /** 责任单位（issue.department_id） */
  departmentId?: unknown
  /** 审计类型（任务所属计划条目的 audit_type） */
  auditType?: unknown
  /** 问题类别（finding/observation）——关闭天数页是样本切换（缺省 finding），趋势页是筛选 */
  category?: unknown
  /** 检查项来源（standard/internal/temporary） */
  sourceType?: unknown
  /** 趋势下钻：发现月份（年-月，如 2027-03） */
  month?: unknown
  /** TOP10（前十）下钻：标准条款标识 */
  itemId?: unknown
}

/** 校验后的问题侧筛选 */
export interface AnalysisIssueFilter {
  discoveredFrom?: string
  discoveredTo?: string
  closedFrom?: string
  closedTo?: string
  departmentId?: number
  auditType?: string
  category?: 'finding' | 'observation'
  sourceType?: 'standard' | 'internal' | 'temporary'
  month?: string
  itemId?: number
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

/** 日期类筛选：年-月-日或空（形状从严——必须是真实日历日） */
function dateOrNull(raw: unknown, label: string): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string' || !isValidCalendarDate(raw))
    reject(`${label}必须是「年-月-日」的真实日历日（如 2027-03-15），收到「${String(raw)}」`)
  return raw
}

/** 校验问题侧筛选（缺省项＝不限；区间倒置给可读原因） */
export function normalizeAnalysisIssueFilter(raw: AnalysisIssueFilterInput): AnalysisIssueFilter {
  const filter: AnalysisIssueFilter = {}
  filter.discoveredFrom = dateOrNull(raw.discoveredFrom, '发现起始日') ?? undefined
  filter.discoveredTo = dateOrNull(raw.discoveredTo, '发现截止日') ?? undefined
  if (filter.discoveredFrom && filter.discoveredTo && filter.discoveredFrom > filter.discoveredTo)
    reject(`发现日期区间倒置：${filter.discoveredFrom} 晚于 ${filter.discoveredTo}`)
  filter.closedFrom = dateOrNull(raw.closedFrom, '关闭起始日') ?? undefined
  filter.closedTo = dateOrNull(raw.closedTo, '关闭截止日') ?? undefined
  if (filter.closedFrom && filter.closedTo && filter.closedFrom > filter.closedTo)
    reject(`关闭日期区间倒置：${filter.closedFrom} 晚于 ${filter.closedTo}`)
  if (raw.departmentId !== undefined && raw.departmentId !== null && raw.departmentId !== '') {
    const n = Number(raw.departmentId)
    if (!Number.isInteger(n) || n <= 0) reject(`责任单位标识必须是正整数，收到「${String(raw.departmentId)}」`)
    filter.departmentId = n
  }
  if (raw.auditType !== undefined && raw.auditType !== null && raw.auditType !== '') {
    if (typeof raw.auditType !== 'string' || !(AUDIT_TYPES as readonly string[]).includes(raw.auditType))
      reject(`审计类型不合法：${String(raw.auditType)}（只认 ${AUDIT_TYPES.join(' / ')}——FA（全面审计）、SA（系统审计）、SP（专项审计）、AO（航站外委审计）、AI（驻站机构审计））`)
    filter.auditType = raw.auditType
  }
  if (raw.category !== undefined && raw.category !== null && raw.category !== '') {
    if (raw.category !== 'finding' && raw.category !== 'observation')
      reject(`类别必须是 finding（发现项）或 observation（观察项），收到「${String(raw.category)}」`)
    filter.category = raw.category
  }
  if (raw.sourceType !== undefined && raw.sourceType !== null && raw.sourceType !== '') {
    if (raw.sourceType !== 'standard' && raw.sourceType !== 'internal' && raw.sourceType !== 'temporary')
      reject(`检查项来源必须是 standard（标准项）/ internal（内部项）/ temporary（临时项）之一，收到「${String(raw.sourceType)}」`)
    filter.sourceType = raw.sourceType
  }
  if (raw.month !== undefined && raw.month !== null && raw.month !== '') {
    if (typeof raw.month !== 'string' || !MONTH_RE.test(raw.month) || Number.isNaN(Date.parse(`${raw.month}-01T00:00:00Z`)))
      reject(`月份必须是「年-月」（如 2027-03），收到「${String(raw.month)}」`)
    filter.month = raw.month
  }
  if (raw.itemId !== undefined && raw.itemId !== null && raw.itemId !== '') {
    const n = Number(raw.itemId)
    if (!Number.isInteger(n) || n <= 0) reject(`标准条款标识必须是正整数，收到「${String(raw.itemId)}」`)
    filter.itemId = n
  }
  return filter
}

// ---------- 问题装载（四面板共用的取数与筛选——同一份口径） ----------

/** 一条问题明细行（下钻明细表与导出共用；带页面跳转的定位键） */
export interface AnalysisIssueRow {
  issueId: number
  number: string
  category: 'finding' | 'observation'
  categoryLabel: string
  status: string
  statusLabel: string
  discoveredOn: string
  /** 关闭日期（closed_at 按中国时区换算的日历日；未关闭为 null） */
  closedOn: string | null
  dueOn: string | null
  departmentId: number | null
  departmentName: string | null
  taskId: number
  taskCode: string
  taskName: string
  auditType: string
  auditTypeLabel: string
  executionId: number
  assessmentId: number
  standardItemId: number | null
  sourceType: string
  sourceTypeLabel: string
  /** 条款/检查项定位（来源快照的 displayNo（显示编号），缺回退条款编号） */
  clauseNo: string | null
}

/** 来源快照的宽松形状（M2（里程碑 2，计划与执行）写入的 IssueSourceSnapshot——这里只取 displayNo） */
interface SourceSnapshotLoose { displayNo?: string }

function parseSourceSnapshot(json: string): SourceSnapshotLoose | null {
  try {
    const parsed = JSON.parse(json) as SourceSnapshotLoose
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** 联查列（装载器的原始形态——taskId 由实例反查回填，见函数尾） */
interface LoadedIssueRow {
  issueId: number
  number: string
  category: string | null
  status: string
  discoveredOn: string
  closedAt: string | null
  dueOn: string | null
  departmentId: number | null
  departmentName: string | null
  sourceSnapshotJson: string
  assessmentId: number
  executionId: number
  standardItemId: number | null
  sourceType: string
  taskCode: string
  taskName: string
  auditType: string
}

/**
 * 装载问题行（四面板同一份取数）：issue（问题）→assessment（评估）→checklist_execution（检查单实例）→
 * audit_task（任务）→audit_plan_entry（计划条目，审计类型）联查；台账状态按入参取（registered＝正式入账
 * 样本；withdrawn＝撤销单独计数用）；发现/关闭区间与各维度筛选在此统一生效（月份与条款标识的下钻定位
 * 也算维度）。按唯一问题标识去重（issue.id 唯一——去重是显式的一道，防意外重复计数）。
 */
function loadAnalysisIssues(db: Dbx, filter: AnalysisIssueFilter, ledgerStatus: 'registered' | 'withdrawn'): AnalysisIssueRow[] {
  const rows = db.select({
    issueId: issue.id,
    number: issue.number,
    category: issue.category,
    status: issue.status,
    discoveredOn: issue.discoveredOn,
    closedAt: issue.closedAt,
    dueOn: issue.dueOn,
    departmentId: issue.departmentId,
    departmentName: organization.name,
    sourceSnapshotJson: issue.sourceSnapshotJson,
    assessmentId: assessment.id,
    executionId: assessment.executionId,
    standardItemId: assessment.standardItemId,
    sourceType: assessment.sourceType,
    taskCode: auditTask.code,
    taskName: auditTask.name,
    auditType: auditPlanEntry.auditType,
  })
    .from(issue)
    .innerJoin(assessment, eq(issue.assessmentId, assessment.id))
    .innerJoin(checklistExecution, eq(assessment.executionId, checklistExecution.id))
    .innerJoin(auditTask, eq(checklistExecution.taskId, auditTask.id))
    .innerJoin(auditPlanEntry, eq(auditTask.planEntryId, auditPlanEntry.id))
    .leftJoin(organization, eq(issue.departmentId, organization.id))
    .where(eq(issue.ledgerStatus, ledgerStatus))
    .all() as LoadedIssueRow[]

  const seen = new Set<number>()
  const matched: LoadedIssueRow[] = []
  for (const row of rows) {
    if (seen.has(row.issueId)) continue // 按唯一问题标识去重（正常情况下联查不会重复，显式兜底）
    seen.add(row.issueId)
    const closedOn = row.closedAt !== null ? chinaDateOf(row.closedAt) : null
    if (filter.discoveredFrom !== undefined && row.discoveredOn < filter.discoveredFrom) continue
    if (filter.discoveredTo !== undefined && row.discoveredOn > filter.discoveredTo) continue
    if (filter.closedFrom !== undefined && (closedOn === null || closedOn < filter.closedFrom)) continue
    if (filter.closedTo !== undefined && (closedOn === null || closedOn > filter.closedTo)) continue
    if (filter.departmentId !== undefined && row.departmentId !== filter.departmentId) continue
    if (filter.auditType !== undefined && row.auditType !== filter.auditType) continue
    if (filter.category !== undefined && row.category !== filter.category) continue
    if (filter.sourceType !== undefined && row.sourceType !== filter.sourceType) continue
    if (filter.month !== undefined && row.discoveredOn.slice(0, 7) !== filter.month) continue
    if (filter.itemId !== undefined && row.standardItemId !== filter.itemId) continue
    matched.push(row)
  }
  // 任务标识回填：联查里没取 audit_task.id——按 executionId（实例）一次批量补齐定位键（页面跳转用）
  const executionIds = [...new Set(matched.map((r) => r.executionId))]
  const taskRows = executionIds.length
    ? db.select({ executionId: checklistExecution.id, taskId: auditTask.id }).from(checklistExecution)
      .innerJoin(auditTask, eq(checklistExecution.taskId, auditTask.id))
      .where(inArray(checklistExecution.id, executionIds)).all()
    : []
  const taskIdByExecution = new Map(taskRows.map((t) => [t.executionId, t.taskId]))
  return matched.map((row) => ({
    issueId: row.issueId,
    number: row.number,
    category: (row.category === 'observation' ? 'observation' : 'finding') as 'finding' | 'observation',
    categoryLabel: row.category === 'observation' ? '观察项' : '发现项',
    status: row.status,
    statusLabel: ISSUE_STATUS_LABELS[row.status] ?? row.status,
    discoveredOn: row.discoveredOn,
    closedOn: row.closedAt !== null ? chinaDateOf(row.closedAt) : null,
    dueOn: row.dueOn,
    departmentId: row.departmentId,
    departmentName: row.departmentName,
    taskId: taskIdByExecution.get(row.executionId) ?? 0,
    taskCode: row.taskCode,
    taskName: row.taskName,
    auditType: row.auditType,
    auditTypeLabel: AUDIT_TYPE_LABELS[row.auditType] ?? row.auditType,
    executionId: row.executionId,
    assessmentId: row.assessmentId,
    standardItemId: row.standardItemId,
    sourceType: row.sourceType,
    sourceTypeLabel: SOURCE_TYPE_LABELS[row.sourceType] ?? row.sourceType,
    clauseNo: parseSourceSnapshot(row.sourceSnapshotJson)?.displayNo ?? null,
  })).sort((a, b) => a.discoveredOn.localeCompare(b.discoveredOn) || a.number.localeCompare(b.number))
}

/** 筛选条件的人读描述（口径说明头与空态共用——「未设筛选（全量）」也如实说明） */
function conditionText(db: Dbx, filter: AnalysisIssueFilter): string {
  const parts: string[] = []
  if (filter.discoveredFrom !== undefined || filter.discoveredTo !== undefined)
    parts.push(`发现日期 ${filter.discoveredFrom ?? '最早'} 至 ${filter.discoveredTo ?? '最晚'}`)
  if (filter.closedFrom !== undefined || filter.closedTo !== undefined)
    parts.push(`关闭日期 ${filter.closedFrom ?? '最早'} 至 ${filter.closedTo ?? '最晚'}`)
  if (filter.departmentId !== undefined) {
    const [unit] = db.select({ name: organization.name }).from(organization)
      .where(eq(organization.id, filter.departmentId)).limit(1).all()
    parts.push(`责任单位：${unit?.name ?? filter.departmentId}`)
  }
  if (filter.auditType !== undefined) parts.push(`审计类型：${AUDIT_TYPE_LABELS[filter.auditType] ?? filter.auditType}`)
  if (filter.category !== undefined) parts.push(`类别：${filter.category === 'observation' ? '观察项' : '发现项'}`)
  if (filter.sourceType !== undefined) parts.push(`检查项来源：${SOURCE_TYPE_LABELS[filter.sourceType] ?? filter.sourceType}`)
  if (filter.month !== undefined) parts.push(`发现月份：${filter.month}`)
  if (filter.itemId !== undefined) {
    const [item] = db.select({ code: auditItem.code }).from(auditItem).where(eq(auditItem.id, filter.itemId)).limit(1).all()
    parts.push(`标准条款：${item?.code ?? filter.itemId}`)
  }
  return parts.length ? parts.join('；') : '未设筛选（全量）'
}

/** 摘掉关闭日期区间（趋势与 TOP10〔前十〕页不用它——关闭区间只属于关闭天数页的均值样本；
 *  防误传时把未关闭问题悄悄筛掉） */
function withoutClosedRange(filter: AnalysisIssueFilter): AnalysisIssueFilter {
  return { ...filter, closedFrom: undefined, closedTo: undefined }
}

/** 连续月份序列（首末闭区间逐月生成——图表横轴不留空洞；上限 100 年防坏数据死循环） */
function monthSequence(from: string, to: string): string[] {
  const months: string[] = []
  let cursor = from
  let guard = 0
  while (cursor <= to && guard < 1200) {
    months.push(cursor)
    const year = Number(cursor.slice(0, 4))
    const month = Number(cursor.slice(5, 7))
    cursor = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
    guard += 1
  }
  return months
}

// ---------- ① 不符合项趋势（6.3.1、ANALYSIS-01/02/03、D10） ----------

/** 一个月度点位（发现项/观察项分列——ANALYSIS-03） */
export interface TrendPoint {
  month: string
  finding: number
  observation: number
  total: number
}

/** 趋势面板的返回 */
export interface TrendStatsResult {
  generatedAt: string
  /** 统计截至日期（现算时间的中国时区日——ANALYSIS-03） */
  asOf: string
  /** 月度序列（连续逐月；样本为空时为空数组） */
  months: TrendPoint[]
  totals: { finding: number; observation: number; total: number; withdrawnCount: number }
  /** 口径说明条（ANALYSIS-03：统计口径摘要、统计条件、数据来源——截至日期单列在 asOf） */
  caliber: { method: string; condition: string; source: string }
  /** 空态（ANALYSIS-06——无样本如实提示，不以零值误导） */
  empty: boolean
  emptyReason: string | null
}

/**
 * 不符合项趋势（6.3.1）：按发现日期按月统计新增问题数。样本＝正式入账（registered——天然排除已撤销与
 * 草稿两种台账状态，即 D10「撤销不入趋势」）；关闭不减少历史发现数（聚合只看发现日期，与办理状态无关）；
 * 撤销问题按同维度单独计数（totals.withdrawnCount——页面口径条注明「撤销问题单独计数、不入趋势」）。
 */
export function trendStats(db: Dbx, filter: AnalysisIssueFilter, now: string): TrendStatsResult {
  const issueFilter = withoutClosedRange(filter)
  const rows = loadAnalysisIssues(db, issueFilter, 'registered')
  const withdrawn = loadAnalysisIssues(db, issueFilter, 'withdrawn')
  const months = new Map<string, TrendPoint>()
  for (const row of rows) {
    const month = row.discoveredOn.slice(0, 7)
    const point = months.get(month) ?? { month, finding: 0, observation: 0, total: 0 }
    if (row.category === 'observation') point.observation += 1
    else point.finding += 1
    point.total += 1
    months.set(month, point)
  }
  const sortedKeys = [...months.keys()].sort()
  // 连续逐月（首末闭区间）——图表横轴不留空洞；时间筛选给出界时以筛选界为准（区间外的零月如实展示）
  const sequence = sortedKeys.length
    ? monthSequence(filter.discoveredFrom?.slice(0, 7) ?? sortedKeys[0]!, filter.discoveredTo?.slice(0, 7) ?? sortedKeys[sortedKeys.length - 1]!)
    : []
  const totals = {
    finding: rows.filter((r) => r.category === 'finding').length,
    observation: rows.filter((r) => r.category === 'observation').length,
    total: rows.length,
    withdrawnCount: withdrawn.length,
  }
  const noDataAtAll = loadAnalysisIssues(db, {}, 'registered').length === 0 && loadAnalysisIssues(db, {}, 'withdrawn').length === 0
  return {
    generatedAt: now,
    asOf: chinaDateOf(now),
    months: sequence.map((m) => months.get(m) ?? { month: m, finding: 0, observation: 0, total: 0 }),
    totals,
    caliber: {
      method: '按问题发现日期按月统计新增问题数；样本＝正式入账且未撤销的问题（撤销问题单独计数、不入趋势）；发现项与观察项分列；按唯一问题标识去重；问题后续关闭不减少历史发现数',
      condition: conditionText(db, filter),
      source: '数据分析看板 · 不符合项趋势（事实来源：问题台账）',
    },
    empty: rows.length === 0,
    emptyReason: rows.length === 0
      ? (noDataAtAll
        ? '库里还没有任何正式入账或已撤销的问题——先在检查实施里提交产生问题，或放宽筛选条件'
        : '当前筛选条件下没有正式入账的问题（撤销问题不计入趋势，单独计数见口径说明）')
      : null,
  }
}

/** 趋势下钻：某月（或全筛选域）的问题明细（ANALYSIS-04——图表点击→来源明细表） */
export function listTrendIssues(db: Dbx, filter: AnalysisIssueFilter): { items: AnalysisIssueRow[]; total: number } {
  const items = loadAnalysisIssues(db, withoutClosedRange(filter), 'registered')
  return { items, total: items.length }
}

// ---------- ② 重复问题 TOP10（前十）（6.3.2、确认记录第 17 项） ----------

/** 一条重复候选（TOP10（前十）榜单行） */
export interface RepeatTopRow {
  standardItemId: number
  /** 条款编号（audit_item.code——条款行缺失时回退标识显示） */
  clauseNo: string
  /** 专业编码（如 ORG（组织）） */
  disciplineCode: string
  /** 专业中文名（R22（第 22 轮）规范轴补——界面「名称（编码）」形态用，与覆盖率页同口径） */
  disciplineName: string
  /** 涉及任务数（不同任务的去重计数——入榜门槛 ≥2） */
  taskCount: number
  /** 问题次数（该条款下的问题行数） */
  issueCount: number
  firstDiscoveredOn: string
  lastDiscoveredOn: string
  /** 涉及任务编号（去重、按编号排序——下钻前的概览） */
  taskCodes: string[]
}

/** TOP10（前十）面板的返回 */
export interface RepeatTopResult {
  generatedAt: string
  asOf: string
  /** 前 10（按任务数、次数降序，同数按条款编号升序稳定排序） */
  rows: RepeatTopRow[]
  /** 全部重复候选数（>10 时榜单外还有候选——导出覆盖全部） */
  candidateTotal: number
  /** 恒带标注（确认记录第 17 项） */
  notice: string
  caliber: { method: string; condition: string; source: string }
  empty: boolean
  emptyReason: string | null
}

/** 重复候选的全量计算（榜单与导出共用一份——同序规则：任务数、次数降序，同数按条款编号升序） */
function computeRepeatCandidates(db: Dbx, filter: AnalysisIssueFilter): { candidates: RepeatTopRow[]; standardIssueCount: number } {
  const rows = loadAnalysisIssues(db, withoutClosedRange(filter), 'registered')
  const standard = rows.filter((r) => r.standardItemId !== null)
  const byItem = new Map<number, AnalysisIssueRow[]>()
  for (const row of standard) {
    const list = byItem.get(row.standardItemId as number) ?? []
    list.push(row)
    byItem.set(row.standardItemId as number, list)
  }
  const itemRows = byItem.size
    ? db.select({ id: auditItem.id, code: auditItem.code, disciplineCode: auditItem.disciplineCode })
      .from(auditItem).where(inArray(auditItem.id, [...byItem.keys()])).all()
    : []
  const itemById = new Map(itemRows.map((r) => [r.id, r]))
  const candidates: RepeatTopRow[] = []
  for (const [itemId, list] of byItem) {
    const taskIds = new Set(list.map((r) => r.taskId))
    if (taskIds.size < 2) continue // 入榜门槛：≥2 个不同任务
    const discovered = list.map((r) => r.discoveredOn).sort()
    candidates.push({
      standardItemId: itemId,
      clauseNo: itemById.get(itemId)?.code ?? `条款 ${itemId}`,
      disciplineCode: itemById.get(itemId)?.disciplineCode ?? '—',
      disciplineName: DISCIPLINE_NAMES[(itemById.get(itemId)?.disciplineCode ?? '') as DisciplineCode] ?? itemById.get(itemId)?.disciplineCode ?? '—',
      taskCount: taskIds.size,
      issueCount: list.length,
      firstDiscoveredOn: discovered[0]!,
      lastDiscoveredOn: discovered[discovered.length - 1]!,
      taskCodes: [...new Set(list.map((r) => r.taskCode))].sort(),
    })
  }
  candidates.sort((a, b) => b.taskCount - a.taskCount || b.issueCount - a.issueCount || a.clauseNo.localeCompare(b.clauseNo))
  return { candidates, standardIssueCount: standard.length }
}

/**
 * 重复问题 TOP10（前十）（6.3.2、确认记录第 17 项）：同一标准条款在 ≥2 个不同任务出现→「重复候选」；
 * 按涉及任务数、问题次数降序前 10；自制/临时项无条款引用天然排除（standard_item_id 为空不参评）；
 * 结果恒带标注「重复候选——不据此推断事实或根因相同」。
 */
export function repeatTopStats(db: Dbx, filter: AnalysisIssueFilter, now: string): RepeatTopResult {
  const { candidates } = computeRepeatCandidates(db, filter)
  const noStandardIssuesAtAll = computeRepeatCandidates(db, {}).standardIssueCount === 0
  return {
    generatedAt: now,
    asOf: chinaDateOf(now),
    rows: candidates.slice(0, 10),
    candidateTotal: candidates.length,
    notice: REPEAT_CANDIDATE_NOTICE,
    caliber: {
      method: `同一标准条款在 2 个及以上不同任务出现即构成「${REPEAT_CANDIDATE_NOTICE}」；按涉及任务数、问题次数降序取前 10；自制/临时检查项无条款引用、天然不参评；本期不做人工主题归并`,
      condition: conditionText(db, filter),
      source: '数据分析看板 · 重复问题 TOP10（前十）（事实来源：问题台账经评估条款归属）',
    },
    empty: candidates.length === 0,
    emptyReason: candidates.length === 0
      ? (noStandardIssuesAtAll
        ? '库里还没有标准条款来源的正式入账问题（自制/临时项无条款引用、天然不构成重复候选）'
        : '当前筛选条件下没有构成重复候选的标准条款（同一条款出现在 2 个及以上不同任务才入榜）')
      : null,
  }
}

/** TOP10（前十）下钻：某条款跨任务的问题明细（ANALYSIS-04——排名点击→来源明细表） */
export function listRepeatIssues(db: Dbx, filter: AnalysisIssueFilter): { items: AnalysisIssueRow[]; total: number } {
  if (filter.itemId === undefined) reject('下钻明细必须指定标准条款（itemId）')
  const items = loadAnalysisIssues(db, withoutClosedRange(filter), 'registered').filter((r) => r.standardItemId === filter.itemId)
  if (items.length === 0) throw new AnalysisNotFound(`标准条款 ${filter.itemId} 在当前筛选域内没有问题行`)
  return { items, total: items.length }
}

// ---------- ③ 平均关闭天数＋整改关闭率（6.3.3、2.5、确认记录第 18 项、D10） ----------

/** 一个责任单位的积压行（当前未关闭，按责任单位分组） */
export interface BacklogRow {
  departmentId: number | null
  departmentName: string | null
  openCount: number
  overdueCount: number
}

/** 关闭天数面板的返回 */
export interface ClosingStatsResult {
  generatedAt: string
  asOf: string
  today: string
  /** 样本类别（缺省 finding——确认记录第 18 项「默认已关闭发现项，可另选观察项」） */
  category: 'finding' | 'observation'
  categoryLabel: string
  /** 均值样本（关闭日期区间筛选后的已关闭问题；空样本时 count=0、avgDays=null） */
  avg: { count: number; avgDays: number | null; minDays: number | null; maxDays: number | null }
  /** 当前未关闭（不受关闭日期区间影响——当前状态口径） */
  openNow: { total: number; overdue: number }
  /** 按责任单位分组的积压 */
  backlog: BacklogRow[]
  /** 整改关闭率区块（同一样本域——类别与维度筛选一致、当前状态现算；分母为零 rate=null） */
  rate: { closed: number; open: number; rate: number | null; label: string }
  caliber: { method: string; condition: string; source: string }
  empty: boolean
  emptyReason: string | null
}

/**
 * 平均关闭天数＋整改关闭率（6.3.3、确认记录第 18 项、D10）：默认已关闭发现项（closed_at 非空、非撤销）、
 * 按关闭日期区间筛选、发现至关闭自然日、不扣延期；可另选观察项（category 切换）；未关闭不进入均值，
 * 另行展示当前未关闭数量与按责任单位分组的积压；整改关闭率＝同一样本域（类别与维度一致，不受关闭
 * 日期区间影响——2.5「当前状态统计」）已关闭/（已关闭＋当前未关闭），分母为零「—（无问题样本）」；
 * 中位数不做（需求与确认记录只确认了平均）。
 */
export function closingStats(db: Dbx, rawFilter: AnalysisIssueFilterInput, now: string): ClosingStatsResult {
  const category: 'finding' | 'observation' = rawFilter.category === 'observation' ? 'observation' : 'finding'
  // 筛选分两层：维度（单位/审计类型/来源/类别）与关闭日期区间。装载只用维度——当前未关闭的问题没有
  // 关闭日期，混入关闭区间会把它们悄悄筛掉（积压与关闭率的分母就错了）；关闭区间只在均值样本上生效
  const dimensions = normalizeAnalysisIssueFilter({ ...rawFilter, category })
  const closedFrom = dimensions.closedFrom
  const closedTo = dimensions.closedTo
  const loadFilter: AnalysisIssueFilter = { ...dimensions, closedFrom: undefined, closedTo: undefined }

  const today = chinaDateOf(now)
  const registered = loadAnalysisIssues(db, loadFilter, 'registered')
  const closedInRange = registered.filter((r) => r.closedOn !== null
    && (closedFrom === undefined || r.closedOn >= closedFrom)
    && (closedTo === undefined || r.closedOn <= closedTo))
  const dayList = closedInRange.map((r) => daysBetween(r.closedOn as string, r.discoveredOn)).sort((a, b) => a - b)
  const avgDays = dayList.length ? Math.round((dayList.reduce((s, d) => s + d, 0) / dayList.length) * 100) / 100 : null

  const openRows = registered.filter((r) => r.closedOn === null)
  const backlogMap = new Map<number | null, BacklogRow>()
  for (const row of openRows) {
    const entry = backlogMap.get(row.departmentId)
      ?? { departmentId: row.departmentId, departmentName: row.departmentName, openCount: 0, overdueCount: 0 }
    entry.openCount += 1
    if (row.dueOn !== null && row.dueOn < today) entry.overdueCount += 1
    backlogMap.set(row.departmentId, entry)
  }
  const backlog = [...backlogMap.values()].sort((a, b) => b.openCount - a.openCount
    || (a.departmentName ?? '').localeCompare(b.departmentName ?? ''))

  const closedAll = registered.length - openRows.length
  const denominator = closedAll + openRows.length
  const rate = denominator > 0 ? Math.round((closedAll / denominator) * 10000) / 10000 : null
  const noDataAtAll = loadAnalysisIssues(db, {}, 'registered').length === 0
  return {
    generatedAt: now,
    asOf: today,
    today,
    category,
    categoryLabel: category === 'observation' ? '观察项' : '发现项',
    avg: {
      count: dayList.length,
      avgDays,
      minDays: dayList.length ? dayList[0]! : null,
      maxDays: dayList.length ? dayList[dayList.length - 1]! : null,
    },
    openNow: { total: openRows.length, overdue: openRows.filter((r) => r.dueOn !== null && r.dueOn < today).length },
    backlog,
    rate: {
      closed: closedAll,
      open: openRows.length,
      rate,
      label: rate === null ? NO_CLOSING_SAMPLE_LABEL : `${Math.round(rate * 1000) / 10}%`,
    },
    caliber: {
      method: `样本＝已关闭的${category === 'observation' ? '观察项' : '发现项'}（正式入账、非撤销）；平均关闭天数＝发现日期至关闭日期的自然日（不扣延期），按关闭日期区间筛选；未关闭问题不进入均值、另行按责任单位展示积压；整改关闭率＝同一样本域当前已关闭/（已关闭＋当前未关闭）——当前状态现算、不受关闭日期区间影响；分母为零显示「${NO_CLOSING_SAMPLE_LABEL}」；不做中位数`,
      condition: conditionText(db, dimensions),
      source: '数据分析看板 · 平均关闭天数与整改关闭率（事实来源：问题台账的关闭事实）',
    },
    empty: registered.length === 0,
    emptyReason: registered.length === 0
      ? (noDataAtAll
        ? '库里还没有正式入账的问题——先在检查实施里提交产生问题并确认入账'
        : `当前筛选条件下没有正式入账的${category === 'observation' ? '观察项' : '发现项'}（可切换另一类别查看）`)
      : null,
  }
}

/** 关闭天数下钻：均值样本的已关闭问题明细（按关闭日期正序——明细表与导出共用） */
export function listClosingIssues(db: Dbx, rawFilter: AnalysisIssueFilterInput): { items: Array<AnalysisIssueRow & { days: number }>; total: number } {
  const category: 'finding' | 'observation' = rawFilter.category === 'observation' ? 'observation' : 'finding'
  const filter = normalizeAnalysisIssueFilter({ ...rawFilter, category })
  const items = loadAnalysisIssues(db, filter, 'registered')
    .filter((r): r is AnalysisIssueRow & { days: number } => r.closedOn !== null)
    .map((r) => ({ ...r, days: daysBetween(r.closedOn as string, r.discoveredOn) }))
    .sort((a, b) => a.closedOn!.localeCompare(b.closedOn!) || a.number.localeCompare(b.number))
  return { items, total: items.length }
}

// ---------- ④ 审计覆盖率（6.3.4——包一层工单 02 引擎的聚合视图） ----------

/** 覆盖率面板的入参（原始形状——接口层把查询串原样转来） */
export interface CoverageViewInput {
  periodId?: unknown
  /** 统计截止日（缺省＝今天；评估按引擎门槛自然过滤） */
  cutoffOn?: unknown
  /** 专业范围（逗号分隔编码；缺省＝注册期范围） */
  disciplines?: unknown
}

/** 校验后的覆盖率入参 */
export interface CoverageViewParams {
  periodId: number
  cutoffOn: string
  disciplines?: string[]
}

/** 校验覆盖率入参（注册期必填；截止日缺省＝今天） */
export function normalizeCoverageParams(raw: CoverageViewInput, today: string): CoverageViewParams {
  const periodId = Number(raw.periodId)
  if (!Number.isInteger(periodId) || periodId <= 0)
    reject(`注册期标识必须是正整数，收到「${String(raw.periodId)}」`)
  const cutoffOn = dateOrNull(raw.cutoffOn, '统计截止日') ?? today
  let disciplines: string[] | undefined
  if (raw.disciplines !== undefined && raw.disciplines !== null && raw.disciplines !== '') {
    if (typeof raw.disciplines !== 'string') reject(`专业范围必须是逗号分隔的专业编码，收到「${String(raw.disciplines)}」`)
    disciplines = (raw.disciplines as string).split(',').map((c) => c.trim()).filter(Boolean)
    if (disciplines.length === 0) reject('专业范围不能是空串（缺省为注册期范围或全部适用专业）')
    for (const code of disciplines) {
      if (!(DISCIPLINE_CODES as readonly string[]).includes(code))
        reject(`专业范围里的「${code}」不是已知专业（候选：${DISCIPLINE_CODES.join('、')}）`)
    }
  }
  return { periodId, cutoffOn, ...(disciplines !== undefined ? { disciplines } : {}) }
}

/** 覆盖率面板的返回（引擎聚合＋标准库完整性与页面要素的补充信息） */
export interface CoverageViewResult extends CrCoverageAggregate {
  /** 非完整标准库提示（ANALYSIS-06——目标版本缺哪些适用专业分册就提示哪些；完整库为 null） */
  libraryNotice: string | null
  /** 目标版本实际入库的专业分册与条款数（提示语的数据依据） */
  librarySummary: { disciplinesPresent: string[]; disciplinesMissing: string[]; itemCount: number }
  /** 补审安排入口的提示文案（设计 8.4——只提示、不自动生成任务） */
  supplementHint: string
}

/** 覆盖率入参 → 引擎入参的转译（截止日与专业范围缺省链在引擎内再走一道） */
function toEngineParams(raw: CoverageViewInput, now: string): CrSelectionParams {
  const normalized = normalizeCoverageParams(raw, chinaDateOf(now))
  return {
    periodId: normalized.periodId,
    cutoffOn: normalized.cutoffOn,
    ...(normalized.disciplines !== undefined ? { disciplines: normalized.disciplines } : {}),
    now,
  }
}

/**
 * 审计覆盖率（6.3.4）：复用工单 02 引擎的 aggregateCoverage（按注册期、适用标准版本、统计截止日、专业
 * 分组的聚合＋逐条款明细）——不另写第二套取数（设计 8.3）。在此之上补页面要素：非完整标准库提示
 * （目标版本实际入库的专业分册对比适用七专业——缺哪些提示哪些，ANALYSIS-06 不以完整库误导）与补审
 * 安排入口提示（链至计划编制页「新建专项条目」，不自动生成任务——设计 8.4）。引擎的入参拒绝
 * （400 形态）与注册期不存在（404 形态）转译为本服务的异常类。
 */
export function coverageView(db: Dbx, raw: CoverageViewInput, now: string): CoverageViewResult {
  const params = toEngineParams(raw, now)
  let aggregate: CrCoverageAggregate
  try {
    aggregate = aggregateCoverage(db, params)
  } catch (e) {
    if (e instanceof CrEngineRejected) throw new AnalysisRejected(e.message)
    if (e instanceof CrEngineNotFound) throw new AnalysisNotFound(e.message)
    throw e
  }
  // 非完整标准库提示：按目标版本整体（不受专业范围收窄影响）实际入库的分册对比适用专业
  const versionItems = db.select({ disciplineCode: auditItem.disciplineCode })
    .from(auditItem).where(eq(auditItem.versionCode, aggregate.context.standardVersionCode)).all()
  const present = [...new Set(versionItems.map((r) => r.disciplineCode))].sort()
  const missing = APPLICABLE_DISCIPLINES.filter((d) => !present.includes(d))
  const nameOf = (code: string) => `${code}（${DISCIPLINE_NAMES[code as DisciplineCode] ?? code}）`
  const libraryNotice = missing.length
    ? `非完整标准库：当前标准版本 ${aggregate.context.standardVersionCode} 仅入库 ${present.map(nameOf).join('、')} 分册（${versionItems.length} 条），缺 ${missing.map(nameOf).join('、')}——覆盖率为已入库专业的口径，不代表全部适用专业`
    : null
  return {
    ...aggregate,
    libraryNotice,
    librarySummary: { disciplinesPresent: present, disciplinesMissing: missing, itemCount: versionItems.length },
    supplementHint: '补审安排：进入「审计计划管理 → 年度审计计划」以专项条目（SP（专项审计））立项安排补审——系统不自动生成任务',
  }
}

/** 覆盖率页的注册期选择器（active（在用）/historical（历史）都列出——旧期重算是合法取数场景） */
export interface AnalysisPeriodOption {
  periodId: number
  code: string
  name: string
  status: string
  standardVersionCode: string
  startsOn: string
  endsOn: string
}

/** 注册期选择器清单（按起始日期正序；最近一期靠后——页面缺省选最后一个 active） */
export function listAnalysisPeriods(db: Dbx): AnalysisPeriodOption[] {
  return db.select({
    periodId: registrationPeriod.id,
    code: registrationPeriod.code,
    name: registrationPeriod.name,
    status: registrationPeriod.status,
    startsOn: registrationPeriod.startsOn,
    endsOn: registrationPeriod.endsOn,
    standardVersionCode: standardVersion.code,
  })
    .from(registrationPeriod)
    .innerJoin(standardVersion, eq(registrationPeriod.standardVersionId, standardVersion.id))
    .orderBy(asc(registrationPeriod.startsOn)).all()
}

// ---------- 覆盖率下钻（未覆盖条款查询与逐条款明细——引擎 items 的展示行形态） ----------

/** 覆盖率明细行（未覆盖查询与逐条款明细共用；带评估页跳转定位键） */
export interface CoverageDetailRow {
  targetItemId: number
  targetItemCode: string
  disciplineCode: string
  disciplineName: string
  subsectionCode: string
  nature: string
  category: 'audited_applicable' | 'valid_not_applicable' | 'uncovered'
  categoryLabel: string
  conclusionLabel: string | null
  assessedOn: string | null
  assigneeName: string | null
  assessmentId: number | null
  /** 评估所属实例（页面跳转 /execution/assessment?id= 用；未覆盖为 null） */
  executionId: number | null
  taskCode: string | null
  openRelatedIssues: number
}

/**
 * 覆盖率明细（ANALYSIS-04 与未覆盖条款查询）：跑同一份引擎聚合（同源保证——与 aggregateCoverage
 * 直连一致），把 items 转成展示行并回填评估→实例→任务的跳转定位键。category＝uncovered（未覆盖查询）
 * 或缺省全部；空分母形态（适用条款为 0）由页面的「—（无适用条款）」标记承接。
 */
export function listCoverageDetail(db: Dbx, raw: CoverageViewInput, now: string, opts: { category?: 'uncovered' | 'all' } = {}): { items: CoverageDetailRow[]; total: number } {
  const result = coverageView(db, raw, now)
  const wanted = opts.category ?? 'all'
  const rows = result.items.filter((i) => wanted === 'all' || i.category === wanted)
  const assessmentIds = rows.map((r) => r.assessmentId).filter((id): id is number => id !== null)
  const assessmentRows = assessmentIds.length
    ? db.select({ id: assessment.id, executionId: assessment.executionId }).from(assessment)
      .where(inArray(assessment.id, assessmentIds)).all()
    : []
  const executionByAssessment = new Map(assessmentRows.map((r) => [r.id, r.executionId]))
  const executionIds = [...new Set(assessmentRows.map((r) => r.executionId))]
  const executionTaskRows = executionIds.length
    ? db.select({ executionId: checklistExecution.id, taskCode: auditTask.code }).from(checklistExecution)
      .innerJoin(auditTask, eq(checklistExecution.taskId, auditTask.id))
      .where(inArray(checklistExecution.id, executionIds)).all()
    : []
  const taskByExecution = new Map(executionTaskRows.map((r) => [r.executionId, r.taskCode]))
  const items: CoverageDetailRow[] = rows.map((i) => {
    const executionId = i.assessmentId !== null ? executionByAssessment.get(i.assessmentId) ?? null : null
    return {
      targetItemId: i.targetItemId,
      targetItemCode: i.targetItemCode,
      disciplineCode: i.disciplineCode,
      disciplineName: DISCIPLINE_NAMES[i.disciplineCode as DisciplineCode] ?? i.disciplineCode,
      subsectionCode: i.subsectionCode,
      nature: i.nature,
      category: i.category,
      categoryLabel: COVERAGE_CATEGORY_LABELS[i.category] ?? i.category,
      conclusionLabel: i.conclusionLabel,
      assessedOn: i.assessedOn,
      assigneeName: i.assigneeName,
      assessmentId: i.assessmentId,
      executionId,
      taskCode: executionId !== null ? taskByExecution.get(executionId) ?? null : null,
      openRelatedIssues: i.openRelatedIssues,
    }
  })
  return { items, total: items.length }
}

// ---------- 导出数据源（ANALYSIS-05——工单 06 exportAnalysisExcel 的入参组装） ----------

/** 导出面板枚举（四个明细面板各一张表） */
export type AnalysisExportPanel = 'trend' | 'repeat' | 'closing' | 'coverage'

/** 校验导出面板参数 */
export function normalizeExportPanel(raw: unknown): AnalysisExportPanel {
  if (raw !== 'trend' && raw !== 'repeat' && raw !== 'closing' && raw !== 'coverage')
    reject(`导出面板必须是 trend（趋势）/ repeat（TOP10（前十））/ closing（关闭天数）/ coverage（覆盖率）之一，收到「${String(raw)}」`)
  return raw
}

/** 与工单 06 AnalysisExportSheet 同构的组装结果（接口层原样传给 exportAnalysisExcel） */
export interface AnalysisExportSheetDraft {
  panelTitle: string
  caliber: { condition: string; method: string; asOf: string; source: string }
  columns: Array<{ key: string; header: string; width?: number }>
  rows: Record<string, unknown>[]
}

/**
 * 组装明细导出表（ANALYSIS-05：全部授权明细、不限当前分页——四面板各按当前筛选域取全量行；
 * 口径说明头四行＝统计条件、口径、截至日期、来源）。coverage 面板带注册期等引擎参数（经查询串透传）。
 */
export function buildAnalysisExportSheet(db: Dbx, panel: AnalysisExportPanel, rawFilter: AnalysisIssueFilterInput, rawCoverage: CoverageViewInput, now: string): AnalysisExportSheetDraft {
  const asOf = chinaDateOf(now)
  if (panel === 'trend') {
    const filter = normalizeAnalysisIssueFilter(rawFilter)
    const stats = trendStats(db, filter, now)
    const { items } = listTrendIssues(db, filter)
    return {
      panelTitle: '不符合项趋势明细',
      caliber: { condition: stats.caliber.condition, method: stats.caliber.method, asOf, source: stats.caliber.source },
      columns: [
        { key: 'number', header: '问题编号', width: 22 },
        { key: 'categoryLabel', header: '类别', width: 10 },
        { key: 'discoveredOn', header: '发现日期', width: 13 },
        { key: 'month', header: '发现月份', width: 11 },
        { key: 'statusLabel', header: '办理状态', width: 11 },
        { key: 'closedOn', header: '关闭日期', width: 13 },
        { key: 'departmentName', header: '责任单位', width: 18 },
        { key: 'taskCode', header: '任务编号', width: 20 },
        { key: 'auditTypeLabel', header: '审计类型', width: 18 },
        { key: 'sourceTypeLabel', header: '检查项来源', width: 12 },
        { key: 'clauseNo', header: '条款/检查项', width: 16 },
      ],
      rows: items.map((r) => ({ ...r, month: r.discoveredOn.slice(0, 7) })),
    }
  }
  if (panel === 'repeat') {
    const filter = normalizeAnalysisIssueFilter(rawFilter)
    const stats = repeatTopStats(db, filter, now)
    // 全部重复候选（不止前 10——ANALYSIS-05 全部授权明细），与榜单同一份计算与排序
    const { candidates } = computeRepeatCandidates(db, filter)
    return {
      panelTitle: '重复问题候选明细',
      caliber: { condition: stats.caliber.condition, method: `${stats.caliber.method}；${REPEAT_CANDIDATE_NOTICE}`, asOf, source: stats.caliber.source },
      columns: [
        { key: 'clauseNo', header: '标准条款', width: 16 },
        { key: 'disciplineCode', header: '专业', width: 8 },
        { key: 'taskCount', header: '涉及任务数', width: 12 },
        { key: 'issueCount', header: '问题次数', width: 12 },
        { key: 'firstDiscoveredOn', header: '首次发现', width: 13 },
        { key: 'lastDiscoveredOn', header: '最近发现', width: 13 },
        { key: 'taskCodesText', header: '涉及任务', width: 44 },
      ],
      rows: candidates.map((r) => ({ ...r, taskCodesText: r.taskCodes.join('、') })),
    }
  }
  if (panel === 'closing') {
    const stats = closingStats(db, rawFilter, now)
    const { items } = listClosingIssues(db, rawFilter)
    return {
      panelTitle: '平均关闭天数明细',
      caliber: { condition: stats.caliber.condition, method: stats.caliber.method, asOf, source: stats.caliber.source },
      columns: [
        { key: 'number', header: '问题编号', width: 22 },
        { key: 'categoryLabel', header: '类别', width: 10 },
        { key: 'discoveredOn', header: '发现日期', width: 13 },
        { key: 'closedOn', header: '关闭日期', width: 13 },
        { key: 'days', header: '关闭天数（自然日）', width: 17 },
        { key: 'departmentName', header: '责任单位', width: 18 },
        { key: 'taskCode', header: '任务编号', width: 20 },
        { key: 'auditTypeLabel', header: '审计类型', width: 18 },
        { key: 'sourceTypeLabel', header: '检查项来源', width: 12 },
        { key: 'clauseNo', header: '条款/检查项', width: 16 },
      ],
      rows: items.map((r) => ({ ...r })),
    }
  }
  // coverage：逐条款明细（含覆盖归类与最近有效评估追溯——全 N/A〔不适用〕集合也如实导出）
  const view = coverageView(db, rawCoverage, now)
  const { items } = listCoverageDetail(db, rawCoverage, now, { category: 'all' })
  return {
    panelTitle: '审计覆盖率明细',
    caliber: {
      condition: `注册期 ${view.context.periodCode}（${view.context.startsOn} 至 ${view.context.endsOn}）；目标版本 ${view.context.standardVersionCode}；统计截止日 ${view.context.cutoffOn}；专业范围 ${view.context.disciplines.join('、')}`,
      method: `${view.libraryNotice ?? '标准库已覆盖全部适用专业分册'}；适用＝条款总数−有效不适用；已审＝存在有效评估且非有效不适用的去重条款（有效不符合也属已审）；覆盖率＝已审适用/适用；空分母显示「—（无适用条款）」`,
      asOf,
      source: '数据分析看板 · 审计覆盖率（事实来源：CR（符合性报告）取数与覆盖引擎）',
    },
    columns: [
      { key: 'targetItemCode', header: '条款', width: 14 },
      { key: 'disciplineName', header: '专业', width: 10 },
      { key: 'subsectionCode', header: '子部分', width: 10 },
      { key: 'nature', header: '性质', width: 8 },
      { key: 'categoryLabel', header: '覆盖归类', width: 12 },
      { key: 'conclusionLabel', header: '结论', width: 14 },
      { key: 'assessedOn', header: '评估日期', width: 13 },
      { key: 'assigneeName', header: '审计员（分工人）', width: 16 },
      { key: 'taskCode', header: '任务编号', width: 20 },
      { key: 'openRelatedIssues', header: '关联未关闭问题数', width: 17 },
    ],
    rows: items.map((r) => ({ ...r })),
  }
}
