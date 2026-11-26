// 离线导出与回传服务（M2（里程碑 2，计划与执行）工单 08，需求 OFFLINE-01—OFFLINE-08、EXPORT-06）。
// 口径（.scratch/plan-m2/spec.md「离线导出与回传」一节为唯一全列处；D9、D14、D15 已裁定同意，权威记录
// .scratch/plan-m2/ruling.md；ADR-0001（架构决策记录第 1 号）裁剪 3「离线审计＝JSON（JavaScript 对象表示法）
// 文件导出/回传」、ADR-0002（架构决策记录第 2 号）配套体系「离线导出/回传＝JSON（JavaScript 对象表示法）包简版」行）：
// - 导出（OFFLINE-01—OFFLINE-03）：对单个实例导出 JSON（JavaScript 对象表示法）文件（格式标记
//   audit-offline-package、结构版本 1——EXPORT-06），内容＝基线快照（任务、实例、检查单与版本、条款范围、
//   导出时间、操作者、逐项 updated_revision）＋请求者可编辑范围内的逐项评估内容；导出前未锁版先懒换版（D9，
//   复用工单 05 的 refreshToEffectiveVersion）；导出不锁版（设计文档 6.3——不写 first_filled_at）；文件入存档
//   （offline/<实例标识>/<年-月-日>/）并写 stored_file 与 offline_transfer（transfer_key 唯一）。
// - 范围裁剪（D15）：负责人＝整单可编辑项、普通成员＝本人分工项；越出范围的回传逐项拒绝（OFFLINE-03
//   不得因离线绕过授权）。成员在本单没有分工项时无可导出内容，按无权拒绝（403）。
// - 回传（OFFLINE-04—OFFLINE-08）：先预览（校验格式标记、结构版本号、任务与实例匹配、检查项标识存在、
//   重复条款、逐项权限；与在线当前记录比对——导出后在线已变化的列按 updated_revision 判为冲突拒绝项，
//   不自动三方合并）；确认应用时再次校验（OFFLINE-06——预览后在线又变化的拒绝该项），事务内对采用项走
//   工单 05 的保存路径 saveAssessment（含锁版与草稿问题派生——回传写不符合与在线填写同一条路）；只写评估
//   内容，不建提交记录、不写 first_submitted_at（资料缺失不自动认定完成——OFFLINE-08，提交只能在线办理）。
// - 留痕：offline_transfer 记 returned_hash（文件规范化序列化的 SHA-256（安全散列算法 256 位））、returned_by、
//   returned_at、状态（imported/conflict/rejected）与 result_json（采用与失败明细）；同一文件（同哈希）重复
//   导入被 uq_offline_return 唯一索引挡住（先查给可读原因，索引兜底——NFR-03 同一离线包不重复覆盖）。
// - 权限：接口层 requirePermission(event, 'offline.transfer')（未登录 401、无权限码 403 并记 permission.denied）；
//   本服务做任务成员与逐项分工校验（非本任务成员 403——ExecutionDenied）。操作日志 offline.export /
//   offline.return 由接口层在成功后记（对象类型 offline_transfer）。
// - 不做（D14/OFFLINE-08/已确认边界）：自包含 HTML（超文本标记语言）离线填写页；离线附件实体与风险字段携带；
//   复杂三方合并（冲突一律拒绝由人核对）；离线提交。
// 报错映射复用工单 05 的三个异常类：ExecutionRejected（400）、ExecutionNotFound（404）、ExecutionDenied（403）。
import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, asc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, assessment, auditPlanEntry, auditTask, businessEvent, checklist, checklistExecution,
  checklistVersion, offlineTransfer, organization, storedFile, taskMember,
} from '../db/schema'
import { chinaDateOf } from './plan-derivation'
import { uploadDir, sha256Hex } from './import-service'
import {
  refreshToEffectiveVersion, saveAssessment, ExecutionDenied, ExecutionNotFound, ExecutionRejected,
  type SaveAssessmentInput,
} from './execution-service'
import type { PlanActor } from './plan-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

function reject(message: string): never {
  throw new ExecutionRejected(message)
}

// ---------- 离线包的文件形状（D14：离线填写＝直接编辑本文件里的字段） ----------

/** 离线包的格式标记与结构版本（EXPORT-06）——回传时逐一校验 */
export const OFFLINE_PACKAGE_FORMAT = 'audit-offline-package'
export const OFFLINE_PACKAGE_VERSION = 1

/** 文件里逐项评估内容（票面验收「文件形状」：{ itemKey, conclusion, comment, referenceDocuments, actions,
 *  maturity, assessedOn }；另带 displayNo（显示编号，只读参考）与 notApplicableReason（不适用必填理由——
 *  库约束 ck_assessment_na_reason 要求，导出随行、回传写回；比票面字段清单多的两处见工单 Comments）） */
export interface OfflinePackageItem {
  itemKey: string
  displayNo: string
  conclusion: string | null
  notApplicableReason: string | null
  comment: string | null
  referenceDocuments: string[]
  actions: string[]
  maturity: { tier: string | null; note: string | null } | null
  assessedOn: string | null
}

/** 基线快照（写入 offline_transfer.baseline_snapshot_json；也是文件里的 baseline 段——「条目元数据」） */
export interface OfflinePackageBaseline {
  executionId: number
  taskId: number
  taskCode: string
  checklistId: number
  checklistCode: string
  checklistName: string
  /** 导出时的执行版本（回传与当前版本不符＝整包冲突——不把旧内容静默套到新版检查项，D9 的离线面） */
  versionId: number
  versionRevisionNo: number
  /** 条款范围：本单在范围标准项的条款编号清单（顺序去重） */
  standardCodes: string[]
  exportedAt: string
  exportedById: number
  exportedByName: string
  /** 逐项基线修订号（冲突比对的基准：回传时与库内 updated_revision 逐一比对——OFFLINE-05） */
  items: Record<string, number>
}

/** 完整离线包（导出返回并写存档的文件内容） */
export interface OfflinePackage {
  format: typeof OFFLINE_PACKAGE_FORMAT
  version: typeof OFFLINE_PACKAGE_VERSION
  /** 本次导出的 offline_transfer.transfer_key（回传据此找到导出记录） */
  transferKey: string
  /** 导出范围（负责人整单 owner／成员本人分工项 member——D15） */
  scope: 'owner' | 'member'
  baseline: OfflinePackageBaseline
  items: OfflinePackageItem[]
}

// ---------- 共用小件 ----------

/** 实例当前是否处于可离线往返的状态（与在线填写同闸：submitted/approved 只读、withdrawn 已撤回；调减退出队列） */
function assertTransferable(execution: typeof checklistExecution.$inferSelect, forReturn: boolean): void {
  const action = forReturn ? '回传' : '导出'
  if (execution.scopeStatus === 'reduced') reject(`实例已随计划调减退出实施队列，不能${action}离线文件`)
  if (execution.status === 'submitted' || execution.status === 'approved')
    reject(`实例当前状态是「${execution.status === 'submitted' ? '已提交待复核' : '已复核'}」，评估已只读，不能${action}离线文件（复核通过不更正——domain-002 第 7 条）`)
  if (execution.status === 'withdrawn') reject(`实例已撤回，不能${action}离线文件（重新下发复活后可再试）`)
}

function loadExecutionOrThrow(db: Dbx, executionId: number): typeof checklistExecution.$inferSelect {
  if (!Number.isInteger(executionId) || executionId <= 0) reject('执行实例标识必须是正整数')
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!row) throw new ExecutionNotFound(`执行实例 ${executionId} 不存在`)
  return row
}

/** 请求者的离线范围（D15）：owner＝整单；任务成员＝本人分工项；都不是→403 */
function scopeOf(db: Dbx, execution: typeof checklistExecution.$inferSelect, actor: PlanActor): 'owner' | 'member' {
  if (actor.id === execution.ownerId) return 'owner'
  const member = db.select({ id: taskMember.id }).from(taskMember)
    .where(and(eq(taskMember.taskId, execution.taskId), eq(taskMember.userId, actor.id))).limit(1).all()
  if (!member.length)
    throw new ExecutionDenied('离线导出与回传只对本任务的成员开放（负责人整单、普通成员本人分工项——D15）；你不是这张检查单所在任务的成员')
  return 'member'
}

/** 在范围评估行：owner 全部在范围行；member 仅本人分工的行 */
function scopedRows(db: Dbx, execution: typeof checklistExecution.$inferSelect, scope: 'owner' | 'member', actorId: number)
  : typeof assessment.$inferSelect[] {
  const rows = db.select().from(assessment)
    .where(and(eq(assessment.executionId, execution.id), eq(assessment.isActive, true)))
    .orderBy(asc(assessment.sortOrder), asc(assessment.id)).all()
  return scope === 'owner' ? rows : rows.filter((r) => r.assigneeId === actorId)
}

/** 来源快照的宽松解析（评估行的 source_snapshot_json；坏 JSON（JavaScript 对象表示法）按空对象） */
function snapshotOf(row: typeof assessment.$inferSelect): Record<string, unknown> {
  try {
    const parsed = JSON.parse(row.sourceSnapshotJson) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/** 评估行显示编号（与执行服务同一口径：标准项＝条款编号、内部＝CUS-<序号>、临时＝TMP-<序号>） */
function displayNoOf(row: typeof assessment.$inferSelect): string {
  const source = snapshotOf(row)
  if (row.sourceType === 'standard') return typeof source.code === 'string' ? source.code : row.itemKey
  if (row.sourceType === 'internal') return /^C:(\d+)$/.exec(row.itemKey) ? `CUS-${/^C:(\d+)$/.exec(row.itemKey)![1]}` : row.itemKey
  const m = /^T:(\d+)$/.exec(row.itemKey)
  return m ? `TMP-${m[1]}` : row.itemKey
}

/** 成熟度记录的宽松解析（maturity_json） */
function maturityOf(row: typeof assessment.$inferSelect): { tier: string | null; note: string | null } | null {
  if (!row.maturityJson) return null
  try {
    const parsed = JSON.parse(row.maturityJson) as { tier?: unknown; note?: unknown }
    if (!parsed || typeof parsed !== 'object') return null
    const tier = typeof parsed.tier === 'string' ? parsed.tier : null
    const note = typeof parsed.note === 'string' ? parsed.note : null
    return tier === null && note === null ? null : { tier, note }
  } catch {
    return null
  }
}

const stringListOf = (json: string): string[] => {
  try {
    const parsed = JSON.parse(json) as unknown
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}

// ---------- 业务事件（对象类型 offline_transfer——登记白名单十一个之一） ----------

function recordOfflineEvent(db: Dbx, event: {
  transferId: number
  action: string
  actor: PlanActor
  now: string
  snapshot?: unknown
}): void {
  db.insert(businessEvent).values({
    objectType: 'offline_transfer',
    objectId: event.transferId,
    action: event.action,
    contentRevision: null,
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

// ---------- 导出（OFFLINE-01—OFFLINE-03） ----------

export interface OfflineExportOutcome {
  /** 导出记录标识（offline_transfer.id——操作日志与业务事件的对象） */
  transferId: number
  /** 导出文件的 stored_file 标识（offline_transfer.export_file_id） */
  fileId: number
  /** 下载文件名：<任务编号>-<检查单编号>-offline.json（票面做法 2） */
  fileName: string
  /** 完整离线包（接口层原样作为 JSON（JavaScript 对象表示法）附件发送） */
  pkg: OfflinePackage
  /** 存档里实际写入的 JSON（JavaScript 对象表示法）文本（两空格缩进——D14 直接编辑友好） */
  packageJson: string
}

/**
 * 导出离线文件（工单 08 验收第 1—2 条）：权限与成员校验→未锁版先 refreshToEffectiveVersion（D9 懒换版）→
 * 组装文件内容与基线快照→存档写文件（offline/<实例标识>/<年-月-日>/，文件名用内容哈希；先写临时文件、
 * 库提交后归位——照证据上传的写法）→同一事务写 stored_file 与 offline_transfer（baseline_snapshot_json 存
 * 完整离线包）→记 exported 业务事件。导出不锁版（不写 first_filled_at）；每次导出一行新记录
 * （transfer_key＝实例标识＋导出时间＋操作者的组合串，唯一索引兜底；撞键补一段随机尾巴重试一次）。
 */
export function exportOfflinePackage(db: Dbx, actor: PlanActor, executionId: number, now: string): OfflineExportOutcome {
  const execution = loadExecutionOrThrow(db, executionId)
  assertTransferable(execution, false)
  const scope = scopeOf(db, execution, actor)
  // 成员没有任何分工项：无可导出内容，先拒（懒换版是副作用，不对无权调用方做）
  if (scopedRows(db, execution, scope, actor.id).length === 0)
    throw new ExecutionDenied(scope === 'member'
      ? '你在本单没有分工的检查项（普通成员的离线文件只含本人分工项——D15），没有可导出的内容；整单离线请由负责人导出'
      : '本单没有在范围的检查项，没有可导出的内容')

  // D9 懒换版：未锁版且有更新的生效版本 → 先换版再导出（换版事件由执行服务记）
  refreshToEffectiveVersion(db, execution, now, actor)
  const fresh = loadExecutionOrThrow(db, executionId)
  const rows = scopedRows(db, fresh, scope, actor.id)

  const [task] = db.select().from(auditTask).where(eq(auditTask.id, fresh.taskId)).limit(1).all()
  const [entry] = task ? db.select().from(auditPlanEntry).where(eq(auditPlanEntry.id, task.planEntryId)).limit(1).all() : []
  const [cl] = db.select().from(checklist).where(eq(checklist.id, fresh.checklistId)).limit(1).all()
  const [version] = db.select().from(checklistVersion).where(eq(checklistVersion.id, fresh.checklistVersionId)).limit(1).all()
  const exporter = db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, actor.id)).limit(1).all()[0]

  const activeRows = db.select().from(assessment)
    .where(and(eq(assessment.executionId, fresh.id), eq(assessment.isActive, true)))
    .orderBy(asc(assessment.sortOrder), asc(assessment.id)).all()
  const standardCodes = [...new Set(activeRows
    .filter((r) => r.sourceType === 'standard')
    .map((r) => snapshotOf(r).code)
    .filter((c): c is string => typeof c === 'string'))]

  const baseline: OfflinePackageBaseline = {
    executionId: fresh.id,
    taskId: fresh.taskId,
    taskCode: task?.code ?? '',
    checklistId: fresh.checklistId,
    checklistCode: cl?.code ?? '',
    checklistName: cl?.name ?? '',
    versionId: fresh.checklistVersionId,
    versionRevisionNo: version?.revisionNo ?? 0,
    standardCodes,
    exportedAt: now,
    exportedById: actor.id,
    exportedByName: exporter?.displayName ?? actor.displayName ?? actor.account,
    items: Object.fromEntries(activeRows.map((r) => [r.itemKey, r.updatedRevision])),
  }
  const scopeItems: OfflinePackageItem[] = rows.map((r) => ({
    itemKey: r.itemKey,
    displayNo: displayNoOf(r),
    conclusion: r.conclusion,
    notApplicableReason: r.notApplicableReason,
    comment: r.comment,
    referenceDocuments: stringListOf(r.referenceDocumentsJson),
    actions: stringListOf(r.actionsJson),
    maturity: maturityOf(r),
    assessedOn: r.assessedOn,
  }))

  const date = chinaDateOf(now)
  const dirRelative = `offline/${fresh.id}/${date}`
  const baseKey = `${fresh.id}-${now}-${actor.id}`
  // transfer_key 撞唯一索引时补一段随机尾巴重试一次（同毫秒同操作者两次导出的兜底）
  for (let attempt = 1; ; attempt += 1) {
    const transferKey = attempt === 1 ? baseKey : `${baseKey}-${randomUUID().slice(0, 6)}`
    const pkg: OfflinePackage = { format: OFFLINE_PACKAGE_FORMAT, version: OFFLINE_PACKAGE_VERSION, transferKey, scope, baseline, items: scopeItems }
    // 两空格缩进（D14：离线填写＝直接编辑文件）
    const packageJson = JSON.stringify(pkg, null, 2)
    const bytes = Buffer.from(packageJson, 'utf8')
    const hash = sha256Hex(bytes)
    const storagePath = `${dirRelative}/${hash}.json`
    const absolutePath = resolve(uploadDir(), storagePath)
    const tempPath = `${uploadDir()}/${dirRelative}/${hash}.${randomUUID()}.part`
    mkdirSync(resolve(uploadDir(), dirRelative), { recursive: true })
    writeFileSync(tempPath, bytes)

    let committed: { transferId: number; fileId: number }
    try {
      committed = db.transaction((tx) => {
        const d = asDb(tx)
        d.insert(storedFile).values({
          storagePath,
          originalName: `offline-${fresh.id}.json`,
          mediaType: 'application/json',
          byteSize: bytes.length,
          fileHash: hash,
          uploadedBy: actor.id,
          uploadedAt: now,
          status: 'available',
        }).run()
        const [fileRow] = d.select({ id: storedFile.id }).from(storedFile).where(eq(storedFile.storagePath, storagePath)).limit(1).all()
        if (!fileRow) throw new ExecutionRejected('离线文件元数据写入后读不到（异常状态）')
        const inserted = d.insert(offlineTransfer).values({
          executionId: fresh.id,
          transferKey,
          structureVersion: OFFLINE_PACKAGE_VERSION,
          baselineSnapshotJson: JSON.stringify(pkg),
          exportFileId: fileRow.id,
          exportedBy: actor.id,
          exportedAt: now,
          status: 'exported',
          resultJson: '{}',
        }).run()
        recordOfflineEvent(d, {
          transferId: Number(inserted.lastInsertRowid), action: 'exported', actor, now,
          snapshot: {
            executionId: fresh.id, scope, itemCount: pkg.items.length,
            versionRevisionNo: pkg.baseline.versionRevisionNo, hash,
          },
        })
        return { transferId: Number(inserted.lastInsertRowid), fileId: fileRow.id }
      })
    } catch (error) {
      rmSync(tempPath, { force: true })
      // 撞唯一索引（transfer_key 或 stored_file.storage_path——同一毫秒同操作者同状态两次导出会得到同内容文件）
      // 时补一段随机尾巴重试一次：键变了 → 内容变了 → 哈希与存档路径随之变化
      if (attempt === 1 && error instanceof Error && error.message.includes('UNIQUE constraint failed')) continue
      throw error
    }

    // 库行已提交：临时文件归位（照证据上传的收尾——归位失败撤销库行，不留「元数据在、文件不在」的中间态）
    try {
      renameSync(tempPath, absolutePath)
    } catch (e) {
      console.error('[离线] 导出文件未能归位：', e)
      try {
        rmSync(tempPath, { force: true })
      } catch { /* 同上 */ }
      db.delete(offlineTransfer).where(eq(offlineTransfer.id, committed.transferId)).run()
      db.delete(storedFile).where(eq(storedFile.id, committed.fileId)).run()
      throw new ExecutionRejected('离线文件未能保存到存档，本次导出已撤销（库里没有留下这次记录），请重新导出')
    }
    return {
      transferId: committed.transferId,
      fileId: committed.fileId,
      fileName: `${task?.code ?? ''}-${cl?.code ?? ''}-offline.json`.replaceAll(' ', '-'),
      pkg,
      packageJson,
    }
  }
}

// ---------- 回传：文件校验与逐项分类（预览与应用共用——OFFLINE-06 要求应用时全部重验） ----------

/** 回传文件的请求体形状（解析后的 JSON（JavaScript 对象表示法）） */
export interface OfflineReturnPayload {
  format?: unknown
  version?: unknown
  transferKey?: unknown
  baseline?: unknown
  items?: unknown
}

/** 逐项分类结果的一行 */
export interface OfflineReturnItemOutcome {
  itemKey: string
  displayNo: string
  outcome: 'adopt' | 'reject'
  /** ok＝将采用；conflict＝与在线当前记录冲突；forbidden＝越权（不在请求者可编辑范围）；unknown＝未知检查项；
   *  invalid＝字段形状或取值不合法（含文件基线缺这一项的修订号、不认识的字段） */
  category: 'ok' | 'conflict' | 'forbidden' | 'unknown' | 'invalid'
  reason: string | null
}

export interface OfflineReturnPreview {
  executionId: number
  instanceStatus: string
  transferKey: string
  baselineVersionRevisionNo: number
  currentVersionRevisionNo: number
  /** 文件里的检查项数 */
  fileItemCount: number
  adoptCount: number
  rejectCount: number
  items: OfflineReturnItemOutcome[]
}

/** 回传文件的结构校验（格式标记、结构版本号、transferKey、baseline 与 items 的形状、任务与实例匹配、重复条款——全部 400） */
function parsePayload(execution: typeof checklistExecution.$inferSelect, payload: OfflineReturnPayload)
  : { transferKey: string; baseline: OfflinePackageBaseline; items: Record<string, unknown> } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    reject('回传内容必须是离线包的 JSON（JavaScript 对象表示法）对象')
  if (payload.format !== OFFLINE_PACKAGE_FORMAT)
    reject(`文件缺少离线包格式标记（应为 "${OFFLINE_PACKAGE_FORMAT}"）——这不是本系统导出的离线文件`)
  if (payload.version !== OFFLINE_PACKAGE_VERSION)
    reject(`文件结构版本不受支持（收到 ${String(payload.version)}，本系统支持第 ${OFFLINE_PACKAGE_VERSION} 版）——请重新导出后再填写回传`)
  if (typeof payload.transferKey !== 'string' || !payload.transferKey.trim())
    reject('文件缺少导出记录标识（transferKey）——请用本系统导出的完整离线文件')
  const baseline = payload.baseline
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline))
    reject('文件缺少基线快照（baseline）——请用本系统导出的完整离线文件')
  const b = baseline as Record<string, unknown>
  if (b.executionId !== execution.id)
    reject(`文件不是这张检查单实例的离线包（文件基线指向实例 ${String(b.executionId)}，当前实例 ${execution.id}）`)
  if (b.taskId !== execution.taskId)
    reject(`文件基线的任务（${String(b.taskId)}）与当前实例所属任务（${execution.taskId}）不符——文件可能被挪用到别的任务`)
  const rawItems = b.items
  if (!rawItems || typeof rawItems !== 'object' || Array.isArray(rawItems))
    reject('文件基线缺少逐项修订号（baseline.items）——请用本系统导出的完整离线文件')
  const revisions: Record<string, number> = {}
  for (const [key, value] of Object.entries(rawItems as Record<string, unknown>)) {
    if (!Number.isInteger(value) || (value as number) <= 0)
      reject(`文件基线的逐项修订号不合法（检查项「${key}」＝${String(value)}）`)
    revisions[key] = value as number
  }
  if (!Array.isArray(payload.items)) reject('文件的逐项内容（items）必须是清单（数组）')
  const items: Record<string, unknown> = {}
  for (const raw of payload.items as unknown[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('逐项内容（items）的每一项都必须是对象')
    const item = raw as Record<string, unknown>
    const key = item.itemKey
    if (typeof key !== 'string' || !key.trim()) reject('逐项内容缺少检查项键（itemKey）')
    if (items[key] !== undefined)
      reject(`文件里检查项「${key}」出现了不止一次（重复条款——请检查文件后删除多余的重复项）`)
    items[key] = item
  }
  const parsedBaseline: OfflinePackageBaseline = {
    executionId: execution.id,
    taskId: execution.taskId,
    taskCode: typeof b.taskCode === 'string' ? b.taskCode : '',
    checklistId: typeof b.checklistId === 'number' ? b.checklistId : execution.checklistId,
    checklistCode: typeof b.checklistCode === 'string' ? b.checklistCode : '',
    checklistName: typeof b.checklistName === 'string' ? b.checklistName : '',
    versionId: typeof b.versionId === 'number' ? b.versionId : -1,
    versionRevisionNo: typeof b.versionRevisionNo === 'number' ? b.versionRevisionNo : 0,
    standardCodes: Array.isArray(b.standardCodes) ? b.standardCodes.filter((c): c is string => typeof c === 'string') : [],
    exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : '',
    exportedById: typeof b.exportedById === 'number' ? b.exportedById : 0,
    exportedByName: typeof b.exportedByName === 'string' ? b.exportedByName : '',
    items: revisions,
  }
  return { transferKey: payload.transferKey, baseline: parsedBaseline, items }
}

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/

/** 文件里一行允许出现的字段（itemKey 之外；displayNo 只读参考、允许出现但值不采用） */
const ITEM_FIELDS = ['displayNo', 'conclusion', 'notApplicableReason', 'comment', 'referenceDocuments', 'actions', 'maturity', 'assessedOn'] as const

/** 逐项校验与分类（预览与应用共用同一份——应用时全部重验，OFFLINE-06） */
function classify(db: Dbx, execution: typeof checklistExecution.$inferSelect, actor: PlanActor, scope: 'owner' | 'member',
  baseline: OfflinePackageBaseline, items: Record<string, unknown>, currentVersionRevisionNo: number)
  : OfflineReturnItemOutcome[] {
  const rows = db.select().from(assessment)
    .where(and(eq(assessment.executionId, execution.id), eq(assessment.isActive, true)))
    .orderBy(asc(assessment.sortOrder), asc(assessment.id)).all()
  const rowByKey = new Map(rows.map((r) => [r.itemKey, r]))
  const outcomes: OfflineReturnItemOutcome[] = []
  const versionChanged = baseline.versionId !== execution.checklistVersionId

  for (const [itemKey, raw] of Object.entries(items)) {
    const item = raw as Record<string, unknown>
    // 不认识的字段拒绝（手工编辑的拼写错误不做静默忽略——不冒充）
    const unknownField = Object.keys(item).find((f) => f !== 'itemKey' && !(ITEM_FIELDS as readonly string[]).includes(f))
    if (unknownField) {
      outcomes.push({ itemKey, displayNo: itemKey, outcome: 'reject', category: 'invalid', reason: `文件里有不认识的字段「${unknownField}」（请核对拼写；本系统的离线文件不认识它）` })
      continue
    }
    const row = rowByKey.get(itemKey)
    if (!row) {
      outcomes.push({ itemKey, displayNo: itemKey, outcome: 'reject', category: 'unknown', reason: '不是这张检查单在范围的检查项（键不存在或已移出范围）' })
      continue
    }
    const display = displayNoOf(row)
    // 逐项权限（D15）：成员只回传本人分工项；分工人已变化的按越权拒绝
    if (scope === 'member' && row.assigneeId !== actor.id) {
      outcomes.push({ itemKey, displayNo: display, outcome: 'reject', category: 'forbidden', reason: '不是你分工的检查项（成员的离线文件只含本人分工项——D15）' })
      continue
    }
    // 版本与修订比对（OFFLINE-05）：导出后检查单换版＝整包冲突；单列 updated_revision 不符＝该列冲突
    if (versionChanged) {
      outcomes.push({ itemKey, displayNo: display, outcome: 'reject', category: 'conflict', reason: `检查单已换版（导出时第 ${baseline.versionRevisionNo} 版，当前第 ${currentVersionRevisionNo} 版）——不把旧内容套到新版检查项，请重新导出后再填写回传` })
      continue
    }
    const baselineRevision = baseline.items[itemKey]
    if (baselineRevision === undefined) {
      outcomes.push({ itemKey, displayNo: display, outcome: 'reject', category: 'invalid', reason: '文件基线里没有这一项的修订号（文件可能被手工改动过结构）' })
      continue
    }
    if (baselineRevision !== row.updatedRevision) {
      outcomes.push({ itemKey, displayNo: display, outcome: 'reject', category: 'conflict', reason: `导出后这一项在线上已被更新（文件基线修订号 ${baselineRevision}，当前 ${row.updatedRevision}）——冲突拒绝，请核对在线记录后重新导出（不自动合并）` })
      continue
    }
    // 字段形状校验（分类口径；长度等业务上限由保存路径在应用时校验，超限的项届时进失败明细）
    const problem = itemFieldProblem(row.sourceType, item)
    if (problem) {
      outcomes.push({ itemKey, displayNo: display, outcome: 'reject', category: 'invalid', reason: problem })
      continue
    }
    outcomes.push({ itemKey, displayNo: display, outcome: 'adopt', category: 'ok', reason: null })
  }
  return outcomes
}

/** 一行文件内容的字段形状校验（结论分域、日期格式、清单类型、成熟度形状、不适用理由）；返回 null＝形状合法 */
function itemFieldProblem(sourceType: string, item: Record<string, unknown>): string | null {
  const allowed: readonly string[] = sourceType === 'standard'
    ? ['documented_implemented', 'documented_only', 'implemented_only', 'neither', 'not_applicable']
    : ['conforming', 'nonconforming', 'not_applicable']
  const conclusion = item.conclusion
  if (conclusion !== undefined && conclusion !== null && conclusion !== ''
    && (typeof conclusion !== 'string' || !allowed.includes(conclusion)))
    return `结论「${String(conclusion)}」不属于这一检查项可选的结论域`
  const naReason = item.notApplicableReason
  if (naReason !== undefined && naReason !== null && typeof naReason !== 'string') return '不适用理由必须是文字或空'
  const comment = item.comment
  if (comment !== undefined && comment !== null && typeof comment !== 'string') return '评估说明必须是文字或空'
  for (const [field, label] of [['referenceDocuments', '参考文件及章节'], ['actions', '审计行动']] as const) {
    const value = item[field]
    if (value === undefined || value === null) continue
    if (!Array.isArray(value) || value.some((s) => typeof s !== 'string')) return `${label}必须是文字清单（数组）`
  }
  const maturity = item.maturity
  if (maturity !== undefined && maturity !== null) {
    if (!maturity || typeof maturity !== 'object' || Array.isArray(maturity)) return '成熟度必须是含档位与支撑说明的对象或空'
    const m = maturity as Record<string, unknown>
    for (const key of ['tier', 'note'] as const) {
      if (m[key] !== undefined && m[key] !== null && typeof m[key] !== 'string')
        return `成熟度的${key === 'tier' ? '档位' : '支撑说明'}必须是文字或空`
    }
  }
  const assessedOn = item.assessedOn
  if (assessedOn !== undefined && assessedOn !== null && assessedOn !== ''
    && (typeof assessedOn !== 'string' || !DATE_SHAPE.test(assessedOn) || Number.isNaN(Date.parse(`${assessedOn}T00:00:00Z`))))
    return `实际评估日期必须是「年-月-日」格式的日期，收到「${String(assessedOn)}」`
  if (conclusion === 'not_applicable') {
    const reason = naReason === undefined || naReason === null ? '' : String(naReason)
    if (!reason.trim()) return '结论为「不适用」时必须填写不适用理由（文件里这一项没有 notApplicableReason）'
  }
  return null
}

/** 预览（工单 08 验收第 5 条）：只分类不写库；形状级错误 400，逐项结果返回「将采用/将拒绝」清单与原因 */
export function previewOfflineReturn(db: Dbx, actor: PlanActor, executionId: number, payload: OfflineReturnPayload)
  : OfflineReturnPreview {
  const execution = loadExecutionOrThrow(db, executionId)
  assertTransferable(execution, true)
  const scope = scopeOf(db, execution, actor)
  const parsed = parsePayload(execution, payload)
  const [version] = db.select({ revisionNo: checklistVersion.revisionNo })
    .from(checklistVersion).where(eq(checklistVersion.id, execution.checklistVersionId)).limit(1).all()
  const currentRevisionNo = version?.revisionNo ?? 0
  const outcomes = classify(db, execution, actor, scope, parsed.baseline, parsed.items, currentRevisionNo)
  return {
    executionId: execution.id,
    instanceStatus: execution.status,
    transferKey: parsed.transferKey,
    baselineVersionRevisionNo: parsed.baseline.versionRevisionNo,
    currentVersionRevisionNo: currentRevisionNo,
    fileItemCount: Object.keys(parsed.items).length,
    adoptCount: outcomes.filter((o) => o.outcome === 'adopt').length,
    rejectCount: outcomes.filter((o) => o.outcome === 'reject').length,
    items: outcomes,
  }
}

// ---------- 应用（OFFLINE-06—OFFLINE-08） ----------

export interface OfflineReturnApplyResult {
  executionId: number
  transferId: number
  /** imported＝有采用项写入；conflict＝全部被冲突拒绝；rejected＝全部被拒绝且无冲突项（或实例状态闸拒绝） */
  status: 'imported' | 'conflict' | 'rejected'
  adoptCount: number
  failedCount: number
  items: OfflineReturnItemOutcome[]
}

/** uq_offline_return 撞唯一索引的错误认法（并发同文件导入的兜底） */
function isReturnHashUniqueError(error: unknown): boolean {
  return error instanceof Error
    && error.message.includes('UNIQUE constraint failed')
    && (error.message.includes('uq_offline_return') || error.message.includes('returned_hash'))
}

/**
 * 应用回传（工单 08 验收第 6—9 条）：结构校验→导出记录与同哈希幂等检查（OFFLINE-07；可读 400）→
 * 实例状态闸（已锁定 400 且导出记录转 rejected）→重走逐项分类（OFFLINE-06）→一个事务内：采用项逐项调
 * 工单 05 的保存路径 saveAssessment（含锁版与草稿问题派生；逐项 savepoint——写不进的项进失败明细，不影响
 * 其余项）、写 offline_transfer（returned_hash/by/at、状态、result_json）→记 returned 业务事件。
 * 只写评估内容：不建提交记录、不写 first_submitted_at（OFFLINE-08）。
 */
export function applyOfflineReturn(db: Dbx, actor: PlanActor, executionId: number, payload: OfflineReturnPayload, payloadText: string, now: string)
  : OfflineReturnApplyResult {
  const execution = loadExecutionOrThrow(db, executionId)
  // 文件结构先校验（形状错误不落任何记录）
  const parsed = parsePayload(execution, payload)
  const hash = sha256Hex(Buffer.from(payloadText, 'utf8'))

  // 导出记录：回传必须能对上本系统的一次导出（留痕落在那一行）
  const [transfer] = db.select().from(offlineTransfer)
    .where(and(eq(offlineTransfer.transferKey, parsed.transferKey), eq(offlineTransfer.executionId, execution.id)))
    .limit(1).all()
  if (!transfer)
    reject(`文件指向的导出记录不存在（transferKey「${parsed.transferKey}」在本系统没有对应的导出记录）——请用本系统导出的离线文件`)

  const scope = scopeOf(db, execution, actor)

  // 实例状态闸：已锁定（submitted/approved）回传 400 且导出记录转 rejected（票面验收第 7 条）
  if (execution.scopeStatus === 'reduced' || !['not_started', 'filling', 'returned'].includes(execution.status)) {
    const why = execution.scopeStatus === 'reduced'
      ? '实例已随计划调减退出实施队列，不能回传'
      : execution.status === 'withdrawn'
        ? '实例已撤回，不能回传（重新下发复活后可再试）'
        : `实例当前状态是「${execution.status === 'submitted' ? '已提交待复核' : '已复核'}」，评估已只读，不能回传（复核通过不更正——domain-002 第 7 条）`
    markRejected(db, transfer, actor, hash, now, why)
    reject(why)
  }

  // 幂等（OFFLINE-07、NFR-03）：同一文件（同哈希）已导入过——可读 400；uq_offline_return 唯一索引兜底（并发同哈希）
  const [dupe] = db.select().from(offlineTransfer)
    .where(and(eq(offlineTransfer.executionId, execution.id), eq(offlineTransfer.returnedHash, hash), eq(offlineTransfer.status, 'imported')))
    .limit(1).all()
  if (dupe)
    reject(`这份离线文件已经导入过（导入时间 ${dupe.returnedAt ?? ''}）——同一离线包不重复覆盖；如需再次回传请修改文件内容或重新导出`)

  const [version] = db.select({ revisionNo: checklistVersion.revisionNo })
    .from(checklistVersion).where(eq(checklistVersion.id, execution.checklistVersionId)).limit(1).all()
  const currentRevisionNo = version?.revisionNo ?? 0
  const outcomes = classify(db, execution, actor, scope, parsed.baseline, parsed.items, currentRevisionNo)
  const adoptKeys = [...new Set(outcomes.filter((o) => o.outcome === 'adopt').map((o) => o.itemKey))]

  // 全部被拒：不写任何评估内容，导出记录按失败类别转 conflict/rejected，逐项原因返回给页面
  if (adoptKeys.length === 0) {
    const hasConflict = outcomes.some((o) => o.category === 'conflict')
    const status = hasConflict ? 'conflict' as const : 'rejected' as const
    finishTransfer(db, transfer, actor, hash, now, status, outcomes, [])
    return {
      executionId: execution.id, transferId: transfer.id, status,
      adoptCount: 0, failedCount: outcomes.length, items: outcomes,
    }
  }

  // 同一事务：逐项写入（逐项 savepoint）＋导出记录落账——中途任何一步整体失败（含并发同哈希撞唯一索引）
  // 都整体回滚，不留「内容写了、留痕没写」的中间态
  const failed = new Map<string, { category: OfflineReturnItemOutcome['category']; reason: string }>()
  try {
    db.transaction((tx) => {
      const d = asDb(tx)
      for (const key of adoptKeys) {
        try {
          const freshExecution = d.select().from(checklistExecution).where(eq(checklistExecution.id, execution.id)).limit(1).all()[0]
          const freshRow = d.select().from(assessment)
            .where(and(eq(assessment.executionId, execution.id), eq(assessment.itemKey, key))).limit(1).all()[0]
          if (!freshExecution || !freshRow || !freshRow.isActive)
            throw new ExecutionRejected('这一项在写入前发生了变化（已移出范围），本次没有写入——请重新导出后核对')
          const input = buildSaveInput(parsed.items[key] as Record<string, unknown>, freshRow.updatedRevision, freshExecution.checklistVersionId)
          // 负责人整单回传放宽「仅当前分工人」（D15 已裁定负责人离线范围＝整单）；成员回传的逐项分工在 classify 已校验
          saveAssessment(d, actor, execution.id, key, input, now, { allowAnyAssignee: scope === 'owner' })
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e)
          const conflict = message.includes('换版') || message.includes('已被他人更新')
          failed.set(key, { category: conflict ? 'conflict' : 'invalid', reason: `应用时写入被拒：${message}` })
        }
      }
      const finalOutcomes = outcomes.map((o) => failed.has(o.itemKey)
        ? { ...o, outcome: 'reject' as const, category: failed.get(o.itemKey)!.category, reason: failed.get(o.itemKey)!.reason }
        : o)
      const adoptedKeys = finalOutcomes.filter((o) => o.outcome === 'adopt').map((o) => o.itemKey)
      const status = adoptedKeys.length > 0 ? 'imported' as const
        : (finalOutcomes.some((o) => o.category === 'conflict') ? 'conflict' as const : 'rejected' as const)
      finishTransfer(d, transfer, actor, hash, now, status, finalOutcomes, adoptedKeys)
    })
  } catch (error) {
    if (isReturnHashUniqueError(error))
      reject('这份离线文件已经导入过（同一离线包不重复覆盖——如需再次回传请修改文件内容或重新导出）')
    throw error
  }

  const finalOutcomes = outcomes.map((o) => failed.has(o.itemKey)
    ? { ...o, outcome: 'reject' as const, category: failed.get(o.itemKey)!.category, reason: failed.get(o.itemKey)!.reason }
    : o)
  const adoptedCount = finalOutcomes.filter((o) => o.outcome === 'adopt').length
  return {
    executionId: execution.id,
    transferId: transfer.id,
    status: adoptedCount > 0 ? 'imported' : (finalOutcomes.some((o) => o.category === 'conflict') ? 'conflict' : 'rejected'),
    adoptCount: adoptedCount,
    failedCount: finalOutcomes.length - adoptedCount,
    items: finalOutcomes,
  }
}

/** 文件一行 → 工单 05 的保存请求体（字段省略＝不改动、显式 null＝清空——与在线保存同一语义） */
function buildSaveInput(item: Record<string, unknown>, updatedRevision: number, checklistVersionId: number): SaveAssessmentInput {
  const input: SaveAssessmentInput = { updatedRevision, checklistVersionId }
  if (item.conclusion !== undefined) input.conclusion = item.conclusion
  if (item.notApplicableReason !== undefined) input.notApplicableReason = item.notApplicableReason
  if (item.assessedOn !== undefined) input.assessedOn = item.assessedOn
  if (item.comment !== undefined) input.comment = item.comment
  if (item.referenceDocuments !== undefined) input.referenceDocuments = item.referenceDocuments
  if (item.actions !== undefined) input.actions = item.actions
  if (item.maturity !== undefined) input.maturity = item.maturity
  return input
}

/** 导出记录的落账：returned_hash/by/at、状态、result_json（采用与失败明细）＋ returned 业务事件 */
function finishTransfer(
  db: Dbx, transfer: typeof offlineTransfer.$inferSelect, actor: PlanActor, hash: string, now: string,
  status: 'imported' | 'conflict' | 'rejected', outcomes: OfflineReturnItemOutcome[], adoptedKeys: string[],
): void {
  const result = {
    status,
    returnedAt: now,
    hash,
    adopted: outcomes.filter((o) => o.outcome === 'adopt').map((o) => ({ itemKey: o.itemKey, displayNo: o.displayNo })),
    failed: outcomes.filter((o) => o.outcome === 'reject').map((o) => ({ itemKey: o.itemKey, displayNo: o.displayNo, category: o.category, reason: o.reason })),
    adoptedKeys,
  }
  db.update(offlineTransfer).set({
    returnedHash: hash,
    returnedBy: actor.id,
    returnedAt: now,
    status,
    resultJson: JSON.stringify(result),
  }).where(eq(offlineTransfer.id, transfer.id)).run()
  recordOfflineEvent(db, {
    transferId: transfer.id, action: 'returned', actor, now,
    snapshot: { executionId: transfer.executionId, status, adopted: result.adopted.length, failed: result.failed.length, hash },
  })
}

/** 实例状态闸拒绝时的导出记录留痕（状态 rejected＋原因；无采用项、无内容写入） */
function markRejected(db: Dbx, transfer: typeof offlineTransfer.$inferSelect, actor: PlanActor, hash: string, now: string, reason: string): void {
  db.update(offlineTransfer).set({
    returnedHash: hash,
    returnedBy: actor.id,
    returnedAt: now,
    status: 'rejected',
    resultJson: JSON.stringify({ status: 'rejected', returnedAt: now, hash, reason, adopted: [], failed: [] }),
  }).where(eq(offlineTransfer.id, transfer.id)).run()
  recordOfflineEvent(db, {
    transferId: transfer.id, action: 'returned', actor, now,
    snapshot: { executionId: transfer.executionId, status: 'rejected', adopted: 0, failed: 0, hash, reason },
  })
}
