// 检查单实例执行基础服务（M2（里程碑 2，计划与执行）工单 05）：队列两页、评估详情与保存、
// 执行前版本更新与锁版、分工改派、临时检查项追加。
// 口径（.scratch/plan-m2/spec.md「检查单实例执行基础」一节为唯一全列处；D8—D11 已裁定同意，权威记录
// .scratch/plan-m2/ruling.md）：
// - 队列两页（EXEC-01、EXEC-02）：待实施＝已下发且状态 not_started/filling/returned（调减转 reduced 的退出
//   队列——工单 03 的口径）；已实施＝first_submitted_at 非空；退回补充的实例同时出现在两页并标「退回补充」（D11）。
//   可见范围＝本人为负责人或分工成员，持 plan.write（编制年度批次与条目、专项立项、月度排期与分工、转单、下发与
//   撤回、调减申请、催办）者全量；详情查看按同一口径（组长与任务成员可查看——EXEC-03）。
// - 执行前版本更新（义务①，domain-001；D9 懒换版）：未锁版实例在加载（或工单 08 的导出）时，所引用检查单存在
//   更新的生效版本 → 事务内换版——checklist_version_id 更新、评估行按新版组成项重建（键匹配的保留内容与分工、
//   移除的转 is_active 假、新增的建行且分工默认＝负责人、临时项一律保留）、记换版业务事件（快照存前后版本与
//   范围变化）；版本比较用 M1（里程碑 1，检查单）落点 GET /api/checklists/[id]/versions 背后的读模型函数
//   （listChecklistVersions），不另写一套。
// - 锁版（D8）：首次成功保存实质评估内容写实例 first_filled_at 并转 filling——实质内容＝结论、评估说明、
//   参考文件、审计行动、成熟度记录任一非空（证据上传与问题草稿随工单 06、07 接入后同样触发；问题草稿只在
//   结论为不符合时派生，结论本身已触发）；仅打开页面、调整分工、追加临时项不锁版；锁版后实例的
//   checklist_version_id 不再自动变化；清空内容不解锁，退回补充也不换版。
// - 保存并发校验（EXEC-12）：保存带检查项 updated_revision，与库不符得 400「内容已被他人更新，请重新载入」；
//   保存带加载时的 checklist_version_id，已换版得 400「检查单已换版，请重新载入」（D9）。
// - 结论分域（库约束 ck_assessment_conclusion_domain 兜底）：标准来源限五态（已文件化且已实施／仅文件化未实施／
//   已实施未文件化／均未落实／不适用），内部与临时项限三态（符合／不符合／不适用）；不适用必填理由
//   （库约束 ck_assessment_na_reason 兜底）。
// - 逐项字段（EXEC-06—EXEC-10、EXEC-17）：实际评估日期（年-月-日）、评估说明、参考文件及章节（清单）、
//   审计行动（清单）、成熟度（判据由页面调 M1（里程碑 1，检查单）版本检查项接口展示，人工档位与支撑说明存
//   maturity_json——不自动定档）。
// - 改派（EXEC-03，义务④）：负责人或组长可改派检查项分工，限任务成员且专业授权当天有效（整专业粒度——
//   用户确认记录第 2 节第 23 项），记业务事件；授权校验复用工单 04 的 checkAuthorization，不另写一套。
// - 临时检查项（EXEC-18）：任务成员在实例上追加，键 T:<序号>（按实例内历史最大序号加一——含 is_active 假的行，
//   只增不减）、必填检查要求与追加理由、追加人自动记录；三态结论；显示编号 TMP（临时）-<序号>；
//   换版重建时保留（义务①）。
// - 历史对比入口（EXEC-14）：详情带提交历史行数（快照数据由工单 07 产生，产生前页面显示「尚未提交」）。
// 保存不符合结论时的草稿问题派生在提交复核服务（工单 07，submission-service.ts）里，保存路径末尾调用
// （工单 07 做法 2：saveAssessment 接入 ensureDraftIssue，不另抄一份）。工单 04 的服务只被调用
// （checkAuthorization），除撤回的临时项保护一行校验（工单 05 票面验收项）外不做修改。
// 报错映射：ExecutionRejected（被拒绝，接口层转 400）、ExecutionNotFound（找不到，转 404）、
// ExecutionDenied（无权，转 403）。「今天」由调用方传入的 now（零时区时间串）换算中国时区日期（chinaDateOf）。
import { and, asc, eq, inArray, isNull, max } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, assessment, auditItem, auditPlanEntry, auditTask, businessEvent, checklist, checklistExecution,
  checklistItem, checklistVersion, executionSubmission, issue, organization, taskMember,
} from '../db/schema'
import { chinaDateOf } from '#shared/utils/china-date'
import { executionStatusLabel } from './execution-labels'
import { listChecklistVersions, customDisplayNo } from './checklist-query-service'
import { checkAuthorization } from './task-dispatch-service'
import { permissionsOf } from './permission-service'
import { ensureDraftIssue, discardDraftIfPresent, type DraftIssuePatch } from './submission-service'
import type { PlanActor } from './plan-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class ExecutionRejected extends Error {}
/** 目标对象不存在（接口层转 404） */
export class ExecutionNotFound extends Error {}
/** 当前用户无权做这一操作（接口层转 403——分工与任务角色层面的拒绝，不是权限码） */
export class ExecutionDenied extends Error {}

function reject(message: string): never {
  throw new ExecutionRejected(message)
}

function deny(message: string): never {
  throw new ExecutionDenied(message)
}

/** 日期（年-月-日）的形状 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ---------- 字段限额（演示口径的防呆，超长给可读原因） ----------

const COMMENT_MAX = 5000
const REFERENCE_MAX = 200
const LIST_COUNT_MAX = 20
const ACTION_MAX = 500
const NA_REASON_MAX = 2000
const MATURITY_NOTE_MAX = 2000
const MATURITY_TIER_MAX = 50
const REQUIREMENT_MAX = 2000
const APPEND_REASON_MAX = 500

// ---------- 结论词表（与库约束 ck_assessment_conclusion_domain 同款分域） ----------

/** 标准来源的五态结论 */
export const STANDARD_CONCLUSIONS = ['documented_implemented', 'documented_only', 'implemented_only', 'neither', 'not_applicable'] as const
/** 内部与临时项的三态结论 */
export const INTERNAL_CONCLUSIONS = ['conforming', 'nonconforming', 'not_applicable'] as const

/** 结论的中文显示名（页面与服务端拒绝原因共用） */
export const CONCLUSION_LABELS: Record<string, string> = {
  documented_implemented: '已文件化且已实施',
  documented_only: '仅文件化未实施',
  implemented_only: '已实施未文件化',
  neither: '均未落实',
  conforming: '符合',
  nonconforming: '不符合',
  not_applicable: '不适用',
}

const conclusionLabel = (value: string) => CONCLUSION_LABELS[value] ?? value

/**
 * 「不符合」结论的判定（草稿问题派生与提交校验共用一份口径）：
 * - 标准来源：五态里的「仅文件化未实施／已实施未文件化／均未落实」三种都算不符合——原型（m4-审计检查实施.html
 *   的 exProblem）把这三种标为「需记录问题」，与确认记录第 2 节第 3 项「强制标准不符合为发现项」的口径衔接；
 * - 内部与临时项：三态里的「不符合」（nonconforming）。
 */
export function isProblemConclusion(sourceType: string, conclusion: string | null): boolean {
  if (conclusion === null) return false
  if (sourceType === 'standard') return conclusion === 'documented_only' || conclusion === 'implemented_only' || conclusion === 'neither'
  return conclusion === 'nonconforming'
}

/** 临时项的显示编号：TMP（临时）-<序号>（数据约定）；键不是 T:<序号> 形状时原样显示键（不冒充） */
export function temporaryDisplayNo(itemKey: string): string {
  const m = /^T:(\d+)$/.exec(itemKey)
  return m ? `TMP-${m[1]}` : itemKey
}

/** 评估行来源快照的形状（下发、追加与换版重建写入同一形状——与工单 04 的 assessmentSnapshot 对齐） */
export interface AssessmentSourceSnapshot {
  sourceType: 'standard' | 'internal' | 'temporary'
  // 标准项
  code?: string | null
  versionCode?: string | null
  nature?: string | null
  discipline?: string | null
  subsection?: string | null
  textEn?: string | null
  textZh?: string | null
  // 内部与临时项
  requirementText?: string | null
  requirementTextEn?: string | null
  // 通用
  checkInstruction?: string | null
}

/** 来源快照的宽松解析（坏 JSON（JavaScript 对象表示法）按内部来源空快照处理）。
 *  里程碑末专项清理起导出：离线服务与提交复核服务共用同一份（R13（第 13 轮）/R19（第 19 轮）判断题） */
export function parseSourceSnapshot(json: string): AssessmentSourceSnapshot {
  try {
    const parsed = JSON.parse(json) as AssessmentSourceSnapshot
    return parsed && typeof parsed === 'object' ? parsed : { sourceType: 'internal' }
  } catch {
    return { sourceType: 'internal' }
  }
}

/** 评估行显示编号：标准项＝条款编号（来源快照）、自定义项＝CUS（自定义）-<序号>、临时项＝TMP（临时）-<序号> */
export function displayNoOf(row: Pick<typeof assessment.$inferSelect, 'itemKey' | 'sourceType'>, snapshot: AssessmentSourceSnapshot): string {
  if (row.sourceType === 'standard') return snapshot.code ?? row.itemKey
  if (row.sourceType === 'internal') return customDisplayNo(row.itemKey)
  return temporaryDisplayNo(row.itemKey)
}

/** 成熟度记录（maturity_json 的形状）：人工档位＋支撑说明——判据展示由页面调 M1（里程碑 1，检查单）接口取 */
export interface MaturityRecord {
  tier: string | null
  note: string | null
}

/** 成熟度记录的宽松解析（坏 JSON（JavaScript 对象表示法）按无记录处理）。
 *  里程碑末专项清理起导出：离线服务的导出组装共用同一份（R19（第 19 轮）判断题） */
export function parseMaturity(json: string | null): MaturityRecord | null {
  if (!json) return null
  try {
    const parsed = JSON.parse(json) as Partial<MaturityRecord>
    if (!parsed || typeof parsed !== 'object') return null
    return { tier: typeof parsed.tier === 'string' ? parsed.tier : null, note: typeof parsed.note === 'string' ? parsed.note : null }
  } catch {
    return null
  }
}

// ---------- 基础装载 ----------

/** 加载一个执行实例；不存在抛「找不到」 */
function loadExecutionOrThrow(db: Dbx, executionId: number): typeof checklistExecution.$inferSelect {
  if (!Number.isInteger(executionId) || executionId <= 0) reject('执行实例标识必须是正整数')
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!row) throw new ExecutionNotFound(`执行实例 ${executionId} 不存在`)
  return row
}

/** 加载实例的一行评估；不存在抛「找不到」（itemKey 是检查项键，如 S:ORG 1.1.1 / C:1 / T:1） */
function loadAssessmentOrThrow(db: Dbx, executionId: number, itemKey: string): typeof assessment.$inferSelect {
  const [row] = db.select().from(assessment)
    .where(and(eq(assessment.executionId, executionId), eq(assessment.itemKey, itemKey))).limit(1).all()
  if (!row) throw new ExecutionNotFound(`执行实例 ${executionId} 里没有检查项「${itemKey}」的评估行`)
  return row
}

/** 实例当前是否处于可填写状态（submitted/approved 只读——复核通过不许更正（domain-002 第 7 条）；withdrawn 不可填写）。
 *  里程碑末专项清理起导出：离线服务的导出/回传状态闸与保存路径共用同一份判定（R19（第 19 轮）判断题） */
export function editableStatusOf(execution: typeof checklistExecution.$inferSelect): boolean {
  return execution.status === 'not_started' || execution.status === 'filling' || execution.status === 'returned'
}

// ---------- 业务事件 ----------

/** 记一条业务事件（对象类型 checklist_execution / execution_submission / issue；动作与快照由调用方给定） */
export function recordExecutionEvent(db: Dbx, event: {
  objectType: 'checklist_execution' | 'execution_submission' | 'issue'
  objectId: number
  action: string
  actor: PlanActor
  now: string
  snapshot?: unknown
  state?: 'pending' | 'completed' | 'cancelled'
  assignedTo?: number | null
  comment?: string | null
}): void {
  db.insert(businessEvent).values({
    objectType: event.objectType,
    objectId: event.objectId,
    action: event.action,
    contentRevision: null,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: event.state ?? 'completed',
    comment: event.comment ?? null,
    assignedTo: event.assignedTo ?? null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

/** 实例的业务事件清单（按发生顺序） */
export interface ExecutionEventRow {
  id: number
  objectType: string
  objectId: number
  action: string
  actorName: string
  occurredAt: string
  state: 'pending' | 'completed' | 'cancelled'
  assignedTo: number | null
  comment: string | null
  snapshot: unknown | null
}

export function executionEvents(db: Dbx, executionId: number): ExecutionEventRow[] {
  return db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'checklist_execution'), eq(businessEvent.objectId, executionId)))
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
        objectType: event.objectType,
        objectId: event.objectId,
        action: event.action,
        actorName,
        occurredAt: event.occurredAt,
        state: event.state as ExecutionEventRow['state'],
        assignedTo: event.assignedTo,
        comment: event.comment,
        snapshot: event.contentSnapshotJson ? JSON.parse(event.contentSnapshotJson) : null,
      }
    })
}

// ---------- 执行前版本更新（义务①，D9 懒换版） ----------

/** 换版结果：changed 为假表示没有换（已锁版、没有更新的生效版本或版本就是当前） */
export interface VersionRefreshOutcome {
  changed: boolean
  executionId: number
  beforeRevisionNo: number | null
  afterRevisionNo: number | null
  kept: number
  removed: number
  added: number
  temporaryKept: number
}

/** 标准项的来源内容快照（与工单 04 下发时的 assessmentSnapshot 同一形状，换版重建共用） */
function sourceSnapshotOf(item: typeof checklistItem.$inferSelect, lib: typeof auditItem.$inferSelect | undefined): AssessmentSourceSnapshot {
  if (item.sourceType === 'standard') {
    return {
      sourceType: 'standard',
      code: lib?.code ?? null,
      versionCode: lib?.versionCode ?? null,
      nature: lib?.nature ?? null,
      discipline: lib?.disciplineCode ?? null,
      subsection: lib?.subsectionCode ?? null,
      textEn: lib?.textEn ?? null,
      ...(lib?.textZh ? { textZh: lib.textZh } : {}),
      checkInstruction: item.checkInstruction,
    }
  }
  return {
    sourceType: 'internal',
    requirementText: item.requirementText,
    requirementTextEn: item.requirementTextEn,
    checkInstruction: item.checkInstruction,
  }
}

/** 临时项的来源内容快照（追加时写入） */
function temporarySnapshot(input: { requirementText: string; requirementTextEn: string | null; checkInstruction: string | null }): AssessmentSourceSnapshot {
  return {
    sourceType: 'temporary',
    requirementText: input.requirementText,
    requirementTextEn: input.requirementTextEn,
    checkInstruction: input.checkInstruction,
  }
}

/**
 * 执行前版本更新（义务①，D9 懒换版）：未锁版（first_filled_at 为空）且所引用检查单存在更新的生效版本时，
 * 事务内换版——checklist_version_id 更新、评估行按新版组成项重建：键匹配的保留评估内容与分工（并按新版本的
 * 组成项刷新来源快照、检查项引用与顺序）、移除的转 is_active 假（内容保留、退出执行范围）、新增的建行且分工
 * 默认＝负责人、临时项一律保留；记换版业务事件（快照存前后版本与范围变化；actor 为触发加载的人，省略时记
 * 实例负责人）。已锁版实例不换版（整张沿用旧版）；同任务各单独立判断（逐实例调用，天然独立）。
 * 版本比较用 M1（里程碑 1，检查单）读模型函数 listChecklistVersions（GET /api/checklists/[id]/versions 背后的
 * 同一函数），不另写一套。
 */
export function refreshToEffectiveVersion(db: Dbx, execution: typeof checklistExecution.$inferSelect, now: string, actor?: PlanActor)
  : VersionRefreshOutcome {
  const outcome: VersionRefreshOutcome = {
    changed: false, executionId: execution.id,
    beforeRevisionNo: null, afterRevisionNo: null, kept: 0, removed: 0, added: 0, temporaryKept: 0,
  }
  if (execution.firstFilledAt !== null || execution.status === 'withdrawn') return outcome // 已锁版／已撤回不换版（D8/D9）
  // 版本清单读模型（M1（里程碑 1，检查单）落点背后的函数）：取当前生效版本与当前钉住版本的修订号比较
  const versions = listChecklistVersions(execution.checklistId)
  if (!versions) return outcome
  const effective = versions.find((v) => v.status === 'effective')
  if (!effective) return outcome
  const [current] = db.select({ revisionNo: checklistVersion.revisionNo })
    .from(checklistVersion).where(eq(checklistVersion.id, execution.checklistVersionId)).limit(1).all()
  const currentRevisionNo = current?.revisionNo ?? null
  outcome.beforeRevisionNo = currentRevisionNo
  outcome.afterRevisionNo = currentRevisionNo
  if (currentRevisionNo !== null && effective.revisionNo === currentRevisionNo) return outcome

  return db.transaction((tx) => {
    const d = asDb(tx)
    const [target] = d.select().from(checklistVersion)
      .where(and(eq(checklistVersion.checklistId, execution.checklistId), eq(checklistVersion.revisionNo, effective.revisionNo)))
      .limit(1).all()
    if (!target) return outcome // 读模型与主表不一致时不动（不伪造换版）
    const composition = d.select().from(checklistItem)
      .where(eq(checklistItem.checklistVersionId, target.id)).orderBy(asc(checklistItem.sortOrder)).all()
    const libIds = [...new Set(composition.filter((c) => c.sourceType === 'standard' && c.standardItemId !== null).map((c) => c.standardItemId!))]
    const libRows = libIds.length ? d.select().from(auditItem).where(inArray(auditItem.id, libIds)).all() : []
    const libById = new Map(libRows.map((r) => [r.id, r]))
    const existingRows = d.select().from(assessment).where(eq(assessment.executionId, execution.id)).all()
    const existingByKey = new Map(existingRows.filter((r) => r.isActive).map((r) => [r.itemKey, r]))
    // 全部行（含 is_active 假的）按键索引：键在旧版被移除、新版又出现的行要「复活」而不是重复插入
    // （uq_assessment_position 对 (execution_id, item_key) 唯一；临时项的键 T:* 不会出现在组成项里，不参与匹配）
    const dormantByKey = new Map(existingRows.map((r) => [r.itemKey, r]))
    const newKeys = new Set(composition.map((c) => c.itemKey))
    // 换版事件的操作人：触发加载的人；省略时记实例负责人（负责人是真实用户，满足外键）
    let eventActor = actor
    if (!eventActor) {
      const [owner] = d.select({ id: appUser.id, account: appUser.account, displayName: appUser.displayName })
        .from(appUser).where(eq(appUser.id, execution.ownerId)).limit(1).all()
      eventActor = owner ? { id: owner.id, account: owner.account, displayName: owner.displayName } : { id: 0, account: 'system', displayName: '系统' }
    }

    for (const [index, item] of composition.entries()) {
      const matched = existingByKey.get(item.itemKey)
      if (matched) {
        // 键匹配的保留：评估内容与分工不动，按新版本刷新来源快照、检查项引用与顺序
        d.update(assessment).set({
          checklistItemId: item.id,
          sourceSnapshotJson: JSON.stringify(sourceSnapshotOf(item, item.sourceType === 'standard' ? libById.get(item.standardItemId ?? -1) : undefined)),
          sortOrder: index + 1,
        }).where(eq(assessment.id, matched.id)).run()
        outcome.kept += 1
        continue
      }
      const dormant = dormantByKey.get(item.itemKey)
      if (dormant && dormant.sourceType !== 'temporary') {
        // 键曾在新旧交替间被移除（is_active 假）、这一版又出现：复活同一行（分工保持原值），不重复建行
        d.update(assessment).set({
          isActive: true,
          checklistItemId: item.id,
          sourceSnapshotJson: JSON.stringify(sourceSnapshotOf(item, item.sourceType === 'standard' ? libById.get(item.standardItemId ?? -1) : undefined)),
          sortOrder: index + 1,
        }).where(eq(assessment.id, dormant.id)).run()
        outcome.added += 1
        continue
      }
      // 新增的建行：分工默认＝负责人
      d.insert(assessment).values({
        executionId: execution.id,
        itemKey: item.itemKey,
        checklistItemId: item.id,
        sourceType: item.sourceType,
        standardItemId: item.standardItemId,
        sourceSnapshotJson: JSON.stringify(sourceSnapshotOf(item, item.sourceType === 'standard' ? libById.get(item.standardItemId ?? -1) : undefined)),
        sortOrder: index + 1,
        isActive: true,
        assigneeId: execution.ownerId,
        updatedAt: now,
        updatedRevision: 1,
      }).run()
      outcome.added += 1
    }
    // 移除的转 is_active 假（内容保留；临时项一律保留——义务①）
    const removedKeys: string[] = []
    for (const row of existingRows) {
      if (!row.isActive) continue
      if (row.sourceType === 'temporary') {
        outcome.temporaryKept += 1
        continue
      }
      if (!newKeys.has(row.itemKey)) {
        d.update(assessment).set({ isActive: false }).where(eq(assessment.id, row.id)).run()
        outcome.removed += 1
        removedKeys.push(row.itemKey)
      }
    }
    // 临时项的顺序排到组成项之后（展示稳定）
    let tempSeq = composition.length
    for (const row of existingRows) {
      if (row.isActive && row.sourceType === 'temporary') {
        tempSeq += 1
        d.update(assessment).set({ sortOrder: tempSeq }).where(eq(assessment.id, row.id)).run()
      }
    }
    d.update(checklistExecution).set({
      checklistVersionId: target.id,
      updatedRevision: execution.updatedRevision + 1,
    }).where(eq(checklistExecution.id, execution.id)).run()
    outcome.changed = true
    outcome.afterRevisionNo = target.revisionNo
    recordExecutionEvent(d, {
      objectType: 'checklist_execution', objectId: execution.id, action: 'version_updated', actor: eventActor, now,
      snapshot: {
        before: { versionId: execution.checklistVersionId, revisionNo: currentRevisionNo },
        after: { versionId: target.id, revisionNo: target.revisionNo },
        kept: outcome.kept, removed: outcome.removed, added: outcome.added, temporaryKept: outcome.temporaryKept,
        addedKeys: composition.filter((c) => !existingByKey.has(c.itemKey)).map((c) => c.itemKey),
        removedKeys,
      },
    })
    return outcome
  })
}

// ---------- 详情读模型 ----------

/** 详情里一行检查项评估 */
export interface AssessmentItemView {
  id: number
  itemKey: string
  displayNo: string
  sourceType: 'standard' | 'internal' | 'temporary'
  standardItemId: number | null
  source: AssessmentSourceSnapshot
  sortOrder: number
  isActive: boolean
  assigneeId: number
  assigneeName: string | null
  canEdit: boolean
  assessedOn: string | null
  conclusion: string | null
  conclusionLabel: string | null
  /** 是否为「不符合」结论（标准项三态非全落实、内部/临时项 nonconforming——问题草稿面板与提交校验的口径） */
  problem: boolean
  comment: string | null
  referenceDocuments: string[]
  actions: string[]
  maturity: MaturityRecord | null
  notApplicableReason: string | null
  appendedBy: number | null
  appendedByName: string | null
  appendReason: string | null
  updatedRevision: number
  /** 草稿问题（工单 07 派生；未派生为空） */
  draftIssue: {
    id: number
    number: string
    ledgerStatus: string
    registered: boolean
    fact: string | null
    category: string | null
    severity: number | null
    likelihood: number | null
    riskValue: number | null
    automaticRiskLevel: number | null
    departmentId: number | null
    responsiblePersonId: number | null
  } | null
}

/** 字符串清单列的解析（reference_documents_json / actions_json；坏 JSON（JavaScript 对象表示法）按空清单处理）。
 *  里程碑末专项清理起导出：离线服务的导出组装共用同一份（R19（第 19 轮）判断题） */
export function safeStringArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}

/** 用户显示名的批量取法（演示规模一次全量装表） */
function userNameMap(db: Dbx): Map<number, string> {
  return new Map(db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all().map((u) => [u.id, u.displayName]))
}

/** 把一行评估组装成视图（详情与保存/追加读回共用一份形状） */
function toItemView(row: typeof assessment.$inferSelect, ctx: {
  userNames: Map<number, string>
  draft: typeof issue.$inferSelect | null
  viewerId: number
  editable: boolean
}): AssessmentItemView {
  const source = parseSourceSnapshot(row.sourceSnapshotJson)
  const draft = ctx.draft
  return {
    id: row.id,
    itemKey: row.itemKey,
    displayNo: displayNoOf(row, source),
    sourceType: row.sourceType as AssessmentItemView['sourceType'],
    standardItemId: row.standardItemId,
    source,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    assigneeId: row.assigneeId,
    assigneeName: ctx.userNames.get(row.assigneeId) ?? null,
    canEdit: ctx.editable && row.assigneeId === ctx.viewerId,
    assessedOn: row.assessedOn,
    conclusion: row.conclusion,
    conclusionLabel: row.conclusion ? conclusionLabel(row.conclusion) : null,
    problem: isProblemConclusion(row.sourceType, row.conclusion),
    comment: row.comment,
    referenceDocuments: safeStringArray(row.referenceDocumentsJson),
    actions: safeStringArray(row.actionsJson),
    maturity: parseMaturity(row.maturityJson),
    notApplicableReason: row.notApplicableReason,
    appendedBy: row.appendedBy,
    appendedByName: row.appendedBy !== null ? ctx.userNames.get(row.appendedBy) ?? null : null,
    appendReason: row.appendReason,
    updatedRevision: row.updatedRevision,
    draftIssue: draft ? {
      id: draft.id,
      number: draft.number,
      ledgerStatus: draft.ledgerStatus,
      registered: draft.ledgerStatus === 'registered',
      fact: draft.fact,
      category: draft.category,
      severity: draft.severity,
      likelihood: draft.likelihood,
      riskValue: draft.riskValue,
      automaticRiskLevel: draft.automaticRiskLevel,
      departmentId: draft.departmentId,
      responsiblePersonId: draft.responsiblePersonId,
    } : null,
  }
}

/** 查看者对实例的可见性判断：负责人、分工成员、任务成员（含组长）或持 plan.write 者 */
function canViewExecution(db: Dbx, execution: typeof checklistExecution.$inferSelect, actor: PlanActor, today: string): boolean {
  if (actor.id === execution.ownerId) return true
  const { permissions } = permissionsOf(db, actor.id, today)
  if (permissions.includes('plan.write')) return true
  const member = db.select({ id: taskMember.id }).from(taskMember)
    .where(and(eq(taskMember.taskId, execution.taskId), eq(taskMember.userId, actor.id))).limit(1).all()
  if (member.length) return true
  const assigned = db.select({ id: assessment.id }).from(assessment)
    .where(and(eq(assessment.executionId, execution.id), eq(assessment.assigneeId, actor.id), eq(assessment.isActive, true)))
    .limit(1).all()
  return assigned.length > 0
}

/** 是否任务组长：audit_task.leader_id 等于本人，或任务成员角色里带 leader（工单 07 复核同口径） */
export function isTaskLeader(db: Dbx, execution: typeof checklistExecution.$inferSelect, actorId: number): boolean {
  const [task] = db.select({ leaderId: auditTask.leaderId }).from(auditTask).where(eq(auditTask.id, execution.taskId)).limit(1).all()
  if (task && task.leaderId === actorId) return true
  const members = db.select().from(taskMember).where(and(eq(taskMember.taskId, execution.taskId), eq(taskMember.userId, actorId))).all()
  return members.some((m) => {
    try {
      return (JSON.parse(m.rolesJson) as string[]).includes('leader')
    } catch {
      return false
    }
  })
}

/** 是否任务成员（组长也在成员里——工单 04 的 setMembers 把组长一并写入） */
function isTaskMember(db: Dbx, execution: typeof checklistExecution.$inferSelect, actorId: number): boolean {
  const member = db.select({ id: taskMember.id }).from(taskMember)
    .where(and(eq(taskMember.taskId, execution.taskId), eq(taskMember.userId, actorId))).limit(1).all()
  return member.length > 0
}

/** 实例详情（工单 05 验收第 2 条的读模型＋页面所需的查看者上下文与工单 07 的提交入口数据） */
export interface ExecutionDetailView {
  executionId: number
  status: string
  statusLabel: string
  editable: boolean
  taskId: number
  taskCode: string
  taskName: string
  taskLeaderId: number | null
  unitName: string
  auditType: string
  ownerId: number
  ownerName: string | null
  scheduledDate: string | null
  dispatchedAt: string
  firstFilledAt: string | null
  firstSubmittedAt: string | null
  updatedRevision: number
  checklist: { id: number; code: string; name: string; kind: string }
  version: { id: number; revisionNo: number; status: string; effectiveAt: string | null }
  /** 是否锁版（first_filled_at 非空——锁版后 checklist_version_id 不再自动变化，D8） */
  versionLocked: boolean
  /** 检查单存在更新的生效版本（未锁版实例加载时已自动换版，本标记主要用于已锁版实例的「沿用旧版」提示） */
  newerVersionAvailable: boolean
  viewer: {
    userId: number
    isOwner: boolean
    isLeader: boolean
    isTaskMember: boolean
    canReassign: boolean
    canAppendTemporary: boolean
    canSubmit: boolean
    canReview: boolean
  }
  members: { userId: number; displayName: string }[]
  items: AssessmentItemView[]
  events: ExecutionEventRow[]
  /** 历史对比入口（EXEC-14）：提交历史行数（工单 07 产生快照前为 0——页面显示「尚未提交」） */
  submissionCount: number
}

/**
 * 实例详情读模型（工单 05 做法 1）：refreshVersion 为真（默认）时先走执行前版本更新（D9 懒换版——加载即换），
 * 之后返回实例头部、全部在范围检查项（键、显示编号、来源与性质、来源内容快照、检查说明、当前分工——
 * 历史版本的来源内容读实例快照，不读现行条款）、查看者上下文与提交历史行数。
 */
export function getExecutionDetail(db: Dbx, executionId: number, options: { refreshVersion?: boolean } | undefined, actor: PlanActor, now: string)
  : ExecutionDetailView {
  if (!Number.isInteger(executionId) || executionId <= 0) reject('执行实例标识必须是正整数')
  const today = chinaDateOf(now)
  const loaded = loadExecutionOrThrow(db, executionId)
  if (!canViewExecution(db, loaded, actor, today))
    deny('你没有查看这张检查单实例的权限：可见范围是本单负责人、分工成员与任务成员（含组长），持「编制年度批次与条目、专项立项、月度排期与分工、转单、下发与撤回、调减申请、催办」权限者可看全部')
  // 懒换版（D9）：加载时未锁版且存在更新的生效版本 → 先换版再返回
  let execution = loaded
  if (options?.refreshVersion !== false) {
    refreshToEffectiveVersion(db, execution, now, actor)
    execution = loadExecutionOrThrow(db, executionId)
  }

  const [task] = db.select().from(auditTask).where(eq(auditTask.id, execution.taskId)).limit(1).all()
  const [entry] = task ? db.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, task.planEntryId)).limit(1).all() : []
  const [unit] = entry ? db.select({ name: organization.name }).from(organization).where(eq(organization.id, entry.auditedUnitId)).limit(1).all() : []
  const [cl] = db.select().from(checklist).where(eq(checklist.id, execution.checklistId)).limit(1).all()
  const [version] = db.select().from(checklistVersion).where(eq(checklistVersion.id, execution.checklistVersionId)).limit(1).all()
  const userNames = userNameMap(db)
  const members = db.select().from(taskMember).where(eq(taskMember.taskId, execution.taskId)).orderBy(asc(taskMember.id)).all()
    .map((m) => ({ userId: m.userId, displayName: userNames.get(m.userId) ?? String(m.userId) }))

  const rows = db.select().from(assessment)
    .where(and(eq(assessment.executionId, execution.id), eq(assessment.isActive, true)))
    .orderBy(asc(assessment.sortOrder), asc(assessment.id)).all()
  // 草稿问题按评估行标识一批取出（工单 07 派生；未派生的行为空）
  const assessmentIds = rows.map((r) => r.id)
  const draftRows = assessmentIds.length
    ? db.select().from(issue).where(inArray(issue.assessmentId, assessmentIds)).all()
    : []
  const draftByAssessment = new Map(draftRows.map((r) => [r.assessmentId, r]))

  const leader = isTaskLeader(db, execution, actor.id)
  const isMember = isTaskMember(db, execution, actor.id)
  const editable = editableStatusOf(execution)
  const items = rows.map((row) => toItemView(row, {
    userNames,
    draft: draftByAssessment.get(row.id) ?? null,
    viewerId: actor.id,
    editable,
  }))

  // 版本清单读模型顺带回答「有没有更新的生效版本」（已锁版实例页面据此提示沿用旧版）
  const versions = listChecklistVersions(execution.checklistId)
  const effectiveRevision = versions?.find((v) => v.status === 'effective')?.revisionNo ?? null
  const newerVersionAvailable = versions !== null && effectiveRevision !== null && effectiveRevision !== version?.revisionNo

  // 历史对比入口（EXEC-14）的查看位数据：提交历史行数（快照本体由工单 07 的接口提供）
  const submissionCount = db.select({ id: executionSubmission.id })
    .from(executionSubmission)
    .where(eq(executionSubmission.executionId, execution.id)).all().length

  return {
    executionId: execution.id,
    status: execution.status,
    statusLabel: executionStatusLabel(execution.status),
    editable,
    taskId: execution.taskId,
    taskCode: task?.code ?? '',
    taskName: task?.name ?? '',
    taskLeaderId: task?.leaderId ?? null,
    unitName: unit?.name ?? '',
    auditType: entry?.auditType ?? '',
    ownerId: execution.ownerId,
    ownerName: userNames.get(execution.ownerId) ?? null,
    scheduledDate: execution.scheduledDate,
    dispatchedAt: execution.dispatchedAt,
    firstFilledAt: execution.firstFilledAt,
    firstSubmittedAt: execution.firstSubmittedAt,
    updatedRevision: execution.updatedRevision,
    checklist: { id: execution.checklistId, code: cl?.code ?? '', name: cl?.name ?? '', kind: cl?.kind ?? '' },
    version: {
      id: execution.checklistVersionId,
      revisionNo: version?.revisionNo ?? 0,
      status: version?.status ?? '',
      effectiveAt: version?.effectiveAt ?? null,
    },
    versionLocked: execution.firstFilledAt !== null,
    newerVersionAvailable,
    viewer: {
      userId: actor.id,
      isOwner: actor.id === execution.ownerId,
      isLeader: leader,
      isTaskMember: isMember,
      canReassign: editable && (actor.id === execution.ownerId || leader),
      canAppendTemporary: editable && isMember,
      canSubmit: editable && actor.id === execution.ownerId,
      canReview: execution.status === 'submitted' && leader,
    },
    members,
    items,
    events: executionEvents(db, execution.id),
    submissionCount,
  }
}

// ---------- 队列两页（EXEC-01、EXEC-02） ----------

/** 队列的一行 */
export interface ExecutionQueueRow {
  executionId: number
  status: string
  statusLabel: string
  /** 退回补充（D11：同时出现在两页的行带这个标记） */
  returned: boolean
  taskId: number
  taskCode: string
  taskName: string
  unitName: string
  auditType: string
  checklistId: number
  checklistCode: string
  checklistName: string
  versionRevisionNo: number
  ownerId: number
  ownerName: string | null
  scheduledDate: string | null
  assessedCount: number
  totalCount: number
  firstSubmittedAt: string | null
  dispatchedAt: string
  /** 完成期限＝所属任务的结束日（原型 m4「完成期限/实施日期」列；任务未排结束日为 null） */
  taskEndDate: string | null
  /** 实施日期＝在范围检查项里最晚的实际评估日期（不以提交日冒充；一项都没评估为 null） */
  lastAssessedOn: string | null
  /** 本实例产生的问题按类别计数（撤销的不计；类别未判定的计入 pendingCategoryCount）——原型 m4「发现/观察」列 */
  findingCount: number
  observationCount: number
  pendingCategoryCount: number
}

/**
 * 队列两页（工单 05 验收第 1 条）：view=pending＝已下发且状态 not_started/filling/returned（调减转 reduced 的
 * 退出）；view=done＝first_submitted_at 非空（退回补充的同时出现在两页——D11）。可见范围按规格「权限与菜单」
 * 的口径「按任务成员与分工过滤」：本人为负责人、分工成员或任务成员（组长据此在已实施页看到待复核的行——
 * EXEC-03 的查看权）；持 plan.write（编制年度批次与条目、专项立项、月度排期与分工、转单、下发与撤回、
 * 调减申请、催办）者全量。进度＝在范围检查项中已有结论的条数／总条数。
 */
export function listQueue(db: Dbx, options: { view?: string; actor: PlanActor }, now: string): { view: string; items: ExecutionQueueRow[] } {
  const view = options.view === 'done' ? 'done' : 'pending'
  const today = chinaDateOf(now)
  const { permissions } = permissionsOf(db, options.actor.id, today)
  const seesAll = permissions.includes('plan.write')
  // 任务成员资格一次判定（队列逐行过滤共用）
  const myTaskIds = new Set(
    db.select({ taskId: taskMember.taskId }).from(taskMember).where(eq(taskMember.userId, options.actor.id)).all()
      .map((r) => r.taskId),
  )
  const myAssignedExecutionIds = new Set(
    db.select({ executionId: assessment.executionId }).from(assessment)
      .where(and(eq(assessment.assigneeId, options.actor.id), eq(assessment.isActive, true))).all()
      .map((r) => r.executionId),
  )

  const executions = db.select().from(checklistExecution).orderBy(asc(checklistExecution.id)).all()
    .filter((e) => {
      if (view === 'pending') {
        if (e.scopeStatus !== 'active') return false // 调减转 reduced 的退出实施队列（工单 03）
        return e.status === 'not_started' || e.status === 'filling' || e.status === 'returned'
      }
      return e.firstSubmittedAt !== null
    })
    .filter((e) => {
      if (seesAll) return true
      if (e.ownerId === options.actor.id) return true
      if (myTaskIds.has(e.taskId)) return true
      return myAssignedExecutionIds.has(e.id)
    })

  const checklistById = new Map(db.select().from(checklist).all().map((c) => [c.id, c]))
  const taskById = new Map(db.select().from(auditTask).all().map((t) => [t.id, t]))
  const entryIds = [...new Set([...taskById.values()].map((t) => t.planEntryId))]
  const entryById = new Map(
    entryIds.length
      ? db.select().from(auditPlanEntry).where(inArray(auditPlanEntry.id, entryIds)).all().map((e) => [e.id, e])
      : [],
  )
  const unitNames = new Map(db.select({ id: organization.id, name: organization.name }).from(organization).all().map((o) => [o.id, o.name]))
  const userNames = userNameMap(db)
  const revisionByVersionId = new Map(
    db.select({ id: checklistVersion.id, revisionNo: checklistVersion.revisionNo }).from(checklistVersion).all()
      .map((v) => [v.id, v.revisionNo]),
  )

  const counts = new Map<number, { assessed: number; total: number; lastAssessedOn: string | null }>()
  const issueCounts = new Map<number, { finding: number; observation: number; pending: number }>()
  if (executions.length) {
    const executionIds = executions.map((e) => e.id)
    const rows = db.select({ executionId: assessment.executionId, conclusion: assessment.conclusion, assessedOn: assessment.assessedOn })
      .from(assessment)
      .where(and(inArray(assessment.executionId, executionIds), eq(assessment.isActive, true))).all()
    for (const row of rows) {
      const acc = counts.get(row.executionId) ?? { assessed: 0, total: 0, lastAssessedOn: null }
      acc.total += 1
      if (row.conclusion !== null) acc.assessed += 1
      if (row.assessedOn && (!acc.lastAssessedOn || row.assessedOn > acc.lastAssessedOn)) acc.lastAssessedOn = row.assessedOn
      counts.set(row.executionId, acc)
    }
    // 发现/观察计数：问题挂在评估行上（一项一问题），撤销的（withdrawn）不计
    const issueRows = db.select({ executionId: assessment.executionId, category: issue.category, ledgerStatus: issue.ledgerStatus })
      .from(issue).innerJoin(assessment, eq(issue.assessmentId, assessment.id))
      .where(and(inArray(assessment.executionId, executionIds), eq(assessment.isActive, true))).all()
    for (const row of issueRows) {
      if (row.ledgerStatus === 'withdrawn') continue
      const acc = issueCounts.get(row.executionId) ?? { finding: 0, observation: 0, pending: 0 }
      if (row.category === 'finding') acc.finding += 1
      else if (row.category === 'observation') acc.observation += 1
      else acc.pending += 1
      issueCounts.set(row.executionId, acc)
    }
  }

  const items = executions.map((e) => {
    const task = taskById.get(e.taskId)
    const entry = task ? entryById.get(task.planEntryId) : undefined
    const cl = checklistById.get(e.checklistId)
    return {
      executionId: e.id,
      status: e.status,
      statusLabel: executionStatusLabel(e.status),
      returned: e.status === 'returned',
      taskId: e.taskId,
      taskCode: task?.code ?? '',
      taskName: task?.name ?? '',
      unitName: entry ? unitNames.get(entry.auditedUnitId) ?? '' : '',
      auditType: entry?.auditType ?? '',
      checklistId: e.checklistId,
      checklistCode: cl?.code ?? '',
      checklistName: cl?.name ?? '',
      versionRevisionNo: revisionByVersionId.get(e.checklistVersionId) ?? 0,
      ownerId: e.ownerId,
      ownerName: userNames.get(e.ownerId) ?? null,
      scheduledDate: e.scheduledDate,
      assessedCount: counts.get(e.id)?.assessed ?? 0,
      totalCount: counts.get(e.id)?.total ?? 0,
      firstSubmittedAt: e.firstSubmittedAt,
      dispatchedAt: e.dispatchedAt,
      taskEndDate: task?.endDate ?? null,
      lastAssessedOn: counts.get(e.id)?.lastAssessedOn ?? null,
      findingCount: issueCounts.get(e.id)?.finding ?? 0,
      observationCount: issueCounts.get(e.id)?.observation ?? 0,
      pendingCategoryCount: issueCounts.get(e.id)?.pending ?? 0,
    }
  })
  return { view, items }
}

// ---------- 评估保存（EXEC-06—EXEC-12 与锁版） ----------

/** 保存评估的请求体形状：字段省略＝不改动；conclusion 传 null＝清空结论 */
export interface SaveAssessmentInput {
  /** 并发校验：页面加载时的检查项修订号（必传） */
  updatedRevision: number
  /** 版本校验：页面加载时的实例版本标识（必传——换版后旧版本号保存得 400） */
  checklistVersionId: number
  conclusion?: unknown
  notApplicableReason?: unknown
  assessedOn?: unknown
  comment?: unknown
  referenceDocuments?: unknown
  actions?: unknown
  maturity?: unknown
  /** 问题草稿的补齐字段（工单 07；随保存一并提交给派生/更新路径） */
  draftIssue?: {
    fact?: unknown
    severity?: unknown
    likelihood?: unknown
    departmentId?: unknown
    responsiblePersonId?: unknown
  }
}

const validatedText = (raw: unknown, label: string, maxLength: number, { required = false } = {}): string | null => {
  if (raw === undefined || raw === null || raw === '') {
    if (required) reject(`${label}必填`)
    return null
  }
  if (typeof raw !== 'string') reject(`${label}必须是文字`)
  const trimmed = (raw as string).trim()
  if (required && !trimmed) reject(`${label}必填`)
  if (trimmed.length > maxLength) reject(`${label}不能超过 ${maxLength} 字`)
  return trimmed
}

const validatedDate = (raw: unknown, label: string): string | null => {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string' || !DATE_RE.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`)))
    reject(`${label}必须是「年-月-日」格式的日期（如 2027-03-15），收到「${String(raw)}」`)
  return raw as string
}

const validatedStringList = (raw: unknown, label: string, itemMax: number): string[] => {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) reject(`${label}必须是文字清单（数组）`)
  const list = (raw as unknown[])
    .map((item) => {
      if (typeof item !== 'string') reject(`${label}的每一项都必须是文字`)
      const trimmed = (item as string).trim()
      if (trimmed.length > itemMax) reject(`${label}的单条不能超过 ${itemMax} 字`)
      return trimmed
    })
    .filter((s) => s.length > 0)
  if (list.length > LIST_COUNT_MAX) reject(`${label}最多 ${LIST_COUNT_MAX} 条`)
  return list
}

/** 整数或空的读取（严重度、可能性与各类标识；形状不合法给可读原因） */
const intOrNull = (raw: unknown, label: string, min: number, maxV: number): number | null => {
  if (raw === undefined) return null
  if (raw === null || raw === '') return null
  if (!Number.isInteger(raw) || (raw as number) < min || (raw as number) > maxV)
    reject(`${label}必须是 ${min}—${maxV} 的整数或空，收到「${String(raw)}」`)
  return raw as number
}

/** 实质评估内容判定（D8 锁版口径）：结论、说明、参考文件、审计行动、成熟度记录任一非空即算实质填写 */
function hasSubstantiveContent(values: {
  conclusion: string | null
  comment: string | null
  referenceDocuments: string[]
  actions: string[]
  maturity: MaturityRecord | null
}): boolean {
  return values.conclusion !== null
    || (values.comment !== null && values.comment.length > 0)
    || values.referenceDocuments.length > 0
    || values.actions.length > 0
    || (values.maturity !== null && (values.maturity.tier !== null || (values.maturity.note !== null && values.maturity.note.length > 0)))
}

/** 草稿补齐字段的读取（形状不合法给可读原因；返回 null 表示未提供本次不动草稿） */
function readDraftPatch(raw: SaveAssessmentInput['draftIssue']): DraftIssuePatch | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) reject('问题草稿字段必须是对象')
  const out: DraftIssuePatch = {}
  if (raw.fact !== undefined) out.fact = validatedText(raw.fact, '问题事实', COMMENT_MAX)
  if (raw.severity !== undefined) out.severity = intOrNull(raw.severity, '严重度', 1, 5)
  if (raw.likelihood !== undefined) out.likelihood = intOrNull(raw.likelihood, '可能性', 1, 5)
  if (raw.departmentId !== undefined) out.departmentId = intOrNull(raw.departmentId, '责任部门标识', 1, Number.MAX_SAFE_INTEGER)
  if (raw.responsiblePersonId !== undefined) out.responsiblePersonId = intOrNull(raw.responsiblePersonId, '责任人标识', 1, Number.MAX_SAFE_INTEGER)
  return out
}

/**
 * 保存一项评估（工单 05 验收第 3—6 条）并返回保存后的读回视图：
 * 权限（当前分工人，他人含组长得 403）→ 状态（submitted/approved/withdrawn 只读）→ 版本校验（checklistVersionId
 * 与实例不符得 400「检查单已换版，请重新载入」）→ 并发校验（updatedRevision 不符得 400「内容已被他人更新，
 * 请重新载入」）→ 字段校验（结论分域、不适用理由、日期格式）→ 写入（修订号加一）→ 实质内容判定 →
 * 首次实质保存写实例 first_filled_at 并转 filling（锁版——D8）→ 结论为不符合时经提交复核服务派生/补齐草稿问题、
 * 结论离开不符合时清理未入账草稿（工单 07 做法 2）。
 * 第 7 个参数（可选，工单 08 离线回传专用）：allowAnyAssignee＝放宽「仅当前分工人」的编辑权限——负责人的离线
 * 范围是整单（D15 已裁定），回传应用由离线服务先做逐项范围分类，再以本参数走同一条保存路径；在线路径不传
 * 本参数，行为不变。
 */
export function saveAssessment(db: Dbx, actor: PlanActor, executionId: number, itemKey: string, payload: SaveAssessmentInput, now: string,
  options?: { allowAnyAssignee?: boolean })
  : AssessmentItemView {
  if (typeof itemKey !== 'string' || !itemKey.trim()) reject('检查项键（itemKey）必填')
  const execution = loadExecutionOrThrow(db, executionId)
  const row = loadAssessmentOrThrow(db, executionId, itemKey)

  if (!editableStatusOf(execution))
    reject(`实例当前状态是「${executionStatusLabel(execution.status)}」，${execution.status === 'withdrawn' ? '已撤回的实例不能填写' : '已提交或已复核的评估只读，不能再修改'}`)

  // 编辑权限：仅该检查项的当前分工人（EXEC-03；他人含组长与负责人调保存一律 403 并说明；
  // 离线回传的负责人整单范围见上方说明——D15）
  if (row.assigneeId !== actor.id && !options?.allowAnyAssignee)
    deny(`只有检查项「${itemKey}」的当前分工人可以保存这份评估；你不是这一项的分工（如需调整分工请联系负责人或组长改派）`)

  // 版本校验（义务①，D9）：带着加载时的版本标识保存，已换版则提示重新载入——不把旧内容静默套到新版检查项
  if (payload.checklistVersionId !== execution.checklistVersionId)
    reject(`检查单已换版，请重新载入后再保存（你提交的是版本标识 ${String(payload.checklistVersionId)}，实例当前是 ${execution.checklistVersionId}）`)

  // 并发校验（EXEC-12）：带 updated_revision 保存，与库不符得 400
  if (payload.updatedRevision !== row.updatedRevision)
    reject(`内容已被他人更新，请重新载入（你提交的修订号 ${String(payload.updatedRevision)}，服务端当前 ${row.updatedRevision}）`)

  // 结论分域校验（库约束 ck_assessment_conclusion_domain 兜底，服务层先给可读原因）
  let conclusion = row.conclusion
  if (payload.conclusion !== undefined) {
    if (payload.conclusion === null || payload.conclusion === '') {
      conclusion = null
    } else if (typeof payload.conclusion === 'string') {
      conclusion = payload.conclusion
      const allowed: readonly string[] = row.sourceType === 'standard' ? STANDARD_CONCLUSIONS : INTERNAL_CONCLUSIONS
      if (!allowed.includes(conclusion)) {
        const domainName = row.sourceType === 'standard'
          ? '标准来源限五态（已文件化且已实施／仅文件化未实施／已实施未文件化／均未落实／不适用）'
          : '内部与临时项限三态（符合／不符合／不适用）'
        reject(`结论「${conclusionLabel(conclusion)}」不属于这一检查项可选的结论域（${domainName}）`)
      }
    } else {
      reject('结论必须是词表里的编码或空')
    }
  }

  // 不适用必填理由（库约束 ck_assessment_na_reason 兜底）；结论离开不适用时清掉旧理由
  let notApplicableReason = row.notApplicableReason
  if (payload.notApplicableReason !== undefined) notApplicableReason = validatedText(payload.notApplicableReason, '不适用理由', NA_REASON_MAX)
  if (conclusion === 'not_applicable' && !(notApplicableReason && notApplicableReason.length))
    reject('结论为「不适用」时必须填写不适用理由')
  if (conclusion !== 'not_applicable') notApplicableReason = null

  const assessedOn = payload.assessedOn === undefined ? row.assessedOn : validatedDate(payload.assessedOn, '实际评估日期')
  const comment = payload.comment === undefined ? row.comment : validatedText(payload.comment, '评估说明', COMMENT_MAX)
  const referenceDocuments = payload.referenceDocuments === undefined ? safeStringArray(row.referenceDocumentsJson) : validatedStringList(payload.referenceDocuments, '参考文件及章节', REFERENCE_MAX)
  const actions = payload.actions === undefined ? safeStringArray(row.actionsJson) : validatedStringList(payload.actions, '审计行动', ACTION_MAX)

  let maturity = parseMaturity(row.maturityJson)
  if (payload.maturity !== undefined) {
    if (payload.maturity === null) {
      maturity = null
    } else if (payload.maturity && typeof payload.maturity === 'object' && !Array.isArray(payload.maturity)) {
      const raw = payload.maturity as { tier?: unknown; note?: unknown }
      const tier = validatedText(raw.tier, '成熟度档位', MATURITY_TIER_MAX)
      const note = validatedText(raw.note, '成熟度支撑说明', MATURITY_NOTE_MAX)
      maturity = tier === null && note === null ? null : { tier, note }
    } else {
      reject('成熟度必须是含档位与支撑说明的对象或空')
    }
  }

  const substantive = hasSubstantiveContent({ conclusion, comment, referenceDocuments, actions, maturity })
  db.transaction((tx) => {
    const d = asDb(tx)
    d.update(assessment).set({
      conclusion,
      notApplicableReason,
      assessedOn,
      comment,
      referenceDocumentsJson: JSON.stringify(referenceDocuments),
      actionsJson: JSON.stringify(actions),
      maturityJson: maturity ? JSON.stringify(maturity) : null,
      updatedBy: actor.id,
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(eq(assessment.id, row.id)).run()

    // 锁版（D8）：首次成功保存实质评估内容 → 写实例 first_filled_at 并转 filling（已锁版不动；清空不解锁）
    if (substantive && execution.firstFilledAt === null) {
      d.update(checklistExecution).set({
        firstFilledAt: now,
        ...(execution.status === 'not_started' ? { status: 'filling' } : {}),
      }).where(and(eq(checklistExecution.id, execution.id), isNull(checklistExecution.firstFilledAt))).run()
    }

    // 草稿问题派生（工单 07，做法 2）：保存的结论为不符合时自动派生/补齐（要求该次保存已含实际评估日期——
    // 未填不派生，补齐后的下一次保存派生）；结论离开不符合且草稿未入账时删除草稿并记事件（已入账的不受影响
    // ——D21）。派生与保存同一事务：编号配置不可用等派生失败会连同评估内容一并回滚（不出现「存了结论没派生」
    // 的中间态）。fresh 行在事务内重读，供派生取写入后的实际评估日期。
    const [freshRow] = d.select().from(assessment)
      .where(and(eq(assessment.executionId, executionId), eq(assessment.itemKey, itemKey))).limit(1).all()
    const [freshExecution] = d.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
    if (freshRow && freshExecution) {
      if (isProblemConclusion(freshRow.sourceType, freshRow.conclusion)) {
        ensureDraftIssue(d, actor, freshExecution, freshRow, readDraftPatch(payload.draftIssue), now)
      } else {
        discardDraftIfPresent(d, actor, freshRow, now)
      }
    }
  })

  const saved = loadAssessmentOrThrow(db, executionId, itemKey)
  const freshExecution = loadExecutionOrThrow(db, executionId)
  const [draft] = db.select().from(issue).where(eq(issue.assessmentId, saved.id)).limit(1).all()
  return toItemView(saved, { userNames: userNameMap(db), draft: draft ?? null, viewerId: actor.id, editable: editableStatusOf(freshExecution) })
}

// ---------- 改派分工（EXEC-03，义务④） ----------

/**
 * 改派一项检查项的分工（工单 05 验收第 5 条）：负责人或组长可改派；新分工人限任务成员且专业授权当天有效
 * （整专业粒度——义务④，授权校验复用工单 04 的 checkAuthorization）；改派记业务事件。
 * 标准项的专业取来源快照（缺失回退条款库行）；内部与临时项没有专业，不做专业拦截；改派不加修订号以外的变化
 * （幂等：分工人没变时不写库、不记事件）。
 */
export function reassignItem(db: Dbx, actor: PlanActor, executionId: number, itemKey: string, userId: unknown, now: string)
  : { itemKey: string; from: number; to: number } {
  if (typeof itemKey !== 'string' || !itemKey.trim()) reject('检查项键（itemKey）必填')
  if (!Number.isInteger(userId) || (userId as number) <= 0) reject('新分工人必须是用户标识')
  const assigneeId = userId as number
  const execution = loadExecutionOrThrow(db, executionId)
  if (!editableStatusOf(execution))
    reject(`实例当前状态是「${executionStatusLabel(execution.status)}」，${execution.status === 'withdrawn' ? '已撤回的实例不能改派' : '已提交或已复核的评估只读，不能改派分工'}`)
  // 改派权限：负责人或组长（EXEC-03）
  if (actor.id !== execution.ownerId && !isTaskLeader(db, execution, actor.id))
    deny('只有检查单负责人或任务组长可以改派检查项分工')
  const row = loadAssessmentOrThrow(db, executionId, itemKey)
  if (row.assigneeId === assigneeId) return { itemKey, from: assigneeId, to: assigneeId } // 幂等：没有变化不写库

  const user = db.select({ id: appUser.id, displayName: appUser.displayName, status: appUser.status }).from(appUser)
    .where(eq(appUser.id, assigneeId)).limit(1).all()[0]
  if (!user) throw new ExecutionNotFound(`新分工人（用户 ${assigneeId}）不存在`)
  if (user.status !== 'active') reject(`新分工人 ${user.displayName} 不在用，不能改派`)
  const member = db.select({ id: taskMember.id }).from(taskMember)
    .where(and(eq(taskMember.taskId, execution.taskId), eq(taskMember.userId, assigneeId))).limit(1).all()
  if (!member.length) reject('新分工人必须是本任务的成员：请先在月度工作区把这个人加入任务成员')

  // 整专业授权校验（义务④）：标准项取该条款的专业；内部与临时项无专业，不拦
  const source = parseSourceSnapshot(row.sourceSnapshotJson)
  let disciplines: string[] = []
  if (row.sourceType === 'standard') {
    if (source.discipline) disciplines = [source.discipline]
    else if (row.standardItemId !== null) {
      const [lib] = db.select({ disciplineCode: auditItem.disciplineCode }).from(auditItem).where(eq(auditItem.id, row.standardItemId)).limit(1).all()
      if (lib?.disciplineCode) disciplines = [lib.disciplineCode]
    }
  }
  if (disciplines.length) {
    const check = checkAuthorization(db, assigneeId, disciplines, chinaDateOf(now))
    if (!check.ok) reject(`不能把检查项「${itemKey}」的分工改派给 ${user.displayName}：${check.reason}`)
  }

  db.transaction((tx) => {
    const d = asDb(tx)
    d.update(assessment).set({
      assigneeId,
      updatedAt: now,
      updatedRevision: row.updatedRevision + 1,
    }).where(eq(assessment.id, row.id)).run()
    recordExecutionEvent(d, {
      objectType: 'checklist_execution', objectId: execution.id, action: 'assignment_changed', actor, now,
      snapshot: { itemKey, from: row.assigneeId, to: assigneeId, disciplines },
    })
  })
  return { itemKey, from: row.assigneeId, to: assigneeId }
}

// ---------- 临时检查项（EXEC-18） ----------

/** 追加临时检查项的请求体形状 */
export interface AppendTemporaryInput {
  requirementText?: unknown
  requirementTextEn?: unknown
  checkInstruction?: unknown
  appendReason?: unknown
}

/**
 * 追加临时检查项（工单 05 验收第 11 条）：任务成员在实例上追加，键 T:<序号>（实例内历史最大序号加一，
 * 含 is_active 假的行——只增不减）；必填检查要求与追加理由；追加人自动记录（appended_by/appended_at）；
 * 分工默认＝追加人；三态结论（分域由库约束兜底）；显示编号 TMP（临时）-<序号>；不锁版、不改实例状态（D8——
 * 仅打开页面、调整分工、追加临时项不锁版）；换版重建时保留（义务①）。追加记业务事件。
 */
export function appendTemporaryItem(db: Dbx, actor: PlanActor, executionId: number, input: AppendTemporaryInput, now: string)
  : AssessmentItemView {
  const execution = loadExecutionOrThrow(db, executionId)
  if (!editableStatusOf(execution))
    reject(`实例当前状态是「${executionStatusLabel(execution.status)}」，${execution.status === 'withdrawn' ? '已撤回的实例不能追加临时项' : '已提交或已复核的实例只读，不能追加临时项'}`)
  if (!isTaskMember(db, execution, actor.id))
    deny('只有任务成员（含组长与负责人）可以在实例上追加临时检查项')
  const requirementText = validatedText(input.requirementText, '临时检查项的检查要求', REQUIREMENT_MAX, { required: true })!
  const requirementTextEn = validatedText(input.requirementTextEn, '临时检查项的英文检查要求', REQUIREMENT_MAX)
  const checkInstruction = validatedText(input.checkInstruction, '临时检查项的检查说明', REQUIREMENT_MAX)
  const appendReason = validatedText(input.appendReason, '追加理由', APPEND_REASON_MAX, { required: true })!

  return db.transaction((tx) => {
    const d = asDb(tx)
    // 序号：实例内历史最大序号加一（含 is_active 假的行——键只增不减）
    const all = d.select({ itemKey: assessment.itemKey }).from(assessment).where(eq(assessment.executionId, execution.id)).all()
    let maxSeq = 0
    for (const r of all) {
      const m = /^T:(\d+)$/.exec(r.itemKey)
      if (m) maxSeq = Math.max(maxSeq, Number(m[1]))
    }
    const itemKey = `T:${maxSeq + 1}`
    const [peak] = d.select({ value: max(assessment.sortOrder) }).from(assessment)
      .where(and(eq(assessment.executionId, execution.id), eq(assessment.isActive, true))).all()
    const sortOrder = (peak?.value ?? 0) + 1
    d.insert(assessment).values({
      executionId: execution.id,
      itemKey,
      checklistItemId: null,
      sourceType: 'temporary',
      standardItemId: null,
      sourceSnapshotJson: JSON.stringify(temporarySnapshot({ requirementText, requirementTextEn, checkInstruction })),
      sortOrder,
      isActive: true,
      assigneeId: actor.id,
      appendedBy: actor.id,
      appendedAt: now,
      appendReason,
      updatedAt: now,
      updatedRevision: 1,
    }).run()
    recordExecutionEvent(d, {
      objectType: 'checklist_execution', objectId: execution.id, action: 'temporary_appended', actor, now,
      snapshot: { itemKey, appendReason, displayNo: temporaryDisplayNo(itemKey) },
    })
    const fresh = d.select().from(assessment)
      .where(and(eq(assessment.executionId, execution.id), eq(assessment.itemKey, itemKey))).limit(1).all()[0]
    if (!fresh) throw new ExecutionNotFound('追加后的评估行读不到（异常状态）')
    const userNames = userNameMap(d as unknown as Dbx)
    return toItemView(fresh, { userNames, draft: null, viewerId: actor.id, editable: true })
  })
}
