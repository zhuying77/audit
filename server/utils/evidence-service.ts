// 评估证据附件服务（M2（里程碑 2，计划与执行）工单 06，需求 EXEC-13）：上传、关联、预览与下载、移除。
// 口径（.scratch/plan-m2/spec.md「评估证据附件」一节、必列义务⑤⑧、D8/D16 已裁定同意，权威记录
// .scratch/plan-m2/ruling.md；ADR-0002（架构决策记录第 2 号）修订 3 的附件下载受控在此补齐）：
// - 上传：仅该检查项当前分工人、实例未锁定（状态非 submitted/approved）时可传；文件入存档根目录下
//   「对象＋日期」子目录（assessments/<实例标识>/<年-月-日>/，ADR-0002（架构决策记录第 2 号）配套体系「附件存储」行——修订 3 点名的
//   按人授权由接口层的 requirePermission 与本服务的任务成员/plan.write 范围校验补齐）；元数据入 stored_file
//   （哈希、大小、类型、上传人、时间——哈希不设全局唯一，同材料多对象引用是设计行为）、关联入 file_link
//   （对象类型 assessment、用途 evidence、内容修订＝检查项当前 updated_revision）。
// - 上传即锁版（D8）：上传成功视为实质填写——first_filled_at 为空时写实例 first_filled_at 并转 filling
//   （与 execution-service 的保存走同一锁版口径；锁版触发清单的唯一全列处在规格「检查单实例执行基础」节）。
// - 提交后只读：实例 submitted/approved 后上传与移除得 400（复核通过不更正——domain-002 第 7 条；退回补充可再传）；
//   已撤回（withdrawn）与已调减（scope_status=reduced）的实例同样拒传（与保存/队列同口径，取舍记工单 Comments）。
// - 类型与大小：常见图片与文档类型白名单（EVIDENCE_MEDIA_TYPES）；单文件不超过 20MB（兆字节）（演示上限）。
// - 移除：仅删 file_link 行（文件本体与 stored_file 元数据保留，不物理删）；与上传同一分工人与锁定口径。
// - 预览与下载（D16）：需 evidence.download 权限（接口层 requirePermission）且为该任务成员或持 plan.write
//   （本服务 openEvidence 的数据范围校验）；路径限定在存档根目录内、文件缺失拒绝（资源层受控）；
//   成功记操作日志 evidence.download、被拒记 permission.denied（接口层做——日志写哪层见工单 Comments）。
// - 业务事件：上传、移除各记一条（对象类型 checklist_execution，动作 evidence_uploaded / evidence_removed）。
// 报错映射走共用函数 domainResult：被拒绝 400（EvidenceRejected）、找不到 404（EvidenceNotFound）、
// 无权 403（EvidenceDenied——分工与任务成员层面的拒绝；权限码层面的 403 在接口层 requirePermission）。
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, assessment, checklistExecution, fileLink, storedFile, taskMember,
} from '../db/schema'
import { sha256Hex, uploadDir } from './import-service'
import { recordExecutionEvent } from './execution-service'
import { permissionsOf } from './permission-service'
import { chinaDateOf, todayInChina } from '#shared/utils/china-date'
import type { PlanActor } from './plan-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class EvidenceRejected extends Error {}
/** 目标对象不存在或文件缺失（接口层转 404） */
export class EvidenceNotFound extends Error {}
/** 数据范围拒绝：不是该任务的成员也没持 plan.write（接口层转 403；权限码缺失的 403 在 requirePermission） */
export class EvidenceDenied extends Error {
  /** 被拒访问的评估行标识（写 permission.denied 日志的对象列用；装不出来时为空） */
  assessmentId?: number
}

function reject(message: string): never {
  throw new EvidenceRejected(message)
}

// ---------- 类型与大小限制（工单 06 验收第 2 条；演示上限，出处 ADR-0002（架构决策记录第 2 号）与需求 EXEC-13） ----------

/** 常见图片与文档的媒体类型白名单（编码 → 中文名；上传与下载的说明文案共用这一份） */
export const EVIDENCE_MEDIA_TYPES: Record<string, string> = {
  'image/png': 'PNG（便携式网络图形）图片',
  'image/jpeg': 'JPG（联合图像专家组格式）图片',
  'image/gif': 'GIF（图形交换格式）图片',
  'image/webp': 'WebP 图片',
  'application/pdf': 'PDF（便携文档格式）文档',
  'application/msword': 'Word（微软文字格式）文档',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word（微软文字格式）文档',
  'application/vnd.ms-excel': 'Excel（表格软件格式）工作簿',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel（表格软件格式）工作簿',
  'application/vnd.ms-powerpoint': 'PowerPoint（演示文稿格式）',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint（演示文稿格式）',
  'text/plain': '纯文本文件',
}

/** 单文件上限：20MB（兆字节）（演示上限，规格「评估证据附件」节） */
export const EVIDENCE_MAX_BYTES = 20 * 1024 * 1024

/** 由扩展名推媒体类型（multipart（多部分表单）里 type 为空或通用 octet-stream 时的兜底；推不出按原样判白名单） */
const EXT_MEDIA_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
}

/** 媒体类型 → 存档文件名用的扩展段（反查表）。单一来源＝上面的 EXT_MEDIA_TYPES（扩展名↔媒体类型映射），
 *  在模块加载时现算反转；同一媒体类型有多个扩展名时取映射表里的最后一个（如 image/jpeg 取 jpeg）。
 *  R07 处置导出：上传方按媒体类型反查扩展段一律调 mediaTypeExtension，不再各自复抄反向表 */
const MEDIA_TYPE_EXT: ReadonlyMap<string, string> = new Map(
  Object.entries(EXT_MEDIA_TYPES).map(([ext, type]) => [type, ext]),
)

/** 媒体类型 → 存档文件名用的扩展段（在白名单里返回其扩展名、不含则返回 undefined）——反查走单一来源
 *  MEDIA_TYPE_EXT，别处不得复抄映射表 */
export function mediaTypeExtension(mediaType: string): string | undefined {
  return MEDIA_TYPE_EXT.get(mediaType)
}

/** 上传文件的有效媒体类型：multipart 给了非通用类型按它算；空或通用二进制流按扩展名推；都推不出原样返回。
 *  M3（里程碑 3，整改闭环）工单 02 起导出：确认单依据附件沿用同一判定与白名单（EVIDENCE_MEDIA_TYPES） */
export function effectiveMediaType(rawType: string | undefined, fileName: string): string {
  const generic = rawType === undefined || rawType === '' || rawType === 'application/octet-stream'
  if (!generic) return rawType!
  const ext = fileName.toLowerCase().split('.').pop() ?? ''
  return EXT_MEDIA_TYPES[ext] ?? rawType ?? 'application/octet-stream'
}

// ---------- 基础装载与口径 ----------

/** 加载一个执行实例；不存在抛「找不到」 */
function loadExecutionOrThrow(db: Dbx, executionId: number): typeof checklistExecution.$inferSelect {
  if (!Number.isInteger(executionId) || executionId <= 0) reject('执行实例标识必须是正整数')
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!row) throw new EvidenceNotFound(`执行实例 ${executionId} 不存在`)
  return row
}

/** 加载实例的一行评估；不存在抛「找不到」（itemKey 是检查项键，如 S:ORG 1.1.1 / C:1 / T:1） */
function loadAssessmentOrThrow(db: Dbx, executionId: number, itemKey: string): typeof assessment.$inferSelect {
  const [row] = db.select().from(assessment)
    .where(and(eq(assessment.executionId, executionId), eq(assessment.itemKey, itemKey))).limit(1).all()
  if (!row) throw new EvidenceNotFound(`执行实例 ${executionId} 里没有检查项「${itemKey}」的评估行`)
  return row
}

/** 上传与移除共用的实例状态闸（提交后只读——工单 06 验收第 8 条；撤回与调减同口径拒绝） */
function assertInstanceWritable(execution: typeof checklistExecution.$inferSelect): void {
  if (execution.status === 'submitted' || execution.status === 'approved')
    reject(`实例当前状态是「${execution.status === 'submitted' ? '已提交待复核' : '已复核'}」，证据只读（复核通过不更正——domain-002 第 7 条；退回补充后可再传）`)
  if (execution.status === 'withdrawn') reject('实例已撤回，不能上传或移除证据（重新下发复活后可再传）')
  if (execution.scopeStatus === 'reduced') reject('实例已随计划调减退出实施队列，不能上传或移除证据')
}

/** 一条证据关联的展示视图（清单与上传读回共用） */
export interface EvidenceView {
  /** file_link 行标识（移除关联用它） */
  fileLinkId: number
  /** stored_file 行标识（预览与下载用它） */
  fileId: number
  fileName: string
  mediaType: string
  mediaTypeLabel: string
  byteSize: number
  uploadedById: number | null
  uploadedByName: string | null
  uploadedAt: string
  /** 关联时的内容修订（＝上传时检查项的 updated_revision） */
  contentRevision: number
}

function evidenceViewOf(link: typeof fileLink.$inferSelect, file: typeof storedFile.$inferSelect, uploaderName: string | null): EvidenceView {
  return {
    fileLinkId: link.id,
    fileId: file.id,
    fileName: file.originalName,
    mediaType: file.mediaType,
    mediaTypeLabel: EVIDENCE_MEDIA_TYPES[file.mediaType] ?? file.mediaType,
    byteSize: file.byteSize,
    uploadedById: link.createdBy,
    uploadedByName: uploaderName,
    uploadedAt: link.createdAt,
    contentRevision: link.contentRevision,
  }
}

/**
 * 上传证据（工单 06 验收第 1、2、5 条）：校验（分工人、实例状态、类型白名单、20MB 上限）→ 写存档
 * （assessments/<实例标识>/<年-月-日>/，文件名用内容哈希；先写临时文件、库提交后归位——照标准导入上传的写法）
 * → 写 stored_file 与 file_link（同一事务）→ 上传即锁版（first_filled_at 为空时写并转 filling——D8）
 * → 记 evidence_uploaded 业务事件。归位失败时撤销刚写的库行（不留下「元数据在、文件不在」的中间态）。
 */
export function uploadEvidence(db: Dbx, actor: PlanActor, executionId: number, itemKey: string, file: {
  originalName: string
  mediaType?: string
  data: Buffer
}, now: string): EvidenceView {
  if (typeof itemKey !== 'string' || !itemKey.trim()) reject('检查项键（itemKey）必填')
  if (!file || !Buffer.isBuffer(file.data)) reject('证据文件内容缺失')
  const name = typeof file.originalName === 'string' ? file.originalName.trim() : ''
  if (!name) reject('证据文件的文件名必填')
  if (file.data.length === 0) reject('不能上传空文件')
  if (file.data.length > EVIDENCE_MAX_BYTES)
    reject(`证据文件超过 20MB（兆字节）上限（收到 ${Math.ceil(file.data.length / 1024 / 1024)}MB）`)
  const mediaType = effectiveMediaType(file.mediaType, name)
  if (!(mediaType in EVIDENCE_MEDIA_TYPES))
    reject(`不支持的证据类型「${mediaType}」：只收常见图片（PNG（便携式网络图形）、JPG（联合图像专家组格式）等）与文档（PDF（便携文档格式）、Office（办公软件格式）文档等）`)

  const execution = loadExecutionOrThrow(db, executionId)
  const row = loadAssessmentOrThrow(db, executionId, itemKey)
  if (row.assigneeId !== actor.id)
    throw new EvidenceDenied(`只有检查项「${itemKey}」的当前分工人可以上传证据；你不是这一项的分工（如需调整分工请联系负责人或组长改派）`)
  assertInstanceWritable(execution)

  const hash = sha256Hex(file.data)
  // 扩展名按白名单反查（R17（第 17 轮）处置：客户端文件名末段可含路径字符造意外子目录——只认白名单键）
  const ext = (() => {
    const tail = name.toLowerCase().split('.').pop() ?? ''
    return EXT_MEDIA_TYPES[tail] !== undefined ? tail : ''
  })()
  const dir = `${uploadDir()}/assessments/${execution.id}/${chinaDateOf(now)}`
  mkdirSync(dir, { recursive: true })
  const storagePath = `assessments/${execution.id}/${chinaDateOf(now)}/${hash}${ext ? `.${ext}` : ''}`
  const absolutePath = resolve(uploadDir(), storagePath)
  const tempPath = `${dir}/${hash}.${randomUUID()}.part`
  writeFileSync(tempPath, file.data)

  // 同内容二传守卫（R17（第 17 轮）处置）：storage_path 唯一索引在「同实例同日同内容」时撞库报 500——
  // 先查同路径行，命中给可读 400（同内容在清单里已有一份，重复上传不另存）
  const [dupe] = db.select({ id: storedFile.id, originalName: storedFile.originalName })
    .from(storedFile).where(eq(storedFile.storagePath, storagePath)).limit(1).all()
  if (dupe) {
    rmSync(tempPath, { force: true })
    throw new EvidenceRejected(`相同内容的文件已上传过（首次上传的文件名「${dupe.originalName}」）——同一检查项当天重复上传同内容不另存一份`)
  }

  let committedFileId: number
  try {
    committedFileId = db.transaction((tx) => {
      const d = asDb(tx)
      const inserted = d.insert(storedFile).values({
        storagePath, originalName: name, mediaType, byteSize: file.data.length,
        fileHash: hash, uploadedBy: actor.id, uploadedAt: now, status: 'available',
      }).run()
      const fileId = Number(inserted.lastInsertRowid)
      d.insert(fileLink).values({
        fileId, objectType: 'assessment', objectId: row.id,
        contentRevision: row.updatedRevision, usage: 'evidence', createdBy: actor.id, createdAt: now,
      }).run()
      // 上传即锁版（D8）：与保存同一口径——首次实质填写写 first_filled_at 并转 filling（已锁版不动）
      if (execution.firstFilledAt === null) {
        d.update(checklistExecution).set({
          firstFilledAt: now,
          ...(execution.status === 'not_started' ? { status: 'filling' } : {}),
        }).where(and(eq(checklistExecution.id, execution.id))).run()
      }
      recordExecutionEvent(d, {
        objectType: 'checklist_execution', objectId: execution.id, action: 'evidence_uploaded', actor, now,
        snapshot: { itemKey, fileName: name, fileId, byteSize: file.data.length, mediaType },
      })
      return fileId
    })
  } catch (e) {
    // 库行已回滚：清掉本请求写的临时文件（清理失败只记日志——不能吞掉原错误）
    try {
      rmSync(tempPath, { force: true })
    } catch (rmErr) {
      console.error('[证据] 入库失败后的临时文件清理失败：', rmErr)
    }
    throw e
  }
  // 库行已提交：把临时文件归位到正式存档（同一目录内改名）；归位失败则撤销库行（不留下缺文件的元数据）。
  // 撤销与读回都按事务返回的文件标识定位——不再按 storagePath 回查（R17（第 17 轮）判断题 2，里程碑末专项清理：
  // 同哈希同日重传返回旧关联、归位失败回滚删错行两个隐患一并消除；同内容二传守卫不受影响，照旧在前）
  try {
    renameSync(tempPath, absolutePath)
  } catch (e) {
    console.error('[证据] 证据文件未能归位：', e)
    try {
      rmSync(tempPath, { force: true })
    } catch { /* 同上 */ }
    db.transaction((tx) => {
      const d = asDb(tx)
      d.delete(fileLink).where(and(eq(fileLink.objectType, 'assessment'), eq(fileLink.usage, 'evidence'), eq(fileLink.fileId, committedFileId))).run()
      d.delete(storedFile).where(eq(storedFile.id, committedFileId)).run()
    })
    throw new EvidenceRejected('证据文件未能保存，本次上传已撤销（库里没有留下这次关联），请重新上传')
  }

  const [fileRow] = db.select().from(storedFile).where(eq(storedFile.id, committedFileId)).limit(1).all()
  const [linkRow] = db.select().from(fileLink)
    .where(and(eq(fileLink.objectType, 'assessment'), eq(fileLink.usage, 'evidence'), eq(fileLink.fileId, committedFileId)))
    .orderBy(asc(fileLink.id)).limit(1).all()
  if (!fileRow || !linkRow) throw new EvidenceNotFound('上传后的证据关联读不到（异常状态）')
  const uploader = db.select({ displayName: appUser.displayName }).from(appUser)
    .where(eq(appUser.id, actor.id)).limit(1).all()[0]
  return evidenceViewOf(linkRow, fileRow, uploader?.displayName ?? null)
}

/**
 * 检查项的证据清单（工单 06 验收第 3 条）：文件名、类型（含中文名）、大小、上传人、上传时间。
 * 读接口只要登录（清单是元数据；文件本体的预览与下载走 openEvidence 的受控路径）。
 */
export function listEvidence(db: Dbx, executionId: number, itemKey: string): EvidenceView[] {
  const row = loadAssessmentOrThrow(db, executionId, itemKey)
  const rows = db.select({ link: fileLink, file: storedFile })
    .from(fileLink)
    .innerJoin(storedFile, eq(fileLink.fileId, storedFile.id))
    .where(and(
      eq(fileLink.objectType, 'assessment'),
      eq(fileLink.usage, 'evidence'),
      eq(fileLink.objectId, row.id),
    )).orderBy(asc(fileLink.id)).all()
  const uploaderIds = [...new Set(rows.map((r) => r.link.createdBy).filter((id): id is number => id !== null))]
  const names = new Map(
    uploaderIds.length
      ? db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
        .where(inArray(appUser.id, uploaderIds)).all().map((u) => [u.id, u.displayName])
      : [],
  )
  return rows.map((r) => evidenceViewOf(r.link, r.file, r.link.createdBy !== null ? names.get(r.link.createdBy) ?? null : null))
}

/**
 * 移除证据关联（工单 06 验收第 3 条）：仅删 file_link 行（文件本体与 stored_file 元数据保留，不物理删——
 * 下载留痕与档案完整性）；未锁定（状态非 submitted/approved）时可移除；与上传同一分工人口径；
 * 记 evidence_removed 业务事件。
 */
export function removeEvidence(db: Dbx, actor: PlanActor, fileLinkId: number, now: string): { removed: true } {
  if (!Number.isInteger(fileLinkId) || fileLinkId <= 0) reject('证据关联标识必须是正整数')
  const [link] = db.select().from(fileLink).where(eq(fileLink.id, fileLinkId)).limit(1).all()
  if (!link || link.objectType !== 'assessment' || link.usage !== 'evidence')
    throw new EvidenceNotFound(`证据关联 ${fileLinkId} 不存在`)
  const [row] = db.select().from(assessment).where(eq(assessment.id, link.objectId)).limit(1).all()
  if (!row) throw new EvidenceNotFound(`证据关联 ${fileLinkId} 指向的评估行不存在`)
  const execution = loadExecutionOrThrow(db, row.executionId)
  if (row.assigneeId !== actor.id)
    throw new EvidenceDenied(`只有检查项「${row.itemKey}」的当前分工人可以移除它的证据关联`)
  assertInstanceWritable(execution)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const [file] = d.select().from(storedFile).where(eq(storedFile.id, link.fileId)).limit(1).all()
    d.delete(fileLink).where(eq(fileLink.id, link.id)).run()
    recordExecutionEvent(d, {
      objectType: 'checklist_execution', objectId: execution.id, action: 'evidence_removed', actor, now,
      snapshot: { itemKey: row.itemKey, fileName: file?.originalName ?? null, fileLinkId: link.id },
    })
    return { removed: true as const }
  })
}

/**
 * 预览与下载的受控打开（工单 06 验收第 6 条，D16）：按文件标识定位证据——只接受标识、不接受任何路径；
 * 存档路径由服务端从库里取并限定在存档根目录之内（路径越界与文件缺失都按「找不到」404）；
 * 数据范围：该任务的成员或持 plan.write（权限码 evidence.download 由接口层 requirePermission 先判）。
 * 返回受控打开所需的信息（绝对路径、原始文件名、媒体类型、评估行与实例标识）；发送与日志在接口层
 * （发送前记 evidence.download——照批次原件下载接口的既有写法）。
 */
export function openEvidence(db: Dbx, actor: PlanActor, fileId: number): {
  absolutePath: string
  fileName: string
  mediaType: string
  assessmentId: number
  itemKey: string
  executionId: number
  byteSize: number
} {
  if (!Number.isInteger(fileId) || fileId <= 0) throw new EvidenceNotFound(`证据文件标识必须是正整数，收到「${String(fileId)}」`)
  const [file] = db.select().from(storedFile).where(eq(storedFile.id, fileId)).limit(1).all()
  if (!file) throw new EvidenceNotFound(`证据文件 ${fileId} 不存在`)
  const [link] = db.select().from(fileLink)
    .where(and(eq(fileLink.fileId, fileId), eq(fileLink.objectType, 'assessment'), eq(fileLink.usage, 'evidence')))
    .orderBy(asc(fileLink.id)).limit(1).all()
  if (!link) throw new EvidenceNotFound(`证据文件 ${fileId} 没有证据关联（不是评估检查项的证据）`)
  const [row] = db.select().from(assessment).where(eq(assessment.id, link.objectId)).limit(1).all()
  if (!row) throw new EvidenceNotFound(`证据文件 ${fileId} 指向的评估行不存在`)
  const execution = loadExecutionOrThrow(db, row.executionId)

  // 资源层受控：相对路径限定在存档根目录之内、文件必须在
  const root = resolve(uploadDir())
  const absolute = resolve(root, file.storagePath)
  const insideArchiveRoot = absolute.startsWith(root + sep)
  if (!insideArchiveRoot) throw new EvidenceNotFound('证据文件的存档路径越界（不在存档根目录内）')
  if (!existsSync(absolute)) throw new EvidenceNotFound('证据文件缺失（存档里没有这个文件）')

  // 数据范围（D16）：该任务的成员或持 plan.write
  const { permissions } = permissionsOf(db, actor.id, todayInChina())
  if (!permissions.includes('plan.write')) {
    const member = db.select({ id: taskMember.id }).from(taskMember)
      .where(and(eq(taskMember.taskId, execution.taskId), eq(taskMember.userId, actor.id))).limit(1).all()
    if (!member.length) {
      const denied = new EvidenceDenied('证据附件只对这张检查单所在任务的成员开放（持「编制年度批次与条目、专项立项、月度排期与分工、转单、下发与撤回、调减申请、催办」权限者可看全部）')
      denied.assessmentId = row.id
      throw denied
    }
  }
  return {
    absolutePath: absolute,
    fileName: file.originalName,
    mediaType: file.mediaType,
    assessmentId: row.id,
    itemKey: row.itemKey,
    executionId: execution.id,
    byteSize: file.byteSize,
  }
}
