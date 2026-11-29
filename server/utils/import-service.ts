// 受控导入服务（T2）：存档 + SHA-256（安全散列算法 256 位）查重 + 批次留痕 + 逐条解析结果
// 解析调用 ism-parser（T1），入库走 Drizzle 事务——批次与逐条结果原子写入
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { and, asc, eq } from 'drizzle-orm'
import { useDb } from '../db'
import { importBatch, importItemResult } from '../db/schema'
import { KIND_STRUCTURAL, parseIsmDocx, REQUIRED_FIELDS, type ChapterTable, type ParseStats, type Provision } from './ism-parser'

/** 存档根目录：可由环境变量覆盖，供测试指向专属目录——测试不得触碰真实存档。下载接口也用它来限定可访问的文件范围 */
export const uploadDir = () => process.env.UPLOAD_DIR ?? 'data/uploads'

/** 置信标记：正常 / 有残余 / 结构异常 / 必填缺失（工单列举前三种；必填缺失对应「字段完整率」所量化的异常） */
export type Confidence = 'ok' | 'residual' | 'structural' | 'incomplete'

function confidenceOf(p: Provision): Confidence {
  if (p.residuals.some((r) => r.where.startsWith(KIND_STRUCTURAL))) return 'structural'
  if (p.residuals.length) return 'residual'
  if (REQUIRED_FIELDS.some((f) => !p[f])) return 'incomplete'
  return 'ok'
}

/** D2：.doc（Word 97-2003 二进制）明确拒绝 */
export class ImportRejected extends Error {
  constructor(message: string) {
    super(message)
  }
}

/**
 * 原件存档未能归位，这次上传没有完成。属于服务端故障，但原因与下一步（重新上传）要让用户看见：
 * 原样抛出会被框架统一替换成「Server Error」，所以上传接口把它转成带消息的响应。
 */
export class ArchiveFailed extends Error {
  constructor(message: string) {
    super(message)
  }
}

export interface UploadOutcome {
  status: 'created' | 'duplicate'
  batchId?: number
  existing?: { id: number; fileName: string; importTime: string; importer: string }
  stats?: ParseStats
}

export const sha256Hex = (data: Buffer | Uint8Array) => createHash('sha256').update(data).digest('hex')

/** 演示版的操作人（导入人、校核人）由服务端给定，不取自客户端——它们是审计留痕字段（ITEM-07） */
export const DEMO_ACTOR = '演示账号'

/**
 * 受控导入一个 docx 分册：校验 → 查重 → 解析 → 存档 → 批次与逐条结果（事务）。
 * 操作人（M1（里程碑 1）工单 03）：接口层把当前登录用户传入（姓名与标识），服务端不取客户端表单；
 * 不传时保持演示期现状（姓名「演示账号」、身份列为空）——只有直接调用本函数的测试会走到这里。
 */
export async function importDocx(
  fileName: string,
  data: Buffer,
  options: {
    versionCode?: string
    importer?: string
    /** 导入人身份列 import_batch.importer_user_id 写的标识；不传时为空（演示期现状，存量不回填） */
    importerUserId?: number
    /** 把临时存档改名为正式存档；只供测试模拟失败，接口层不要从客户端传入 */
    finalizeArchive?: (from: string, to: string) => void
  } = {},
): Promise<UploadOutcome> {
  const versionCode = options.versionCode ?? 'Ed18R1'
  const importer = options.importer ?? DEMO_ACTOR
  const finalizeArchive = options.finalizeArchive ?? ((from: string, to: string) => renameSync(from, to))

  const ext = fileName.toLowerCase().split('.').pop()
  if (ext === 'doc')
    throw new ImportRejected('已拒绝 .doc（Word 97-2003 二进制格式）：请先用 Word 另存为 .docx（Office 开放 XML（可扩展标记语言）格式）后重新上传')
  if (ext !== 'docx')
    throw new ImportRejected(ext === 'pdf'
      ? 'PDF（便携文档格式）文件用于发布阶段的交叉校验，标准入库请上传 Word（微软文字处理格式）.docx 分册'
      : '仅支持 .docx（Office 开放 XML（可扩展标记语言）格式）文件')

  const fileHash = sha256Hex(data)
  const db = useDb()
  const [existing] = db.select().from(importBatch).where(eq(importBatch.fileHash, fileHash)).limit(1).all()
  if (existing) return duplicateOf(existing)

  const { provisions, sources, annexes, chapterTables, stats } = await parseIsmDocx(data)
  if (!provisions.length)
    throw new ImportRejected('未在该文件中识别到条款结构（主表），请确认上传的是 ISM（IOSA 标准手册）专业分册')

  // 正式存档按「对象 + 日期」建目录（ADR-0002（架构决策记录第 2 号）的附件存储口径，2026-11-23 用户裁定 q002 选项 C），
  // 文件名用内容哈希：同一文件只保留一份，且整个路径在入库前即可确定——日期取本次导入时间的那一天，与库里的 import_time 同源。
  // 每个请求先写「自己的」临时文件，入库成功后才改名为正式存档。
  // 不能在失败时直接删正式路径：同一文件并发上传时两个请求写的是同一个路径，
  // 删掉的会是另一个请求已经入库成功的批次的原件。
  const importTime = new Date().toISOString()
  const dir = `${uploadDir()}/standard-import/${importTime.slice(0, 10)}`
  mkdirSync(dir, { recursive: true })
  const uploadPath = `${dir}/${fileHash}.docx`
  const tempPath = `${dir}/${fileHash}.${randomUUID()}.part`
  writeFileSync(tempPath, data)

  const annexSet = new Set(annexes)
  let batchId: number
  try {
    batchId = db.transaction((tx) => {
      const ins = tx.insert(importBatch).values({
        fileName, fileHash, versionCode, importer,
        importerUserId: options.importerUserId, // 未传时为 undefined：列保持空（演示期现状，存量不回填）
        importTime,
        // 章节级表随统计一起存（不改表结构）：导入页列示、条款详情按表号引用（需求 ITEM-06）
        uploadPath, statsJson: JSON.stringify({ ...stats, chapterTables }),
      }).run()
      const id = Number(ins.lastInsertRowid)
      for (const p of provisions) {
        const display = `${p.discipline} ${p.code}` // 显示编号，如 ORG（组织专业）1.1.1
        tx.insert(importItemResult).values({
          batchId: id,
          code: display,
          subsectionCode: p.subsection?.split(' ')[0] ?? '',
          confidence: confidenceOf(p),
          parsedJson: JSON.stringify(p),
          sourceJson: JSON.stringify(sources[display] ?? []), // 条款主表内的原文段落行，供校核台对照
          hasAnnex: annexSet.has(display), // 条款主表含图片或嵌入对象：只标记，不提取内容
        }).run()
      }
      return id
    })
  } catch (e) {
    // 库记录已回滚：只清掉本请求写的那份临时文件。清理失败只记日志、继续往下走——它不能吞掉
    // 下面的查重兜底（另一个请求可能已入库，按重复处理比报错更接近真相）
    try {
      rmSync(tempPath, { force: true })
    } catch (rmErr) {
      console.error('[导入] 入库失败后的临时文件清理失败：', rmErr)
    }
    // 另一个请求可能抢在前面把同一文件入库了（查重与入库之间不是原子的）：按重复处理，而不是报错
    const [winner] = db.select().from(importBatch).where(eq(importBatch.fileHash, fileHash)).limit(1).all()
    if (winner) return duplicateOf(winner)
    throw e
  }
  // 库记录已提交：把本请求的临时文件放到正式位置（同一目录内改名；目标已存在时覆盖，内容相同）。
  // 只有这一步做完，这次上传才算成功。
  try {
    finalizeArchive(tempPath, uploadPath)
  } catch (e) {
    // 临时文件是本请求写的，先清掉。清理本身也可能失败（如文件被占用）：它只是收尾动作，
    // 不能拦住后面的撤销——撤销被跳过的后果是库里留下一个「存档缺失」的批次，
    // 而重传同一文件又会被判重复，用户没有办法恢复。清不掉的残留只记日志，不谎称已清干净。
    try {
      rmSync(tempPath, { force: true })
    } catch (rmErr) {
      console.error(`[导入] 批次 ${batchId} 的临时文件清理失败：`, rmErr)
    }
    // 再把刚入库的批次连同逐条结果一并撤掉。
    // 底层原因（多为系统报错，带服务器路径）只记在服务端日志里，不进给用户的提示。
    console.error(`[导入] 批次 ${batchId} 的原件存档未能归位：`, e)
    try {
      db.transaction((tx) => {
        tx.delete(importItemResult).where(eq(importItemResult.batchId, batchId)).run()
        tx.delete(importBatch).where(eq(importBatch.id, batchId)).run()
      })
    } catch (revokeErr) {
      // 撤销本身也失败（如库被占用）是双重故障：批次还在，必须如实说，不能报成「已撤销」
      console.error(`[导入] 批次 ${batchId} 撤销失败：`, revokeErr)
      throw new ArchiveFailed(`原件存档未能保存，且撤销批次没有成功：批次 ${batchId} 仍在导入记录里、但没有原件。请联系管理员处理后再重新上传。`)
    }
    throw new ArchiveFailed('原件存档未能保存，本次导入已撤销（库里没有留下这个批次），请重新上传。')
  }
  return { status: 'created', batchId, stats }
}

function duplicateOf(batch: typeof importBatch.$inferSelect): UploadOutcome {
  return {
    status: 'duplicate',
    existing: { id: batch.id, fileName: batch.fileName, importTime: batch.importTime, importer: batch.importer },
  }
}

export interface BatchDetail {
  batch: { id: number; fileName: string; fileHash: string; versionCode: string; importer: string; importTime: string; status: string; uploadPath: string }
  archiveExists: boolean
  stats: ParseStats
  /** 章节级表（原文行列）；2026-11-30 之前导入的批次没有存，为空数组 */
  chapterTables: ChapterTable[]
  subsections: { code: string; title: string; count: number }[]
}

/** 批次统计列里的章节级表（与统计同存，见 importDocx）；拆开返回，统计部分形状不变 */
export function splitStatsJson(statsJson: string): { stats: ParseStats; chapterTables: ChapterTable[] } {
  const { chapterTables = [], ...stats } = JSON.parse(statsJson) as ParseStats & { chapterTables?: ChapterTable[] }
  return { stats: stats as ParseStats, chapterTables }
}

export function getBatch(id: number): BatchDetail | null {
  const db = useDb()
  const [b] = db.select().from(importBatch).where(eq(importBatch.id, id)).limit(1).all()
  if (!b) return null
  const rows = db.select().from(importItemResult).where(eq(importItemResult.batchId, id)).all()
  const bySub = new Map<string, { title: string; count: number }>()
  for (const r of rows) {
    const parsed = JSON.parse(r.parsedJson) as Provision
    const cur = bySub.get(r.subsectionCode) ?? { title: parsed.subsection ?? '', count: 0 }
    cur.count += 1
    bySub.set(r.subsectionCode, cur)
  }
  return {
    batch: {
      id: b.id, fileName: b.fileName, fileHash: b.fileHash, versionCode: b.versionCode,
      importer: b.importer, importTime: b.importTime, status: b.status, uploadPath: b.uploadPath,
    },
    archiveExists: !!b.uploadPath && existsSync(b.uploadPath), // 存档路径为空或文件不在时如实暴露
    ...splitStatsJson(b.statsJson),
    subsections: [...bySub.entries()].map(([code, v]) => ({ code, title: v.title, count: v.count }))
      .sort((a, z) => a.code.localeCompare(z.code, undefined, { numeric: true })),
  }
}

export interface BatchItemRow {
  id: number
  code: string
  confidence: Confidence
  reviewStatus: string
  /** 当前值：有人工修正取修正值，否则取解析原值 */
  provision: Provision
  revised: boolean
}

/** 条目的当前值与「是否已修正」；解析原值始终保留在 parsedJson 里不动 */
export function currentProvision(row: { parsedJson: string; revisedJson: string | null })
  : { provision: Provision; revised: boolean } {
  return row.revisedJson
    ? { provision: JSON.parse(row.revisedJson) as Provision, revised: true }
    : { provision: JSON.parse(row.parsedJson) as Provision, revised: false }
}

export function batchExists(batchId: number): boolean {
  return !!useDb().select().from(importBatch).where(eq(importBatch.id, batchId)).limit(1).all().length
}

/** 分页参数夹取：页码 ≥ 1，每页 1–100 */
export function clampPage(rawPage: unknown, rawSize: unknown): { page: number; size: number } {
  const page = Math.floor(Number(rawPage)) || 1
  const size = Math.floor(Number(rawSize)) || 20
  return { page: Math.max(1, page), size: Math.min(100, Math.max(1, size)) }
}

/** 逐条解析结果：按子部分码精确筛选 + 分页（演示规模整册 77 条，内存分页足够） */
export function listBatchItems(batchId: number, subsectionCode?: string, rawPage: unknown = 1, rawSize: unknown = 20)
  : { total: number; items: BatchItemRow[] } {
  const { page, size } = clampPage(rawPage, rawSize)
  const db = useDb()
  const scoped = eq(importItemResult.batchId, batchId) // 批次条件恒在；子部分码为精确匹配
  const rows = db.select().from(importItemResult)
    .where(subsectionCode ? and(scoped, eq(importItemResult.subsectionCode, subsectionCode)) : scoped)
    .orderBy(asc(importItemResult.id))
    .all()
  const start = (page - 1) * size
  return {
    total: rows.length,
    items: rows.slice(start, start + size).map((r) => ({
      id: r.id, code: r.code, confidence: r.confidence as Confidence, reviewStatus: r.reviewStatus,
      ...currentProvision(r),
    })),
  }
}
