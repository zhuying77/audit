// 不符合项台账与受控撤销服务（M3（里程碑 3，整改闭环）工单 01，ISSUE-01—05）：
// 口径（.scratch/rect-m3/spec.md「问题台账（工单 01）」节；D6 已裁定同意）：
// - 台账列表只展示已入账问题（ledger_status=registered；withdrawn（已撤销）保留展示——ISSUE-05；
//   draft 不入台账，草稿仍由 M2（里程碑 2，计划与执行）的评估页管理）；筛选八项——责任单位、任务、
//   条款编号（按来源快照检索）、类别（发现/观察）、风险等级、办理状态、发现日期区间、关闭日期区间；
// - issue 行只读消费 M2（里程碑 2，计划与执行）落点（义务①）：编号、来源快照、风险三值与矩阵快照、责任、
//   discovered_by/discovered_on 已由 M2（里程碑 2，计划与执行）写齐（ck_issue_registered_complete 把关），
//   本服务只读不重写；due_on/original_due_on/deadline_basis_snapshot_json、root_* 与 observation_disposition、
//   closed_at/archived_at/retention_until/archive_snapshot_json 各空位分别由工单 03、04、06 落值；
// - 来源差异标记（ISSUE-04、M2（里程碑 2，计划与执行）D21 移交的问题侧）：服务端现算「当前评估结论已不在
//   不符合集合」——读 assessment 现值与 source_snapshot_json 的入账时结论比对（问题由不符合结论派生，入账时
//   结论即「不符合」），命中标「源评估已变化」并展示两边结论；推导不写库（domain-003 同款原则）；
// - 受控撤销（ISSUE-04、ISSUE-05、D6）：仅「确认单不存在或未生效」的已入账问题可撤销（本票确认单还不存在——
//   校验按「无确认单行」的现状写，留好工单 02 接入位）；ledger_status 与 status 同转 withdrawn、原因必填、
//   记业务事件（原因、操作者、时间、受影响单据标识；未生效确认单行保留不动、不再可办理）；已签认或已进入
//   整改的只保持并展示差异、不提供撤销（COMMON-05 从严）；撤销不释放 assessment_id 唯一键
//   （ISSUE-02 重复同步不重复建账——同评估不二次派生）。
// 报错走 M1（里程碑 1，检查单）共用映射的口径：被拒绝 400（IssueLedgerRejected）、找不到 404
// （IssueLedgerNotFound）；权限码（ledger.manage）在接口层 requirePermission 判。台账查询不记操作日志
// （沿 M1（里程碑 1，检查单）「不记一般查询」口径）。
import { and, asc, eq, gte, inArray, like, lte, sql, type SQL } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, assessment, businessEvent, checklistExecution, issue, organization, problemConfirmation,
} from '../db/schema'
import { CONCLUSION_LABELS, isProblemConclusion, recordExecutionEvent } from './execution-service'
import {
  confirmationStatusLabel, issueCategoryLabel, issueStatusLabel, ISSUE_STATUS_LABELS, ledgerStatusLabel, rootApprovalStatusLabel,
} from './issue-labels'
import { confirmationView, type ConfirmationView } from './confirmation-service'
import type { ObservationDispositionFact, RootAnalysisContent, RootCauseEntryView } from './root-cause-service'
import { getRootCauseView } from './root-cause-service'
import { getActionSummaryGroups, type ActionSummaryGroup } from './action-service'
import { getVerificationSummary, type VerificationSummary } from './verification-service'
import { getSmsRecord, type SmsRecordView } from './sms-integration-service'
import type { PlanActor } from './plan-service'
import { chinaDateOf } from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class IssueLedgerRejected extends Error {}
/** 目标问题不存在（接口层转 404） */
export class IssueLedgerNotFound extends Error {}

function reject(message: string): never {
  throw new IssueLedgerRejected(message)
}

// ---------- 词表（中文显示单一来源在 issue-labels.ts——R04 处置：服务与页面同引一份） ----------

/** 办理状态的合法取值（筛选用；词表见 issue-labels.ts 的 ISSUE_STATUS_LABELS） */
const LEDGER_VISIBLE_STATUSES = Object.keys(ISSUE_STATUS_LABELS)

/** 等级 → 中文显示（等级名以入账时的矩阵快照为准，快照读不到时退回固定词表——不猜） */
const FALLBACK_LEVEL_LABELS: Record<number, string> = { 1: '一级', 2: '二级', 3: '三级', 4: '四级' }

function riskLevelLabelOf(level: number | null, matrixSnapshotJson: string | null): string | null {
  if (level === null) return null
  if (matrixSnapshotJson) {
    try {
      const parsed = JSON.parse(matrixSnapshotJson) as { matrix?: { levels?: { level: number; name: string }[] } }
      const name = parsed.matrix?.levels?.find((l) => l.level === level)?.name
      if (name) return name
    } catch { /* 快照坏了退回固定词表 */ }
  }
  return FALLBACK_LEVEL_LABELS[level] ?? `${level} 级`
}

// ---------- 来源差异的现算（ISSUE-04、D21 问题侧；推导不写库） ----------

/** 一条问题的来源差异信息（命中才有；两边结论的展示口径） */
export interface SourceDivergence {
  /** 当前评估结论（编码；未填为 null） */
  currentConclusion: string | null
  /** 当前评估结论的中文显示 */
  currentConclusionLabel: string
  /** 入账时结论的中文显示（问题由不符合结论派生——入账时即「不符合」） */
  registeredConclusionLabel: string
}

/** 现算「当前评估结论已不在不符合集合」：读 assessment 现值比对（不写库；评估行缺失时不标差异——无从比对） */
function divergenceOf(assessmentId: number, assessments: Map<number, typeof assessment.$inferSelect>): SourceDivergence | null {
  const source = assessments.get(assessmentId)
  if (!source) return null
  if (isProblemConclusion(source.sourceType, source.conclusion)) return null
  return {
    currentConclusion: source.conclusion,
    currentConclusionLabel: source.conclusion === null ? '未填写' : CONCLUSION_LABELS[source.conclusion] ?? source.conclusion,
    registeredConclusionLabel: '不符合（入账时）',
  }
}

/** 撤销阶段窗的现算（D6）：已入账、仍在待确认（确认单未生效）才可撤销——列表行与详情的按钮显隐共用 */
function withdrawable(ledgerStatus: string, status: string, confirmationStatus: string | null): boolean {
  return ledgerStatus === 'registered' && status === 'awaiting_confirmation' && confirmationStatus !== 'effective'
}

// ---------- 台账列表（ISSUE-01） ----------

/** 台账筛选（八项；值经接口层透传，这里做形状校验——不合法给可读原因） */
export interface IssueLedgerFilter {
  /** 责任单位（issue.department_id） */
  departmentId?: unknown
  /** 任务（来源快照里的任务标识） */
  taskId?: unknown
  /** 条款编号（按来源快照检索——displayNo 的包含匹配） */
  clauseNo?: unknown
  /** 类别（finding/observation） */
  category?: unknown
  /** 风险等级（1—4；当前等级＝人工调整级 ?? 自动级） */
  riskLevel?: unknown
  /** 办理状态 */
  status?: unknown
  /** 发现日期区间（含两端，年-月-日） */
  discoveredFrom?: unknown
  discoveredTo?: unknown
  /** 关闭日期区间（含两端，年-月-日；closed_at 是时间串，按中国时区日历日比对） */
  closedFrom?: unknown
  closedTo?: unknown
  /** 根因整体审批状态（draft/submitted/returned/approved）——原型「根因分析审批」页签按 submitted 取待审 */
  rootApprovalStatus?: unknown
  /** 关键词：编号或事实的包含匹配（原型 m5（整改闭环）各页签的「关键词」条件） */
  keyword?: unknown
}

/** 根因整体审批状态的合法取值（issue.root_approval_status 词表） */
const ROOT_APPROVAL_STATUSES = ['draft', 'submitted', 'returned', 'approved']

/** 整改档案保存年限（ARCH-02：自关闭归档日起至少保存 3 年，到期不自动删除）——只用于推导「保存至」显示 */
export const ARCHIVE_RETENTION_YEARS = 3

/** 关闭日（年-月-日）加保存年限；2 月 29 日落到平年时取 2 月 28 日 */
export function retainUntilOf(closedOn: string): string {
  const [y, m, d] = closedOn.split('-').map(Number) as [number, number, number]
  const year = y + ARCHIVE_RETENTION_YEARS
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate()
  return `${year}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 标识类筛选：正整数或空（责任单位、任务） */
const idOrNull = (raw: unknown, label: string): number | null => {
  if (raw === undefined || raw === null || raw === '') return null
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) reject(`${label}必须是正整数，收到「${String(raw)}」`)
  return n
}

/** 日期类筛选：年-月-日或空 */
const dateOrNull = (raw: unknown, label: string): string | null => {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string' || !DATE_RE.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`)))
    reject(`${label}必须是「年-月-日」格式的日期（如 2027-03-15），收到「${String(raw)}」`)
  return raw as string
}

/** 类别类筛选：finding/observation 或空 */
const categoryOrNull = (raw: unknown): 'finding' | 'observation' | null => {
  if (raw === undefined || raw === null || raw === '') return null
  if (raw !== 'finding' && raw !== 'observation')
    reject(`类别必须是 finding（发现项）或 observation（观察项），收到「${String(raw)}」`)
  return raw
}

/** LIKE（模糊查询）里的用户输入按字面匹配：\ % _ 前加转义符，配合查询里的 escape '\'（照 item-library-service 先例） */
function likeLiteral(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** 台账一行 */
export interface IssueLedgerRow {
  issueId: number
  number: string
  ledgerStatus: 'registered' | 'withdrawn'
  ledgerStatusLabel: string
  status: string
  statusLabel: string
  /** 事实摘要（列表只展示；全文在详情） */
  fact: string | null
  category: 'finding' | 'observation' | null
  categoryLabel: string | null
  /** 升级前类别（与 category 不同＝观察项升级为发现项，两列都展示——OBS-02） */
  originalCategory: 'finding' | 'observation' | null
  originalCategoryLabel: string | null
  categoryUpgraded: boolean
  severity: number | null
  likelihood: number | null
  riskValue: number | null
  automaticRiskLevel: number | null
  adjustedRiskLevel: number | null
  /** 当前风险等级（人工调整级 ?? 自动级）与其中文显示 */
  riskLevel: number | null
  riskLevelLabel: string | null
  departmentId: number | null
  departmentName: string | null
  responsiblePersonId: number | null
  responsiblePersonName: string | null
  discoveredByName: string | null
  discoveredOn: string
  /** 当前期限（工单 03 在确认生效事务落值；本票恒空） */
  dueOn: string | null
  closedAt: string | null
  /** 关闭日（中国时区日历日）与档案「保存至」（关闭日＋3 年，ARCH-02）；未关闭为空 */
  closedOn: string | null
  retainUntil: string | null
  /** 根因整体审批状态与中文（根因分析台账/审批页签用） */
  rootApprovalStatus: string
  rootApprovalStatusLabel: string
  /** 观察项根因已批准、还没有处置决定（OBS-01：须由质量审计管理人员决定不整改关闭、自愿整改或升级）——
   *  办理状态仍是「措施计划」，台账另标「待观察项处置」（原型 m5（整改闭环）的状态口径），推导不写库 */
  awaitingObservationDisposition: boolean
  /** 现场问题确认单状态（还没建单为空） */
  confirmationStatus: string | null
  confirmationStatusLabel: string | null
  /** 来源追溯（快照里的关键定位；详情有完整区块） */
  taskId: number | null
  taskCode: string | null
  executionId: number | null
  sourceClauseNo: string | null
  /** 来源差异现算（命中才有；推导不写库） */
  divergence: SourceDivergence | null
  /** 撤销按钮显隐共用口径（服务端校验在 withdrawIssue，不依赖显隐） */
  canWithdraw: boolean
}

/** 来源快照的宽松形状（M2（里程碑 2，计划与执行）写入的 IssueSourceSnapshot——这里只取台账要用的定位字段） */
interface SourceSnapshotLoose {
  executionId?: number
  taskId?: number
  taskCode?: string
  checklistId?: number
  checklistCode?: string
  checklistVersionRevisionNo?: number
  itemKey?: string
  displayNo?: string
  sourceType?: string
  nature?: string
  discipline?: string
  assessedOn?: string | null
  snapshotAt?: string
}

function parseSourceSnapshot(json: string): SourceSnapshotLoose | null {
  try {
    const parsed = JSON.parse(json) as SourceSnapshotLoose
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * 台账列表（工单 01 验收「台账列表」条）：只读、登录即可且全量（接口层只判登录）；八项筛选；
 * 来源差异与可撤销口径逐行现算（不写库）。排序：发现日期正序（同日再按编号）。
 */
export function listIssues(db: Dbx, filter: IssueLedgerFilter = {}): { total: number; items: IssueLedgerRow[] } {
  const departmentId = idOrNull(filter.departmentId, '责任单位标识')
  const taskId = idOrNull(filter.taskId, '任务标识')
  const clauseNo = typeof filter.clauseNo === 'string' ? filter.clauseNo.trim() : ''
  const category = categoryOrNull(filter.category)
  const riskLevel = filter.riskLevel === undefined || filter.riskLevel === null || filter.riskLevel === ''
    ? null
    : (() => {
        const n = Number(filter.riskLevel)
        if (!Number.isInteger(n) || n < 1 || n > 4) reject(`风险等级必须是 1—4 的整数，收到「${String(filter.riskLevel)}」`)
        return n
      })()
  const status = filter.status === undefined || filter.status === null || filter.status === '' ? null : filter.status
  if (status !== null && typeof status !== 'string')
    reject(`办理状态必须是词表里的编码（${LEDGER_VISIBLE_STATUSES.join('、')}），收到「${String(filter.status)}」`)
  if (typeof status === 'string' && !LEDGER_VISIBLE_STATUSES.includes(status))
    reject(`办理状态必须是词表里的编码（${LEDGER_VISIBLE_STATUSES.join('、')}），收到「${status}」`)
  const discoveredFrom = dateOrNull(filter.discoveredFrom, '发现日期起点')
  const discoveredTo = dateOrNull(filter.discoveredTo, '发现日期终点')
  const closedFrom = dateOrNull(filter.closedFrom, '关闭日期起点')
  const closedTo = dateOrNull(filter.closedTo, '关闭日期终点')
  const rootApprovalStatus = filter.rootApprovalStatus === undefined || filter.rootApprovalStatus === null || filter.rootApprovalStatus === ''
    ? null : filter.rootApprovalStatus
  if (rootApprovalStatus !== null && (typeof rootApprovalStatus !== 'string' || !ROOT_APPROVAL_STATUSES.includes(rootApprovalStatus)))
    reject(`根因审批状态必须是 ${ROOT_APPROVAL_STATUSES.join('、')} 之一，收到「${String(filter.rootApprovalStatus)}」`)
  const keyword = typeof filter.keyword === 'string' ? filter.keyword.trim() : ''

  const conditions: SQL[] = [inArray(issue.ledgerStatus, ['registered', 'withdrawn'])]
  if (departmentId !== null) conditions.push(eq(issue.departmentId, departmentId))
  // 任务号按来源快照的 taskId 字段锚定匹配（快照是紧凑 JSON（JavaScript 对象表示法），taskId 后带逗号——
  // 键名与值边界做匹配，避免「任务 1 命中任务 12」的前缀误伤）
  if (taskId !== null) conditions.push(like(issue.sourceSnapshotJson, `%"taskId":${taskId},%`))
  // 条款编号按来源快照的 displayNo 字段锚定做前缀匹配（R04（第 4 轮）处置：不再对整份 JSON 做包含匹配——那会误中
  // itemKey（检查项键）/checklistCode（检查单编码）等他字段；LIKE 通配符 % _ \ 按字面转义，用户输入 % 不再全表命中）。
  // 前缀语义：输「ORG（组织）1.1」能命中 ORG（组织）1.1.1——显示编号是层级编号，前缀即子项检索
  if (clauseNo) {
    const pattern = `%"displayNo":"${likeLiteral(clauseNo)}%`
    conditions.push(sql`${issue.sourceSnapshotJson} like ${pattern} escape '\\'`)
  }
  if (category !== null) conditions.push(eq(issue.category, category))
  if (status !== null) conditions.push(eq(issue.status, status))
  if (rootApprovalStatus !== null) conditions.push(eq(issue.rootApprovalStatus, rootApprovalStatus as string))
  if (keyword) {
    const pattern = `%${likeLiteral(keyword)}%`
    conditions.push(sql`(${issue.number} like ${pattern} escape '\\' or ${issue.fact} like ${pattern} escape '\\')`)
  }
  if (discoveredFrom !== null) conditions.push(gte(issue.discoveredOn, discoveredFrom))
  if (discoveredTo !== null) conditions.push(lte(issue.discoveredOn, discoveredTo))

  const rows = db.select().from(issue).where(and(...conditions))
    .orderBy(asc(issue.discoveredOn), asc(issue.number)).all()
    .filter((row) => {
      // 关闭日期区间：closed_at 按中国时区日历日比对（给了区间时空关闭日期的问题排除）
      if (closedFrom === null && closedTo === null) return true
      const closed = row.closedAt !== null ? chinaDateOf(row.closedAt) : null
      if (closed === null) return false
      if (closedFrom !== null && closed < closedFrom) return false
      if (closedTo !== null && closed > closedTo) return false
      return true
    })
    .filter((row) => {
      // 风险等级：当前等级＝人工调整级 ?? 自动级
      if (riskLevel === null) return true
      return (row.adjustedRiskLevel ?? row.automaticRiskLevel) === riskLevel
    })

  // 名称与现算材料的批量子查询（部门、人员、评估现值、确认单状态）
  const departmentIds = [...new Set(rows.map((r) => r.departmentId).filter((v): v is number => v !== null))]
  const departments = new Map<number, string>(departmentIds.length
    ? db.select({ id: organization.id, name: organization.name }).from(organization).where(inArray(organization.id, departmentIds)).all()
        .map((r) => [r.id, r.name])
    : [])
  const personIds = [...new Set(rows.flatMap((r) => [r.responsiblePersonId, r.discoveredBy]).filter((v): v is number => v !== null))]
  const persons = new Map<number, string>(personIds.length
    ? db.select({ id: appUser.id, name: appUser.displayName }).from(appUser).where(inArray(appUser.id, personIds)).all()
        .map((r) => [r.id, r.name])
    : [])
  const assessmentIds = rows.map((r) => r.assessmentId)
  const assessments = new Map<number, typeof assessment.$inferSelect>(assessmentIds.length
    ? db.select().from(assessment).where(inArray(assessment.id, assessmentIds)).all().map((a) => [a.id, a])
    : [])
  const issueIds = rows.map((r) => r.id)
  const confirmations = new Map<number, string>(issueIds.length
    ? db.select({ issueId: problemConfirmation.issueId, status: problemConfirmation.status })
        .from(problemConfirmation).where(inArray(problemConfirmation.issueId, issueIds)).all()
        .map((c) => [c.issueId, c.status])
    : [])

  const items = rows.map((row) => {
    const snapshot = parseSourceSnapshot(row.sourceSnapshotJson)
    return {
      issueId: row.id,
      number: row.number,
      ledgerStatus: row.ledgerStatus as 'registered' | 'withdrawn',
      ledgerStatusLabel: ledgerStatusLabel(row.ledgerStatus),
      status: row.status,
      statusLabel: issueStatusLabel(row.status),
      fact: row.fact,
      category: row.category as 'finding' | 'observation' | null,
      categoryLabel: row.category !== null ? issueCategoryLabel(row.category) : null,
      originalCategory: row.originalCategory as 'finding' | 'observation' | null,
      originalCategoryLabel: row.originalCategory !== null ? issueCategoryLabel(row.originalCategory) : null,
      categoryUpgraded: row.originalCategory !== null && row.category !== null && row.originalCategory !== row.category,
      severity: row.severity,
      likelihood: row.likelihood,
      riskValue: row.riskValue,
      automaticRiskLevel: row.automaticRiskLevel,
      adjustedRiskLevel: row.adjustedRiskLevel,
      riskLevel: row.adjustedRiskLevel ?? row.automaticRiskLevel,
      riskLevelLabel: riskLevelLabelOf(row.adjustedRiskLevel ?? row.automaticRiskLevel, row.riskRuleSnapshotJson),
      departmentId: row.departmentId,
      departmentName: row.departmentId !== null ? departments.get(row.departmentId) ?? null : null,
      responsiblePersonId: row.responsiblePersonId,
      responsiblePersonName: row.responsiblePersonId !== null ? persons.get(row.responsiblePersonId) ?? null : null,
      discoveredByName: persons.get(row.discoveredBy) ?? null,
      discoveredOn: row.discoveredOn,
      dueOn: row.dueOn,
      closedAt: row.closedAt,
      closedOn: row.closedAt !== null ? chinaDateOf(row.closedAt) : null,
      retainUntil: row.closedAt !== null ? retainUntilOf(chinaDateOf(row.closedAt)) : null,
      rootApprovalStatus: row.rootApprovalStatus,
      rootApprovalStatusLabel: rootApprovalStatusLabel(row.rootApprovalStatus),
      awaitingObservationDisposition: row.category === 'observation' && row.rootApprovalStatus === 'approved'
        && row.observationDisposition === null && row.status !== 'closed' && row.ledgerStatus === 'registered',
      confirmationStatus: confirmations.get(row.id) ?? null,
      confirmationStatusLabel: confirmations.has(row.id) ? confirmationStatusLabel(confirmations.get(row.id)!) : null,
      taskId: snapshot?.taskId ?? null,
      taskCode: snapshot?.taskCode ?? null,
      executionId: snapshot?.executionId ?? null,
      sourceClauseNo: snapshot?.displayNo ?? null,
      divergence: divergenceOf(row.assessmentId, assessments),
      canWithdraw: withdrawable(row.ledgerStatus, row.status, confirmations.get(row.id) ?? null),
    }
  })
  return { total: items.length, items }
}

// ---------- 详情（ISSUE-01、ISSUE-03、ARCH-03） ----------

/** 办理时间线的一行（按 issue 读业务事件） */
export interface IssueEventRow {
  id: number
  action: string
  actorName: string
  occurredAt: string
  state: 'pending' | 'completed' | 'cancelled'
  comment: string | null
  snapshot: unknown | null
}

function issueEvents(db: Dbx, issueId: number): IssueEventRow[] {
  return db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, issueId)))
    .orderBy(asc(businessEvent.id)).all()
    .map((event) => {
      let actorName = ''
      try {
        actorName = (JSON.parse(event.actorSnapshotJson) as { displayName?: string }).displayName ?? ''
      } catch {
        actorName = ''
      }
      return {
        id: event.id,
        action: event.action,
        actorName,
        occurredAt: event.occurredAt,
        state: event.state as IssueEventRow['state'],
        comment: event.comment,
        snapshot: event.contentSnapshotJson ? JSON.parse(event.contentSnapshotJson) : null,
      }
    })
}

/** 撤销事件快照里读回的形状（ISSUE-05：原因等） */
interface WithdrawEventSnapshot { reason?: unknown }

/** 台账详情「根因分析」区块的摘要（工单 04 点亮：审批状态、分析概要、条目、提交/审批事实与处置事实；
 *  办理入口在整改办理页，这里只读展示——轻量摘要不含事件清单，全量视图走 root-cause-service） */
export interface RootCauseSummary {
  rootApprovalStatus: string
  rootApprovalStatusLabel: string
  analysis: RootAnalysisContent | null
  causes: RootCauseEntryView[]
  submittedBy: { id: number; name: string | null } | null
  submittedAt: string | null
  approvedBy: { id: number; name: string | null } | null
  approvedAt: string | null
  approvalComment: string | null
  disposition: ObservationDispositionFact | null
}

// 台账详情「措施与执行」区块的摘要类型（ActionSummaryRow／ActionSummaryGroup）自 M3（里程碑 3，整改闭环）
// 里程碑末清理起移居 action-service（轻量装载 getActionSummaryGroups 与类型同处——R14（第 14 轮）判断题⑥：
// 台账摘要不再连带 getActionView 现算 readiness 与逐措施证据/事件清单）；不作转口再导出——server/utils
// 目录按名字自动注册，同名导出两处会触发重复导入警告，页面与测试一律从 action-service 导入

/** 问题详情（工单 01 验收「详情抽屉」条）：事实、风险三值与矩阵快照、来源与追溯区块、办理时间线；
 *  确认单、根因、措施与验证区块随工单 02—06 点亮；
 *  撤销事实（已撤销时）从撤销事件读回 */
export interface IssueDetail {
  issueId: number
  number: string
  ledgerStatus: 'registered' | 'withdrawn'
  ledgerStatusLabel: string
  status: string
  statusLabel: string
  registeredAt: string | null
  discoveredOn: string
  discoveredBy: { id: number; name: string | null }
  fact: string | null
  category: 'finding' | 'observation' | null
  categoryLabel: string | null
  originalCategory: 'finding' | 'observation' | null
  originalCategoryLabel: string | null
  categoryUpgraded: boolean
  risk: {
    severity: number | null
    likelihood: number | null
    riskValue: number | null
    automaticRiskLevel: number | null
    automaticRiskLevelLabel: string | null
    adjustedRiskLevel: number | null
    adjustedRiskLevelLabel: string | null
    currentLevel: number | null
    currentLevelLabel: string | null
    /** 入账时的矩阵与三值快照（解析后的 risk_rule_snapshot_json；坏快照为 null——如实展示，不猜） */
    matrixSnapshot: unknown
  }
  responsibility: {
    departmentId: number | null
    departmentName: string | null
    responsiblePersonId: number | null
    responsiblePersonName: string | null
  }
  /** 期限区块（工单 03 落值；本票 due_on/original_due_on 恒空、basis 为 null——只读展示） */
  deadline: {
    dueOn: string | null
    originalDueOn: string | null
    basisSnapshot: unknown
  }
  /** 来源与追溯区块（ISSUE-03、ARCH-03）：评估→实例→任务→条目的定位与关键事实；
   *  页面拿标识链到 M2（里程碑 2，计划与执行）已有页面（实例评估页） */
  source: {
    assessmentId: number
    executionId: number | null
    executionStatus: string | null
    taskId: number | null
    taskCode: string | null
    checklistId: number | null
    checklistCode: string | null
    checklistVersionRevisionNo: number | null
    itemKey: string | null
    displayNo: string | null
    sourceType: string | null
    nature: string | null
    discipline: string | null
    assessedOn: string | null
    snapshotAt: string | null
  } | null
  divergence: SourceDivergence | null
  /** 已撤销时的撤销事实（从撤销业务事件读回：原因、操作者、时间——ISSUE-05） */
  withdrawal: { reason: string | null; at: string | null; byName: string | null } | null
  /** 确认单区块（工单 02 点亮：单据事实、内容快照、附件与版本历史；没有确认单为 null——页面显示「编制确认单」入口） */
  confirmation: ConfirmationView | null
  /** 根因区块（工单 04 点亮：审批状态、分析概要、条目、提交/审批事实与处置事实；还没进入根因分析阶段为 null） */
  rootCauseAnalysis: RootCauseSummary | null
  /** 措施区块（工单 05 点亮：按根因分组的措施摘要——还没进入根因分析阶段为空数组；办理入口在整改办理页） */
  actions: ActionSummaryGroup[]
  /** 验证区块（工单 06 点亮：验证单事实、默认验证人与历次记录摘要——只读，办理入口在整改验证页；还没有验证单为 null） */
  verification: VerificationSummary | null
  /** SMS（安全管理体系）推送区块（工单 08 点亮：集成行状态、请求/响应快照、外部编号、重试次数与最近尝试时间——
   *  推送/重试动作在区块内手动触发（D8）；还没有推送记录为 null） */
  smsIntegration: SmsRecordView | null
  timeline: IssueEventRow[]
  canWithdraw: boolean
}

export function getIssueDetail(db: Dbx, issueId: number): IssueDetail {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new IssueLedgerNotFound(`问题 ${issueId} 不存在`)
  const [department] = row.departmentId !== null
    ? db.select({ name: organization.name }).from(organization).where(eq(organization.id, row.departmentId)).limit(1).all()
    : []
  const personOf = (id: number | null) => id !== null
    ? db.select({ name: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()[0]?.name ?? null
    : null
  const snapshot = parseSourceSnapshot(row.sourceSnapshotJson)
  const [sourceAssessment] = db.select().from(assessment).where(eq(assessment.id, row.assessmentId)).limit(1).all()
  const [confirmationRow] = db.select().from(problemConfirmation)
    .where(eq(problemConfirmation.issueId, row.id)).limit(1).all()
  const events = issueEvents(db, row.id)
  const withdrawnEvent = [...events].reverse().find((e) => e.action === 'withdrawn')
  const withdrawnSnapshot = (withdrawnEvent?.snapshot ?? null) as WithdrawEventSnapshot | null

  let execution: typeof checklistExecution.$inferSelect | undefined
  if (snapshot?.executionId != null && Number.isInteger(snapshot.executionId)) {
    execution = db.select().from(checklistExecution).where(eq(checklistExecution.id, snapshot.executionId)).limit(1).all()[0]
  }

  const safeParse = (json: string | null): unknown => {
    try {
      return json ? JSON.parse(json) : null
    } catch {
      return null
    }
  }

  return {
    issueId: row.id,
    number: row.number,
    ledgerStatus: row.ledgerStatus as 'registered' | 'withdrawn',
    ledgerStatusLabel: ledgerStatusLabel(row.ledgerStatus),
    status: row.status,
    statusLabel: issueStatusLabel(row.status),
    registeredAt: row.registeredAt,
    discoveredOn: row.discoveredOn,
    discoveredBy: { id: row.discoveredBy, name: personOf(row.discoveredBy) },
    fact: row.fact,
    category: row.category as 'finding' | 'observation' | null,
    categoryLabel: row.category !== null ? issueCategoryLabel(row.category) : null,
    originalCategory: row.originalCategory as 'finding' | 'observation' | null,
    originalCategoryLabel: row.originalCategory !== null ? issueCategoryLabel(row.originalCategory) : null,
    categoryUpgraded: row.originalCategory !== null && row.category !== null && row.originalCategory !== row.category,
    risk: {
      severity: row.severity,
      likelihood: row.likelihood,
      riskValue: row.riskValue,
      automaticRiskLevel: row.automaticRiskLevel,
      automaticRiskLevelLabel: riskLevelLabelOf(row.automaticRiskLevel, row.riskRuleSnapshotJson),
      adjustedRiskLevel: row.adjustedRiskLevel,
      adjustedRiskLevelLabel: riskLevelLabelOf(row.adjustedRiskLevel, row.riskRuleSnapshotJson),
      currentLevel: row.adjustedRiskLevel ?? row.automaticRiskLevel,
      currentLevelLabel: riskLevelLabelOf(row.adjustedRiskLevel ?? row.automaticRiskLevel, row.riskRuleSnapshotJson),
      matrixSnapshot: safeParse(row.riskRuleSnapshotJson),
    },
    responsibility: {
      departmentId: row.departmentId,
      departmentName: department?.name ?? null,
      responsiblePersonId: row.responsiblePersonId,
      responsiblePersonName: personOf(row.responsiblePersonId),
    },
    deadline: {
      dueOn: row.dueOn,
      originalDueOn: row.originalDueOn,
      basisSnapshot: safeParse(row.deadlineBasisSnapshotJson),
    },
    source: {
      assessmentId: row.assessmentId,
      executionId: snapshot?.executionId ?? null,
      executionStatus: execution?.status ?? null,
      taskId: snapshot?.taskId ?? null,
      taskCode: snapshot?.taskCode ?? null,
      checklistId: snapshot?.checklistId ?? null,
      checklistCode: snapshot?.checklistCode ?? null,
      checklistVersionRevisionNo: snapshot?.checklistVersionRevisionNo ?? null,
      itemKey: snapshot?.itemKey ?? sourceAssessment?.itemKey ?? null,
      displayNo: snapshot?.displayNo ?? null,
      sourceType: snapshot?.sourceType ?? sourceAssessment?.sourceType ?? null,
      nature: snapshot?.nature ?? null,
      discipline: snapshot?.discipline ?? null,
      assessedOn: snapshot?.assessedOn ?? sourceAssessment?.assessedOn ?? null,
      snapshotAt: snapshot?.snapshotAt ?? null,
    },
    divergence: divergenceOf(row.assessmentId, sourceAssessment ? new Map([[sourceAssessment.id, sourceAssessment]]) : new Map()),
    withdrawal: row.ledgerStatus === 'withdrawn'
      ? {
          reason: typeof withdrawnSnapshot?.reason === 'string' ? withdrawnSnapshot.reason : null,
          at: withdrawnEvent?.occurredAt ?? null,
          byName: withdrawnEvent?.actorName ?? null,
        }
      : null,
    confirmation: confirmationRow ? confirmationView(db, confirmationRow) : null,
    // 根因区块（工单 04 点亮）：还没进入根因分析阶段（仍在待确认，或已撤销）没有内容——null；
    // 进入后按 root-cause-service 的视图摘概要（办理入口在整改办理页，这里只读）
    rootCauseAnalysis: row.status !== 'awaiting_confirmation' && row.ledgerStatus === 'registered'
      ? (() => {
          const view = getRootCauseView(db, row.id)
          return {
            rootApprovalStatus: view.rootApprovalStatus,
            rootApprovalStatusLabel: view.rootApprovalStatusLabel,
            analysis: view.analysis,
            causes: view.causes,
            submittedBy: view.submittedBy,
            submittedAt: view.submittedAt,
            approvedBy: view.approvedBy,
            approvedAt: view.approvedAt,
            approvalComment: view.approvalComment,
            disposition: view.observationDisposition,
          }
        })()
      : null,
    // 措施区块（工单 05 点亮）：还没进入根因分析阶段（仍在待确认，或已撤销）没有内容——空数组；
    // 进入后走 action-service 的轻量摘要装载（只取分组与计数——不连带 getActionView 的 readiness 现算
    // 与逐措施证据/事件清单；办理入口在整改办理页，这里只读）
    actions: row.status !== 'awaiting_confirmation' && row.ledgerStatus === 'registered'
      ? getActionSummaryGroups(db, row.id)
      : [],
    // 验证区块（工单 06 点亮）：还没有验证单为 null（页面显示空态提示）；有则摘验证单事实与历次记录
    // （材料快照全文不进摘要——办理入口在整改验证页，这里只读）
    verification: getVerificationSummary(db, row.id),
    // SMS（安全管理体系）推送区块（工单 08 点亮）：还没有推送记录为 null（页面显示空态与推送入口）
    smsIntegration: getSmsRecord(db, row.id),
    timeline: events,
    canWithdraw: withdrawable(row.ledgerStatus, row.status, confirmationRow?.status ?? null),
  }
}

// ---------- 受控撤销（ISSUE-04、ISSUE-05、D6） ----------

/** 撤销结果 */
export interface WithdrawOutcome {
  issueId: number
  number: string
  ledgerStatus: 'withdrawn'
  status: 'withdrawn'
}

/**
 * 受控撤销（工单 01 验收「受控撤销」条；权限 ledger.manage 在接口层判）：
 * - 阶段窗（D6 从严）：仅「确认单不存在或未生效」的已入账问题可撤销——issue.status 仍在 awaiting_confirmation
 *   且确认单行不存在或未生效（本票确认单还不存在，校验按「无确认单行」的现状写，留好工单 02 接入位）；
 *   已签认或已进入整改的只保持并展示差异、不提供撤销（COMMON-05）；
 * - ledger_status 与 status 同转 withdrawn、撤销原因必填；同一事务记业务事件（ISSUE-05：原因、操作者、时间、
 *   受影响单据标识——未生效确认单行保留不动、不再可办理）；
 * - 不释放 assessment_id 唯一键（ISSUE-02：重复同步不重复建账——ensureDraftIssue 对非草稿问题不派生）。
 */
export function withdrawIssue(db: Dbx, actor: PlanActor, issueId: number, reason: unknown, now: string): WithdrawOutcome {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const reasonText = typeof reason === 'string' ? reason.trim() : ''
  if (!reasonText) reject('撤销原因必填')

  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new IssueLedgerNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject('该问题还未入账（草稿由评估页管理），不能在台账撤销')
  if (row.ledgerStatus === 'withdrawn') reject('问题已撤销，不能重复撤销')
  // 阶段窗（D6）：已离开待确认阶段＝确认单已生效或已进入整改——只保持并展示差异
  if (row.status !== 'awaiting_confirmation')
    reject(`问题已进入「${issueStatusLabel(row.status)}」阶段，不能撤销（已签认或已进入整改的问题只保持并展示来源差异——COMMON-05 从严）`)
  const [confirmation] = db.select().from(problemConfirmation).where(eq(problemConfirmation.issueId, row.id)).limit(1).all()
  if (confirmation?.status === 'effective')
    reject('确认单已生效（签认绑定已冻结），不能撤销——问题保持办理，来源差异在台账展示两边结论')

  return db.transaction((tx) => {
    const d = asDb(tx)
    const result = d.update(issue).set({
      ledgerStatus: 'withdrawn',
      status: 'withdrawn',
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(and(eq(issue.id, row.id), eq(issue.ledgerStatus, 'registered'), eq(issue.status, 'awaiting_confirmation'))).run()
    if (result.changes === 0) reject('撤销未生效：问题的台账状态刚刚被他人改动，请刷新后重试')
    // 受影响单据标识（ISSUE-05）：未生效确认单行保留不动、不再可办理——事件快照带上它的标识与状态；
    // 它名下的 pending（待办）业务事件随撤销置 cancelled（工单 02 的「问题撤销时置取消」——沿 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）先例）
    if (confirmation) {
      d.update(businessEvent).set({ state: 'cancelled' }).where(and(
        eq(businessEvent.objectType, 'problem_confirmation'),
        eq(businessEvent.objectId, confirmation.id),
        eq(businessEvent.state, 'pending'),
      )).run()
    }
    recordExecutionEvent(d, {
      objectType: 'issue',
      objectId: row.id,
      action: 'withdrawn',
      actor,
      now,
      snapshot: {
        number: row.number,
        reason: reasonText,
        withdrawnAt: now,
        assessmentId: row.assessmentId,
        affectedDocuments: confirmation
          ? [{ objectType: 'problem_confirmation', number: confirmation.number, status: confirmation.status, kept: true }]
          : [],
      },
    })
    return { issueId: row.id, number: row.number, ledgerStatus: 'withdrawn' as const, status: 'withdrawn' as const }
  })
}
