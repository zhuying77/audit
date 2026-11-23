// PDF（便携文档格式）交叉校验服务（T4）：pdfjs-dist 文本提取 → 条款号清单 → 与库内已发布条款比对（漏条款验证器）。
// 设计文档 §4：演示版只做低成本文本提取，不做结构化解析/OCR（光学字符识别）。
// 注意：条款号清单取自全文，包含目录与正文里的交叉引用——比对结果供人工核对，不做「缺了就是漏」的自动判定。
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { eq } from 'drizzle-orm'
import { useDb } from '../db'
import { auditItem } from '../db/schema'
import { DISCIPLINE_CODES } from './disciplines'

// pdfjs 在 Node 里走「fake worker」（主线程运行），它要动态 import worker 文件。
// 生产构建外置/内联都不会把这个动态目标带进产物（实测报「Setting up fake worker failed」），
// 所以显式指到磁盘上真实的 worker 文件。演示版服务器从仓库根启动，node_modules（依赖目录）在位；
// 两级解析都失败时保持默认行为（开发模式下相对路径解析本来就是好的）。
for (const base of [`${process.cwd()}/package.json`, import.meta.url]) {
  try {
    GlobalWorkerOptions.workerSrc = pathToFileURL(createRequire(base).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href
    break
  } catch { /* 试下一个基准 */ }
}

/** 条款号形态：专业码 + 三段编号（如 ORG 1.1.1）。八专业码取自共享清单（与解析器/发布入库一致） */
const CLAUSE_RE = new RegExp(`\\b(${DISCIPLINE_CODES.join('|')})\\s+(\\d+\\.\\d+\\.\\d+)\\b`, 'g')

export class PdfExtractFailed extends Error {}

export interface PdfExtract { fileName: string; pages: number; codeCount: number; codes: string[] }

/** 从一份 PDF（便携文档格式）抽出全部条款号（去重排序）。只提取文本，页面结构不参与 */
export async function extractClauseCodes(fileName: string, data: Uint8Array): Promise<PdfExtract> {
  try {
    const doc = await getDocument({ data, useSystemFonts: false }).promise
    const found = new Set<string>()
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p)
      const content = await page.getTextContent()
      const text = content.items.map((i) => ('str' in i ? i.str : '')).join(' ')
      for (const m of text.matchAll(CLAUSE_RE)) found.add(`${m[1]} ${m[2]}`)
    }
    // 释放文档占用的资源；pdfjs-dist（v6）未在类型上暴露 destroy，运行时按可选方法调用
    await (doc as { destroy?: () => Promise<void> }).destroy?.()
    const codes = [...found].sort((a, z) => a.localeCompare(z, undefined, { numeric: true }))
    return { fileName, pages: doc.numPages, codeCount: codes.length, codes }
  } catch (e) {
    throw new PdfExtractFailed(`无法读取 PDF（便携文档格式）文件「${fileName}」：${e instanceof Error ? e.message : String(e)}`)
  }
}

export interface PdfCheckReport {
  versionCode: string
  files: { fileName: string; pages: number; codeCount: number }[]
  /** 双源并集大小 */
  pdfCodeCount: number
  libraryCodeCount: number
  matched: number
  /** PDF（便携文档格式）里有、库里没有：版本内容差异或正文交叉引用，如实呈现供人工核对 */
  missingInLibrary: string[]
  /** 库里有、PDF（便携文档格式）清单里没有：漏条款候选（验证器的核心输出） */
  missingInPdf: string[]
}

/**
 * 把若干份 PDF（便携文档格式）的条款号并集与库内该版本全部已发布条款比对。
 * 库里该版本还没有条款时不算错误：报告如实给出两边清单，missingInPdf 为空、missingInLibrary 为全部编号。
 */
export async function checkPdfsAgainstLibrary(
  files: { fileName: string; data: Uint8Array }[],
  versionCode = 'Ed18R1',
): Promise<PdfCheckReport> {
  const extracts: PdfExtract[] = []
  for (const f of files) extracts.push(await extractClauseCodes(f.fileName, f.data))
  const union = [...new Set(extracts.flatMap((e) => e.codes))]
    .sort((a, z) => a.localeCompare(z, undefined, { numeric: true }))
  const library = useDb().select().from(auditItem).where(eq(auditItem.versionCode, versionCode)).all()
  const libCodes = [...new Set(library.map((r) => r.code))].sort((a, z) => a.localeCompare(z, undefined, { numeric: true }))
  const pdfSet = new Set(union)
  const libSet = new Set(libCodes)
  return {
    versionCode,
    files: extracts.map((e) => ({ fileName: e.fileName, pages: e.pages, codeCount: e.codeCount })),
    pdfCodeCount: union.length,
    libraryCodeCount: libCodes.length,
    matched: union.filter((c) => libSet.has(c)).length,
    missingInLibrary: union.filter((c) => !libSet.has(c)),
    missingInPdf: libCodes.filter((c) => !pdfSet.has(c)),
  }
}
