// 受控导入服务（T2）：存档+SHA-256（安全散列算法）查重+批次留痕+逐条解析结果
// 解析调用 ism-parser（T1），入库走 Drizzle 事务——批次与逐条结果原子写入
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { and, asc, eq, like } from 'drizzle-orm'
import { useDb } from '../db'
import { importBatch, importItemResult } from '../db/schema'
import { parseIsmDocx, type ParseStats, type Provision } from './ism-parser'

const UPLOAD_DIR = 'data/uploads'

/** D2：.doc（Word 97-2003 二进制）明确拒绝；PDF（便携文档格式）交叉校验属 T4 */
export class ImportRejected extends Error {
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

/** 置信标记：有残余/必填缺失的条款在校核台置顶展示 */
function confidenceOf(p: Provision): 'ok' | 'residual' | 'incomplete' {
  if (p.residuals.length) return 'residual'
  if (!p.text || !p.nature || !p.subsection) return 'incomplete'
  return 'ok'
}

const subsectionCodeOf = (p: Provision) => p.subsection?.split(' ')[0] ?? ''

/** 受控导入一个 docx 分册：校验→查重→存档→解析→批次+逐条结果（事务） */
export async function importDocx(
  fileName: string,
  data: Buffer,
  versionCode = 'Ed18R1',
  importer = '演示账号',
): Promise<UploadOutcome> {
  const ext = fileName.toLowerCase().split('.').pop()
  if (ext === 'doc')
    throw new ImportRejected('已拒绝 .doc（Word 97-2003 二进制格式）：请先用 Word 另存为 .docx（Office 开放 XML 格式）后重新上传')
  if (ext !== 'docx')
    throw new ImportRejected(ext === 'pdf'
      ? 'PDF（便携文档格式）文件用于发布阶段的交叉校验（T4），标准入库请上传 Word（微软文字格式）.docx 分册'
      : '仅支持 .docx（Office 开放 XML 格式）文件')

  const fileHash = createHash('sha256').update(data).digest('hex')
  const db = useDb()
  const [existing] = db.select().from(importBatch).where(eq(importBatch.fileHash, fileHash)).limit(1).all()
  if (existing)
    return {
      status: 'duplicate',
      existing: { id: existing.id, fileName: existing.fileName, importTime: existing.importTime, importer: existing.importer },
    }

  const { provisions, stats } = await parseIsmDocx(data)
  if (!provisions.length)
    throw new ImportRejected('未在该文件中识别到条款结构（主表），请确认上传的是 ISM（IOSA 标准手册）专业分册')

  mkdirSync(UPLOAD_DIR, { recursive: true })
  const importTime = new Date().toISOString()
  const batchId = db.transaction((tx) => {
    const ins = tx.insert(importBatch).values({
      fileName, fileHash, versionCode, importer, importTime,
      uploadPath: '', statsJson: JSON.stringify(stats),
    }).run()
    const id = Number(ins.lastInsertRowid)
    const uploadPath = `${UPLOAD_DIR}/${id}-${fileName.replace(/[^\w.-]+/g, '_')}`
    writeFileSync(uploadPath, data)
    tx.update(importBatch).set({ uploadPath }).where(eq(importBatch.id, id))
    for (const p of provisions) {
      tx.insert(importItemResult).values({
        batchId: id,
        code: `${p.discipline} ${p.code}`, // 显示编号 ORG 1.1.1
        subsectionCode: subsectionCodeOf(p),
        confidence: confidenceOf(p),
        parsedJson: JSON.stringify(p),
      }).run()
    }
    return id
  })
  return { status: 'created', batchId, stats }
}

export interface BatchDetail {
  batch: { id: number; fileName: string; versionCode: string; importer: string; importTime: string; status: string }
  stats: ParseStats
  subsections: { code: string; title: string; count: number }[]
}

export function getBatch(id: number): BatchDetail | null {
  const db = useDb()
  const [b] = db.select().from(importBatch).where(eq(importBatch.id, id)).limit(1).all()
  if (!b) return null
  const rows = db.select().from(importItemResult).where(eq(importItemResult.batchId, id)).all()
  const bySub = new Map<string, { title: string; count: number }>()
  for (const r of rows) {
    const parsed = JSON.parse(r.parsedJson) as Provision
    const title = parsed.subsection ?? ''
    const cur = bySub.get(r.subsectionCode) ?? { title, count: 0 }
    if (!cur.title) cur.title = title
    cur.count += 1
    bySub.set(r.subsectionCode, cur)
  }
  return {
    batch: { id: b.id, fileName: b.fileName, versionCode: b.versionCode, importer: b.importer, importTime: b.importTime, status: b.status },
    stats: JSON.parse(b.statsJson) as ParseStats,
    subsections: [...bySub.entries()].map(([code, v]) => ({ code, title: v.title, count: v.count }))
      .sort((a, b2) => a.code.localeCompare(b2.code, undefined, { numeric: true })),
  }
}

export interface BatchItemRow {
  id: number
  code: string
  confidence: string
  reviewStatus: string
  provision: Provision
}

export function listBatchItems(batchId: number, subsection?: string, page = 1, size = 20)
  : { total: number; items: BatchItemRow[] } {
  const db = useDb()
  const where = subsection
    ? and(eq(importItemResult.batchId, batchId), like(importItemResult.subsectionCode, `${subsection}%`))
    : eq(importItemResult.batchId, batchId)
  const rows = db.select().from(importItemResult).where(where).orderBy(asc(importItemResult.id)).all()
  const start = (page - 1) * size
  return {
    total: rows.length,
    items: rows.slice(start, start + size).map((r) => ({
      id: r.id, code: r.code, confidence: r.confidence, reviewStatus: r.reviewStatus,
      provision: JSON.parse(r.parsedJson) as Provision,
    })),
  }
}
