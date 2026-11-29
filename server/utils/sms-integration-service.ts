// SMS（安全管理体系）模拟集成服务（M3（里程碑 3，整改闭环）工单 08，INT-03、INT-04、INT-06、义务⑩、D8；
// 确认记录第 2 节第 19 项——本系统主控整改闭环，外部响应不改写问题状态；ADR-0002（架构决策记录第 2 号）
// 配套体系「SSO（单点登录）/SMS（安全管理体系）集成＝模拟推送端点」行——模拟定位的决策依据）。
// 口径（.scratch/rect-m3/spec.md「SMS（安全管理体系）模拟集成（工单 08）」节为唯一全列处，此处只摘服务侧行为）：
// - 推送前提（INT-03「经确认范围内」的落法＋D8 手动逐问题）：问题已入账（ledger_status=registered）且
//   确认单已生效（problem_confirmation.status=effective）——两条前提缺一给可读拒绝（400）；触发方式手动
//  （D8：持 ledger.manage 者在问题详情逐问题推送——权限闸在接口层，本服务不判权限；不自动推送、不做批量推送）；
// - 一问题一行（INT-04）：integration_record 取值 systemCode=SMS（安全管理体系）、objectType=issue
//  （登记处 rectification-object-types.ts 的 INTEGRATION_SYSTEM_CODES／INTEGRATION_ISSUE_OBJECT_TYPE），
//   uq_integration_object 唯一索引兜底；首推建行并生成 idempotency_key（幂等键，防重复创建——同键同回执），
//   重试沿用同一行与同一键；已有推送记录的再推被拒（可读原因——失败用重试入口、成功无需再推）；
//   mode 恒 simulated（模拟——约束 ck_integration_mode 允许 live（真实），本切片不提供切换）；
//   请求/响应快照（request_snapshot_json/response_snapshot_json）、attempted_at（最近尝试时间）、
//   retry_count（重试次数——首推为 0，每次重试加一）落行；成功回执外部编号 external_id；
// - 模拟端点＝进程内模拟接收函数（不出网、不起外部服务——ADR-0001（架构决策记录第 1 号）
//   「一个进程＋一个文件」形态）：确定性生成回执（外部编号由问题标识与尝试当日推导——同问题同日同回执），
//   带演示失败开关以演练重试（开关取最简：函数参数注入优先，环境变量 SMS_SIMULATE_FAIL='1' 兜底——不做界面）；
// - 本系统主控（确认记录第 19 项、INT-05/INT-06 的写入方与主状态口径）：推送/回执/重试只写
//   integration_record 与 business_event 两表——issue 整行任何列都不写（测试用整行前后比对钉住）；
//   真实协议、认证与字段映射属正式版（需求 D-16 待公司定义）；
// - 事件（义务⑩使用侧）：每次推送/重试各记一条业务事件（对象类型 issue——已在白名单，不新增集成对象类型），
//   快照含集成行标识（integrationRecordId）与结果（result＋回执 receipt）。推送与回执在进程内模拟端点是
//   同一原子动作（同步返回），回执结果并入推送/重试事件快照、不拆第二条事件——替用户先做的取舍
//  （工单 Comments 有记）；source_event_id 指向产生当前状态的那次尝试的事件（重试后更新为重试事件）。
// 报错走共用映射口径：被拒绝 400（SmsIntegrationRejected）、找不到 404（SmsIntegrationNotFound）；原因放消息。
import { and, eq, inArray } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  businessEvent, correctiveAction, fileLink, integrationRecord, issue, problemConfirmation,
  problemVerification, rootCause,
} from '../db/schema'
import { INTEGRATION_ISSUE_OBJECT_TYPE, INTEGRATION_SYSTEM_CODES } from './rectification-object-types'
import { confirmationStatusLabel, issueStatusLabel, smsIntegrationModeLabel, smsIntegrationStatusLabel } from './issue-labels'
import type { PlanActor } from './plan-service'
import type { IssueSourceSnapshot } from './submission-service'
import { chinaDateOf } from '#shared/utils/china-date'

/** 「已有推送记录」的可读拒因（事务外先查与并发回落两处共用——R20（第 20 轮）规范轴判断题②处置） */
const duplicateRecordReason = (number: string): string =>
  `问题 ${number} 已有推送记录（一问题一行）：失败请用重试入口，成功无需再推`

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class SmsIntegrationRejected extends Error {}
/** 目标问题不存在（接口层转 404） */
export class SmsIntegrationNotFound extends Error {}

function reject(message: string): never {
  throw new SmsIntegrationRejected(message)
}

const SMS_SYSTEM_CODE = 'SMS' satisfies keyof typeof INTEGRATION_SYSTEM_CODES
const SMS_OBJECT_TYPE = INTEGRATION_ISSUE_OBJECT_TYPE // 'issue'（登记处单一来源）
const SIMULATED_MODE = 'simulated' // ck_integration_mode 允许 live（真实）——本切片不提供切换

/** 幂等键（idempotency_key）：一问题一行（uq_integration_object）→ 按问题标识即可全局唯一、重试沿用同一键 */
const idempotencyKeyOf = (issueId: number): string => `sms.push.${issueId}`

// ---------- 演示失败开关（参数注入优先；环境变量 SMS_SIMULATE_FAIL='1'/'true' 兜底——演练重试用） ----------

/** 读演示失败开关（不传参数时看环境变量；开关只在模拟端点生效——不影响库里的任何数据） */
export function simulationFailureSwitch(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit
  const raw = process.env.SMS_SIMULATE_FAIL
  return raw === '1' || raw === 'true'
}

// ---------- 模拟接收函数（进程内模拟端点——不出网、不起外部服务） ----------

/** 推送请求（模拟端点的入参——即请求快照的来源，字段与 request_snapshot_json 同构） */
export interface SmsRequestSnapshot {
  systemCode: typeof SMS_SYSTEM_CODE
  /** 推送方式（恒 simulated（模拟）——本切片不提供 live（真实）切换） */
  mode: typeof SIMULATED_MODE
  pushedAt: string
  /** 问题标识与编号、办理状态（INT-03：携带来源标识、问题编号、办理状态） */
  issue: { issueId: number; number: string; status: string; statusLabel: string; ledgerStatus: string }
  /** 来源标识（从问题来源快照取定位字段——与台账详情来源区块同源） */
  source: {
    assessmentId: number
    executionId: number | null
    taskId: number | null
    taskCode: string | null
    checklistCode: string | null
    checklistVersionRevisionNo: number | null
    itemKey: string | null
    displayNo: string | null
    sourceType: string | null
    nature: string | null
    discipline: string | null
  }
  /** 附件关联引用（INT-03：经 file_link（文件关联）归集计数——确认单依据、措施证据、验证材料三类） */
  attachments: { total: number; confirmationAttachments: number; actionEvidence: number; verificationMaterials: number }
}

/** 模拟端点的回执（INT-06 的演示形态：成功回执外部编号；失败给原因——真实错误处理规则属正式版） */
export interface SmsReceipt {
  accepted: boolean
  externalId: string | null
  reason: string | null
  receivedAt: string
}

/**
 * 进程内模拟接收函数（ADR-0001（架构决策记录第 1 号）「一个进程＋一个文件」——不起外部服务、不出网）：
 * 确定性生成回执——外部编号由问题标识与尝试当日推导（SMSR-年月日-问题标识补零，同问题同日同回执，
 * 不引入随机数）；演示失败开关打开时返回失败（reason 说明开关状态与重试入口——演练重试用）。
 */
export function simulateSmsReceive(request: SmsRequestSnapshot, opts: { fail?: boolean } = {}): SmsReceipt {
  const receivedAt = request.pushedAt
  if (simulationFailureSwitch(opts.fail)) {
    return {
      accepted: false,
      externalId: null,
      reason: '模拟接收端点的演示失败开关处于打开状态——本次推送不受理（演练重试用）；关闭开关后用重试入口再推',
      receivedAt,
    }
  }
  // 回执编号的日期按中国时区取（2026-11-30 修正：此前取世界时的日期，北京时间 0—8 点推送的编号带前一天的日期）
  const day = chinaDateOf(receivedAt).replaceAll('-', '')
  return {
    accepted: true,
    externalId: `SMSR-${day}-${String(request.issue.issueId).padStart(6, '0')}`,
    reason: null,
    receivedAt,
  }
}

// ---------- 快照组装（来源标识与附件归集计数） ----------

/** 来源快照的宽松形状（M2（里程碑 2，计划与执行）写入的 IssueSourceSnapshot——单一来源导入式 Partial，
 *  照 confirmation-service 同款先例〔R20（第 20 轮）规范轴判断题①处置〕，不手抄字段防源型漂移） */
type SourceSnapshotLoose = Partial<IssueSourceSnapshot>

function parseSourceSnapshot(json: string): SourceSnapshotLoose | null {
  try {
    const parsed = JSON.parse(json) as SourceSnapshotLoose
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** 来源标识：从问题的来源快照取定位字段（评估标识补在首列——问题由它派生） */
function sourceIdentityOf(row: typeof issue.$inferSelect): SmsRequestSnapshot['source'] {
  const snapshot = parseSourceSnapshot(row.sourceSnapshotJson)
  return {
    assessmentId: row.assessmentId,
    executionId: snapshot?.executionId ?? null,
    taskId: snapshot?.taskId ?? null,
    taskCode: snapshot?.taskCode ?? null,
    checklistCode: snapshot?.checklistCode ?? null,
    checklistVersionRevisionNo: snapshot?.checklistVersionRevisionNo ?? null,
    itemKey: snapshot?.itemKey ?? null,
    displayNo: snapshot?.displayNo ?? null,
    sourceType: snapshot?.sourceType ?? null,
    nature: snapshot?.nature ?? null,
    discipline: snapshot?.discipline ?? null,
  }
}

/**
 * 附件关联引用（INT-03）：经 file_link（文件关联）按问题链归集计数——确认单依据（对象类型
 * problem_confirmation、用途 attachment（附件））、措施证据（corrective_action、用途 evidence（证据））、
 * 验证材料（problem_verification、用途 evidence（证据））三类，总数与分项计数进请求快照。
 */
function attachmentRefOf(db: Dbx, issueRow: typeof issue.$inferSelect, confirmationId: number): SmsRequestSnapshot['attachments'] {
  const confirmationAttachments = db.select({ id: fileLink.id }).from(fileLink)
    .where(and(
      eq(fileLink.objectType, 'problem_confirmation'),
      eq(fileLink.objectId, confirmationId),
      eq(fileLink.usage, 'attachment'),
    )).all().length
  const actionIds = db.select({ id: correctiveAction.id }).from(correctiveAction)
    .innerJoin(rootCause, eq(correctiveAction.rootCauseId, rootCause.id))
    .where(eq(rootCause.issueId, issueRow.id)).all().map((r) => r.id)
  const actionEvidence = actionIds.length
    ? db.select({ id: fileLink.id }).from(fileLink)
        .where(and(
          eq(fileLink.objectType, 'corrective_action'),
          inArray(fileLink.objectId, actionIds),
          eq(fileLink.usage, 'evidence'),
        )).all().length
    : 0
  const [verification] = db.select({ id: problemVerification.id }).from(problemVerification)
    .where(eq(problemVerification.issueId, issueRow.id)).limit(1).all()
  const verificationMaterials = verification
    ? db.select({ id: fileLink.id }).from(fileLink)
        .where(and(
          eq(fileLink.objectType, 'problem_verification'),
          eq(fileLink.objectId, verification.id),
          eq(fileLink.usage, 'evidence'),
        )).all().length
    : 0
  return {
    total: confirmationAttachments + actionEvidence + verificationMaterials,
    confirmationAttachments,
    actionEvidence,
    verificationMaterials,
  }
}

/** 组装推送请求快照（首推与重试都按问题现值组装——重试的请求快照反映重试当时的问题状态） */
function buildRequestSnapshot(db: Dbx, issueRow: typeof issue.$inferSelect, confirmationId: number, now: string): SmsRequestSnapshot {
  return {
    systemCode: SMS_SYSTEM_CODE,
    mode: SIMULATED_MODE,
    pushedAt: now,
    issue: {
      issueId: issueRow.id,
      number: issueRow.number,
      status: issueRow.status,
      statusLabel: issueStatusLabel(issueRow.status), // 中文标签与界面同引 issue-labels 单一来源
      ledgerStatus: issueRow.ledgerStatus,
    },
    source: sourceIdentityOf(issueRow),
    attachments: attachmentRefOf(db, issueRow, confirmationId),
  }
}

// ---------- 推送前提校验（INT-03：已入账＋确认单已生效——缺一给可读拒绝） ----------

/** 装载并校验一条可推送/可重试的问题（404 语义：问题不存在；400 语义：未入账、已撤销） */
function loadPushableIssue(db: Dbx, issueId: number): typeof issue.$inferSelect {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new SmsIntegrationNotFound(`问题 ${issueId} 不存在`)
  if (row.ledgerStatus === 'draft') reject(`问题 ${row.number} 还未入账（草稿由评估页管理），不能推送`)
  if (row.ledgerStatus === 'withdrawn') reject(`问题 ${row.number} 已受控撤销，不再办理整改，不能推送`)
  return row
}

/** 校验确认单已生效（INT-03 的落点——D8「确认单生效后可推」；没有确认单与未生效分别给可读原因） */
function requireEffectiveConfirmation(db: Dbx, issueRow: typeof issue.$inferSelect): typeof problemConfirmation.$inferSelect {
  const [confirmation] = db.select().from(problemConfirmation)
    .where(eq(problemConfirmation.issueId, issueRow.id)).limit(1).all()
  if (!confirmation) reject(`问题 ${issueRow.number} 还没有现场问题确认单——确认单签认生效后才能推送`)
  if (confirmation!.status !== 'effective')
    reject(`问题 ${issueRow.number} 的现场问题确认单还未生效（当前状态：${confirmationStatusLabel(confirmation!.status)}）——单位领导签认生效后才能推送`)
  return confirmation!
}

// ---------- 集成行视图（getRecord 与推送/重试返回共用；页面区块与测试断言同型） ----------

/** SMS（安全管理体系）推送集成行的一行视图（integration_record 的展示形状） */
export interface SmsRecordView {
  integrationRecordId: number
  /** 系统编码（恒 SMS（安全管理体系）——登记处 INTEGRATION_SYSTEM_CODES）与其中文显示 */
  systemCode: typeof SMS_SYSTEM_CODE
  systemCodeLabel: string
  objectType: typeof SMS_OBJECT_TYPE
  objectId: number
  /** 推送方式（恒 simulated（模拟））与其中文显示 */
  mode: typeof SIMULATED_MODE
  modeLabel: string
  /** 集成行状态：pending（待回执，落行前瞬态）/success（已成功）/failure（已失败）与其中文显示 */
  status: 'pending' | 'success' | 'failure'
  statusLabel: string
  /** 成功回执的外部编号（INT-04；失败或未尝试为 null） */
  externalId: string | null
  /** 幂等键（首推生成、重试沿用同一键——防重复创建） */
  idempotencyKey: string
  /** 重试次数（首推为 0，每次重试加一） */
  retryCount: number
  /** 最近一次尝试时刻 */
  attemptedAt: string | null
  /** 请求快照（来源标识、问题编号、办理状态、附件关联引用——坏快照为 null，如实展示不猜） */
  requestSnapshot: SmsRequestSnapshot | null
  /** 响应快照（回执：受理结果、外部编号、失败原因） */
  responseSnapshot: SmsReceipt | null
}

function safeParse<T>(json: string | null): T | null {
  if (!json) return null
  try {
    return JSON.parse(json) as T
  } catch {
    return null
  }
}

function recordViewOf(row: typeof integrationRecord.$inferSelect): SmsRecordView {
  return {
    integrationRecordId: row.id,
    systemCode: row.systemCode as SmsRecordView['systemCode'],
    systemCodeLabel: INTEGRATION_SYSTEM_CODES[row.systemCode as keyof typeof INTEGRATION_SYSTEM_CODES] ?? row.systemCode,
    objectType: row.objectType as SmsRecordView['objectType'],
    objectId: row.objectId,
    mode: row.mode as SmsRecordView['mode'],
    modeLabel: smsIntegrationModeLabel(row.mode),
    status: row.status as SmsRecordView['status'],
    statusLabel: smsIntegrationStatusLabel(row.status),
    externalId: row.externalId,
    idempotencyKey: row.idempotencyKey,
    retryCount: row.retryCount,
    attemptedAt: row.attemptedAt,
    requestSnapshot: safeParse<SmsRequestSnapshot>(row.requestSnapshotJson),
    responseSnapshot: safeParse<SmsReceipt>(row.responseSnapshotJson),
  }
}

/** 按问题读集成行（一问题一行；还没有推送记录返回 null——页面显示空态，不是错误） */
function findRecord(db: Dbx, issueId: number): typeof integrationRecord.$inferSelect | null {
  const [row] = db.select().from(integrationRecord).where(and(
    eq(integrationRecord.systemCode, SMS_SYSTEM_CODE),
    eq(integrationRecord.objectType, SMS_OBJECT_TYPE),
    eq(integrationRecord.objectId, issueId),
  )).limit(1).all()
  return row ?? null
}

/**
 * 读一条问题的 SMS（安全管理体系）推送集成行（工单 08 验收「页面」条的数据源）：
 * 问题不存在给 404 语义（SmsIntegrationNotFound）；没有推送记录返回 null（正常空态，不是错误）。
 */
export function getSmsRecord(db: Dbx, issueId: number): SmsRecordView | null {
  if (!Number.isInteger(issueId) || issueId <= 0) reject('问题标识必须是正整数')
  const [issueRow] = db.select({ id: issue.id, number: issue.number }).from(issue)
    .where(eq(issue.id, issueId)).limit(1).all()
  if (!issueRow) throw new SmsIntegrationNotFound(`问题 ${issueId} 不存在`)
  const row = findRecord(db, issueId)
  return row ? recordViewOf(row) : null
}

// ---------- 事件快照（每次推送/重试一条——对象类型 issue、快照含集成行标识与结果） ----------

/** 推送/重试业务事件的内容快照（义务⑩：集成行标识与结果必在；请求与回执精简入快照、全量在集成行） */
interface SmsEventSnapshot {
  number: string
  integrationRecordId: number
  idempotencyKey: string
  systemCode: typeof SMS_SYSTEM_CODE
  mode: typeof SIMULATED_MODE
  /** 本次尝试的序号（推送＝1，重试＝重试次数加一） */
  attemptNo: number
  /** 结果：success（已成功）/failure（已失败） */
  result: 'success' | 'failure'
  /** 回执（模拟端点同步返回——并入本次事件，不拆第二条事件） */
  receipt: SmsReceipt
}

/** 记一条推送/重试业务事件并返回事件标识（source_event_id 落集成行用——指向产生当前状态的尝试） */
function recordSmsEvent(db: Dbx, actor: PlanActor, issueRow: typeof issue.$inferSelect, record: typeof integrationRecord.$inferSelect,
  attemptNo: number, result: 'success' | 'failure', receipt: SmsReceipt, now: string): number {
  const action = attemptNo === 1 ? 'sms_pushed' : 'sms_retried'
  const snapshot: SmsEventSnapshot = {
    number: issueRow.number,
    integrationRecordId: record.id,
    idempotencyKey: record.idempotencyKey,
    systemCode: SMS_SYSTEM_CODE,
    mode: SIMULATED_MODE,
    attemptNo,
    result,
    receipt,
  }
  const [event] = db.insert(businessEvent).values({
    objectType: 'issue',
    objectId: issueRow.id,
    action,
    contentRevision: null,
    actorId: actor.id,
    actorSnapshotJson: JSON.stringify({ account: actor.account, displayName: actor.displayName ?? actor.account }),
    occurredAt: now,
    state: 'completed',
    comment: null,
    assignedTo: null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: JSON.stringify(snapshot),
    dedupKey: null, // 每次尝试都记（照催办事件先例）：集成行的快照承载当前状态，事件留历次尝试的事实
  }).returning({ id: businessEvent.id }).all()
  return event!.id
}

// ---------- 推送（首推建行）与重试（沿用同一行与同一幂等键） ----------

/** 推送/重试的返回（视图与问题标识——页面刷新与测试断言用） */
export interface SmsPushOutcome {
  issueId: number
  number: string
  /** 推送/重试后的集成行视图（状态、外部编号、重试次数等） */
  record: SmsRecordView
}

/**
 * 手动推送（工单 08 验收「推送范围与内容」「集成行」「模拟端点」条；权限在接口层判——D8）：
 * 前提校验（已入账＋确认单已生效）→ 一问题一行（首推建行＋幂等键；已有行给可读拒绝——失败用重试入口）→
 * 组装请求快照（来源标识、问题编号、办理状态、附件关联引用）→ 调进程内模拟接收函数 →
 * 响应快照、attempted_at、retry_count、状态与外部编号落行 → 记业务事件（对象 issue、快照含集成行标识与结果）。
 * 全程只写 integration_record 与 business_event 两表——issue 整行任何列都不写（本系统主控，确认记录第 19 项）。
 * 演示失败开关经 opts.simulateFailure 显式注入（不传时读环境变量 SMS_SIMULATE_FAIL）。
 */
export function pushSms(db: Dbx, actor: PlanActor, issueId: number, now: string, opts: { simulateFailure?: boolean } = {}): SmsPushOutcome {
  const issueRow = loadPushableIssue(db, issueId)
  const confirmation = requireEffectiveConfirmation(db, issueRow)
  if (findRecord(db, issueRow.id))
    reject(duplicateRecordReason(issueRow.number))

  return db.transaction((tx) => {
    const d = asDb(tx)
    // 建行（幂等键首推生成；并发撞 uq_integration_object 时回落为沿用已有行——同一把可读拒绝）
    let [record] = d.insert(integrationRecord).values({
      systemCode: SMS_SYSTEM_CODE,
      objectType: SMS_OBJECT_TYPE,
      objectId: issueRow.id,
      externalId: null,
      mode: SIMULATED_MODE,
      status: 'pending',
      idempotencyKey: idempotencyKeyOf(issueRow.id),
      requestSnapshotJson: '{}',
      responseSnapshotJson: '{}',
      attemptedAt: null,
      retryCount: 0,
    }).onConflictDoNothing().returning().all()
    if (!record) reject(duplicateRecordReason(issueRow.number))

    const request = buildRequestSnapshot(d, issueRow, confirmation.id, now)
    const receipt = simulateSmsReceive(request, { fail: opts.simulateFailure })
    const result: 'success' | 'failure' = receipt.accepted ? 'success' : 'failure'
    const eventId = recordSmsEvent(d, actor, issueRow, record, 1, result, receipt, now)
    const [updated] = d.update(integrationRecord).set({
      requestSnapshotJson: JSON.stringify(request),
      responseSnapshotJson: JSON.stringify(receipt),
      status: result,
      externalId: receipt.externalId,
      attemptedAt: now,
      retryCount: 0, // 首推不是重试——重试次数从 0 起
      sourceEventId: eventId,
    }).where(eq(integrationRecord.id, record.id)).returning().all()
    record = updated ?? record
    return { issueId: issueRow.id, number: issueRow.number, record: recordViewOf(record) }
  })
}

/**
 * 重试（工单 08 验收「集成行」条——失败后可重试，成功后重试给可读拒因）：
 * 沿用同一行与同一幂等键（INT-04 防重复创建——retry_count 加一、不新建行）；请求快照按问题现值重组，
 * 响应快照、attempted_at、状态与外部编号按本次回执更新；事件记 sms_retried（快照含集成行标识与结果）；
 * issue 整行任何列都不写（本系统主控）。演示失败开关经 opts.simulateFailure 显式注入。
 */
export function retrySms(db: Dbx, actor: PlanActor, issueId: number, now: string, opts: { simulateFailure?: boolean } = {}): SmsPushOutcome {
  const issueRow = loadPushableIssue(db, issueId)
  const confirmation = requireEffectiveConfirmation(db, issueRow)
  const existing = findRecord(db, issueRow.id)
  if (!existing) reject(`问题 ${issueRow.number} 还没有推送记录——先用推送入口首推（一问题一行，重试沿用同一行）`)
  if (existing!.status === 'success')
    reject(`问题 ${issueRow.number} 已收到成功回执（外部编号 ${existing!.externalId ?? '—'}）——无需重试`)

  return db.transaction((tx) => {
    const d = asDb(tx)
    const request = buildRequestSnapshot(d, issueRow, confirmation.id, now)
    const receipt = simulateSmsReceive(request, { fail: opts.simulateFailure })
    const result: 'success' | 'failure' = receipt.accepted ? 'success' : 'failure'
    const attemptNo = existing!.retryCount + 2 // 首推是第 1 次尝试；重试次数加一后的本次尝试序号
    const eventId = recordSmsEvent(d, actor, issueRow, existing!, attemptNo, result, receipt, now)
    const [updated] = d.update(integrationRecord).set({
      requestSnapshotJson: JSON.stringify(request),
      responseSnapshotJson: JSON.stringify(receipt),
      status: result,
      externalId: receipt.externalId,
      attemptedAt: now,
      retryCount: existing!.retryCount + 1, // 沿用同一行：重试次数递增、不新建行
      sourceEventId: eventId,
    }).where(eq(integrationRecord.id, existing!.id)).returning().all()
    return { issueId: issueRow.id, number: issueRow.number, record: recordViewOf(updated ?? existing!) }
  })
}
