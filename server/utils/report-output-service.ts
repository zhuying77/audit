// 报告文档输出服务（M4（里程碑 4，报告）工单 06，义务⑥⑪、PDF-01/02/03/04/07、EXPORT-04/05、ANALYSIS-05、D3/D9）：
// 口径唯一全列处＝.scratch/report-m4/spec.md「文档输出（工单 06）」节，此处只摘服务侧行为：
// - 选型（ADR-0002〔架构决策记录第 2 号〕文档「出」各行）：Word（微软文字处理格式）＝docx 库、
//   PDF（便携文档格式）排版＝pdfmake（嵌入 Noto Sans SC〔思源黑体〕中文字体——D9 字体资产入 assets/fonts）、
//   水印＝pdf-lib 叠加层（内容/透明度/位置/角度——PDF-02）、Excel（表格软件格式）＝exceljs；
// - 章节内容不另写第二套装配：CR（符合性报告）取 getCrPreview（工单 03 的预览装配），AR（审计报告）取
//   getArReportDetail（工单 05 的详情装配）；版式对拍基准＝2025 CR（符合性报告）样例
//   （materials/sample/IOSAConformanceReport (2025年).pdf，CR12〔符合性报告（CR）第 12 版〕/ISM17〔IOSA 标准手册第 17 版〕格式）
//   ——逐条 ISARP（IOSA 标准与建议措施）表列照样例 Table 1.2 八列（Section/ISARP/审计日期/审计员/参考文件/
//   符合性状态/不符合描述或不适用原因/数据库引用）；版式验证前置的人工比对记录见工单 06 Comments；
// - 输出参数（PDF-03）：按报告行 output_parameters_json（输出参数快照——工单 03/05 创建时定格）驱动
//   方向/边距/页码/水印；快照缺失或坏形状回落当前生效配置（report_output），再回落内置默认；全局配置变化
//   不改已定稿报告（测试：改全局后旧定稿导出水印不变）；
// - 草稿/正式/历史识别（PDF-07）：文件名与页眉标注「草稿」「正式」「历史修订 R<修订号>（第 <修订号> 修订）」；
//   AR（审计报告）审核中/已退回两态不可导出（待办结或修改重提），CR（符合性报告）无审批态；
// - 文件入存档（stored_file〔存档文件〕＋file_link〔文件关联〕对象类型 audit_report、用途 attachment〔材料
//   附件〕，内容版本绑报告修订号——照 M3〔里程碑 3，整改闭环〕archive-file-service 存档共用件）；同报告同日
//   同内容重复导出幂等返回既有存档行（生成文件不是上传，不按二传拒绝）；导出与下载都记操作日志
//   report.export（人、时间、对象、结果——SYS-04/EXPORT-04）；
// - 受控下载 openReportExportFile：服务层再核 report.export 持码（无码 403——越权对象下载的测试位）＋
//   file_link（对象类型＋用途）定位＋存档根目录限定＋报告行存在性归属校验（照证据附件先例）；
// - 看板明细 Excel（表格软件格式）导出 exportAnalysisExcel（exceljs）：通用明细行数组→工作簿，文件头带
//   统计条件、口径、截至日期、来源说明行（EXPORT-04）；单元格文本化防公式注入（=、+、-、@、制表、回车
//   开头加「'」前缀——照门户原型 sms-frame.js 的先例；EXPORT-05）；记 analysis.export 操作日志。
//   数据源签名（列＋行＋口径）先定好供工单 08 调用；本票不做 HTTP（超文本传输协议）端点（页面归工单 08）。
// 报错走共用映射口径：被拒绝 400（ReportOutputRejected）、找不到 404（ReportOutputNotFound）、
// 无权 403（ReportOutputDenied——接口层 requirePermission 是第一道，这里复核）。
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq } from 'drizzle-orm'
import JSZip from 'jszip'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, PageNumber, PageOrientation,
  Packer, Paragraph, Table, TableCell, TableRow, TextRun, VerticalAlign, WidthType,
  convertMillimetersToTwip,
} from 'docx'
import pdfmake from 'pdfmake'
import { PDFDocument, degrees, rgb } from 'pdf-lib'
import * as fontkit from 'fontkit'
import ExcelJS from 'exceljs'
import { auditReport, fileLink, storedFile } from '../db/schema'
import {
  getCrPreview, type CrPreview,
} from './cr-report-service'
import { getArReportDetail, type ArReportDetail } from './ar-report-service'
import {
  validatedReportOutputValue, readReportOutputSetting, type ReportOutputValue,
} from './setting-service'
import { saveArchiveFile, openArchiveFile, type SavedArchiveFile } from './archive-file-service'
import { recordOperation } from './operation-log-service'
import { permissionsOf } from './permission-service'
import { sha256Hex } from './import-service'
import { chinaDateOf, todayInChina } from '#shared/utils/china-date'
import type { ReportActor } from './report-http'

/** 数据库句柄（普通连接）。事务句柄与之同构（照报告侧各服务先例） */
type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class ReportOutputRejected extends Error {}
/** 目标报告或文件不存在（接口层转 404） */
export class ReportOutputNotFound extends Error {}
/** 无权导出/下载（接口层转 403——服务层复核，第一道在接口层 requirePermission） */
export class ReportOutputDenied extends Error {}

function reject(message: string): never {
  throw new ReportOutputRejected(message)
}

// ---------- 字体资产（D9：Noto Sans SC〔思源黑体〕两字重入 assets/fonts，PDF〔便携文档格式〕嵌入用） ----------

/** 字体资产目录下的文件名（常量一处定义——本仓库只分发这两份中文字体文件） */
const FONT_FILES = {
  regular: 'NotoSansSC-Regular.ttf',
  bold: 'NotoSansSC-Bold.ttf',
} as const

/** 字体资产的绝对路径：先按仓库根（演示服务从仓库根启动——照 pdf-check-service 的 worker 解析先例），
 *  再按本模块文件回退（测试与脚本里 import.meta.dirname 在源码位置） */
function fontAssetPath(fileName: string): string {
  const fromRoot = resolve(process.cwd(), 'assets/fonts', fileName)
  if (existsSync(fromRoot)) return fromRoot
  return resolve(import.meta.dirname, '../../assets/fonts', fileName)
}

/** pdfmake（PDF〔便携文档格式〕排版库）的单例初始化：登记思源黑体两字重；本地访问策略只放行仓库内
 *  字体资产、外部 URL（统一资源定位地址）一律拒绝（本服务不取任何外部资源） */
let pdfmakeReady = false
function ensurePdfmakeFonts(): void {
  if (pdfmakeReady) return
  const regular = fontAssetPath(FONT_FILES.regular)
  const bold = fontAssetPath(FONT_FILES.bold)
  if (!existsSync(regular) || !existsSync(bold))
    reject(`PDF（便携文档格式）输出的中文字体资产缺失（${FONT_FILES.regular} / ${FONT_FILES.bold} 应在 assets/fonts）——无法渲染中文`)
  pdfmake.setFonts({ NotoSansSC: { normal: regular, bold } })
  pdfmake.setLocalAccessPolicy((path) => path === regular || path === bold)
  pdfmake.setUrlAccessPolicy(() => false)
  pdfmakeReady = true
}

/** PDF（便携文档格式）正文的字体族名（pdfmake 登记名；嵌入的字体文件只有思源黑体两字重——D9） */
const PDF_FONT_FAMILY = 'NotoSansSC'

// ---------- 输出参数（PDF-03：快照优先→当前生效配置→内置默认） ----------

/** 内置默认输出参数（与种子 report_output 修订 1 同值——快照与配置都缺时的最后回落，不伪造「已配置」） */
const DEFAULT_OUTPUT_VALUE: ReportOutputValue = {
  fonts: [{ family: 'Noto Sans SC（思源黑体）' }],
  watermark: { content: '邮航质量审计内部资料', opacity: 0.12, position: 'center', angle: 45 },
  page: { orientation: 'portrait', marginMm: { top: 20, right: 18, bottom: 20, left: 18 }, pageNumber: 'bottom-center' },
}

/** 解析报告行的输出参数快照；坏形状返回 null（回落当前配置——快照是工单 03/05 写的，坏值多来自直插行） */
function parseSnapshotOutput(row: typeof auditReport.$inferSelect): ReportOutputValue | null {
  try {
    const parsed = JSON.parse(row.outputParametersJson) as { value?: unknown }
    if (parsed && typeof parsed === 'object' && parsed.value !== undefined)
      return validatedReportOutputValue(parsed.value)
    return null
  } catch {
    return null
  }
}

/** 导出用的输出参数：报告自身快照（定稿/办结报告定格不随全局变——PDF-03）→ 当前生效配置 → 内置默认 */
export function resolveOutputParams(db: Dbx, row: typeof auditReport.$inferSelect): ReportOutputValue {
  return parseSnapshotOutput(row) ?? readReportOutputSetting(db)?.value ?? DEFAULT_OUTPUT_VALUE
}

// ---------- 状态标识与文件名（PDF-07） ----------

/** 导出文件的状态标识词：文件名（短式）与页眉（全式）共用这份判定 */
export function exportStatusLabel(status: string, revisionNo: number, full: boolean): string {
  if (status === 'draft') return '草稿'
  if (status === 'final') return '正式'
  if (status === 'historical') return full ? `历史修订 R${revisionNo}（第 ${revisionNo} 修订）` : `历史修订R${revisionNo}`
  if (status === 'under_review') return '审核中'
  if (status === 'returned') return '已退回'
  return status
}

/** 装载报告行：不存在 404；AR（审计报告）审核中/已退回不可导出（待办结或修改重提——PDF-07 三态可导） */
function loadExportableReport(db: Dbx, reportId: number): typeof auditReport.$inferSelect {
  if (!Number.isInteger(reportId) || reportId <= 0) reject('报告标识必须是正整数')
  const [row] = db.select().from(auditReport).where(eq(auditReport.id, reportId)).limit(1).all()
  if (!row) throw new ReportOutputNotFound(`报告 ${reportId} 不存在`)
  if (row.reportType !== 'conformance' && row.reportType !== 'task')
    reject(`报告 ${reportId} 的类型「${row.reportType}」不在导出范围（conformance〔符合性报告〕/task〔任务报告〕）`)
  if (row.reportType === 'task' && (row.status === 'under_review' || row.status === 'returned')) {
    const label = row.status === 'under_review' ? '审核中' : '已退回'
    reject(`报告（第 ${row.revisionNo} 修订）${label}——待审核办结或修改重提后再导出（PDF-07 允许导出的是草稿/正式/历史修订三态）`)
  }
  return row
}

/** 导出文件名：<身份>-R<修订号>-<状态词>.<扩展名>；身份＝CR（符合性报告）注册期编码／AR（审计报告）编号 */
function exportFileName(row: typeof auditReport.$inferSelect, ext: string): string {
  const identity = row.reportType === 'conformance' ? `CR-${row.id}` : row.name
  const slug = exportStatusLabel(row.status, row.revisionNo, false)
  return `${identity}-R${row.revisionNo}-${slug}.${ext}`
}

// ---------- 服务层权限复核（越权导出/下载的 403 位——第一道在接口层 requirePermission） ----------

/** 复核操作人持 report.export；无码抛 403 形态（接口层已拦过——这里是服务层测试与纵深位） */
function assertExportPermission(db: Dbx, actor: ReportActor, now: string): void {
  const effective = permissionsOf(db, actor.id, todayInChina(new Date(now)))
  if (!effective.permissions.includes('report.export'))
    throw new ReportOutputDenied('导出与下载报告文件需持 report.export（报告文件与看板明细导出）权限')
}

// ---------- 共用版式小件（邮航蓝体系） ----------

/** 邮航蓝（标题与强调色——与界面主色同源） */
const POSTAL_BLUE = '006DA6'
/** 表头底色（浅蓝——沿用界面浅蓝表头惯例） */
const HEADER_FILL = 'E8F1F8'
/** 表格线色（浅灰蓝） */
const TABLE_LINE = '9DB6C6'

/** docx（Word〔微软文字处理格式〕生成库）表格单元格 */
function cell(text: string, options: { header?: boolean, widthPct?: number, align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {}): TableCell {
  const lines = text.split('\n')
  return new TableCell({
    verticalAlign: VerticalAlign.CENTER,
    ...(options.widthPct !== undefined ? { width: { size: options.widthPct, type: WidthType.PERCENTAGE } } : {}),
    ...(options.header ? { shading: { fill: HEADER_FILL } } : {}),
    margins: { top: 40, bottom: 40, left: 80, right: 80 },
    children: lines.map((line) => new Paragraph({
      alignment: options.align,
      children: [new TextRun({ text: line, bold: options.header === true, color: options.header === true ? POSTAL_BLUE : '303133', size: options.header === true ? 18 : 18 })],
    })),
  })
}

/** docx 表格：首行 tableHeader（跨页重复表头——Word（微软文字处理格式）侧对应 PDF-01 的跨页表头） */
function docxTable(headerCells: TableCell[], rows: TableCell[][]): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: TABLE_LINE },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: TABLE_LINE },
      left: { style: BorderStyle.SINGLE, size: 4, color: TABLE_LINE },
      right: { style: BorderStyle.SINGLE, size: 4, color: TABLE_LINE },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: TABLE_LINE },
      insideVertical: { style: BorderStyle.SINGLE, size: 2, color: TABLE_LINE },
    },
    rows: [new TableRow({ tableHeader: true, children: headerCells }), ...rows.map((r) => new TableRow({ children: r }))],
  })
}

/** docx 章节标题（邮航蓝，二号层级） */
function docxHeading(text: string, level: (typeof HeadingLevel)[keyof typeof HeadingLevel] = HeadingLevel.HEADING_1): Paragraph {
  return new Paragraph({
    heading: level,
    spacing: { before: 320, after: 160 },
    children: [new TextRun({ text, bold: true, color: POSTAL_BLUE, size: level === HeadingLevel.HEADING_1 ? 30 : 24, font: 'Noto Sans SC' })],
  })
}

/** docx 正文段（可多段按换行拆） */
function docxParagraphs(text: string | null | undefined, size = 21): Paragraph[] {
  const value = (text ?? '').trim()
  if (!value) return [new Paragraph({ children: [new TextRun({ text: '（未填写）', color: '909399', size })] })]
  return value.split('\n').map((line) => new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: line, size })] }))
}

// ---------- CR（符合性报告）Word（微软文字处理格式）版（docx）：章节照模板快照与预览装配 ----------

/** 逐条 ISARP（IOSA 标准与建议措施）表的八列列头（对拍样例 Table 1.2；en＝样例原文，zh＝中文对照） */
const ISARP_TABLE_HEADERS = {
  en: ['Section', 'ISARP', 'Date of Last Audit', 'Name of Last Auditor', 'Documentation References', 'Assessment/Status of Conformity', 'Description of Nonconformity or description of Reason for N/A', 'Database Reference'],
  zh: ['专业（Section）', '条款（ISARP）', '最近审计日期', '审计员', '参考文件', '符合性状态', '不符合描述或不适用原因', '数据库引用'],
} as const

/** 条款编号拆两段：样例 Section 与 ISARP（IOSA 标准与建议措施）分列（如「ORG 1.1.1」→「ORG」＋「1.1.1」；无空格整段入 ISARP 列） */
function splitItemCode(entryKey: string): [string, string] {
  const sp = entryKey.indexOf(' ')
  return sp > 0 ? [entryKey.slice(0, sp), entryKey.slice(sp + 1)] : ['', entryKey]
}

/** 不符合描述或不适用原因列：不适用→理由；不符合→评估说明；空落「—」；补充说明另起一行缀在后 */
function isarpDescription(entry: CrPreview['assessments'][number]): string {
  const parts: string[] = []
  if (entry.conclusionLabel === null) parts.push('（缺口——尚无有效评估）')
  else if (entry.notApplicableReason) parts.push(entry.notApplicableReason)
  else if (entry.comment) parts.push(entry.comment)
  else parts.push('—')
  if (entry.supplementalNote) parts.push(`补充说明：${entry.supplementalNote}`)
  return parts.join('\n')
}

/** 公司资料快照的显示行（键值逐行；未知键照实显示键名——不预置键，注册期公司信息自由形状） */
function companyLines(company: Record<string, unknown>, language: 'zh' | 'en'): string[] {
  const keys = Object.keys(company)
  if (!keys.length) return ['（公司资料快照为空）']
  const labels: Record<string, string> = {
    nameZh: language === 'zh' ? '公司名称（中文）' : 'Company Name (Chinese)',
    nameEn: language === 'zh' ? '公司名称（英文）' : 'Company Name (English)',
    shortName: language === 'zh' ? '简称' : 'Short Name',
    address: language === 'zh' ? '地址' : 'Address',
    contact: language === 'zh' ? '联系方式' : 'Contact',
  }
  return keys.map((key) => `${labels[key] ?? key}：${String(company[key])}`)
}

/** 覆盖计数的显示行（整体一行＋按专业分组行——口径与引擎聚合同源） */
function coverageRows(coverage: CrPreview['coverage']): { overall: string[]; groups: string[][] } {
  const overallRecord = (coverage?.overall ?? {}) as Record<string, unknown>
  const num = (key: string) => String(overallRecord[key] ?? '—')
  const overall = [
    `条款总数 ${num('totalTargets')}、适用 ${num('applicable')}、已审适用 ${num('auditedApplicable')}、有效不适用 ${num('validNotApplicable')}（分子分母双排除）、未覆盖 ${num('uncovered')}、不符合 ${num('nonconforming')}、覆盖率 ${num('coverageLabel')}`,
  ]
  const groups = ((coverage?.groups ?? []) as Array<Record<string, unknown>>).map((g) => [
    String(g.disciplineCode ?? ''), String(g.disciplineName ?? ''),
    String(g.totalTargets ?? '—'), String(g.applicable ?? '—'), String(g.auditedApplicable ?? '—'),
    String(g.validNotApplicable ?? '—'), String(g.uncovered ?? '—'), String(g.nonconforming ?? '—'), String(g.coverageLabel ?? '—'),
  ])
  return { overall, groups }
}

/** CR（符合性报告）Word（微软文字处理格式）文档构造（数据来自 getCrPreview——章节顺序与显隐照模板快照；不另写第二套装配） */
export function buildCrWordDocument(preview: CrPreview, output: ReportOutputValue, generatedOn: string): Document {
  const language = preview.cover.language
  const en = language === 'en'
  // 页眉状态词按预览状态标签还原三态（草稿／正式／历史）——预览标签已含「已废弃草稿」等派生细分，导出只按状态三态
  const statusWord = preview.cover.statusLabel.includes('草稿') ? '草稿' : preview.cover.statusLabel.includes('历史') ? `历史修订 R${preview.cover.revisionNo}（第 ${preview.cover.revisionNo} 修订）` : '正式'
  const fontName = output.fonts[0]?.family ?? 'Noto Sans SC（思源黑体）'
  const page = output.page

  const children: Paragraph[] = []
  const blocks: Array<Paragraph | Table> = children
  const sections = [...preview.sections].filter((s) => s.visible).sort((a, z) => a.sortOrder - z.sortOrder)
  for (const section of sections) {
    if (section.key === 'cover') {
      // 封面页（对拍样例第 1 页：居中大标题＋版本行＋公司行＋日期行＋自动生成说明）
      children.push(
        new Paragraph({ spacing: { before: 2400 } }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: preview.cover.reportName, bold: true, size: 52, color: POSTAL_BLUE, font: fontName })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200 }, children: [new TextRun({ text: en ? `Version R${preview.cover.revisionNo} (Refer to ${preview.cover.standardVersionCode})` : `修订 R${preview.cover.revisionNo}（目标标准版本 ${preview.cover.standardVersionCode}）`, size: 24 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: String((preview.cover.company as Record<string, unknown>).nameZh ?? (preview.cover.company as Record<string, unknown>).nameEn ?? (preview.cover.company as Record<string, unknown>).companyName ?? ''), bold: true, size: 32 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${preview.cover.periodCode}（${preview.cover.periodName}）${en ? ` ${preview.cover.startsOn} to ${preview.cover.endsOn}` : ` ${preview.cover.startsOn} 至 ${preview.cover.endsOn}`}`, size: 22 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 160 }, children: [new TextRun({ text: generatedOn, size: 22 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 400 }, children: [new TextRun({ text: statusWord, bold: true, size: 28, color: POSTAL_BLUE })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1200 }, children: [new TextRun({ text: en ? 'This is an automatically generated report based on assessments in the audit system.' : '本报告由邮航质量审计系统按注册期内有效评估自动生成（源数据以取数轨迹为准）。', size: 18, color: '606266' })] }),
        new Paragraph({ pageBreakBefore: true }),
      )
      continue
    }
    if (section.key === 'declaration') {
      blocks.push(docxHeading(en ? 'Declaration of Internal Assessment Completion' : '内部评估完成声明'))
      blocks.push(...docxParagraphs(preview.declaration.text))
      blocks.push(new Paragraph({ spacing: { before: 120 }, children: [new TextRun({ text: en ? 'Note: declaration images and scanned copies are separate attachments (not merged into the body).' : `说明：${preview.declaration.note}`, size: 18, color: '909399' })] }))
      continue
    }
    if (section.key === 'roster') {
      blocks.push(docxHeading(en ? 'Record of Internal Auditors' : '审计员名册'))
      const headers = en
        ? [cell('Name', { header: true, widthPct: 18 }), cell('Title', { header: true, widthPct: 16 }), cell('Organization', { header: true, widthPct: 20 }), cell('Authorizations (Discipline · Valid)', { header: true, widthPct: 46 })]
        : [cell('姓名', { header: true, widthPct: 18 }), cell('职务', { header: true, widthPct: 16 }), cell('所属单位', { header: true, widthPct: 20 }), cell('授权（专业 · 有效期）', { header: true, widthPct: 46 })]
      const rows = preview.roster.map((r) => [
        cell(r.displayName, { widthPct: 18 }),
        cell(r.jobTitle ?? '—', { widthPct: 16 }),
        cell(r.organizationName ?? '—', { widthPct: 20 }),
        cell(r.authorizations.map((a) => `${a.disciplineName}（${a.validFrom} 至 ${a.validUntil}）`).join('\n') || '—', { widthPct: 46 }),
      ])
      blocks.push(docxTable(headers, rows))
      continue
    }
    if (section.key === 'overview') {
      blocks.push(docxHeading(en ? 'Operational Profile' : '运行概况与机队'))
      blocks.push(...companyLines(preview.overview.companySnapshot, language).map((line) => new Paragraph({ children: [new TextRun({ text: line, size: 21 })] })))
      blocks.push(...docxParagraphs(preview.overview.overviewText))
      blocks.push(docxHeading(en ? 'Fleet' : '机队', HeadingLevel.HEADING_2))
      if (!preview.overview.fleet.length) blocks.push(new Paragraph({ children: [new TextRun({ text: '（未登记机队）', color: '909399', size: 21 })] }))
      else blocks.push(...preview.overview.fleet.map((f) => new Paragraph({ children: [new TextRun({ text: `• ${f}`, size: 21 })] })))
      continue
    }
    if (section.key === 'references') {
      blocks.push(docxHeading(en ? 'List of Document References' : '参考文件清单'))
      if (!preview.references.length) blocks.push(new Paragraph({ children: [new TextRun({ text: '（无参考文件）', color: '909399', size: 21 })] }))
      else blocks.push(...preview.references.map((r, i) => new Paragraph({ children: [new TextRun({ text: `${i + 1}. ${r}`, size: 21 })] })))
      continue
    }
    if (section.key === 'assessments') {
      blocks.push(docxHeading(en ? 'Assessment of Conformity to IOSA Standards (Table 1.2)' : '逐条符合性评估表（Table 1.2）'))
      const headers = ISARP_TABLE_HEADERS[en ? 'en' : 'zh'].map((h, i) => cell(h, { header: true, widthPct: [7, 8, 11, 10, 20, 13, 23, 8][i] }))
      const rows = preview.assessments.map((entry) => {
        const [sectionCode, isarp] = splitItemCode(entry.entryKey)
        return [
          cell(sectionCode, { widthPct: 7 }),
          cell(isarp, { widthPct: 8 }),
          cell(entry.assessedOn ?? '—', { widthPct: 11 }),
          cell(entry.assigneeName ?? '—', { widthPct: 10 }),
          cell(entry.referenceDocuments.join('；') || '—', { widthPct: 20 }),
          cell(entry.conclusionLabel ?? '（缺口）', { widthPct: 13 }),
          cell(isarpDescription(entry), { widthPct: 23 }),
          cell(entry.dbReference ?? '—', { widthPct: 8 }),
        ]
      })
      blocks.push(docxTable(headers, rows))
      continue
    }
    if (section.key === 'issues') {
      blocks.push(docxHeading(en ? 'Findings and Rectification Status' : '问题与整改状态'))
      const headers = en
        ? [cell('Finding', { header: true, widthPct: 16 }), cell('Category', { header: true, widthPct: 12 }), cell('Discovered On', { header: true, widthPct: 12 }), cell('Due On', { header: true, widthPct: 12 }), cell('Status', { header: true, widthPct: 14 }), cell('Risk', { header: true, widthPct: 10 }), cell('Related Provisions', { header: true, widthPct: 24 })]
        : [cell('问题编号', { header: true, widthPct: 16 }), cell('类别', { header: true, widthPct: 12 }), cell('发现日期', { header: true, widthPct: 12 }), cell('完成期限', { header: true, widthPct: 12 }), cell('办理状态', { header: true, widthPct: 14 }), cell('风险', { header: true, widthPct: 10 }), cell('涉及条款', { header: true, widthPct: 24 })]
      const rows = preview.issues.map((i) => [
        cell(i.number, { widthPct: 16 }), cell(i.category ?? '—', { widthPct: 12 }), cell(i.discoveredOn, { widthPct: 12 }),
        cell(i.dueOn ?? '—', { widthPct: 12 }), cell(i.status, { widthPct: 14 }), cell(i.adjustedRiskLevel === null ? '—' : String(i.adjustedRiskLevel), { widthPct: 10 }),
        cell(i.targetCodes.join('、') || '—', { widthPct: 24 }),
      ])
      blocks.push(docxTable(headers, rows))
      continue
    }
    if (section.key === 'coverage') {
      blocks.push(docxHeading(en ? 'Coverage Validation' : '覆盖校验'))
      const { overall, groups } = coverageRows(preview.coverage)
      blocks.push(...overall.map((line) => new Paragraph({ children: [new TextRun({ text: line, size: 21 })] })))
      if (groups.length) {
        const headers = en
          ? ['Code', 'Discipline', 'Total', 'Applicable', 'Audited', 'N/A (excluded)', 'Uncovered', 'Nonconforming', 'Coverage'].map((h, i) => cell(h, { header: true, widthPct: [8, 20, 9, 10, 9, 12, 10, 12, 10][i] }))
          : ['专业码', '专业', '总数', '适用', '已审', '有效不适用（双排除）', '未覆盖', '不符合', '覆盖率'].map((h, i) => cell(h, { header: true, widthPct: [8, 20, 9, 10, 9, 12, 10, 12, 10][i] }))
        blocks.push(docxTable(headers, groups.map((g) => g.map((v, i) => cell(v, { widthPct: [8, 20, 9, 10, 9, 12, 10, 12, 10][i] })))))
      }
      continue
    }
  }

  return new Document({
    styles: { default: { document: { run: { font: fontName, size: 21, color: '303133' } } } },
    sections: [{
      properties: {
        page: {
          size: { orientation: page.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
          margin: {
            top: convertMillimetersToTwip(page.marginMm.top),
            right: convertMillimetersToTwip(page.marginMm.right),
            bottom: convertMillimetersToTwip(page.marginMm.bottom),
            left: convertMillimetersToTwip(page.marginMm.left),
          },
        },
      },
      headers: {
        default: new Header({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [new TextRun({ text: `${preview.cover.reportName}｜${statusWord}`, size: 16, color: '909399' })],
          })],
        }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: page.pageNumber === 'bottom-right' ? AlignmentType.RIGHT : AlignmentType.CENTER,
            children: page.pageNumber === 'none'
              ? []
              : [
                  new TextRun({ text: en ? 'Page ' : '第 ', size: 16, color: '909399' }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '909399' }),
                  new TextRun({ text: en ? ' of ' : ' 页，共 ', size: 16, color: '909399' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '909399' }),
                  ...(en ? [] : [new TextRun({ text: ' 页', size: 16, color: '909399' })]),
                ],
          })],
        }),
      },
      children: blocks,
    }],
  })
}

// ---------- AR（审计报告）Word（微软文字处理格式）版（docx）：四章正文＋实施统计表＋关联问题清单＋未实施范围区块 ----------

/** AR（审计报告）Word（微软文字处理格式）文档构造（数据来自 getArReportDetail——预填、四章正文与采用行照详情装配） */
export function buildArWordDocument(detail: ArReportDetail, output: ReportOutputValue, generatedOn: string): Document {
  const statusWord = exportStatusLabel(detail.report.status, detail.report.revisionNo, true)
  const fontName = output.fonts[0]?.family ?? 'Noto Sans SC（思源黑体）'
  const page = output.page
  const blocks: Array<Paragraph | Table> = []
  // 封面区块（任务报告样式的题头页：编号＋任务＋状态）
  blocks.push(
    new Paragraph({ spacing: { before: 2000 } }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: '任务审计报告', bold: true, size: 52, color: POSTAL_BLUE, font: fontName })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200 }, children: [new TextRun({ text: detail.report.number, bold: true, size: 32 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${detail.report.taskCode}（${detail.prefill.task.taskName}）`, size: 24 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `被审计单位：${detail.prefill.entry.unitName}（${detail.prefill.entry.unitCode}）｜专业范围：${detail.prefill.entry.disciplineNames.join('、') || '—'}`, size: 22 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 160 }, children: [new TextRun({ text: `${generatedOn}｜第 ${detail.report.revisionNo} 修订`, size: 22 })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 400 }, children: [new TextRun({ text: statusWord, bold: true, size: 28, color: POSTAL_BLUE })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1200 }, children: [new TextRun({ text: detail.report.finalizedAt ? `办结：${detail.report.finalizedByName ?? '—'}` : '（未办结——草稿状态导出）', size: 18, color: '606266' })] }),
    new Paragraph({ pageBreakBefore: true }),
  )

  // 一、审计概况：任务与条目信息＋已实施范围＋实施统计＋未实施范围（AR-02 单独列示，不并入已完成）
  blocks.push(docxHeading('一、审计概况'))
  blocks.push(...docxParagraphs(detail.body.overviewText))
  blocks.push(docxHeading('任务与条目信息', HeadingLevel.HEADING_2))
  const entryInfo: [string, string][] = [
    ['任务', `${detail.report.taskCode}（${detail.prefill.task.taskName}，${detail.prefill.task.statusLabel}）`],
    ['组长', detail.prefill.task.leaderName ?? '—'],
    ['计划条目', `${detail.prefill.entry.entryCode}（${detail.prefill.entry.entryName}）`],
    ['审计类型', detail.prefill.entry.auditType],
    ['被审计单位', `${detail.prefill.entry.unitName}（${detail.prefill.entry.unitCode}）`],
    ['专业范围', detail.prefill.entry.disciplineNames.join('、') || '—'],
    ['计划背景', detail.prefill.entry.background ?? '（条目未填计划背景）'],
  ]
  blocks.push(docxTable(
    [cell('项目', { header: true, widthPct: 20 }), cell('内容', { header: true, widthPct: 80 })],
    entryInfo.map(([k, v]) => [cell(k, { widthPct: 20 }), cell(v, { widthPct: 80 })]),
  ))
  blocks.push(docxHeading('已实施范围（各实例与状态）', HeadingLevel.HEADING_2))
  blocks.push(docxTable(
    ['实例', '检查单', '负责人', '状态', '计划日期', '首次提交'].map((h, i) => cell(h, { header: true, widthPct: [10, 30, 14, 16, 15, 15][i] })),
    detail.prefill.executions.map((e) => [
      cell(String(e.executionId), { widthPct: 10 }),
      cell(`${e.checklistCode} ${e.checklistName}`, { widthPct: 30 }),
      cell(e.ownerName ?? '—', { widthPct: 14 }),
      cell(e.statusLabel, { widthPct: 16 }),
      cell(e.scheduledDate ?? '—', { widthPct: 15 }),
      cell(e.firstSubmittedAt ? e.firstSubmittedAt.slice(0, 10) : '—', { widthPct: 15 }),
    ]),
  ))
  blocks.push(docxHeading('实施统计（完成率——M2（里程碑 2，计划与执行）同源口径）', HeadingLevel.HEADING_2))
  blocks.push(new Paragraph({ children: [new TextRun({ text: `已完成 ${detail.prefill.stats.numerator} / 计划 ${detail.prefill.stats.denominator}（完成率 ${detail.prefill.stats.rateLabel}）`, size: 22 })] }))
  blocks.push(docxHeading('未实施范围（单独列示——不并入已完成统计）', HeadingLevel.HEADING_2))
  if (!detail.prefill.unimplemented.length) {
    blocks.push(new Paragraph({ children: [new TextRun({ text: '（无未实施范围——计划内检查单全部首次提交过）', color: '909399', size: 21 })] }))
  } else {
    blocks.push(docxTable(
      ['计划行', '检查单', '实例状态'].map((h, i) => cell(h, { header: true, widthPct: [16, 50, 34][i] })),
      detail.prefill.unimplemented.map((u) => [
        cell(String(u.planChecklistId), { widthPct: 16 }),
        cell(`${u.checklistCode ?? ''} ${u.checklistName ?? ''}`.trim() || '—', { widthPct: 50 }),
        cell(u.executionStatusLabel ?? '（尚未下发实例）', { widthPct: 34 }),
      ]),
    ))
  }

  // 二、质量评价
  blocks.push(docxHeading('二、质量评价'))
  blocks.push(...docxParagraphs(detail.body.qualityText))

  // 三、执行情况：逐条评估摘要＋关联问题清单
  blocks.push(docxHeading('三、执行情况'))
  blocks.push(...docxParagraphs(detail.body.executionText))
  blocks.push(docxHeading('逐条评估摘要（各执行位置——不按条款去重）', HeadingLevel.HEADING_2))
  blocks.push(docxTable(
    ['条目', '结论', '审计日期', '审计员', '说明'].map((h, i) => cell(h, { header: true, widthPct: [22, 14, 14, 14, 36][i] })),
    detail.entries.map((e) => [
      cell(e.source.displayNo || e.entryKey, { widthPct: 22 }),
      cell(e.source.conclusionLabel ?? '—', { widthPct: 14 }),
      cell(e.source.assessedOn ?? '—', { widthPct: 14 }),
      cell(e.source.assigneeName ?? '—', { widthPct: 14 }),
      cell(e.source.comment ?? e.source.notApplicableReason ?? '—', { widthPct: 36 }),
    ]),
  ))
  blocks.push(docxHeading('关联问题清单（已入账问题——按当前状态快照）', HeadingLevel.HEADING_2))
  if (!detail.prefill.issues.length) {
    blocks.push(new Paragraph({ children: [new TextRun({ text: '（无关联问题）', color: '909399', size: 21 })] }))
  } else {
    blocks.push(docxTable(
      ['问题编号', '条款', '类别', '风险', '办理状态', '发现日期', '完成期限'].map((h, i) => cell(h, { header: true, widthPct: [16, 20, 12, 8, 14, 15, 15][i] })),
      detail.prefill.issues.map((i) => [
        cell(i.number, { widthPct: 16 }), cell(i.displayNo ?? i.itemKey, { widthPct: 20 }), cell(i.categoryLabel ?? '—', { widthPct: 12 }),
        cell(i.riskLevel === null ? '—' : String(i.riskLevel), { widthPct: 8 }), cell(i.statusLabel, { widthPct: 14 }),
        cell(i.discoveredOn, { widthPct: 15 }), cell(i.dueOn ?? '—', { widthPct: 15 }),
      ]),
    ))
  }

  // 四、后续关注事项
  blocks.push(docxHeading('四、后续关注事项'))
  blocks.push(...docxParagraphs(detail.body.followUpText))

  return new Document({
    styles: { default: { document: { run: { font: fontName, size: 21, color: '303133' } } } },
    sections: [{
      properties: {
        page: {
          size: { orientation: page.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
          margin: {
            top: convertMillimetersToTwip(page.marginMm.top),
            right: convertMillimetersToTwip(page.marginMm.right),
            bottom: convertMillimetersToTwip(page.marginMm.bottom),
            left: convertMillimetersToTwip(page.marginMm.left),
          },
        },
      },
      headers: {
        default: new Header({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            children: [new TextRun({ text: `${detail.report.number}｜${statusWord}`, size: 16, color: '909399' })],
          })],
        }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: page.pageNumber === 'bottom-right' ? AlignmentType.RIGHT : AlignmentType.CENTER,
            children: page.pageNumber === 'none'
              ? []
              : [
                  new TextRun({ text: '第 ', size: 16, color: '909399' }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '909399' }),
                  new TextRun({ text: ' 页，共 ', size: 16, color: '909399' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '909399' }),
                  new TextRun({ text: ' 页', size: 16, color: '909399' }),
                ],
          })],
        }),
      },
      children: blocks,
    }],
  })
}

// ---------- PDF（便携文档格式）版（pdfmake 排版＋pdf-lib 水印后处理） ----------

/** 毫米→磅（pdfmake 的页面与边距单位是磅；1 毫米≈2.8346 磅） */
const mmToPt = (mm: number) => mm * 2.834645669

/** pdfmake 表格单元（表头浅蓝底＋邮航蓝粗体；数据行常规） */
function pdfCell(text: string, header = false): { text: string, bold?: boolean, fillColor?: string, color?: string, fontSize?: number } {
  return header
    ? { text, bold: true, fillColor: HEADER_FILL, color: POSTAL_BLUE, fontSize: 8 }
    : { text, fontSize: 8 }
}

/** pdfmake 表格线（浅灰蓝细线——与 Word（微软文字处理格式）版同色） */
const PDF_TABLE_LAYOUT = {
  hLineWidth: () => 0.5,
  vLineWidth: () => 0.5,
  hLineColor: () => `#${TABLE_LINE}`,
  vLineColor: () => `#${TABLE_LINE}`,
  paddingLeft: () => 3,
  paddingRight: () => 3,
  paddingTop: () => 2.5,
  paddingBottom: () => 2.5,
} as const

/** CR（符合性报告）的 PDF（便携文档格式）内容（与 Word（微软文字处理格式）版同一份预览装配；跨页表头 headerRows＝1——PDF-01） */
function crPdfContent(preview: CrPreview, generatedOn: string): unknown[] {
  const en = preview.cover.language === 'en'
  const statusWord = preview.cover.statusLabel.includes('草稿') ? '草稿' : preview.cover.statusLabel.includes('历史') ? `历史修订 R${preview.cover.revisionNo}（第 ${preview.cover.revisionNo} 修订）` : '正式'
  const content: unknown[] = [
    { text: preview.cover.reportName, bold: true, fontSize: 26, color: `#${POSTAL_BLUE}`, alignment: 'center', margin: [0, 120, 0, 12] },
    { text: en ? `Version R${preview.cover.revisionNo} (Refer to ${preview.cover.standardVersionCode})` : `修订 R${preview.cover.revisionNo}（目标标准版本 ${preview.cover.standardVersionCode}）`, alignment: 'center', fontSize: 11, margin: [0, 0, 0, 16] },
    { text: String((preview.cover.company as Record<string, unknown>).nameZh ?? (preview.cover.company as Record<string, unknown>).nameEn ?? ''), bold: true, fontSize: 16, alignment: 'center', margin: [0, 0, 0, 6] },
    { text: `${preview.cover.periodCode}（${preview.cover.periodName}）${preview.cover.startsOn} 至 ${preview.cover.endsOn}`, alignment: 'center', fontSize: 10, margin: [0, 0, 0, 4] },
    { text: generatedOn, alignment: 'center', fontSize: 10, margin: [0, 0, 0, 10] },
    { text: statusWord, bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, alignment: 'center', margin: [0, 0, 0, 24] },
    { text: en ? 'This is an automatically generated report based on assessments in the audit system.' : '本报告由邮航质量审计系统按注册期内有效评估自动生成（源数据以取数轨迹为准）。', fontSize: 8.5, color: '#606266', alignment: 'center' },
    { text: en ? 'Declaration of Internal Assessment Completion' : '内部评估完成声明', bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 24, 0, 8], pageBreak: true },
    ...(preview.declaration.text ?? '（声明正文未填写）').split('\n').map((line) => ({ text: line, fontSize: 10, margin: [0, 0, 0, 6] })),
    { text: en ? 'Record of Internal Auditors' : '审计员名册', bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 20, 0, 8], pageBreak: true },
    {
      table: {
        headerRows: 1,
        widths: ['18%', '16%', '20%', '46%'],
        body: [
          (en ? ['Name', 'Title', 'Organization', 'Authorizations (Discipline · Valid)'] : ['姓名', '职务', '所属单位', '授权（专业 · 有效期）']).map((h) => pdfCell(h, true)),
          ...preview.roster.map((r) => [
            pdfCell(r.displayName), pdfCell(r.jobTitle ?? '—'), pdfCell(r.organizationName ?? '—'),
            pdfCell(r.authorizations.map((a) => `${a.disciplineName}（${a.validFrom} 至 ${a.validUntil}）`).join('；') || '—'),
          ]),
        ],
      },
      layout: PDF_TABLE_LAYOUT,
    },
    { text: en ? 'Assessment of Conformity to IOSA Standards (Table 1.2)' : '逐条符合性评估表（Table 1.2）', bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 20, 0, 8], pageBreak: true },
    {
      table: {
        headerRows: 1,
        widths: ['7%', '8%', '11%', '10%', '20%', '13%', '23%', '8%'],
        body: [
          ISARP_TABLE_HEADERS[en ? 'en' : 'zh'].map((h) => pdfCell(h, true)),
          ...preview.assessments.map((entry) => {
            const [sectionCode, isarp] = splitItemCode(entry.entryKey)
            return [
              pdfCell(sectionCode), pdfCell(isarp), pdfCell(entry.assessedOn ?? '—'), pdfCell(entry.assigneeName ?? '—'),
              pdfCell(entry.referenceDocuments.join('；') || '—'), pdfCell(entry.conclusionLabel ?? '（缺口）'),
              pdfCell(isarpDescription(entry)), pdfCell(entry.dbReference ?? '—'),
            ]
          }),
        ],
      },
      layout: PDF_TABLE_LAYOUT,
    },
    { text: en ? 'Findings and Rectification Status' : '问题与整改状态', bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 20, 0, 8], pageBreak: true },
    {
      table: {
        headerRows: 1,
        widths: ['16%', '12%', '12%', '12%', '14%', '10%', '24%'],
        body: [
          (en ? ['Finding', 'Category', 'Discovered On', 'Due On', 'Status', 'Risk', 'Related Provisions'] : ['问题编号', '类别', '发现日期', '完成期限', '办理状态', '风险', '涉及条款']).map((h) => pdfCell(h, true)),
          ...preview.issues.map((i) => [
            pdfCell(i.number), pdfCell(i.category ?? '—'), pdfCell(i.discoveredOn), pdfCell(i.dueOn ?? '—'),
            pdfCell(i.status), pdfCell(i.adjustedRiskLevel === null ? '—' : String(i.adjustedRiskLevel)), pdfCell(i.targetCodes.join('、') || '—'),
          ]),
        ],
      },
      layout: PDF_TABLE_LAYOUT,
    },
    { text: en ? 'Coverage Validation' : '覆盖校验', bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 20, 0, 8], pageBreak: true },
    ...coverageRows(preview.coverage).overall.map((line) => ({ text: line, fontSize: 10, margin: [0, 0, 0, 6] })),
  ]
  return content
}

/** AR（审计报告）的 PDF（便携文档格式）内容（四章正文＋实施统计＋关联问题清单＋未实施范围区块） */
function arPdfContent(detail: ArReportDetail, generatedOn: string): unknown[] {
  const statusWord = exportStatusLabel(detail.report.status, detail.report.revisionNo, true)
  const content: unknown[] = [
    { text: '任务审计报告', bold: true, fontSize: 26, color: `#${POSTAL_BLUE}`, alignment: 'center', margin: [0, 120, 0, 12] },
    { text: detail.report.number, bold: true, fontSize: 16, alignment: 'center', margin: [0, 0, 0, 8] },
    { text: `${detail.report.taskCode}（${detail.prefill.task.taskName}）`, alignment: 'center', fontSize: 11, margin: [0, 0, 0, 4] },
    { text: `被审计单位：${detail.prefill.entry.unitName}（${detail.prefill.entry.unitCode}）｜专业范围：${detail.prefill.entry.disciplineNames.join('、') || '—'}`, alignment: 'center', fontSize: 10, margin: [0, 0, 0, 4] },
    { text: `${generatedOn}｜第 ${detail.report.revisionNo} 修订`, alignment: 'center', fontSize: 10, margin: [0, 0, 0, 10] },
    { text: statusWord, bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, alignment: 'center', margin: [0, 0, 0, 24] },
    { text: `一、审计概况`, bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 16, 0, 8], pageBreak: true },
    ...(detail.body.overviewText ?? '（未填写）').split('\n').map((line) => ({ text: line, fontSize: 10, margin: [0, 0, 0, 6] })),
    { text: `实施统计：已完成 ${detail.prefill.stats.numerator} / 计划 ${detail.prefill.stats.denominator}（完成率 ${detail.prefill.stats.rateLabel}）`, fontSize: 10, margin: [0, 8, 0, 6] },
    { text: '未实施范围（单独列示——不并入已完成统计）', bold: true, fontSize: 11, color: `#${POSTAL_BLUE}`, margin: [0, 10, 0, 6] },
    ...(detail.prefill.unimplemented.length
      ? [{
          table: {
            headerRows: 1,
            widths: ['16%', '50%', '34%'],
            body: [
              ['计划行', '检查单', '实例状态'].map((h) => pdfCell(h, true)),
              ...detail.prefill.unimplemented.map((u) => [
                pdfCell(String(u.planChecklistId)), pdfCell(`${u.checklistCode ?? ''} ${u.checklistName ?? ''}`.trim() || '—'), pdfCell(u.executionStatusLabel ?? '（尚未下发实例）'),
              ]),
            ],
          },
          layout: PDF_TABLE_LAYOUT,
        }]
      : [{ text: '（无未实施范围——计划内检查单全部首次提交过）', fontSize: 9, color: '#909399', margin: [0, 0, 0, 8] }]),
    { text: '二、质量评价', bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 16, 0, 8], pageBreak: true },
    ...(detail.body.qualityText ?? '（未填写）').split('\n').map((line) => ({ text: line, fontSize: 10, margin: [0, 0, 0, 6] })),
    { text: '三、执行情况', bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 16, 0, 8], pageBreak: true },
    ...(detail.body.executionText ?? '（未填写）').split('\n').map((line) => ({ text: line, fontSize: 10, margin: [0, 0, 0, 6] })),
    {
      table: {
        headerRows: 1,
        widths: ['22%', '14%', '14%', '14%', '36%'],
        body: [
          ['条目', '结论', '审计日期', '审计员', '说明'].map((h) => pdfCell(h, true)),
          ...detail.entries.map((e) => [
            pdfCell(e.source.displayNo || e.entryKey), pdfCell(e.source.conclusionLabel ?? '—'), pdfCell(e.source.assessedOn ?? '—'),
            pdfCell(e.source.assigneeName ?? '—'), pdfCell(e.source.comment ?? e.source.notApplicableReason ?? '—'),
          ]),
        ],
      },
      layout: PDF_TABLE_LAYOUT,
    },
    { text: '关联问题清单（已入账问题——按当前状态快照）', bold: true, fontSize: 11, color: `#${POSTAL_BLUE}`, margin: [0, 10, 0, 6] },
    ...(detail.prefill.issues.length
      ? [{
          table: {
            headerRows: 1,
            widths: ['16%', '20%', '12%', '8%', '14%', '15%', '15%'],
            body: [
              ['问题编号', '条款', '类别', '风险', '办理状态', '发现日期', '完成期限'].map((h) => pdfCell(h, true)),
              ...detail.prefill.issues.map((i) => [
                pdfCell(i.number), pdfCell(i.displayNo ?? i.itemKey), pdfCell(i.categoryLabel ?? '—'),
                pdfCell(i.riskLevel === null ? '—' : String(i.riskLevel)), pdfCell(i.statusLabel),
                pdfCell(i.discoveredOn), pdfCell(i.dueOn ?? '—'),
              ]),
            ],
          },
          layout: PDF_TABLE_LAYOUT,
        }]
      : [{ text: '（无关联问题）', fontSize: 9, color: '#909399' }]),
    { text: '四、后续关注事项', bold: true, fontSize: 14, color: `#${POSTAL_BLUE}`, margin: [0, 16, 0, 8], pageBreak: true },
    ...(detail.body.followUpText ?? '（未填写）').split('\n').map((line) => ({ text: line, fontSize: 10, margin: [0, 0, 0, 6] })),
  ]
  return content
}

/** 生成 PDF（便携文档格式）字节（pdfmake 排版：A4〔纸张尺寸〕、方向、边距、页眉状态标识与页码——PDF-01/07；
 *  装配内容与 Word（微软文字处理格式）版同一份预览/详情——不另写第二套装配） */
async function buildReportPdfBytes(db: Dbx, row: typeof auditReport.$inferSelect, output: ReportOutputValue, generatedOn: string): Promise<Buffer> {
  ensurePdfmakeFonts()
  const content = row.reportType === 'conformance'
    ? crPdfContent(getCrPreview(db, row.id), generatedOn)
    : arPdfContent(getArReportDetail(db, row.id), generatedOn)
  const statusWord = exportStatusLabel(row.status, row.revisionNo, true)
  const headerTitle = row.name
  const doc = await pdfmake.createPdf({
    pageSize: 'A4',
    pageOrientation: output.page.orientation === 'landscape' ? 'landscape' : 'portrait',
    pageMargins: [mmToPt(output.page.marginMm.left), mmToPt(output.page.marginMm.top) + 18, mmToPt(output.page.marginMm.right), mmToPt(output.page.marginMm.bottom) + 6],
    defaultStyle: { font: PDF_FONT_FAMILY, fontSize: 9 },
    header: (currentPage: number) => currentPage === 1
      ? { columns: [], margin: [mmToPt(output.page.marginMm.left), 10, mmToPt(output.page.marginMm.right), 0] }
      : {
          columns: [
            { text: headerTitle, fontSize: 8, color: '#909399', width: '70%' },
            { text: statusWord, fontSize: 8, color: '#909399', alignment: 'right', width: '30%' },
          ],
          margin: [mmToPt(output.page.marginMm.left), 10, mmToPt(output.page.marginMm.right), 0],
        },
    footer: (currentPage: number, pageCount: number) => output.page.pageNumber === 'none'
      ? { text: '' }
      : {
          text: `第 ${currentPage} 页，共 ${pageCount} 页`,
          alignment: output.page.pageNumber === 'bottom-right' ? 'right' : 'center',
          fontSize: 8,
          color: '#909399',
          margin: [mmToPt(output.page.marginMm.left), 0, mmToPt(output.page.marginMm.right), mmToPt(output.page.marginMm.bottom) - 12],
        },
    content,
  })
  const bytes = await doc.getBuffer()
  return stampWatermark(bytes, output.watermark)
}

/**
 * 水印叠加（PDF-02，pdf-lib 后处理）：内容、透明度（0—1）、位置（center 居中单排／tile 平铺）、角度（0—360 度）。
 * 中文水印文本嵌入思源黑体。字体注册取舍（记工单 Comments）：pdf-lib 嵌自定义字体须注册 fontkit——
 * 其官方配套 @pdf-lib/fontkit 不在 ADR-0002（架构决策记录第 2 号）批准的依赖清单内（不新增第五件包），
 * 这里用 fontkit v3（pdfmake→pdfkit 既有传递依赖，零新增）；v3 与 pdf-lib 的子集化不兼容
 * （subset 对象缺 encodeStream），故全量嵌入——单份 PDF（便携文档格式）增大约 6MB（兆字节，流压缩后），
 * 演示口径可接受；正式版换 @pdf-lib/fontkit 后可回到子集化。
 */
async function stampWatermark(pdfBytes: Buffer, watermark: ReportOutputValue['watermark']): Promise<Buffer> {
  const doc = await PDFDocument.load(pdfBytes)
  // 类型收窄：fontkit v3 的声明只覆盖 create——pdf-lib 期望其内嵌的 Fontkit 深接口，注册处显式对齐
  doc.registerFontkit(fontkit as unknown as Parameters<typeof doc.registerFontkit>[0])
  const font = await doc.embedFont(readFileSync(fontAssetPath(FONT_FILES.regular)), { subset: false })
  const color = rgb(0.42, 0.42, 0.42)
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize()
    if (watermark.position === 'center') {
      const size = 40
      const textWidth = font.widthOfTextAtSize(watermark.content, size)
      page.drawText(watermark.content, {
        x: Math.max(8, width / 2 - textWidth / 2),
        y: height / 2,
        size, font, color, opacity: watermark.opacity, rotate: degrees(watermark.angle),
      })
    } else {
      const size = 20
      const stepX = Math.max(180, font.widthOfTextAtSize(watermark.content, size) + 120)
      const stepY = 150
      for (let y = 40; y < height; y += stepY) {
        for (let x = 20; x < width; x += stepX) {
          page.drawText(watermark.content, { x, y, size, font, color, opacity: watermark.opacity, rotate: degrees(watermark.angle) })
        }
      }
    }
  }
  return Buffer.from(await doc.save())
}

// ---------- 生成入口（装配→生成→入存档→记日志） ----------

/**
 * Word（微软文字处理格式）字节的规范化（确定性）：docx（Word（微软文字处理格式）生成库）把生成时刻写进 docProps/core.xml
 * 的 dcterms:created/modified（都柏林核心元数据时间戳）——同一份内容两次生成字节不同，同日重复导出会
 * 绕开「同内容复用」直落新行。这里重写两处时间戳为导出时刻（now）并固定 zip（压缩包）条目日期，
 * 使「内容＋导出时刻」决定字节——幂等复用成立（PDF〔便携文档格式〕侧 pdfmake 的字体子集含时变字节，
 * 不做同等规范化——重复导出落新行，如实不拦截）。
 */
async function normalizeDocxBytes(data: Buffer, now: string): Promise<Buffer> {
  const zip = await JSZip.loadAsync(data)
  const coreFile = zip.file('docProps/core.xml')
  if (coreFile) {
    const core = await coreFile.async('string')
    const fixedIso = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z')
    const fixed = core
      .replace(/(<dcterms:created[^>]*>)[^<]*(<\/dcterms:created>)/, `$1${fixedIso}$2`)
      .replace(/(<dcterms:modified[^>]*>)[^<]*(<\/dcterms:modified>)/, `$1${fixedIso}$2`)
    zip.file('docProps/core.xml', fixed, { date: new Date(now) })
  }
  zip.forEach((_path, entry) => { entry.date = new Date(now) })
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

/** 导出结果（接口响应与测试断言用） */
export interface ReportExportResult extends SavedArchiveFile {
  /** 报告标识与修订号（日志与页面提示用） */
  reportId: number
  revisionNo: number
  /** 下载文件名（含状态词与扩展名——PDF-07） */
  fileName: string
  format: 'word' | 'pdf'
}

/** Word（微软文字处理格式）的媒体类型（存档与响应头共用） */
const WORD_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
/** PDF（便携文档格式）的媒体类型 */
const PDF_MEDIA_TYPE = 'application/pdf'

/** 同报告同日同内容的幂等复用：先按「对象＋日期＋内容哈希」查既有存档行（生成文件不是上传，不走二传拒绝） */
function findExistingArchiveFile(db: Dbx, reportId: number, data: Buffer, ext: string, now: string): SavedArchiveFile | null {
  const storagePath = `reports/${reportId}/${chinaDateOf(now)}/${sha256Hex(data)}${ext ? `.${ext}` : ''}`
  const [existing] = db.select().from(storedFile).where(eq(storedFile.storagePath, storagePath)).limit(1).all()
  if (!existing) return null
  const [link] = db.select().from(fileLink).where(and(
    eq(fileLink.fileId, existing.id), eq(fileLink.objectType, 'audit_report'), eq(fileLink.usage, 'attachment'),
  )).limit(1).all()
  if (!link) return null
  return {
    fileId: existing.id, storagePath, originalName: existing.originalName, mediaType: existing.mediaType,
    byteSize: existing.byteSize, fileHash: existing.fileHash,
  }
}

/** 生成并落档（三类入口共用）：装配→生成字节→入存档（file_link 对象类型 audit_report、用途 attachment、
 *  内容版本绑修订号）→事务内记 report.export 操作日志（人、时间、对象、结果） */
async function generateAndArchive(
  db: Dbx, actor: ReportActor, reportId: number, format: 'word' | 'pdf', now: string,
): Promise<ReportExportResult> {
  assertExportPermission(db, actor, now)
  {
    const row = loadExportableReport(db, reportId)
    const output = resolveOutputParams(db, row)
    const generatedOn = todayInChina(new Date(now))
    let data: Buffer
    if (format === 'word') {
      const document = row.reportType === 'conformance'
        ? buildCrWordDocument(getCrPreview(db, row.id), output, generatedOn)
        : buildArWordDocument(getArReportDetail(db, row.id), output, generatedOn)
      data = await normalizeDocxBytes(await Packer.toBuffer(document), now)
    } else {
      data = await buildReportPdfBytes(db, row, output, generatedOn)
    }
    const ext = format === 'word' ? 'docx' : 'pdf'
    const fileName = exportFileName(row, ext)
    const mediaType = format === 'word' ? WORD_MEDIA_TYPE : PDF_MEDIA_TYPE
    const existing = findExistingArchiveFile(db, row.id, data, ext, now)
    const saved = existing ?? saveArchiveFile(db, {
      rejected: ReportOutputRejected,
      dirKind: 'reports',
      dirObjectId: row.id,
      linkObjectType: 'audit_report',
      linkObjectId: row.id,
      usage: 'attachment',
      contentRevision: row.revisionNo,
      objectNoun: '报告',
      duplicateAction: '导出',
      fileNoun: '报告文件',
      logTag: '[报告输出]',
      actorId: actor.id,
      onInserted: (d, fileId) => {
        recordOperation(d, {
          actorId: actor.id,
          actor: { account: actor.account, displayName: actor.displayName ?? undefined },
          action: 'report.export',
          objectType: 'audit_report',
          objectId: row.id,
          result: 'success',
          details: { fileId, fileName, format, byteSize: data.length, revisionNo: row.revisionNo, reused: false },
        })
      },
    }, { originalName: fileName, mediaType, data, ext }, now)
    if (existing) {
      // 幂等复用：补记本次导出日志（行已存在，如实记 reused＝true）
      recordOperation(db, {
        actorId: actor.id,
        actor: { account: actor.account, displayName: actor.displayName ?? undefined },
        action: 'report.export',
        objectType: 'audit_report',
        objectId: row.id,
        result: 'success',
        details: { fileId: saved.fileId, fileName, format, byteSize: data.length, revisionNo: row.revisionNo, reused: true },
      })
    }
    return { ...saved, reportId: row.id, revisionNo: row.revisionNo, fileName, format }
  }
}

/** 报告 Word（微软文字处理格式）版导出（docx）——排版按报告行类型分派（CR〔符合性报告〕与 AR〔审计报告〕正文不同、装档与留痕同构） */
export function generateReportWord(db: Dbx, actor: ReportActor, reportId: number, now: string): Promise<ReportExportResult> {
  return generateAndArchive(db, actor, reportId, 'word', now)
}

/** CR（符合性报告）Word（微软文字处理格式）版导出（docx）——与 AR（审计报告）版同体（分派实靠报告行类型），旧名别名 */
export const generateCrWord = generateReportWord

/** AR（审计报告）Word（微软文字处理格式）版导出（docx）——与 CR（符合性报告）版同体（分派实靠报告行类型），旧名别名 */
export const generateArWord = generateReportWord

/** 报告 PDF（便携文档格式）版导出（pdfmake 排版＋pdf-lib 水印——CR（符合性报告）与 AR（审计报告）按报告类型分派） */
export function generateReportPdf(db: Dbx, actor: ReportActor, reportId: number, now: string): Promise<ReportExportResult> {
  return generateAndArchive(db, actor, reportId, 'pdf', now)
}

/** 按格式分派的统一入口（接口层用：format＝word/pdf） */
export function generateReportFile(db: Dbx, actor: ReportActor, reportId: number, format: unknown, now: string): Promise<ReportExportResult> {
  if (format !== 'word' && format !== 'pdf')
    reject(`导出格式必须是 word（Word〔微软文字处理格式〕）或 pdf（PDF〔便携文档格式〕），收到「${String(format)}」`)
  return generateAndArchive(db, actor, reportId, format, now)
}

// ---------- 受控下载（对象归属校验——照证据附件先例） ----------

/** 受控打开的返回（接口层发送与记日志用） */
export interface OpenedReportExport {
  file: typeof storedFile.$inferSelect
  /** 存档根目录限定内的绝对路径 */
  absolutePath: string
  /** 下载文件名（originalName——含状态词） */
  fileName: string
  reportId: number
}

/**
 * 受控打开导出文件（下载入口）：只接受文件标识、不接受任何路径；服务层复核 report.export 持码（403）；
 * 按 file_link（对象类型 audit_report＋用途 attachment）定位业务关联（缺关联 404）；存档路径限定在存档根目录
 * 之内（越界与缺失 404）；关联的报告行必须存在（归属校验——报告已删的孤儿附件按 404）。
 */
export function openReportExportFile(db: Dbx, actor: ReportActor, fileId: number, now: string): OpenedReportExport {
  assertExportPermission(db, actor, now)
  const opened = openArchiveFile(db, fileId, {
    missing: ReportOutputNotFound,
    fileNoun: '报告文件',
    linkObjectType: 'audit_report',
    usage: 'attachment',
    linkMissingMessage: (id) => `文件 ${id} 不是任何报告的导出附件（file_link〔文件关联〕对象类型 audit_report、用途 attachment）`,
  })
  const [report] = db.select({ id: auditReport.id }).from(auditReport).where(eq(auditReport.id, opened.link.objectId)).limit(1).all()
  if (!report) throw new ReportOutputNotFound(`文件 ${fileId} 关联的报告 ${opened.link.objectId} 已不存在（存档归属校验未通过）`)
  return {
    file: opened.file,
    absolutePath: opened.absolutePath,
    fileName: opened.file.originalName,
    reportId: report.id,
  }
}

// ---------- 看板明细 Excel（表格软件格式）导出（exceljs——ANALYSIS-05/EXPORT-04/EXPORT-05） ----------

/** 明细导出的一列（工单 08 的数据源按此签名供列） */
export interface AnalysisExportColumn {
  /** 行对象里的取值键 */
  key: string
  /** 列头文字 */
  header: string
  /** 列宽（字符数；缺省 18） */
  width?: number
}

/** 口径说明头（EXPORT-04：统计条件、口径、截至日期、来源） */
export interface AnalysisExportCaliber {
  /** 统计条件（筛选条件的人读描述） */
  condition: string
  /** 统计口径（分子分母与排除项的口径描述） */
  method: string
  /** 截至日期（现算时间——中国时区日） */
  asOf: string
  /** 数据来源（哪张事实表/哪个页面） */
  source: string
}

/** 一次明细导出的输入（工单 08 调用的数据源签名：列＋行＋口径） */
export interface AnalysisExportSheet {
  /** 面板名（如「不符合项趋势明细」——工作表名与文件名用） */
  panelTitle: string
  caliber: AnalysisExportCaliber
  columns: AnalysisExportColumn[]
  /** 明细行（键取 columns.key；全部授权明细、不限当前分页——ANALYSIS-05） */
  rows: Record<string, unknown>[]
}

/** 单元格文本化防公式注入（EXPORT-05）：＝、+、-、@、制表、回车开头的文本加「'」前缀
 *  （照门户原型 sms-frame.js 的先例；数字与空值不经文本化，保持数值列可汇总） */
export function sanitizeCellText(value: unknown): string | number {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const text = typeof value === 'boolean' || typeof value === 'object' ? JSON.stringify(value) : String(value)
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
}

/** Excel（表格软件格式）导出的结果（接口层直接作为附件流送；本票不入存档——页面归工单 08，取舍见工单 Comments） */
export interface AnalysisExcelResult {
  fileName: string
  data: Buffer
  /** 数据行数（不含口径说明头与列头行） */
  rowCount: number
}

/**
 * 看板明细导出 Excel（表格软件格式）（exceljs）：通用明细行数组→工作簿。文件头五行口径说明（统计条件、
 * 口径、截至日期、来源——EXPORT-04），第七行列头、第八行起数据；单元格文本化防公式注入（EXPORT-05）。
 * 记 analysis.export 操作日志（对象＝看板明细导出无业务对象，详情带面板名与行数）。
 */
export async function exportAnalysisExcel(db: Dbx, actor: ReportActor, sheet: AnalysisExportSheet, now: string): Promise<AnalysisExcelResult> {
  assertExportPermission(db, actor, now)
  if (typeof sheet.panelTitle !== 'string' || !sheet.panelTitle.trim()) reject('面板名（panelTitle）必填——Excel（表格软件格式）导出的工作表名与文件名用')
  if (!Array.isArray(sheet.columns) || sheet.columns.length === 0) reject('明细列（columns）必须是非空数组')
  if (!Array.isArray(sheet.rows)) reject('明细行（rows）必须是数组')
  for (const [index, column] of sheet.columns.entries()) {
    if (!column || typeof column !== 'object' || typeof column.key !== 'string' || !column.key.trim() || typeof column.header !== 'string' || !column.header.trim())
      reject(`明细列第 ${index + 1} 项必须是 { key, header }（键与列头都是非空文本）`)
  }
  const workbook = new ExcelJS.Workbook()
  const worksheet = workbook.addWorksheet(sheet.panelTitle.slice(0, 31)) // Excel（表格软件格式）工作表名上限 31 字符
  // 口径说明头（EXPORT-04）
  worksheet.addRow([`${sheet.panelTitle}——明细导出`])
  worksheet.addRow([`统计条件：${sheet.caliber.condition}`])
  worksheet.addRow([`统计口径：${sheet.caliber.method}`])
  worksheet.addRow([`截至日期：${sheet.caliber.asOf}`])
  worksheet.addRow([`数据来源：${sheet.caliber.source}`])
  worksheet.addRow([])
  const headerRowIndex = worksheet.rowCount + 1
  worksheet.addRow(sheet.columns.map((c) => c.header))
  for (const row of sheet.rows) {
    worksheet.addRow(sheet.columns.map((c) => sanitizeCellText(row[c.key])))
  }
  // 样式：题头加粗、口径行灰字、列头浅蓝底＋邮航蓝粗体、冻结列头行
  worksheet.getCell('A1').font = { bold: true, size: 13 }
  for (let r = 2; r <= 5; r += 1) worksheet.getCell(`A${r}`).font = { color: { argb: 'FF909399' }, size: 10 }
  const headerRow = worksheet.getRow(headerRowIndex)
  headerRow.font = { bold: true, color: { argb: 'FF006DA6' }, size: 10 }
  headerRow.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F1F8' } } })
  worksheet.columns.forEach((column, index) => { column.width = sheet.columns[index]?.width ?? 18 })
  worksheet.views = [{ state: 'frozen', ySplit: headerRowIndex }]

  const data = Buffer.from(await workbook.xlsx.writeBuffer())
  const fileName = `${sheet.panelTitle}-${sheet.caliber.asOf}.xlsx`
  recordOperation(db, {
    actorId: actor.id,
    actor: { account: actor.account, displayName: actor.displayName ?? undefined },
    action: 'analysis.export',
    objectType: undefined,
    objectId: undefined,
    result: 'success',
    details: { panelTitle: sheet.panelTitle, rowCount: sheet.rows.length, fileName, byteSize: data.length },
  })
  return { fileName, data, rowCount: sheet.rows.length }
}
