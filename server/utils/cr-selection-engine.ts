// CR（符合性报告）取数与覆盖引擎（M4（里程碑 4，报告）工单 02，义务①②）：
// 口径唯一全列处＝.scratch/report-m4/spec.md「CR（符合性报告）取数与覆盖引擎（工单 02）」节，
// 此处只摘引擎侧行为（票面与页面一律引用规格、不复述）：
// - 目标条款集：注册期目标版本下、适用专业（注册期 scope_json（范围）收窄时按其过滤——货运七专业，
//   CAB（客舱）不适用）的全部 audit_item（标准条款）；
// - 候选评估五门槛（确认记录第 14 项、设计 8.2、CR-03）：①标准来源（source_type='standard' 且
//   standard_item_id 非空——内部与临时项不计，CR-05）；②版本匹配（评估所属实例的检查单版本组成项所引
//   条款属注册期目标版本，或经 standard_item_mapping 已确认映射〔allow_reuse（允许沿用）且 unchanged
//   （要求未变）——库约束保证二者同时成立〕到目标条款——沿用记映射依据、不改原评估来源，确认记录第 26 项）；
//   ③时间（assessed_on 落在注册期起止内且不晚于统计截止日）；④复核通过（所属实例 status='approved'——
//   M2（里程碑 2，计划与执行）事实：提交计检查完成不等同报告有效性）；⑤必要字段完整（结论非空、
//   assessed_on 非空；不适用须有不适用理由〔库约束兜底、引擎复查〕；不符合须存在派生问题行
//   〔M2（里程碑 2，计划与执行）机制保证——引擎复查，缺失计入「缺少必要资料」〕）；
// - 每目标条款的选择（CR-02、确认记录第 3 节第 5 项）：通过五门槛的候选按「实际评估日期倒序→该次
//   approved（通过）提交 reviewed_at 倒序→评估标识倒序」稳定取一；同条款不重复计覆盖；
// - 计数口径（CR-04、确认记录第 16 项）：条款总数＝目标集；有效不适用＝被采用评估结论为不适用——
//   从分子分母均排除；已审适用＝存在被采用有效评估且非有效不适用的去重条款数（有效不符合也属已审——
//   已审不等于符合）；未覆盖＝适用条款中无被采用有效评估者；不符合数＝被采用评估结论为不符合的条款数；
//   适用条款数为 0 时「—（无适用条款）」，不显示 0% 或 100%；
// - 取数轨迹（CR-03、CR-07）：逐条款存候选清单（评估标识、实例、任务、实际日期、复核时间、是否被采用）、
//   排除原因（未通过复核／时间超出范围／版本不匹配／缺少必要资料）与映射依据——结构即工单 03 写入
//   selection_trace_json 的原料（本票只产出返回值、不写报告行）；
// - 关联未关闭问题（CR-06）：对每个目标条款，经 assessment（评估）→issue（问题）取 ledger_status='registered'
//   （正式入账）、closed_at（关闭时间）为空、未撤销的问题快照——最新评估为符合时仍展示（新评估符合不能
//   隐藏未关闭问题）；issue_state_captured_at（问题状态取数时间）与评估截止日分别表示（CR-14——不把当前
//   状态误称历史状态）；
// - 推导不回写（domain-003 同款）：本模块只做只读查询，不写任何业务表；写只发生在报告创建/刷新
//   （工单 03 写报告行与采用行）。
// 消费方：工单 03（CR（符合性报告）采用行）与工单 08（审计覆盖率页）共用同一模块，不另写第二套取数
// （设计 8.3「查询统一事实，不另建覆盖率台账」）。本票不建接口与页面。
// 报错走共用映射口径：入参不合法抛 CrEngineRejected（接口层转 400）、注册期或版本不存在抛
// CrEngineNotFound（接口层转 404）；原因放消息。
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, assessment, auditItem, auditTask, checklistExecution, executionSubmission,
  issue, registrationPeriod, standardItemMapping, standardVersion,
} from '../db/schema'
import { CONCLUSION_LABELS, isProblemConclusion } from './execution-service'
import { APPLICABLE_DISCIPLINES, DISCIPLINE_CODES, DISCIPLINE_NAMES, type DisciplineCode } from './disciplines'
import { isValidCalendarDate } from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

/** 入参被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class CrEngineRejected extends Error {}
/** 注册期或目标版本不存在（接口层转 404） */
export class CrEngineNotFound extends Error {}

function reject(message: string): never {
  throw new CrEngineRejected(message)
}

/** 排除原因的四类文案（CR-03；取数轨迹逐候选给出——与规格「未通过复核／时间超出范围／版本不匹配／
 *  缺少必要资料」逐字对齐，测试按这份常量断言） */
export const CR_EXCLUSION_REASONS = {
  review: '未通过复核',
  time: '时间超出范围',
  version: '版本不匹配',
  fields: '缺少必要资料',
} as const

/** 适用条款数为 0 时的显示标记（CR-04、确认记录第 16 项——不显示 0% 或 100%） */
export const NO_APPLICABLE_ITEMS_LABEL = '—（无适用条款）'

// ---------- 参数与解析 ----------

/** 引擎入参（工单 03 存 selection_parameters_json 的原料；「今天」可传参固定日期——测试用） */
export interface CrSelectionParams {
  /** 注册期标识 */
  periodId: number
  /** 目标标准版本标识；缺省＝注册期自身的 standard_version_id */
  standardVersionId?: number
  /** 专业范围（编码数组）；缺省＝注册期 scope_json 的专业清单，再缺省＝全部适用专业 */
  disciplines?: string[]
  /** 统计截止日（assessed_on 不得晚于它；与问题状态取数时间分别表示——CR-14） */
  cutoffOn: string
  /** 取数时刻（问题状态取数时间 issue_state_captured_at 的值；中国时区语义由调用方保证） */
  now: string
}

/** 解析后的取数上下文（结果里的参数回显用同一形状） */
export interface CrSelectionContext {
  periodId: number
  periodCode: string
  startsOn: string
  endsOn: string
  standardVersionId: number
  standardVersionCode: string
  disciplines: string[]
  cutoffOn: string
}

/** 解析入参：装载注册期与目标版本行、解析专业范围缺省链、校验日期形状 */
function resolveContext(db: Dbx, params: CrSelectionParams): CrSelectionContext {
  if (!Number.isInteger(params.periodId) || params.periodId <= 0)
    reject(`注册期标识必须是正整数，收到「${String(params.periodId)}」`)
  if (typeof params.cutoffOn !== 'string' || !isValidCalendarDate(params.cutoffOn))
    reject(`统计截止日必须是「年-月-日」的真实日历日（如 2027-06-30），收到「${String(params.cutoffOn)}」`)
  if (typeof params.now !== 'string' || !params.now.trim())
    reject('取数时刻（now）必填（问题状态取数时间的值）')

  const [period] = db.select().from(registrationPeriod).where(eq(registrationPeriod.id, params.periodId)).limit(1).all()
  if (!period) throw new CrEngineNotFound(`注册期 ${params.periodId} 不存在`)

  const versionId = params.standardVersionId ?? period.standardVersionId
  if (!Number.isInteger(versionId) || versionId <= 0)
    reject(`目标标准版本标识必须是正整数，收到「${String(versionId)}」`)
  const [version] = db.select().from(standardVersion).where(eq(standardVersion.id, versionId)).limit(1).all()
  if (!version) throw new CrEngineNotFound(`目标标准版本 ${versionId} 不存在`)
  // 不校验版本状态：注册期建好后目标版本可能已转 historical（历史）——旧期重算/新修订仍须可取数

  // 注册期 scope_json 的形状与 registration-period-service 一致：{ disciplines: [...] }；缺省范围＝注册期范围（空则全部适用专业）
  const scope = JSON.parse(period.scopeJson) as { disciplines?: string[] }
  const periodScope = scope.disciplines && scope.disciplines.length > 0 ? [...new Set(scope.disciplines)] : [...APPLICABLE_DISCIPLINES]
  let disciplines: string[]
  if (params.disciplines !== undefined) {
    if (!Array.isArray(params.disciplines) || params.disciplines.length === 0)
      reject('专业范围必须是专业编码的非空数组（缺省为注册期范围或全部适用专业）')
    for (const code of params.disciplines) {
      if (typeof code !== 'string' || !DISCIPLINE_CODES.includes(code as DisciplineCode))
        reject(`专业范围里的「${String(code)}」不是已知专业（候选：${DISCIPLINE_CODES.join('、')}）`)
      // R07（第 7 轮）存疑②收口：取数参数只能收窄不能扩大——传入专业必须在注册期范围内
      if (!periodScope.includes(code))
        reject(`专业范围里的「${code}」超出注册期 ${period.code} 的范围（注册期：${periodScope.join('、')}）——取数参数只能收窄不能扩大`)
    }
    disciplines = [...new Set(params.disciplines)]
  } else {
    disciplines = periodScope
  }

  return {
    periodId: period.id,
    periodCode: period.code,
    startsOn: period.startsOn,
    endsOn: period.endsOn,
    standardVersionId: version.id,
    standardVersionCode: version.code,
    disciplines,
    cutoffOn: params.cutoffOn,
  }
}

// ---------- 轨迹与结果的类型（工单 03 的 selection_trace_json / related_issues_snapshot_json 原料） ----------

/** 一条候选在取数轨迹里的条目（逐条款候选清单的一行；exclusionEntries 空数组＝通过五门槛） */
export interface CrCandidateTrace {
  /** 候选挂靠的目标条款（直连或经映射） */
  targetItemId: number
  targetItemCode: string
  assessmentId: number
  executionId: number
  taskId: number | null
  taskCode: string | null
  /** 实际评估日期（未填为 null——按「缺少必要资料」排除） */
  assessedOn: string | null
  /** 该次 approved（通过）提交的复核时间（实例未复核通过时为 null） */
  reviewedAt: string | null
  /** 该次 approved（通过）提交的标识（实例未复核通过时为 null） */
  submissionId: number | null
  conclusion: string | null
  assigneeId: number
  assigneeName: string
  /** 是否被采用为本目标条款的最近一次有效评估 */
  adopted: boolean
  /** 排除条目（原因文案×可读明细成对——R07（第 7 轮）判断题①改对式结构：同类原因可对应多条明细，
   *  下钻展示不靠两个数组的索引对齐；空数组＝通过五门槛） */
  exclusionEntries: Array<{ reason: string; detail: string }>
  /** 映射依据（经 standard_item_mapping 沿用时记映射行标识；直连目标版本为 null） */
  mappingId: number | null
  /** 与目标条款的挂靠方式：direct（直连目标版本）/ mapping（经映射） */
  link: 'direct' | 'mapping'
}

/** 被采用评估的源字段原料（工单 03 写 report_assessment.source_snapshot_json 的原料——条款正文与
 *  模板章节内容在工单 03 侧组装，此处给评估侧事实） */
export interface CrAdoptedSource {
  conclusion: string
  conclusionLabel: string
  assessedOn: string
  assigneeId: number
  assigneeName: string
  comment: string | null
  referenceDocuments: unknown[]
  actions: unknown[]
  maturity: unknown
  notApplicableReason: string | null
}

/** 一个目标条款的关联未关闭问题快照（CR-06——最新评估为符合时仍展示） */
export interface CrRelatedIssueSnapshot {
  issueId: number
  number: string
  assessmentId: number
  category: string | null
  discoveredOn: string
  dueOn: string | null
  status: string
  severity: number | null
  likelihood: number | null
  riskValue: number | null
  automaticRiskLevel: number | null
  adjustedRiskLevel: number | null
  departmentId: number | null
}

/** 一个目标条款的选择结果（轨迹逐条款一节） */
export interface CrTargetSelection {
  targetItemId: number
  targetItemCode: string
  disciplineCode: string
  subsectionCode: string
  nature: string
  /** 被采用的最近一次有效评估（无有效候选＝未覆盖，为 null） */
  adopted: {
    assessmentId: number
    executionId: number
    submissionId: number
    reviewedAt: string
    assessedOn: string
    conclusion: string
    conclusionLabel: string
    mappingId: number | null
    link: 'direct' | 'mapping'
    source: CrAdoptedSource
  } | null
  /** 候选清单（选择序：实际评估日期倒序→复核时间倒序→评估标识倒序；含被排除候选与原因） */
  candidates: CrCandidateTrace[]
  /** 关联未关闭问题（registered、未关闭、未撤销——按发现日期升序） */
  relatedIssues: CrRelatedIssueSnapshot[]
}

/** selectPerTarget 的返回值（selection_trace_json 的整棵原料＋参数回显） */
export interface CrSelectionResult {
  context: CrSelectionContext
  /** 问题状态取数时间（与 context.cutoffOn〔评估截止日〕分别表示——CR-14） */
  issueStateCapturedAt: string
  targets: CrTargetSelection[]
}

// ---------- 内部核心（三个导出函数共用同一份取数与判定——同源的保证） ----------

/** 一条候选的内部求值形态（门槛判定中间态） */
interface CandidateEval extends CrCandidateTrace {
  /** 五门槛是否全过（adopted 只从全过者里选） */
  eligible: boolean
}

/** 候选选择序比较器：实际评估日期倒序→复核时间倒序→评估标识倒序（null 视为最小——稳定排序，
 *  确认记录第 3 节第 5 项的同日排序规则） */
function candidateOrder(a: CandidateEval, b: CandidateEval): number {
  const aDate = a.assessedOn ?? ''
  const bDate = b.assessedOn ?? ''
  if (aDate !== bDate) return aDate < bDate ? 1 : -1
  const aReviewed = a.reviewedAt ?? ''
  const bReviewed = b.reviewedAt ?? ''
  if (aReviewed !== bReviewed) return aReviewed < bReviewed ? 1 : -1
  return b.assessmentId - a.assessmentId
}

/** 引擎核心：解析参数→定目标集→取候选→逐条过五门槛→逐条款选择→关联未关闭问题 */
function runEngine(db: Dbx, params: CrSelectionParams): CrSelectionResult {
  const context = resolveContext(db, params)

  // 目标条款集：目标版本×专业范围（收窄时按其过滤）；按编号排序保证输出稳定
  const targetItems = db.select().from(auditItem)
    .where(and(eq(auditItem.versionCode, context.standardVersionCode), inArray(auditItem.disciplineCode, context.disciplines)))
    .orderBy(asc(auditItem.code)).all()
  const targetById = new Map(targetItems.map((t) => [t.id, t]))

  // 指向目标集的跨版映射（含未确认沿用——轨迹要注明「版本不匹配」）；同源多行按标识升序保证确定性
  const mappingRows = targetById.size
    ? db.select().from(standardItemMapping)
      .where(inArray(standardItemMapping.targetItemId, [...targetById.keys()]))
      .orderBy(asc(standardItemMapping.id)).all()
    : []
  /** 源条款 → 挂靠清单（一对多：一个源条款可能映射到多个目标；reusable＝已确认可沿用） */
  const linksBySource = new Map<number, { targetItemId: number; mappingId: number; reusable: boolean }[]>()
  for (const row of mappingRows) {
    const list = linksBySource.get(row.sourceItemId) ?? []
    list.push({ targetItemId: row.targetItemId, mappingId: row.id, reusable: row.allowReuse })
    linksBySource.set(row.sourceItemId, list)
  }

  // 候选评估：标准来源、条款在（目标集 ∪ 映射源）里的全部评估行（内部与临时项天然不取——CR-05）
  const sourceIds = [...new Set([...targetById.keys(), ...linksBySource.keys()])]
  const assessmentRows = sourceIds.length
    ? db.select({
      id: assessment.id,
      executionId: assessment.executionId,
      standardItemId: assessment.standardItemId,
      assessedOn: assessment.assessedOn,
      conclusion: assessment.conclusion,
      assigneeId: assessment.assigneeId,
      comment: assessment.comment,
      referenceDocumentsJson: assessment.referenceDocumentsJson,
      actionsJson: assessment.actionsJson,
      maturityJson: assessment.maturityJson,
      notApplicableReason: assessment.notApplicableReason,
      executionStatus: checklistExecution.status,
      taskId: auditTask.id,
      taskCode: auditTask.code,
    })
      .from(assessment)
      .innerJoin(checklistExecution, eq(assessment.executionId, checklistExecution.id))
      .leftJoin(auditTask, eq(checklistExecution.taskId, auditTask.id))
      .where(and(
        eq(assessment.sourceType, 'standard'),
        eq(assessment.isActive, true), // R07（第 7 轮）存疑①收口：换版/撤回重建产生的失效空行（is_active=0）不是有效评估位置——不入候选与轨迹（M2（里程碑 2，计划与执行）机制保证失效行无实质内容——未填写才重建）
        isNotNull(assessment.standardItemId),
        inArray(assessment.standardItemId, sourceIds),
      ))
      .all()
    : []

  // 各实例的 approved（通过）提交（uq_submission_approved 保证每实例至多一份——reviewed_at 的来源）
  const executionIds = [...new Set(assessmentRows.map((r) => r.executionId))]
  const approvedRows = executionIds.length
    ? db.select({ executionId: executionSubmission.executionId, id: executionSubmission.id, reviewedAt: executionSubmission.reviewedAt })
      .from(executionSubmission)
      .where(and(eq(executionSubmission.reviewStatus, 'approved'), inArray(executionSubmission.executionId, executionIds)))
      .all()
    : []
  const approvedByExecution = new Map(approvedRows.map((row) => [row.executionId, row]))

  // 候选评估的派生问题行（门槛⑤「不符合须有派生问题行」的复查依据；assessment_id 唯一）
  const assessmentIds = assessmentRows.map((r) => r.id)
  const issueRows = assessmentIds.length
    ? db.select().from(issue).where(inArray(issue.assessmentId, assessmentIds)).all()
    : []
  const issueByAssessment = new Map(issueRows.map((row) => [row.assessmentId, row]))

  // 分工人姓名（轨迹展示）
  const assigneeIds = [...new Set(assessmentRows.map((r) => r.assigneeId))]
  const nameRows = assigneeIds.length
    ? db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
      .where(inArray(appUser.id, assigneeIds)).all()
    : []
  const nameById = new Map(nameRows.map((row) => [row.id, row.displayName]))

  /** 逐条过五门槛并给出排除原因（CR-03 四类文案＋可读明细） */
  const evaluate = (row: (typeof assessmentRows)[number], link: {
    targetItemId: number
    kind: 'direct' | 'mapping'
    mappingId: number | null
    reusable: boolean
  }): CandidateEval => {
    const approved = approvedByExecution.get(row.executionId)
    const derivedIssue = issueByAssessment.get(row.id)
    const entries: Array<{ reason: string; detail: string }> = []
    /** 记一条排除（原因×明细成对——R07（第 7 轮）判断题①：同类原因可多条明细，消费方按 reason 分组） */
    const pushReason = (reason: string, detail: string) => {
      entries.push({ reason, detail })
    }
    // 门槛②版本匹配：直连目标版本，或经已确认（allow_reuse＝1）映射沿用；未确认映射挂靠进轨迹并注明
    if (link.kind === 'mapping' && !link.reusable) {
      pushReason(CR_EXCLUSION_REASONS.version, `评估所属条款与目标条款之间只有未确认沿用的映射（映射标识 ${link.mappingId}）——要求未变的跨版映射须经标准管理员确认后才可沿用`)
    }
    // 门槛③时间：assessed_on 在注册期起止内且不晚于统计截止日（null 归门槛⑤「缺少必要资料」）
    if (row.assessedOn !== null && !(row.assessedOn >= context.startsOn && row.assessedOn <= context.endsOn && row.assessedOn <= context.cutoffOn)) {
      if (row.assessedOn < context.startsOn || row.assessedOn > context.endsOn) {
        pushReason(CR_EXCLUSION_REASONS.time, `实际评估日期 ${row.assessedOn} 不在注册期 ${context.periodCode}（${context.startsOn} 至 ${context.endsOn}）内`)
      } else {
        pushReason(CR_EXCLUSION_REASONS.time, `实际评估日期 ${row.assessedOn} 晚于统计截止日 ${context.cutoffOn}`)
      }
    }
    // 门槛④复核通过：所属实例 status='approved'（M2（里程碑 2，计划与执行）事实）
    if (row.executionStatus !== 'approved') {
      pushReason(CR_EXCLUSION_REASONS.review, `所属实例（标识 ${row.executionId}）当前状态为「${row.executionStatus}」，未复核通过`)
    }
    // 门槛⑤必要字段完整：结论与实际日期非空；不适用须有理由（库约束兜底、引擎复查）；不符合须有派生问题行
    if (row.conclusion === null) {
      pushReason(CR_EXCLUSION_REASONS.fields, '未填写结论')
    }
    if (row.assessedOn === null) {
      pushReason(CR_EXCLUSION_REASONS.fields, '未填实际评估日期')
    }
    if (row.conclusion === 'not_applicable' && !(row.notApplicableReason !== null && row.notApplicableReason.trim().length > 0)) {
      pushReason(CR_EXCLUSION_REASONS.fields, '结论为不适用但没有不适用理由')
    }
    if (isProblemConclusion('standard', row.conclusion) && !derivedIssue) {
      pushReason(CR_EXCLUSION_REASONS.fields, '结论为不符合但没有派生问题行')
    }
    return {
      targetItemId: link.targetItemId,
      targetItemCode: targetById.get(link.targetItemId)?.code ?? String(link.targetItemId),
      assessmentId: row.id,
      executionId: row.executionId,
      taskId: row.taskId,
      taskCode: row.taskCode,
      assessedOn: row.assessedOn,
      reviewedAt: approved?.reviewedAt ?? null,
      submissionId: approved?.id ?? null,
      conclusion: row.conclusion,
      assigneeId: row.assigneeId,
      assigneeName: nameById.get(row.assigneeId) ?? `用户 ${row.assigneeId}`,
      adopted: false,
      exclusionEntries: entries,
      mappingId: link.mappingId,
      link: link.kind,
      eligible: entries.length === 0,
    }
  }

  // 逐条款挂靠候选：直连目标版本的评估只挂直连目标；其余按映射挂靠（含未确认——轨迹注明）
  const candidatesByTarget = new Map<number, CandidateEval[]>()
  for (const row of assessmentRows) {
    const itemId = row.standardItemId as number
    if (targetById.has(itemId)) {
      const list = candidatesByTarget.get(itemId) ?? []
      list.push(evaluate(row, { targetItemId: itemId, kind: 'direct', mappingId: null, reusable: true }))
      candidatesByTarget.set(itemId, list)
      continue
    }
    for (const link of linksBySource.get(itemId) ?? []) {
      const list = candidatesByTarget.get(link.targetItemId) ?? []
      list.push(evaluate(row, { targetItemId: link.targetItemId, kind: 'mapping', mappingId: link.mappingId, reusable: link.reusable }))
      candidatesByTarget.set(link.targetItemId, list)
    }
  }

  // 关联未关闭问题（CR-06）：经「直连或已确认映射」挂靠到目标条款的评估→问题，取正式入账、未关闭、
  // 未撤销（ledger_status='registered' 已排除 withdrawn（已撤销）与 draft（草稿））——不经时间与复核
  // 门槛（问题状态是取数时刻的当前状态，与评估截止日分别表示——CR-14）；最新评估为符合时仍展示
  const relatedIssuesByTarget = new Map<number, CrRelatedIssueSnapshot[]>()
  for (const row of assessmentRows) {
    const itemId = row.standardItemId as number
    const targets: number[] = targetById.has(itemId)
      ? [itemId]
      : (linksBySource.get(itemId) ?? []).filter((l) => l.reusable).map((l) => l.targetItemId)
    const derivedIssue = issueByAssessment.get(row.id)
    if (!derivedIssue || derivedIssue.ledgerStatus !== 'registered' || derivedIssue.closedAt !== null) continue
    for (const targetItemId of targets) {
      const list = relatedIssuesByTarget.get(targetItemId) ?? []
      list.push({
        issueId: derivedIssue.id,
        number: derivedIssue.number,
        assessmentId: row.id,
        category: derivedIssue.category,
        discoveredOn: derivedIssue.discoveredOn,
        dueOn: derivedIssue.dueOn,
        status: derivedIssue.status,
        severity: derivedIssue.severity,
        likelihood: derivedIssue.likelihood,
        riskValue: derivedIssue.riskValue,
        automaticRiskLevel: derivedIssue.automaticRiskLevel,
        adjustedRiskLevel: derivedIssue.adjustedRiskLevel,
        departmentId: derivedIssue.departmentId,
      })
      relatedIssuesByTarget.set(targetItemId, list)
    }
  }

  // 逐条款选择与轨迹组装
  const targets: CrTargetSelection[] = targetItems.map((item) => {
    const candidates = (candidatesByTarget.get(item.id) ?? []).sort(candidateOrder)
    const winner = candidates.find((c) => c.eligible) ?? null
    if (winner) winner.adopted = true
    const related = (relatedIssuesByTarget.get(item.id) ?? [])
      .sort((a, b) => (a.discoveredOn === b.discoveredOn ? a.issueId - b.issueId : (a.discoveredOn < b.discoveredOn ? -1 : 1)))
    const adoptedRow = winner ? assessmentRows.find((r) => r.id === winner.assessmentId) : undefined
    const conclusionLabel = winner?.conclusion ? (CONCLUSION_LABELS[winner.conclusion] ?? winner.conclusion) : null
    return {
      targetItemId: item.id,
      targetItemCode: item.code,
      disciplineCode: item.disciplineCode,
      subsectionCode: item.subsectionCode,
      nature: item.nature,
      adopted: winner && adoptedRow ? {
        assessmentId: winner.assessmentId,
        executionId: winner.executionId,
        submissionId: winner.submissionId as number,
        reviewedAt: winner.reviewedAt as string,
        assessedOn: winner.assessedOn as string,
        conclusion: winner.conclusion as string,
        conclusionLabel: conclusionLabel as string,
        mappingId: winner.mappingId,
        link: winner.link,
        source: {
          conclusion: winner.conclusion as string,
          conclusionLabel: conclusionLabel as string,
          assessedOn: winner.assessedOn as string,
          assigneeId: winner.assigneeId,
          assigneeName: winner.assigneeName,
          comment: adoptedRow.comment,
          referenceDocuments: safeParseJson(adoptedRow.referenceDocumentsJson),
          actions: safeParseJson(adoptedRow.actionsJson),
          maturity: safeParseJsonOrNull(adoptedRow.maturityJson),
          notApplicableReason: adoptedRow.notApplicableReason,
        },
      } : null,
      candidates,
      relatedIssues: related,
    }
  })

  return { context, issueStateCapturedAt: params.now, targets }
}

/** JSON（JavaScript 对象表示法）列的安全解析（坏值回退空数组——与既有服务的宽松解析口径一致） */
function safeParseJson(json: string): unknown[] {
  try {
    const parsed = JSON.parse(json) as unknown
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** 可空 JSON（JavaScript 对象表示法）列的安全解析（null 或坏值为 null） */
function safeParseJsonOrNull(json: string | null): unknown {
  if (json === null) return null
  try {
    return JSON.parse(json) as unknown
  } catch {
    return null
  }
}

// ---------- 三个导出（collectCandidates / selectPerTarget / aggregateCoverage） ----------

/** 候选评估集合与各候选的排除原因（五门槛的逐条判定结果；扁平清单——每行带挂靠的目标条款）。
 *  与 selectPerTarget 同一份核心取数，保证两处口径一致 */
export function collectCandidates(db: Dbx, params: CrSelectionParams): CrCandidateTrace[] {
  const result = runEngine(db, params)
  return result.targets.flatMap((t) => t.candidates)
}

/** 每目标条款的稳定选择与取数轨迹（CR-02/CR-03/CR-07——selection_trace_json 的整棵原料） */
export function selectPerTarget(db: Dbx, params: CrSelectionParams): CrSelectionResult {
  return runEngine(db, params)
}

// ---------- 覆盖率聚合（与逐条款明细同源——工单 08 的审计覆盖率页复用本模块） ----------

/** 逐条款明细的一行（聚合从这些行汇总——同源；工单 08 的未覆盖条款查询与最近有效评估追溯也用这份） */
export interface CrCoverageItem {
  targetItemId: number
  targetItemCode: string
  disciplineCode: string
  subsectionCode: string
  nature: string
  /** 覆盖归类：audited_applicable（已审适用——有效不符合也属已审）/ valid_not_applicable（有效不适用，
   *  分子分母双排除）/ uncovered（未覆盖） */
  category: 'audited_applicable' | 'valid_not_applicable' | 'uncovered'
  conclusion: string | null
  conclusionLabel: string | null
  /** 被采用评估结论为不符合（documented_only／implemented_only／neither 三态——与 M2（里程碑 2，
   *  计划与执行）草稿问题派生共用一份口径 isProblemConclusion） */
  nonconforming: boolean
  assessedOn: string | null
  reviewedAt: string | null
  assessmentId: number | null
  mappingId: number | null
  assigneeName: string | null
  /** 关联未关闭问题数（CR-06——最新评估为符合时仍展示） */
  openRelatedIssues: number
}

/** 一组（专业或整体）的覆盖计数（CR-04、6.3.4 公式、确认记录第 16 项） */
export interface CrCoverageTotals {
  /** 条款总数＝目标集条数（含有效不适用——从分子分母排除前的口径） */
  totalTargets: number
  /** 有效不适用＝被采用评估结论为不适用（且理由完整——门槛⑤已保证）的条款数 */
  validNotApplicable: number
  /** 适用条款数＝总数−有效不适用 */
  applicable: number
  /** 已审适用＝存在被采用有效评估且非有效不适用的去重条款数（有效不符合也属已审） */
  auditedApplicable: number
  /** 未覆盖＝适用条款中无被采用有效评估者 */
  uncovered: number
  /** 不符合数＝被采用评估结论为不符合的条款数 */
  nonconforming: number
  /** 覆盖率＝已审适用／适用（0—1；适用为 0 时 null——不以 0% 或 100% 误导） */
  coverageRate: number | null
  /** 覆盖率显示（百分比一位小数；适用为 0 时＝NO_APPLICABLE_ITEMS_LABEL「—（无适用条款）」） */
  coverageLabel: string
}

/** 按专业分组的一行 */
export interface CrCoverageGroup extends CrCoverageTotals {
  disciplineCode: string
  disciplineName: string
}

/** aggregateCoverage 的返回值（聚合与逐条款明细同源——同一份核心取数） */
export interface CrCoverageAggregate {
  context: CrSelectionContext
  issueStateCapturedAt: string
  /** 整体（不分专业）的计数 */
  overall: CrCoverageTotals
  /** 按专业分组（学科显示名取八分册码表；目标集为空时组清单为空） */
  groups: CrCoverageGroup[]
  /** 逐条款明细（聚合的计数来源——手工重算与页面明细共用） */
  items: CrCoverageItem[]
}

/** 计数的纯汇总（专业分组与整体共用——同源的第二道保证：两组数字出自同一份明细行） */
function totalsOf(items: CrCoverageItem[]): CrCoverageTotals {
  const validNotApplicable = items.filter((i) => i.category === 'valid_not_applicable').length
  const auditedApplicable = items.filter((i) => i.category === 'audited_applicable').length
  const applicable = items.length - validNotApplicable
  const rate = applicable > 0 ? Math.round((auditedApplicable / applicable) * 10000) / 10000 : null
  return {
    totalTargets: items.length,
    validNotApplicable,
    applicable,
    auditedApplicable,
    uncovered: applicable - auditedApplicable,
    nonconforming: items.filter((i) => i.nonconforming).length,
    coverageRate: rate,
    coverageLabel: rate === null ? NO_APPLICABLE_ITEMS_LABEL : `${Math.round(rate * 1000) / 10}%`,
  }
}

/** 覆盖率聚合视图：按专业分组的计数＋逐条款明细（CR-04、6.3.4——CR（符合性报告）的
 *  coverage_snapshot_json 与工单 08 的覆盖率页共用本函数，不另写第二套取数） */
export function aggregateCoverage(db: Dbx, params: CrSelectionParams): CrCoverageAggregate {
  const result = runEngine(db, params)
  const items: CrCoverageItem[] = result.targets.map((t) => {
    const nonconforming = t.adopted !== null && isProblemConclusion('standard', t.adopted.conclusion)
    const category: CrCoverageItem['category'] = t.adopted === null
      ? 'uncovered'
      : t.adopted.conclusion === 'not_applicable' ? 'valid_not_applicable' : 'audited_applicable'
    return {
      targetItemId: t.targetItemId,
      targetItemCode: t.targetItemCode,
      disciplineCode: t.disciplineCode,
      subsectionCode: t.subsectionCode,
      nature: t.nature,
      category,
      conclusion: t.adopted?.conclusion ?? null,
      conclusionLabel: t.adopted?.conclusionLabel ?? null,
      nonconforming,
      assessedOn: t.adopted?.assessedOn ?? null,
      reviewedAt: t.adopted?.reviewedAt ?? null,
      assessmentId: t.adopted?.assessmentId ?? null,
      mappingId: t.adopted?.mappingId ?? null,
      assigneeName: t.adopted?.source.assigneeName ?? null,
      openRelatedIssues: t.relatedIssues.length,
    }
  })
  const groups: CrCoverageGroup[] = [...new Set(items.map((i) => i.disciplineCode))].sort().map((code) => ({
    disciplineCode: code,
    disciplineName: DISCIPLINE_NAMES[code as DisciplineCode] ?? code,
    ...totalsOf(items.filter((i) => i.disciplineCode === code)),
  }))
  return {
    context: result.context,
    issueStateCapturedAt: result.issueStateCapturedAt,
    overall: totalsOf(items),
    groups,
    items,
  }
}
