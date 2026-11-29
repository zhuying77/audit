// 存档文件共用件（M3（里程碑 3，整改闭环）工单 05 R14（第 14 轮）必改 3——R07（第 7 轮）留档的
//「第三处出现前抽共用件」条件触发）：上传（临时文件→同内容二传守卫→事务入库→归位→失败撤销）与
// 受控打开（按文件标识定位关联→存档根目录限定→存在性校验）两段在三个服务里逐字复抄过三份——
// 评估证据（evidence-service.ts，M2（里程碑 2，计划与执行）工单 06）、确认单附件
//（confirmation-service.ts，M3（里程碑 3，整改闭环）工单 02）、措施执行证据（action-service.ts，
// 本票）。本模块把两段各收一份，差异点全部参数化：
// - 上传：存档「对象＋日期」子目录的对象段与标识（assessments/<实例标识>/、confirmations/<确认单标识>/、
//   actions/<措施标识>/）、file_link（文件关联）三要素（对象类型/对象标识/用途）与内容版本列、
//   拒绝异常类（各服务自己的 Rejected——接口层转 400）、守卫与撤销文案里的对象称呼与文件称呼、
//   日志前缀、扩展段（调用方按自己的口径算好传入——评估证据认文件名白名单尾段、确认单与措施按
//   媒体类型反查，行为保持）、事务内随两行插入一并落库的动作（业务事件、锁版等副作用回调）；
// - 打开：找不到异常类（各服务自己的 NotFound——接口层转 404）、file_link 定位三要素、关联缺失文案
//  （各对象语义不同——「不是评估检查项的证据」「不是确认单的依据附件」「不是措施的执行证据」）。
// M3（里程碑 3，整改闭环）里程碑末专项清理再收两段（均行为不变）：
// - 上传附件的类型与大小口径（媒体类型白名单、20MB（兆字节）上限、扩展名↔媒体类型互查、有效媒体类型
//   判定）自 evidence-service 移入本模块——evidence-service 转口再导出，既有导入方（三个整改服务与测试）
//   的导入路径不变；这样第五段「上传五检」收进本模块也不引出 evidence-service⇄本模块 的循环依赖；
// - 上传五检（内容缺失/文件名必填/空文件/上限/白名单——R15（第 15 轮）处置留档的两份〔确认单附件与
//   措施证据〕连同评估证据、验证材料的同构段共四份）参数化收拢成 checkArchiveUploadFile，
//   拒绝文案经名词参数逐字保持。
// 行为不变的背书＝evidence-service、confirmation-service、action-service 三个测试文件一字不动全过
//（五检收拢后再加 verification-service——四个测试文件一字不动全过）。
// 入库与归位的失败处理沿各服务原有写法：事务失败清临时文件后原样抛回；归位失败清临时文件并撤销
// 刚写的库行（不留下「元数据在、文件不在」的中间态）。
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { and, asc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { fileLink, storedFile } from '../db/schema'
import { sha256Hex, uploadDir } from './import-service'
import { chinaDateOf } from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

// ---------- 类型与大小限制（工单 06 验收第 2 条；演示上限，出处 ADR-0002（架构决策记录第 2 号）与需求 EXEC-13； ----------
// ---------- 自 evidence-service 移入——四类上传对象共用的单一来源随存档共用件安家） ----------

/** 常见图片与文档的媒体类型白名单（编码 → 中文名；上传与下载的说明文案共用这一份） */
export const EVIDENCE_MEDIA_TYPES: Record<string, string> = {
  'image/png': 'PNG（便携式网络图形）图片',
  'image/jpeg': 'JPG（联合图像专家组格式）图片',
  'image/gif': 'GIF（图形交换格式）图片',
  'image/webp': 'WebP 图片',
  'application/pdf': 'PDF（便携文档格式）文档',
  'application/msword': 'Word（微软文字处理格式）文档',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word（微软文字处理格式）文档',
  'application/vnd.ms-excel': 'Excel（表格软件格式）工作簿',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel（表格软件格式）工作簿',
  'application/vnd.ms-powerpoint': 'PowerPoint（演示文稿格式）',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint（演示文稿格式）',
  'text/plain': '纯文本文件',
}

/** 单文件上限：20MB（兆字节）（演示上限，规格「评估证据附件」节） */
export const EVIDENCE_MAX_BYTES = 20 * 1024 * 1024

/** 由扩展名推媒体类型（multipart（多部分表单）里 type 为空或通用 octet-stream 时的兜底；推不出按原样判白名单） */
export const EXT_MEDIA_TYPES: Record<string, string> = {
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
 *  M3（里程碑 3，整改闭环）工单 02 起四类上传对象（评估证据、确认单附件、措施证据、验证材料）沿用同一判定
 *  与白名单（EVIDENCE_MEDIA_TYPES）；自里程碑末清理起仅本模块的五检在用（对外经 checkArchiveUploadFile
 *  内聚），不再导出——server/utils 目录按名字自动注册，同名导出两处会触发重复导入警告 */
function effectiveMediaType(rawType: string | undefined, fileName: string): string {
  const generic = rawType === undefined || rawType === '' || rawType === 'application/octet-stream'
  if (!generic) return rawType!
  const ext = fileName.toLowerCase().split('.').pop() ?? ''
  return EXT_MEDIA_TYPES[ext] ?? rawType ?? 'application/octet-stream'
}

// ---------- 上传五检（内容缺失/文件名/空文件/上限/白名单——四份同构段收拢，拒绝文案经名词参数逐字保持） ----------

/** 五检的入参形状（multipart（多部分表单）解析后由接口层拼好——各上传服务的输入类型与此结构同构） */
export interface ArchiveUploadCheckInput {
  originalName?: string
  mediaType?: string
  data?: Buffer | undefined
}

/** 五检拒绝文案里的名词（各对象叫法不同——逐条参数化，收拢前后文案逐字一致） */
export interface ArchiveUploadCheckNouns {
  /** 内容缺失文案里的称呼（「证据文件」「附件文件」「材料文件」） */
  contentNoun: string
  /** 文件名必填与超上限文案里的称呼（「证据文件」「附件」「材料文件」） */
  fileNoun: string
  /** 白名单拒绝文案里的类型称呼（「证据」「附件」） */
  typeNoun: string
}

/**
 * 上传附件的五检（R15（第 15 轮）处置留档的确认单附件与措施证据两份，连同评估证据、验证材料的
 * 同构段共四份收拢——检查顺序与拒绝文案逐字保持）：内容缺失、文件名必填、空文件、20MB（兆字节）
 * 上限、类型白名单。通过后返回留档用的文件名（去首尾空白）与有效媒体类型——扩展段与展示视图
 * 由调用方按自己的口径再算。
 */
export function checkArchiveUploadFile(file: ArchiveUploadCheckInput | undefined, nouns: ArchiveUploadCheckNouns,
  rejected: new (message: string) => Error): { name: string; mediaType: string } {
  if (!file || !Buffer.isBuffer(file.data)) throw new rejected(`${nouns.contentNoun}内容缺失`)
  const name = typeof file.originalName === 'string' ? file.originalName.trim() : ''
  if (!name) throw new rejected(`${nouns.fileNoun}的文件名必填`)
  if (file.data.length === 0) throw new rejected('不能上传空文件')
  if (file.data.length > EVIDENCE_MAX_BYTES)
    throw new rejected(`${nouns.fileNoun}超过 20MB（兆字节）上限（收到 ${Math.ceil(file.data.length / 1024 / 1024)}MB）`)
  const mediaType = effectiveMediaType(file.mediaType, name)
  if (!(mediaType in EVIDENCE_MEDIA_TYPES))
    throw new rejected(`不支持的${nouns.typeNoun}类型「${mediaType}」：只收常见图片（PNG（便携式网络图形）、JPG（联合图像专家组格式）等）与文档（PDF（便携文档格式）、Office（办公软件格式）文档等）`)
  return { name, mediaType }
}

// ---------- 上传（临时文件→二传守卫→事务入库→归位→失败撤销） ----------

/** 待存档的文件（校验与扩展段由调用方按自己的口径先完成——这里只管落盘与落库） */
export interface ArchiveFileInput {
  originalName: string
  mediaType: string
  data: Buffer
  /** 存档文件名的扩展段（空＝无扩展）——只认白名单键/白名单反查，客户端文件名末段可含路径字符，
   *  扩展段的算法留在调用方（评估证据＝文件名白名单尾段，确认单与措施＝媒体类型反查），行为保持 */
  ext: string
}

/** 一次存档上传的差异点（对象定位、file_link 三要素、异常与文案、事务内副作用回调） */
export interface SaveArchiveFileSpec {
  /** 操作被业务规则拒绝的异常类（各服务自己的 Rejected——接口层转 400，原因放消息） */
  rejected: new (message: string) => Error
  /** 存档「对象＋日期」子目录的对象段：assessments／confirmations／actions／verifications */
  dirKind: string
  /** 存档「对象＋日期」子目录的对象标识（执行实例/确认单/措施/验证单标识） */
  dirObjectId: number | string
  /** file_link 的对象类型（assessment／problem_confirmation／corrective_action／problem_verification） */
  linkObjectType: string
  /** file_link 的对象标识 */
  linkObjectId: number
  /** file_link 的用途（evidence（证据）／attachment（附件）） */
  usage: string
  /** file_link 的内容版本列值（绑对象的版本——无版本语义的对象固定 1） */
  contentRevision: number
  /** 同内容二传守卫文案里的对象称呼（「检查项」「确认单」「措施」） */
  objectNoun: string
  /** 同内容守卫的动作动词（默认「上传」——导出等非上传场景可传「导出」，R17（第 17 轮）判断题②参数化） */
  duplicateAction?: string
  /** 文件称呼（「证据」「附件」——归位失败撤销文案用） */
  fileNoun: string
  /** 失败日志的前缀（「[证据]」「[确认单]」「[措施]」） */
  logTag: string
  /** 上传人标识（stored_file 与 file_link 的录入人） */
  actorId: number
  /** 事务内随 stored_file＋file_link 一并落库的动作（业务事件记录、锁版等副作用） */
  onInserted?: (d: Dbx, fileId: number) => void
}

/** 存档上传的结果（调用方按需组自己的返回视图） */
export interface SavedArchiveFile {
  fileId: number
  storagePath: string
  originalName: string
  mediaType: string
  byteSize: number
  fileHash: string
}

/**
 * 存档上传的共用落盘与落库（照三处原有写法收拢，行为不变）：
 * 文件入存档根目录下「对象＋日期」子目录（<对象段>/<对象标识>/<年-月-日>/，文件名用内容哈希；
 * 先写临时文件、库提交后归位）；同内容二传守卫（storage_path（存档路径）唯一索引撞库前先查同路径行，
 * 命中给可读 400）；同一事务写 stored_file 与 file_link（＋调用方的事务内副作用回调）；归位失败
 * 撤销刚写的库行（不留下「元数据在、文件不在」的中间态）。
 */
export function saveArchiveFile(db: Dbx, spec: SaveArchiveFileSpec, file: ArchiveFileInput, now: string): SavedArchiveFile {
  const hash = sha256Hex(file.data)
  const day = chinaDateOf(now)
  const dir = `${uploadDir()}/${spec.dirKind}/${spec.dirObjectId}/${day}`
  mkdirSync(dir, { recursive: true })
  const storagePath = `${spec.dirKind}/${spec.dirObjectId}/${day}/${hash}${file.ext ? `.${file.ext}` : ''}`
  const absolutePath = resolve(uploadDir(), storagePath)
  const tempPath = `${dir}/${hash}.${randomUUID()}.part`
  writeFileSync(tempPath, file.data)

  // 同内容二传守卫：storage_path 唯一索引在「同对象同日同内容」时撞库报 500——先查同路径行，
  // 命中给可读 400（同内容已有一份，重复上传不另存）
  const [dupe] = db.select({ id: storedFile.id, originalName: storedFile.originalName })
    .from(storedFile).where(eq(storedFile.storagePath, storagePath)).limit(1).all()
  if (dupe) {
    rmSync(tempPath, { force: true })
    throw new spec.rejected(`相同内容的文件已${spec.duplicateAction ?? '上传'}过（首次${spec.duplicateAction ?? '上传'}的文件名「${dupe.originalName}」）——同一${spec.objectNoun}当天重复${spec.duplicateAction ?? '上传'}同内容不另存一份`)
  }

  let committedFileId: number
  try {
    committedFileId = db.transaction((tx) => {
      const d = asDb(tx)
      const inserted = d.insert(storedFile).values({
        storagePath, originalName: file.originalName, mediaType: file.mediaType, byteSize: file.data.length,
        fileHash: hash, uploadedBy: spec.actorId, uploadedAt: now, status: 'available',
      }).run()
      const fileId = Number(inserted.lastInsertRowid)
      d.insert(fileLink).values({
        fileId, objectType: spec.linkObjectType, objectId: spec.linkObjectId,
        contentRevision: spec.contentRevision, usage: spec.usage, createdBy: spec.actorId, createdAt: now,
      }).run()
      spec.onInserted?.(d, fileId)
      return fileId
    })
  } catch (e) {
    // 库行已回滚：清掉本请求写的临时文件（清理失败只记日志——不能吞掉原错误）
    try {
      rmSync(tempPath, { force: true })
    } catch (rmErr) {
      console.error(`${spec.logTag} 入库失败后的临时文件清理失败：`, rmErr)
    }
    throw e
  }
  // 库行已提交：把临时文件归位到正式存档（同一目录内改名）；归位失败则撤销库行（不留下缺文件的元数据）
  try {
    renameSync(tempPath, absolutePath)
  } catch (e) {
    console.error(`${spec.logTag} ${spec.fileNoun}文件未能归位：`, e)
    try {
      rmSync(tempPath, { force: true })
    } catch { /* 同上 */ }
    db.transaction((tx) => {
      const d = asDb(tx)
      d.delete(fileLink).where(and(eq(fileLink.objectType, spec.linkObjectType), eq(fileLink.usage, spec.usage), eq(fileLink.fileId, committedFileId))).run()
      d.delete(storedFile).where(eq(storedFile.id, committedFileId)).run()
    })
    throw new spec.rejected(`${spec.fileNoun}文件未能保存，本次上传已撤销（库里没有留下这次关联），请重新上传`)
  }

  return {
    fileId: committedFileId,
    storagePath,
    originalName: file.originalName,
    mediaType: file.mediaType,
    byteSize: file.data.length,
    fileHash: hash,
  }
}

// ---------- 受控打开（按文件标识定位关联→存档根目录限定→存在性校验） ----------

/** 一次受控打开的差异点（异常类、file_link 定位三要素与关联缺失文案） */
export interface OpenArchiveFileSpec {
  /** 目标不存在/路径越界/文件缺失的异常类（各服务自己的 NotFound——接口层转 404） */
  missing: new (message: string) => Error
  /** 文件称呼（「证据」「附件」——各类找不到文案用） */
  fileNoun: string
  /** file_link 的对象类型 */
  linkObjectType: string
  /** file_link 的用途 */
  usage: string
  /** 关联缺失的文案（各对象语义不同——如「不是评估检查项的证据」「不是确认单的依据附件」） */
  linkMissingMessage: (fileId: number) => string
}

/** 受控打开的定位结果（调用方再做自己的归属校验/数据范围校验/操作日志与返回视图） */
export interface OpenedArchiveFile {
  file: typeof storedFile.$inferSelect
  link: typeof fileLink.$inferSelect
  /** 存档根目录限定内的绝对路径（发送在接口层） */
  absolutePath: string
}

/**
 * 受控打开的共用定位（照三处原有写法收拢，行为不变）：只接受文件标识、不接受任何路径；
 * 按 file_link（对象类型＋用途＋文件标识）定位业务关联（关联缺失按调用方的语义文案 404）；
 * 存档路径限定在存档根目录之内（路径越界与文件缺失都按「找不到」404——资源层受控）。
 * 数据范围校验（如评估证据的任务成员口径）、路径归属校验（如措施证据的措施标识口径）与
 * 操作日志记录留在调用方——各对象的语义不同。
 */
export function openArchiveFile(db: Dbx, fileId: number, spec: OpenArchiveFileSpec): OpenedArchiveFile {
  if (!Number.isInteger(fileId) || fileId <= 0)
    throw new spec.missing(`${spec.fileNoun}文件标识必须是正整数，收到「${String(fileId)}」`)
  const [file] = db.select().from(storedFile).where(eq(storedFile.id, fileId)).limit(1).all()
  if (!file) throw new spec.missing(`${spec.fileNoun}文件 ${fileId} 不存在`)
  const [link] = db.select().from(fileLink)
    .where(and(eq(fileLink.fileId, fileId), eq(fileLink.objectType, spec.linkObjectType), eq(fileLink.usage, spec.usage)))
    .orderBy(asc(fileLink.id)).limit(1).all()
  if (!link) throw new spec.missing(spec.linkMissingMessage(fileId))
  // 资源层受控：相对路径限定在存档根目录之内、文件必须在
  const root = resolve(uploadDir())
  const absolute = resolve(root, file.storagePath)
  if (!absolute.startsWith(root + sep)) throw new spec.missing(`${spec.fileNoun}文件的存档路径越界（不在存档根目录内）`)
  if (!existsSync(absolute)) throw new spec.missing(`${spec.fileNoun}文件缺失（存档里没有这个文件）`)
  return { file, link, absolutePath: absolute }
}
