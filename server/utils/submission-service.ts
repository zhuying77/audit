// 提交复核与完成口径服务（M2（里程碑 2，计划与执行）工单 07）：草稿问题派生、提交校验与快照、正式入账、
// 组长复核、提交历史。完成率推导消费工单 01 的 plan-derivation.completionRate（同一份，不改口径）。
// 口径（.scratch/plan-m2/spec.md「提交复核与完成口径」一节为唯一全列处；D10、D12、D21 已裁定同意）：
// - 草稿问题（EXEC-15、EXEC-16，domain-002 第 6 条）：保存不符合结论时自动派生唯一草稿问题（issue，ledger_status
//   =draft，assessment_id 唯一）——派生即分配问题编号（编号服务 nextIssueNumber 在派生时调用、正式入账沿用；
//   草稿删除形成的空号如实保留）；派生要求该次保存已含实际评估日期（discovered_on 非空），未填时不派生、
//   补齐后的下一次保存派生（提交校验 D10 兜底）；发现人＝分工人（discovered_by）、来源快照非空；
//   类别自动判定——标准项按条款性质（S（强制标准）＝发现项、RP（建议措施）＝观察项），内部与临时项按
//   risk_matrix 配置映射（一级＝观察项、二级及以上＝发现项）；风险记严重度×可能性（各 1—5）、乘积、自动等级与
//   矩阵快照——三值由服务层同写、不同步的中间态不落库（ck_issue_risk_product 只拦「非空但乘积不符」，
//   NULL 时按引擎语义放行；入账侧缺值由 ck_issue_registered_complete 兜底）；事实、责任部门、责任人逐步补齐；
//   重复保存不重复建账。结论离开不符合且草稿未入账时删除草稿并记事件；已入账的不受影响（D21——退回补充阶段
//   的翻转保留入账身份，差异在快照里）。
// - 提交（EXEC-09、EXEC-19、EXEC-21）：校验全部在范围检查项（含临时项）均有结论（D10）、逐项有实际评估日期、
//   不适用有理由、每个不符合项的草稿问题资料齐全（事实、严重度、可能性、责任部门、责任人——对齐库约束
//   ck_issue_registered_complete）；缺项逐条列出并可定位到检查项。通过则建提交记录（submission_no 递增、
//   content_snapshot_json＝采用范围、各条评估修订、人员与内容全文）、实例转 submitted、首次提交写
//   first_submitted_at；同实例仅一份 pending、一份 approved 提交（库唯一索引）；对已提交待复核或已审批的实例
//   重复提交被状态条件挡住。提交事务内把本次不符合项的问题正式入账（ledger_status=registered、registered_at、
//   沿用派生时分配的编号、discovered_on＝该检查项实际评估日期、discovered_by＝分工人、来源快照与
//   original_category 定格）——domain-002 第 6 条的 M2（里程碑 2，计划与执行）侧到此为止，确认单从
//   M3（里程碑 3，整改闭环）起。
// - 复核（EXEC-20）：任务组长（audit_task.leader_id 等于当前用户，或其任务成员角色为 leader）办理；
//   通过＝该次提交 approved、实例 approved、评估与问题来源只读（domain-002 第 7 条：复核通过不许更正）；
//   退回＝意见必填、实例 returned、可补充后重提（新提交记录、first_submitted_at 不变）；非组长复核得 403。
// - 业务事件：提交（assignedTo＝组长，待办落点——D19）、复核办结（退回时 assignedTo＝负责人）、问题入账各记一条
//   （对象类型 execution_submission 或 issue）。
// - 完成口径：分子分母的定义只在本切片规格「提交复核与完成口径」一节（PLAN-22、RULE-04），推导函数与工单 01 的
//   completionRate 同一份（plan-derivation.ts），本服务不另写。
// 报错映射复用工单 05 的三个异常类：ExecutionRejected（400）、ExecutionNotFound（404）、ExecutionDenied（403）。
import { and, asc, desc, eq, inArray, max } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appSetting, appUser, assessment, auditItem, auditPlanEntry, auditTask, businessEvent, checklist,
  checklistExecution, checklistVersion, executionSubmission, issue, organization,
} from '../db/schema'
import { insertWithCodeRetry, nextIssueNumber } from './numbering-service'
import {
  ExecutionDenied, ExecutionNotFound, ExecutionRejected, recordExecutionEvent, isTaskLeader, isProblemConclusion,
  displayNoOf, type AssessmentSourceSnapshot,
} from './execution-service'
import { executionStatusLabel } from './execution-labels'
import type { PlanActor } from './plan-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

function reject(message: string): never {
  throw new ExecutionRejected(message)
}

// ---------- 风险矩阵配置（risk_matrix） ----------

/** risk_matrix 配置取值的形状（种子默认；类别映射只用于内部与临时项——确认记录第 2 节第 3 项） */
export interface RiskMatrixConfig {
  axes?: { severity?: { min?: number; max?: number }; likelihood?: { min?: number; max?: number } }
  levels?: { level: number; name: string; color: string; min: number; max: number }[]
  internalAndTemporaryCategory?: { minLevel: number; maxLevel: number; category: 'finding' | 'observation' }[]
}

/** 读当前生效的 risk_matrix 配置；没有生效配置或取值坏时返回 null（调用方给可读原因，不伪造等级） */
export function loadRiskMatrix(db: Dbx): RiskMatrixConfig | null {
  const [row] = db.select({ valueJson: appSetting.valueJson })
    .from(appSetting).where(and(eq(appSetting.code, 'risk_matrix'), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!row) return null
  try {
    const value = JSON.parse(row.valueJson) as RiskMatrixConfig
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

/** 乘积 → 自动等级（按配置 levels 的区间；不在任何区间返回 null——不猜） */
function riskLevelOf(product: number, config: RiskMatrixConfig | null): number | null {
  const level = config?.levels?.find((l) => product >= l.min && product <= l.max)
  return level ? level.level : null
}

/** 等级 → 内部与临时项的类别（配置映射；一级＝观察项、二级及以上＝发现项是种子默认；没有映射返回 null） */
function categoryByLevel(level: number, config: RiskMatrixConfig | null): 'finding' | 'observation' | null {
  const mapped = config?.internalAndTemporaryCategory?.find((r) => level >= r.minLevel && level <= r.maxLevel)
  return mapped ? mapped.category : null
}

// ---------- 草稿问题派生（工单 07 做法 1 的 ensureDraftIssue，供工单 05 的保存路径共用） ----------

/** 草稿补齐字段的形状（工单 05 的保存请求体随带；省略的键＝本次不动） */
export interface DraftIssuePatch {
  fact?: string | null
  severity?: number | null
  likelihood?: number | null
  departmentId?: number | null
  responsiblePersonId?: number | null
}

/** 来源快照（source_snapshot_json）的形状：定位信息＋来源内容，非空 JSON（JavaScript 对象表示法） */
export interface IssueSourceSnapshot {
  executionId: number
  taskId: number
  taskCode: string
  checklistId: number
  checklistCode: string
  checklistVersionRevisionNo: number
  itemKey: string
  displayNo: string
  sourceType: string
  standardItemId: number | null
  nature: string | null
  discipline: string | null
  assessedOn: string | null
  assigneeId: number
  sourceContent: unknown
  snapshotAt: string
}

/** 条目审计类型与被审计单位编码（问题编号的 TYPE/SITE 段——派生时即定，正式入账沿用）。
 *  M3（里程碑 3，整改闭环）工单 02 起导出：确认单 CF（现场问题确认单）编号与问题编号同源取数
 *  （评估→实例→任务→条目），复用这一份，不另写 */
export function issueNumberSeedOf(db: Dbx, execution: typeof checklistExecution.$inferSelect): { auditType: string; siteCode: string } {
  const task = db.select({ planEntryId: auditTask.planEntryId }).from(auditTask).where(eq(auditTask.id, execution.taskId)).limit(1).all()[0]
  const entry = task
    ? db.select({ auditType: auditPlanEntry.auditType, auditedUnitId: auditPlanEntry.auditedUnitId })
        .from(auditPlanEntry).where(eq(auditPlanEntry.id, task.planEntryId)).limit(1).all()[0]
    : undefined
  const unit = entry
    ? db.select({ code: organization.code }).from(organization).where(eq(organization.id, entry.auditedUnitId)).limit(1).all()[0]
    : undefined
  return { auditType: entry?.auditType ?? '', siteCode: unit?.code ?? '' }
}

/** 标准项的类别按条款性质判定（S（强制标准）＝发现项、RP（建议措施）＝观察项）；性质取来源快照，缺失回退条款库行 */
function categoryOfStandardItem(db: Dbx, row: typeof assessment.$inferSelect, snapshotNature: string | null): 'finding' | 'observation' | null {
  const nature = snapshotNature
    ?? (row.standardItemId !== null
      ? db.select({ nature: auditItem.nature }).from(auditItem).where(eq(auditItem.id, row.standardItemId)).limit(1).all()[0]?.nature ?? null
      : null)
  if (nature === 'S') return 'finding'
  if (nature === 'RP') return 'observation'
  return null
}

/** 内部与临时项的类别按风险等级映射（一级＝观察项、二级及以上＝发现项——risk_matrix 配置）；等级未定返回 null */
function categoryOfInternalItem(level: number | null, config: RiskMatrixConfig | null): 'finding' | 'observation' | null {
  if (level === null) return null
  return categoryByLevel(level, config)
}

/** 风险三值的同写计算：两个操作数都有值才算（不同步的中间态不落库——乘积、等级、快照三者要么全有值要么全空）。
 *  M3（里程碑 3，整改闭环）工单 02 起导出：确认单签认前的风险调整（D3）复用这一份重算乘积与自动等级
 *  （domain-003：本切片只提供入口不新增列——别处不得另写一份矩阵重算） */
export function riskTripleOf(severity: number | null, likelihood: number | null, config: RiskMatrixConfig | null)
  : { riskValue: number | null; automaticRiskLevel: number | null; riskRuleSnapshotJson: string | null } {
  if (severity === null || likelihood === null) return { riskValue: null, automaticRiskLevel: null, riskRuleSnapshotJson: null }
  const product = severity * likelihood
  const level = riskLevelOf(product, config)
  if (level === null) return { riskValue: null, automaticRiskLevel: null, riskRuleSnapshotJson: null }
  return { riskValue: product, automaticRiskLevel: level, riskRuleSnapshotJson: JSON.stringify({ matrix: config, severity, likelihood, product, level }) }
}

/**
 * 草稿问题的派生/补齐（工单 07 做法 1，工单 05 的 saveAssessment 在结论为不符合时调用）：
 * - 该检查项已有入账问题（ledger_status=registered）→ 不动（已入账不受后续影响——D21）；
 * - 已有草稿 → 按 patch 逐步补齐事实、风险、责任（只在提供了对应键时更新）；实际评估日期变化时同步 discovered_on
 *   （与正式入账的「discovered_on＝该检查项实际评估日期」对齐）；风险两操作数齐了才算三值（同写）；
 * - 没有草稿且该次保存已含实际评估日期 → 派生：编号在派生时分配（nextIssueNumber——TYPE＝条目审计类型、
 *   SITE＝被审计单位编码）、发现人＝分工人、来源快照非空、类别自动判定；未填实际评估日期时不派生（返回 null），
 *   补齐后的下一次保存派生（提交校验 D10 兜底）。
 * 重复保存不重复建账（assessment_id 唯一索引兜底）。编号配置不可用时给可读的 400（编号不能编出来——不伪造）。
 */
export function ensureDraftIssue(db: Dbx, actor: PlanActor, execution: typeof checklistExecution.$inferSelect, row: typeof assessment.$inferSelect, patch: DraftIssuePatch | null, now: string)
  : { issueId: number; number: string; created: boolean } | null {
  const [existing] = db.select().from(issue).where(eq(issue.assessmentId, row.id)).limit(1).all()
  if (existing && existing.ledgerStatus !== 'draft') return null // 已入账（或已撤销）的问题不自动改写——D21

  const matrix = loadRiskMatrix(db)
  if (existing) {
    // 已有草稿：逐步补齐（省略的键不动；风险两操作数齐了才同写三值）
    const severity = patch?.severity !== undefined ? patch.severity : existing.severity
    const likelihood = patch?.likelihood !== undefined ? patch.likelihood : existing.likelihood
    const triple = riskTripleOf(severity, likelihood, matrix)
    // 类别：标准项按性质；内部与临时项按等级映射（等级随风险补齐可能出现，类别随之判定）
    const source = safeParse(existing.sourceSnapshotJson) as Partial<IssueSourceSnapshot>
    const category = row.sourceType === 'standard'
      ? categoryOfStandardItem(db, row, source.nature ?? null)
      : categoryOfInternalItem(triple.automaticRiskLevel, matrix)
    db.update(issue).set({
      discoveredOn: row.assessedOn ?? existing.discoveredOn,
      ...(patch?.fact !== undefined ? { fact: patch.fact } : {}),
      ...(patch?.severity !== undefined ? { severity: patch.severity } : {}),
      ...(patch?.likelihood !== undefined ? { likelihood: patch.likelihood } : {}),
      ...(patch?.departmentId !== undefined ? { departmentId: patch.departmentId } : {}),
      ...(patch?.responsiblePersonId !== undefined ? { responsiblePersonId: patch.responsiblePersonId } : {}),
      riskValue: triple.riskValue,
      automaticRiskLevel: triple.automaticRiskLevel,
      riskRuleSnapshotJson: triple.riskRuleSnapshotJson,
      ...(category !== null ? { category, originalCategory: category } : {}),
      updatedAt: now,
      updatedRevision: existing.updatedRevision + 1,
    }).where(eq(issue.id, existing.id)).run()
    return { issueId: existing.id, number: existing.number, created: false }
  }

  // 派生门槛：该次保存已含实际评估日期（discovered_on 非空）——未填时不派生（工单 07 验收第 1 条）
  if (row.assessedOn === null || !row.assessedOn.trim()) return null

  const seed = issueNumberSeedOf(db, execution)
  const source = safeParse(row.sourceSnapshotJson) as Partial<IssueSourceSnapshot>
  // 派生时的风险三值（补齐字段随保存一并提交时即刻可算）；内部与临时项的类别按等级映射随之判定
  const triple = riskTripleOf(patch?.severity ?? null, patch?.likelihood ?? null, matrix)
  const category = row.sourceType === 'standard'
    ? categoryOfStandardItem(db, row, source.nature ?? null)
    : categoryOfInternalItem(triple.automaticRiskLevel, matrix)
  const snapshot: IssueSourceSnapshot = {
    executionId: execution.id,
    taskId: execution.taskId,
    taskCode: issueTaskCode(db, execution.taskId),
    checklistId: execution.checklistId,
    checklistCode: issueChecklistCode(db, execution.checklistId),
    checklistVersionRevisionNo: issueVersionRevisionNo(db, execution.checklistVersionId),
    itemKey: row.itemKey,
    displayNo: issueDisplayNoOf(row, source),
    sourceType: row.sourceType,
    standardItemId: row.standardItemId,
    nature: source.nature ?? null,
    discipline: source.discipline ?? null,
    assessedOn: row.assessedOn,
    assigneeId: row.assigneeId,
    sourceContent: source,
    snapshotAt: now,
  }
  const created = db.transaction((tx) => {
    const d = asDb(tx)
    const number = insertWithCodeRetry(
      (code) => d.insert(issue).values({
        assessmentId: row.id,
        number: code,
        ledgerStatus: 'draft',
        registeredAt: null,
        discoveredOn: row.assessedOn!,
        sourceSnapshotJson: JSON.stringify(snapshot),
        fact: patch?.fact ?? null,
        category,
        originalCategory: category,
        severity: patch?.severity ?? null,
        likelihood: patch?.likelihood ?? null,
        riskValue: triple.riskValue,
        automaticRiskLevel: triple.automaticRiskLevel,
        riskRuleSnapshotJson: triple.riskRuleSnapshotJson,
        departmentId: patch?.departmentId ?? null,
        responsiblePersonId: patch?.responsiblePersonId ?? null,
        discoveredBy: row.assigneeId, // 发现人＝分工人（正式入账沿用）
        status: 'awaiting_confirmation',
        createdAt: now,
        updatedAt: now,
        updatedRevision: 1,
      }).run(),
      () => nextIssueNumber(d, seed, now),
    )
    const [row2] = d.select().from(issue).where(and(eq(issue.assessmentId, row.id), eq(issue.number, number))).limit(1).all()
    if (!row2) throw new ExecutionRejected('问题草稿派生后读不到（异常状态）')
    return { issueId: row2.id, number, created: true }
  })
  return created
}

/** 结论离开不符合时清理未入账草稿并记事件（工单 07 验收第 3 条；已入账的不受影响——D21） */
export function discardDraftIfPresent(db: Dbx, actor: PlanActor, row: typeof assessment.$inferSelect, now: string): void {
  const [existing] = db.select().from(issue).where(eq(issue.assessmentId, row.id)).limit(1).all()
  if (!existing || existing.ledgerStatus !== 'draft') return
  db.transaction((tx) => {
    const d = asDb(tx)
    d.delete(issue).where(eq(issue.id, existing.id)).run()
    recordExecutionEvent(d, {
      objectType: 'issue', objectId: existing.id, action: 'draft_discarded', actor, now,
      snapshot: { number: existing.number, assessmentId: row.id, itemKey: row.itemKey, executionId: row.executionId, reason: '结论已离开不符合，草稿未入账' },
    })
  })
}

// ---------- 快照/编号用的小查询 ----------

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}

function issueTaskCode(db: Dbx, taskId: number): string {
  return db.select({ code: auditTask.code }).from(auditTask).where(eq(auditTask.id, taskId)).limit(1).all()[0]?.code ?? ''
}

function issueChecklistCode(db: Dbx, checklistId: number): string {
  return db.select({ code: checklist.code }).from(checklist).where(eq(checklist.id, checklistId)).limit(1).all()[0]?.code ?? ''
}

function issueVersionRevisionNo(db: Dbx, versionId: number): number {
  return db.select({ revisionNo: checklistVersion.revisionNo }).from(checklistVersion).where(eq(checklistVersion.id, versionId)).limit(1).all()[0]?.revisionNo ?? 0
}

/** 评估行显示编号——复用执行服务的 displayNoOf（R13（第 13 轮）判断题，里程碑末专项清理：原先这里重写同一套
 *  CUS（自定义）-/TMP（临时）-/条款编号规则）；传入的是评估行来源快照的宽松解析结果，形状兼容 */
function issueDisplayNoOf(row: typeof assessment.$inferSelect, source: Partial<IssueSourceSnapshot>): string {
  return displayNoOf(row, source as unknown as AssessmentSourceSnapshot)
}

// ---------- 提交校验（EXEC-09；D10 门槛；不写库的纯校验，页面「提交」前可调预检接口） ----------

/** 一条缺项（可定位到检查项） */
export interface SubmissionGap {
  itemKey: string
  displayNo: string
  problem: string
}

/** 预检结果：ready 为真表示可以通过提交；instanceProblem 是实例级拦阻（状态不符等） */
export interface SubmissionCheck {
  executionId: number
  status: string
  ready: boolean
  instanceProblem: string | null
  gaps: SubmissionGap[]
}

/** 实例级的提交拦阻原因（预检与提交共用同一套状态条件） */
function submissionBlockOf(execution: typeof checklistExecution.$inferSelect): string | null {
  if (execution.status === 'submitted') return '实例已提交待复核，不能重复提交'
  if (execution.status === 'approved') return '实例已复核锁定，不能提交'
  if (execution.status === 'withdrawn') return '实例已撤回，不能提交'
  return null
}

/**
 * 提交预检（工单 07 做法 1 的 validateSubmission）：全部在范围检查项（含临时项）有结论（D10）、逐项有实际评估
 * 日期、不适用有理由、每个不符合项的草稿问题资料齐全（事实、严重度、可能性、责任部门、责任人——对齐库约束
 * ck_issue_registered_complete；缺项逐条列出并可定位到检查项）。纯校验，不写库。
 */
export function validateSubmission(db: Dbx, executionId: number): SubmissionCheck {
  const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!execution) throw new ExecutionNotFound(`执行实例 ${executionId} 不存在`)
  const instanceProblem = submissionBlockOf(execution)
  const gaps: SubmissionGap[] = []
  const rows = db.select().from(assessment)
    .where(and(eq(assessment.executionId, execution.id), eq(assessment.isActive, true)))
    .orderBy(asc(assessment.sortOrder), asc(assessment.id)).all()
  const issueRows = rows.length
    ? db.select().from(issue).where(inArray(issue.assessmentId, rows.map((r) => r.id))).all()
    : []
  const issueByAssessment = new Map(issueRows.map((r) => [r.assessmentId, r]))
  for (const row of rows) {
    const displayNo = issueDisplayNoOf(row, (safeParse(row.sourceSnapshotJson) ?? {}) as Partial<IssueSourceSnapshot>)
    if (row.conclusion === null) {
      gaps.push({ itemKey: row.itemKey, displayNo, problem: '未填写结论' })
      continue
    }
    if (row.assessedOn === null || !row.assessedOn.trim()) {
      gaps.push({ itemKey: row.itemKey, displayNo, problem: '未填实际评估日期' })
      continue
    }
    if (row.conclusion === 'not_applicable' && !(row.notApplicableReason && row.notApplicableReason.trim())) {
      gaps.push({ itemKey: row.itemKey, displayNo, problem: '结论为不适用但未填理由' })
      continue
    }
    if (isProblemConclusion(row.sourceType, row.conclusion)) {
      const draft = issueByAssessment.get(row.id)
      if (!draft) {
        gaps.push({ itemKey: row.itemKey, displayNo, problem: '不符合项没有问题草稿（异常状态，重新保存本项后重试）' })
        continue
      }
      if (!(draft.fact && draft.fact.trim())) gaps.push({ itemKey: row.itemKey, displayNo, problem: `问题草稿（${draft.number}）未填事实` })
      if (draft.severity === null) gaps.push({ itemKey: row.itemKey, displayNo, problem: `问题草稿（${draft.number}）未填严重度` })
      if (draft.likelihood === null) gaps.push({ itemKey: row.itemKey, displayNo, problem: `问题草稿（${draft.number}）未填可能性` })
      if (draft.riskValue === null || draft.automaticRiskLevel === null || draft.riskRuleSnapshotJson === null)
        gaps.push({ itemKey: row.itemKey, displayNo, problem: `问题草稿（${draft.number}）的风险等级未生成（严重度与可能性填齐后自动计算）` })
      if (draft.category === null || draft.originalCategory === null)
        gaps.push({ itemKey: row.itemKey, displayNo, problem: `问题草稿（${draft.number}）的类别未判定` })
      if (draft.departmentId === null) gaps.push({ itemKey: row.itemKey, displayNo, problem: `问题草稿（${draft.number}）未填责任部门` })
      if (draft.responsiblePersonId === null) gaps.push({ itemKey: row.itemKey, displayNo, problem: `问题草稿（${draft.number}）未填责任人` })
    }
  }
  return {
    executionId: execution.id,
    status: execution.status,
    ready: instanceProblem === null && gaps.length === 0,
    instanceProblem,
    gaps,
  }
}

// ---------- 提交与正式入账（EXEC-19、EXEC-21） ----------

/** 提交结果 */
export interface SubmissionOutcome {
  executionId: number
  submissionNo: number
  status: string
  firstSubmission: boolean
  registeredIssues: { issueId: number; number: string; itemKey: string; displayNo: string }[]
}

/**
 * 提交（工单 07 验收第 5—7 条）：只有实例负责人可以提交（其他成员含分工成员得 403）；状态条件拦阻重复提交；
 * 预检通过后事务内——不符合项的草稿问题全部正式入账（沿用派生时分配的编号、registered_at、来源快照与
 * original_category 定格、discovered_on＝该检查项实际评估日期、discovered_by＝分工人）并逐个记入账事件；
 * 建提交记录（submission_no 递增、content_snapshot_json＝采用范围、各条评估修订、人员与内容全文）；实例转
 * submitted、首次提交写 first_submitted_at；记提交待办事件（assignedTo＝组长——D19）。中途出错全部回滚。
 */
export function submit(db: Dbx, actor: PlanActor, executionId: number, now: string): SubmissionOutcome {
  const execution = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()[0]
  if (!execution) throw new ExecutionNotFound(`执行实例 ${executionId} 不存在`)
  if (actor.id !== execution.ownerId)
    ExecutionDeniedThrow(`只有检查单负责人可以提交这张检查单（当前负责人见实例详情；分工成员提交得 403）`)
  const block = submissionBlockOf(execution)
  if (block) reject(block)
  const check = validateSubmission(db, executionId)
  if (check.gaps.length) {
    reject(`还有 ${check.gaps.length} 处不能提交：${check.gaps.map((g) => `「${g.displayNo}」${g.problem}`).join('；')}（可在提交前的缺项清单里逐条定位补齐）`)
  }

  return db.transaction((tx) => {
    const d = asDb(tx)
    const rows = d.select().from(assessment)
      .where(and(eq(assessment.executionId, execution.id), eq(assessment.isActive, true)))
      .orderBy(asc(assessment.sortOrder), asc(assessment.id)).all()
    const userNames = new Map(d.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]))
    const [task] = d.select().from(auditTask).where(eq(auditTask.id, execution.taskId)).limit(1).all()
    const [entry] = task ? d.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, task.planEntryId)).limit(1).all() : []
    const [cl] = d.select().from(checklist).where(eq(checklist.id, execution.checklistId)).limit(1).all()
    const [version] = d.select().from(checklistVersion).where(eq(checklistVersion.id, execution.checklistVersionId)).limit(1).all()
    const issueRows = rows.length ? d.select().from(issue).where(inArray(issue.assessmentId, rows.map((r) => r.id))).all() : []
    const issueByAssessment = new Map(issueRows.map((r) => [r.assessmentId, r]))

    // 正式入账：本次全部不符合项的草稿问题转 registered（沿用派生时分配的编号）
    const registeredIssues: SubmissionOutcome['registeredIssues'] = []
    for (const row of rows) {
      if (!isProblemConclusion(row.sourceType, row.conclusion)) continue
      const draft = issueByAssessment.get(row.id)
      if (!draft) reject(`检查项「${row.itemKey}」是不符合但没有问题草稿（异常状态，请重新保存本项后重试）`)
      const displayNo = issueDisplayNoOf(row, (safeParse(row.sourceSnapshotJson) ?? {}) as Partial<IssueSourceSnapshot>)
      d.update(issue).set({
        ledgerStatus: 'registered',
        registeredAt: now,
        discoveredOn: row.assessedOn ?? draft!.discoveredOn,
        // category / originalCategory / 来源快照在此定格（派生时的判定不再改写；退回补充阶段的结论翻转按 D21 保留入账身份）
        updatedAt: now,
        updatedRevision: draft!.updatedRevision + 1,
      }).where(and(eq(issue.id, draft!.id), eq(issue.ledgerStatus, 'draft'))).run()
      registeredIssues.push({ issueId: draft!.id, number: draft!.number, itemKey: row.itemKey, displayNo })
      recordExecutionEvent(d, {
        objectType: 'issue', objectId: draft!.id, action: 'registered', actor, now,
        snapshot: { number: draft!.number, itemKey: row.itemKey, displayNo, executionId: execution.id, discoveredOn: row.assessedOn },
      })
    }

    // 提交快照：采用范围、各条评估修订、人员与内容全文＋入账问题清单
    const [peak] = d.select({ value: max(executionSubmission.submissionNo) }).from(executionSubmission)
      .where(eq(executionSubmission.executionId, execution.id)).all()
    const submissionNo = (peak?.value ?? 0) + 1
    const snapshot = {
      submissionNo,
      submittedAt: now,
      submittedBy: { id: actor.id, name: userNames.get(actor.id) ?? actor.account },
      execution: {
        executionId: execution.id,
        status: 'submitted',
        ownerId: execution.ownerId,
        ownerName: userNames.get(execution.ownerId) ?? null,
        scheduledDate: execution.scheduledDate,
        updatedRevision: execution.updatedRevision,
      },
      task: task ? { id: task.id, code: task.code, name: task.name, leaderId: task.leaderId } : null,
      entry: entry ? { id: entry.id, code: entry.code, name: entry.name, auditType: entry.auditType } : null,
      checklist: cl ? { id: cl.id, code: cl.code, name: cl.name, kind: cl.kind } : null,
      version: version ? { id: version.id, revisionNo: version.revisionNo, effectiveAt: version.effectiveAt } : null,
      items: rows.map((row) => {
        const source = safeParse(row.sourceSnapshotJson) as Record<string, unknown>
        const draft = issueByAssessment.get(row.id) ?? null
        return {
          itemKey: row.itemKey,
          displayNo: issueDisplayNoOf(row, source as Partial<IssueSourceSnapshot>),
          sourceType: row.sourceType,
          source,
          assigneeId: row.assigneeId,
          assigneeName: userNames.get(row.assigneeId) ?? null,
          assessedOn: row.assessedOn,
          conclusion: row.conclusion,
          comment: row.comment,
          referenceDocuments: safeParse(row.referenceDocumentsJson) ?? [],
          actions: safeParse(row.actionsJson) ?? [],
          maturity: row.maturityJson ? safeParse(row.maturityJson) : null,
          notApplicableReason: row.notApplicableReason,
          appendReason: row.appendReason,
          updatedRevision: row.updatedRevision,
          issue: draft ? {
            issueId: draft.id, number: draft.number, ledgerStatus: draft.ledgerStatus, category: draft.category,
            fact: draft.fact, severity: draft.severity, likelihood: draft.likelihood, riskValue: draft.riskValue,
            automaticRiskLevel: draft.automaticRiskLevel, departmentId: draft.departmentId,
            responsiblePersonId: draft.responsiblePersonId,
          } : null,
        }
      }),
      registeredIssues: registeredIssues.map((r) => ({ ...r })),
    }
    const [inserted] = d.insert(executionSubmission).values({
      executionId: execution.id,
      submissionNo,
      contentSnapshotJson: JSON.stringify(snapshot),
      submittedBy: actor.id,
      submittedAt: now,
      reviewStatus: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      reviewComment: null,
    }).returning({ id: executionSubmission.id }).all()
    if (!inserted) throw new ExecutionRejected('提交记录写入失败')

    // 实例：转 submitted、首次提交写 first_submitted_at；此前下发待办（负责人填写）随提交办结
    const firstSubmission = execution.firstSubmittedAt === null
    d.update(checklistExecution).set({
      status: 'submitted',
      ...(firstSubmission ? { firstSubmittedAt: now } : {}),
    }).where(eq(checklistExecution.id, execution.id)).run()
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'checklist_execution'),
      eq(businessEvent.objectId, execution.id),
      eq(businessEvent.action, 'dispatched'),
      eq(businessEvent.state, 'pending'),
    )).run()

    // 提交待办事件（对象类型 execution_submission、assignedTo＝组长——D19 待办落点）
    recordExecutionEvent(d, {
      objectType: 'execution_submission', objectId: inserted.id, action: 'submitted', actor, now,
      state: 'pending', assignedTo: task?.leaderId ?? null,
      snapshot: { executionId: execution.id, submissionNo, registeredCount: registeredIssues.length, firstSubmission },
    })
    return {
      executionId: execution.id,
      submissionNo,
      status: 'submitted',
      firstSubmission,
      registeredIssues,
    }
  })
}

function ExecutionDeniedThrow(message: string): never {
  throw new ExecutionDenied(message)
}

// ---------- 组长复核（EXEC-20） ----------

/** 复核输入：decision=approve（通过，锁定）或 return（退回，comment 必填） */
export interface ReviewInput {
  decision?: unknown
  comment?: unknown
}

/** 复核结果 */
export interface ReviewOutcome {
  executionId: number
  submissionNo: number
  reviewStatus: 'approved' | 'returned'
  executionStatus: 'approved' | 'returned'
}

/**
 * 组长复核（工单 07 验收第 8 条）：任务组长（audit_task.leader_id 等于本人，或任务成员角色为 leader）办理，
 * 非组长得 403；实例须处于 submitted 且有一份 pending 提交记录。通过＝该次提交 approved、实例 approved
 * （评估与问题来源只读——domain-002 第 7 条）；退回＝意见必填、该次提交 returned、实例 returned
 * （可补充后重提，first_submitted_at 不变；退回待办事件 assignedTo＝负责人）。复核记办结事件。
 */
export function review(db: Dbx, actor: PlanActor, executionId: number, input: ReviewInput, now: string): ReviewOutcome {
  const execution = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()[0]
  if (!execution) throw new ExecutionNotFound(`执行实例 ${executionId} 不存在`)
  if (!isTaskLeader(db, execution, actor.id))
    ExecutionDeniedThrow('只有任务组长可以复核这张检查单（复核权来自任务角色，不是权限码）')
  if (execution.status !== 'submitted')
    reject(`实例当前状态是「${executionStatusLabel(execution.status)}」，只有已提交待复核的实例可以复核`)
  const decision = input.decision
  if (decision !== 'approve' && decision !== 'return')
    reject('复核决定必须是 approve（通过）或 return（退回）')
  const comment = typeof input.comment === 'string' ? input.comment.trim() : null
  if (decision === 'return' && !(comment && comment.length))
    reject('退回必须填写复核意见')

  return db.transaction((tx) => {
    const d = asDb(tx)
    const [pending] = d.select().from(executionSubmission)
      .where(and(eq(executionSubmission.executionId, execution.id), eq(executionSubmission.reviewStatus, 'pending')))
      .orderBy(desc(executionSubmission.submissionNo)).limit(1).all()
    if (!pending) reject('没有待复核的提交记录（异常状态）')
    const reviewStatus = decision === 'approve' ? 'approved' : 'returned'
    d.update(executionSubmission).set({
      reviewStatus,
      reviewedBy: actor.id,
      reviewedAt: now,
      reviewComment: comment,
    }).where(eq(executionSubmission.id, pending.id)).run()
    d.update(checklistExecution).set({ status: reviewStatus }).where(eq(checklistExecution.id, execution.id)).run()
    // 提交待办办结
    d.update(businessEvent).set({ state: 'completed' }).where(and(
      eq(businessEvent.objectType, 'execution_submission'),
      eq(businessEvent.objectId, pending.id),
      eq(businessEvent.action, 'submitted'),
      eq(businessEvent.state, 'pending'),
    )).run()
    recordExecutionEvent(d, {
      objectType: 'execution_submission', objectId: pending.id, action: decision === 'approve' ? 'review_approved' : 'review_returned',
      actor, now,
      ...(decision === 'return' ? { state: 'pending' as const, assignedTo: execution.ownerId } : { state: 'completed' as const, assignedTo: null }),
      comment,
      snapshot: { executionId: execution.id, submissionNo: pending.submissionNo, decision, comment },
    })
    return {
      executionId: execution.id,
      submissionNo: pending.submissionNo,
      reviewStatus: reviewStatus as ReviewOutcome['reviewStatus'],
      executionStatus: reviewStatus,
    }
  })
}

// ---------- 提交历史与对比（EXEC-14） ----------

/** 提交历史的一行 */
export interface SubmissionRow {
  submissionNo: number
  submittedAt: string
  submittedByName: string | null
  reviewStatus: string
  reviewedByName: string | null
  reviewedAt: string | null
  reviewComment: string | null
}

/** 历次提交清单（工单 07 验收第 9 条：已实施页与评估页的「提交历史」数据源；实例不存在给 404） */
export function listSubmissions(db: Dbx, executionId: number): SubmissionRow[] {
  const [execution] = db.select({ id: checklistExecution.id }).from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!execution) throw new ExecutionNotFound(`执行实例 ${executionId} 不存在`)
  const userNames = new Map(db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]))
  return db.select().from(executionSubmission)
    .where(eq(executionSubmission.executionId, executionId))
    .orderBy(desc(executionSubmission.submissionNo)).all()
    .map((s) => ({
      submissionNo: s.submissionNo,
      submittedAt: s.submittedAt,
      submittedByName: userNames.get(s.submittedBy) ?? null,
      reviewStatus: s.reviewStatus,
      reviewedByName: s.reviewedBy !== null ? userNames.get(s.reviewedBy) ?? null : null,
      reviewedAt: s.reviewedAt,
      reviewComment: s.reviewComment,
    }))
}

/** 一次提交的冻结快照（解析后的 content_snapshot_json；不存在给 404） */
export function getSubmissionSnapshot(db: Dbx, executionId: number, submissionNo: number): unknown {
  const [execution] = db.select({ id: checklistExecution.id }).from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!execution) throw new ExecutionNotFound(`执行实例 ${executionId} 不存在`)
  const [row] = db.select().from(executionSubmission)
    .where(and(eq(executionSubmission.executionId, executionId), eq(executionSubmission.submissionNo, submissionNo)))
    .limit(1).all()
  if (!row) throw new ExecutionNotFound(`执行实例 ${executionId} 没有第 ${submissionNo} 次提交记录`)
  return safeParse(row.contentSnapshotJson)
}
