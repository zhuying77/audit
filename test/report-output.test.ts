// 报告文档输出的服务层测试（M4（里程碑 4，报告）工单 06）。覆盖票面验收里服务层各条：
// - 存档与关联：Word（微软文字处理格式）/PDF（便携文档格式）生成返回存档行（stored_file〔存档文件〕）与
//   file_link（文件关联：对象类型 audit_report、用途 attachment〔材料附件〕、内容版本绑修订号）；同报告
//   同日同内容重复导出幂等返回既有行（生成文件不是上传，不走二传拒绝）；导出与下载记 report.export 日志行；
// - 内容断言：Word（微软文字处理格式）解包（docx 是 zip〔压缩包〕——jszip 解 document.xml 查章节标题、Table 1.2 八列列头与
//   页眉状态标识）；PDF（便携文档格式）用 pdfjs-dist（既有依赖）读回文本——多页跨页表头、页码、水印可见、
//   中文渲染（嵌入字体与文本双验）；
// - 草稿/正式/历史识别（PDF-07）：三种状态各导一份，文件名与页眉标注比对；AR（审计报告）审核中不可导
//   （可读拒绝）；
// - 输出参数快照（PDF-03）：改全局 report_output 后旧定稿导出水印不变（快照驱动）；草稿显式套用当前参数
//   （applyCurrentOutput）后导出随新参数；
// - Excel（表格软件格式）导出（exceljs）：口径说明头（统计条件/口径/截至日期/来源——EXPORT-04）＋行数
//   ＝明细总数＋防公式注入（=、+、-、@、制表开头加「'」前缀——EXPORT-05）＋analysis.export 日志行；
// - 长文本与特殊字符（PDF-01、EXPORT-05）：构造含长文本（换行、中英混排、括号引号连接符）的条款补充说明，
//   Word（微软文字处理格式）/PDF（便携文档格式）两形态验不截断；
// - 越权与受控下载：无 report.export 的审计员导出/下载被拒（ReportOutputDenied——接口层 403 的服务层对应）；
//   非 audit_report 附件的文件走报告下载口 404（关联缺失）；报告已删的孤儿附件 404（归属校验）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m4-output.db 与存档目录 data/test-m4-output-uploads（先清旁
// 文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），不触碰真实开发库 data/audit.db
// 一族文件与真实存档 data/uploads；结束时比对前后状态（真实数据守卫）。数据准备复用
// test/helpers/report-test-chain.ts 的建链助手（照 ar-report-service.test.ts 的链写法）。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createReadStream } from 'node:fs'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import ExcelJS from 'exceljs'
import { PDFDocument } from 'pdf-lib'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  auditReport, checklist, fileLink, operationLog, planChecklist,
  standardVersion, storedFile,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry,
} from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers } from '../server/utils/task-dispatch-service'
import { review, submit } from '../server/utils/submission-service'
import { createRegistrationPeriod } from '../server/utils/registration-period-service'
import { createReportTemplate, publishReportTemplate } from '../server/utils/report-template-service'
import {
  createCrDraft, finalizeCrReport, getCrReportDetail, updateCrBody,
} from '../server/utils/cr-report-service'
import {
  createArDraft, getArReportDetail, reviewAr, submitArReview, updateArBody,
} from '../server/utils/ar-report-service'
import { saveReportOutputSetting } from '../server/utils/setting-service'
import {
  exportAnalysisExcel, generateArWord, generateCrWord, generateReportFile, generateReportPdf,
  openReportExportFile, ReportOutputDenied, ReportOutputNotFound, ReportOutputRejected,
  sanitizeCellText,
} from '../server/utils/report-output-service'
import { createTestIsolation } from './helpers/test-isolation'
import { caughtReason, createReportTestChain } from './helpers/report-test-chain'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m4-output.db'
const UPLOADS = 'data/test-m4-output-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'

// 测试隔离辅助（白名单前缀 data/test-m4-output）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-output')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)
const realDbWalBefore = fileStamp(`${REAL_DB}-wal`)
const realDbShmBefore = fileStamp(`${REAL_DB}-shm`)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子
mkdirSync(join(repoRoot, 'data'), { recursive: true })
for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
  if (existsSync(join(repoRoot, f))) rmSync(join(repoRoot, f))
}
rmSync(join(repoRoot, UPLOADS), { recursive: true, force: true })
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = UPLOADS
const sqlite = new Database(join(repoRoot, TEST_DB))
sqlite.pragma('foreign_keys = ON')
migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
const db = useDb(TEST_DB)
seed(db, '2026-11-28T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  // 测试期间真实存档目录与开发库一族三个文件不应被创建、删除或改写（真实数据守卫）
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
  expect(fileStamp(`${REAL_DB}-wal`)).toBe(realDbWalBefore)
  expect(fileStamp(`${REAL_DB}-shm`)).toBe(realDbShmBefore)
})

// ---------- 公共小助手（test/helpers/report-test-chain.ts——与 CR（符合性报告）/AR（审计报告）测试同一份） ----------

const NOW = '2027-03-01T08:00:00.000Z' // 建链通用时刻
const CREATE_NOW = '2027-07-01T08:00:00.000Z' // 报告创建时刻
const FINALIZE_NOW = '2027-07-02T08:00:00.000Z' // 定稿/办结时刻
const EXPORT_NOW = '2027-07-03T08:00:00.000Z' // 导出时刻（存档「对象＋日期」目录的日期＝2027-07-03）
const EXPORT_LATER = '2027-07-04T08:00:00.000Z' // 第二天导出（改全局配置后的对比导出）
const {
  adminId, ACTOR, SHI, unitNJ, executionOfRow, fillExecution,
} = createReportTestChain(db, { now: NOW, siteCode: 'NJFGS' })

// ---------- PDF（便携文档格式）读回小助手（pdfjs-dist 既有依赖；照 pdf-check-service 的 fake worker 配置） ----------

import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
GlobalWorkerOptions.workerSrc = pathToFileURL(createRequire(`${repoRoot}/package.json`).resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href

/** 读回一份 PDF（便携文档格式）：返回逐页文本（页内条目拼接、空白折叠）与原始字节数 */
async function readPdfPages(data: Buffer): Promise<string[]> {
  const doc = await getDocument({ data: new Uint8Array(data), useSystemFonts: false }).promise
  const pages: string[] = []
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p)
    const content = await page.getTextContent()
    pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '))
  }
  await (doc as { destroy?: () => Promise<void> }).destroy?.()
  return pages
}

// ---------- 数据准备：ORG（组织）链 → 任务 A（已批准评估）→ CR（符合性报告）定稿/历史/草稿 → AR（审计报告）办结/审核中 ----------

const ids = {
  templateCr: 0, templateTask: 0, periodId: 0,
  tA: 0, tB: 0,
  crR1: 0, crR2: 0, crR3: 0, // R1→historical（历史）、R2→final（正式）、R3→draft（草稿，套用参数用）
  arFinal: 0, arReviewing: 0,
  batchFileId: 0, // 标准导入批次原件（source 用途）——非报告附件的下载口 404 用
}

beforeAll(async () => {
  // 1) 发布真实 ORG（组织）分册 → 77 条款 → 22 张标准检查单；批次原件入存档（非报告附件的受控下载反例用）
  const out = await importDocx('ism-org-en.docx', readFileSync(join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)
  const [ed18] = db.select().from(standardVersion).where(eq(standardVersion.code, 'Ed18R1')).limit(1).all()
  // 反例文件：直插一行不带 audit_report/attachment 关联的存档行（受控下载的关联缺失用例）
  const [bareFile] = db.insert(storedFile).values({
    storagePath: 'standard-import/bare/bare.txt', originalName: 'bare.txt', mediaType: 'text/plain',
    byteSize: 4, fileHash: 'bare', uploadedBy: adminId, uploadedAt: NOW, retentionUntil: null, status: 'available',
  }).returning({ id: storedFile.id }).all()
  ids.batchFileId = bareFile!.id

  // 2) 年度批次任务 A（南京 SA：ORG 1.1＋1.5——两张实例全部已批准，1.5.1 不符合带草稿问题）；
  //    任务 B（ORG 1.1——建 AR 审核中用）
  const [org11cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 1.1')).limit(1).all()
  const [org15cl] = db.select().from(checklist).where(eq(checklist.code, 'ORG 1.5')).limit(1).all()
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（输出用例）' }, NOW).batchId
  const entryOf = (seq: number, checklists: { checklistId: number }[]) => {
    const entry = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId, name: `2027 审计（输出用例 ${seq}）`, auditedUnitId: unitNJ,
      auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
      proposedLeaderId: SHI.id, background: `计划背景（输出用例 ${seq}）：年度例行安排。`,
    }, NOW)
    setPlanChecklists(db, ACTOR, entry.entryId, checklists, NOW)
    return entry.entryId
  }
  const entryA = entryOf(1, [{ checklistId: org11cl!.id }, { checklistId: org15cl!.id }])
  const entryB = entryOf(2, [{ checklistId: org11cl!.id }])
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  const buildTask = (entryId: number) => {
    const taskId = ensureTask(db, ACTOR, entryId, NOW).taskId
    setMembers(db, ACTOR, taskId, [SHI.id], NOW)
    const rows = db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(planChecklist.id).all()
    for (const row of rows) assignOwner(db, ACTOR, taskId, row.id, SHI.id, NOW)
    dispatch(db, ACTOR, taskId, rows.map((r) => r.id), NOW)
    return { taskId, rows }
  }
  const taskA = buildTask(entryA)
  ids.tA = taskA.taskId
  const exA11 = executionOfRow(taskA.rows[0]!.id).id
  const exA15 = executionOfRow(taskA.rows[1]!.id).id
  fillExecution(exA11, SHI, { defaultDate: '2027-03-10', perKey: { 'S:ORG 1.1.2': { conclusion: 'not_applicable' } } })
  fillExecution(exA15, SHI, {
    defaultDate: '2027-03-10',
    perKey: { 'S:ORG 1.5.1': { conclusion: 'neither', draft: true }, 'S:ORG 1.5.2': { conclusion: 'not_applicable' } },
  })
  for (const ex of [exA11, exA15]) {
    submit(db, SHI, ex, '2027-03-20T09:00:00.000Z')
    review(db, SHI, ex, { decision: 'approve' }, '2027-03-21T06:00:00.000Z')
  }
  const taskB = buildTask(entryB)
  ids.tB = taskB.taskId
  const exB11 = executionOfRow(taskB.rows[0]!.id).id
  fillExecution(exB11, SHI, { defaultDate: '2027-03-11' })
  submit(db, SHI, exB11, '2027-03-22T09:00:00.000Z')
  review(db, SHI, exB11, { decision: 'approve' }, '2027-03-23T06:00:00.000Z')
  sqlite.prepare("update audit_task set status = 'completed' where id in (?, ?)").run(ids.tA, ids.tB)

  // 3) 模板（conformance〔符合性报告〕与 task〔任务〕各一已发布）＋注册期（带公司资料）
  const crTpl = createReportTemplate(db, ACTOR, { reportType: 'conformance', name: 'CR 演示模板（输出用例）' }, NOW)
  publishReportTemplate(db, ACTOR, crTpl.templateId, NOW)
  ids.templateCr = crTpl.templateId
  const taskTpl = createReportTemplate(db, ACTOR, { reportType: 'task', name: 'AR 演示模板（输出用例）' }, NOW)
  publishReportTemplate(db, ACTOR, taskTpl.templateId, NOW)
  ids.templateTask = taskTpl.templateId
  ids.periodId = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2027-OUT', name: '2027 输出用例注册期',
    startsOn: '2027-01-01', endsOn: '2027-12-31', standardVersionId: ed18!.id,
    companyInfo: { companyName: '中国邮政航空有限责任公司', nameEn: 'China Postal Airlines Co. Ltd' },
  }, NOW).periodId

  // 4) CR（符合性报告）：R1 定稿 → R2 定稿（R1 转历史）→ R3 草稿（套用参数用例；补长文本补充说明）
  ids.crR1 = createCrDraft(db, ACTOR, {
    periodId: ids.periodId, templateId: ids.templateCr, language: 'zh',
    assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（输出用例）',
  }, CREATE_NOW).reportId
  updateCrBody(db, ACTOR, ids.crR1, {
    updatedRevision: getCrReportDetail(db, ids.crR1).report.updatedRevision,
    declarationText: '演示声明：本公司确认按 IOSA（国际航协运行安全审计）标准完成自评估。',
    overviewText: '运行概况正文（输出用例）：全货机机队，境内运行。',
    fleet: ['B737-300F 货机 6 架', 'B737-800 货机 18 架'],
  }, CREATE_NOW)
  finalizeCrReport(db, ACTOR, ids.crR1, { updatedRevision: getCrReportDetail(db, ids.crR1).report.updatedRevision }, FINALIZE_NOW)
  ids.crR2 = createCrDraft(db, ACTOR, {
    periodId: ids.periodId, templateId: ids.templateCr, language: 'zh',
    assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（输出用例）',
  }, FINALIZE_NOW).reportId
  updateCrBody(db, ACTOR, ids.crR2, {
    updatedRevision: getCrReportDetail(db, ids.crR2).report.updatedRevision,
    declarationText: '演示声明二：第二修订——覆盖更多条款。',
  }, FINALIZE_NOW)
  finalizeCrReport(db, ACTOR, ids.crR2, { updatedRevision: getCrReportDetail(db, ids.crR2).report.updatedRevision }, FINALIZE_NOW)
  ids.crR3 = createCrDraft(db, ACTOR, {
    periodId: ids.periodId, templateId: ids.templateCr, language: 'zh',
    assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（输出用例）',
  }, EXPORT_NOW).reportId
  updateCrBody(db, ACTOR, ids.crR3, {
    updatedRevision: getCrReportDetail(db, ids.crR3).report.updatedRevision,
    declarationText: '演示声明三：第三修订草稿（套用参数用例）。',
    supplementalNotes: { 'ORG 1.1.1': `长文本与特殊字符用例（中英混排 ABC、括号（圆〔方〕）、引号「直角」'单'“双”、连接符‐－——、分号；冒号：）——末尾标记ＺＹＸ９８７${'后续接续段落。'.repeat(40)}` },
  }, EXPORT_NOW)

  // 5) AR（审计报告）：任务 A 办结（final）、任务 B 提交审核（under_review——导出拒绝用）
  ids.arFinal = createArDraft(db, ACTOR, { taskId: ids.tA, templateId: ids.templateTask, language: 'zh' }, CREATE_NOW).reportId
  updateArBody(db, ACTOR, ids.arFinal, {
    updatedRevision: getArReportDetail(db, ids.arFinal).report.updatedRevision,
    overviewText: '审计概况正文（输出用例）。',
    qualityText: '质量评价正文（输出用例）。',
    executionText: '执行情况正文（输出用例）。',
    followUpText: '后续关注事项正文（输出用例）。',
  }, CREATE_NOW)
  submitArReview(db, ACTOR, ids.arFinal, FINALIZE_NOW)
  reviewAr(db, ACTOR, ids.arFinal, { decision: 'pass' }, FINALIZE_NOW)
  ids.arReviewing = createArDraft(db, ACTOR, { taskId: ids.tB, templateId: ids.templateTask, language: 'zh' }, EXPORT_NOW).reportId
  updateArBody(db, ACTOR, ids.arReviewing, {
    updatedRevision: getArReportDetail(db, ids.arReviewing).report.updatedRevision,
    overviewText: '审核中报告（导出拒绝用）。',
  }, EXPORT_NOW)
  submitArReview(db, ACTOR, ids.arReviewing, EXPORT_NOW)
}, 300_000)

// ---------- 断言小助手 ----------

const reportRow = (reportId: number) => db.select().from(auditReport).where(eq(auditReport.id, reportId)).limit(1).all()[0]!
const linkOf = (fileId: number) => db.select().from(fileLink)
  .where(and(eq(fileLink.fileId, fileId), eq(fileLink.objectType, 'audit_report'), eq(fileLink.usage, 'attachment')))
  .limit(1).all()[0]
const exportLogs = () => db.select().from(operationLog).where(eq(operationLog.action, 'report.export')).all()
const readStored = (fileId: number) => {
  const [file] = db.select().from(storedFile).where(eq(storedFile.id, fileId)).limit(1).all()
  return { file: file!, data: readFileSync(join(repoRoot, UPLOADS, file!.storagePath)) }
}
/** Word（微软文字处理格式）解包：document.xml 全文与页眉 XML 全文 */
async function readWordParts(data: Buffer): Promise<{ document: string, header: string }> {
  const zip = await JSZip.loadAsync(data)
  const document = await zip.file('word/document.xml')!.async('string')
  const headerName = Object.keys(zip.files).find((f) => /^word\/header\d+\.xml$/.test(f))!
  const header = await zip.file(headerName)!.async('string')
  return { document, header }
}
/** PDF（便携文档格式）文本断言的归一：去空白＋NFKC（兼容分解归一——pdfjs 提取把中文字符逐字分段；
 *  pdf-lib 全量嵌入字体的 ToUnicode 映射会把个别字形落到康熙部首兼容形，如「水」→「⽔」——字形渲染
 *  本身正确，比对前归一） */
const squash = (text: string) => text.replace(/\s+/g, '').normalize('NFKC')
/** 「任一页含某段文本」：两侧同过 squash——全角标点与兼容形归一后比对 */
const anyPageHas = (pages: string[], needle: string) => pages.some((p) => squash(p).includes(squash(needle)))
/** Word（微软文字处理格式）document.xml 的反转义（单引号等五实体——长文本断言用原文比对） */
const xmlText = (xml: string) => xml
  .replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

// ———————————————— Word（微软文字处理格式）：存档、关联、内容与状态标识 ————————————————

describe('CR（符合性报告）Word（微软文字处理格式）版：存档行与 file_link、章节与 Table 1.2 列头、页眉状态标识', () => {
  it('generateCrWord 返回存档行与关联（audit_report/attachment/修订号），日志行落库', async () => {
    const result = await generateCrWord(db, ACTOR, ids.crR2, EXPORT_NOW)
    expect(result.reportId).toBe(ids.crR2)
    expect(result.revisionNo).toBe(2)
    expect(result.fileName).toBe(`CR-${ids.crR2}-R2-正式.docx`)
    const { file } = readStored(result.fileId)
    expect(file.mediaType).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(file.byteSize).toBeGreaterThan(1000)
    expect(file.storagePath).toBe(`reports/${ids.crR2}/2027-07-03/${file.fileHash}.docx`)
    const link = linkOf(result.fileId)
    expect(link).toBeDefined()
    expect(link!.objectId).toBe(ids.crR2)
    expect(link!.contentRevision).toBe(2) // 内容版本绑报告修订号
    expect(link!.usage).toBe('attachment')
    const logs = exportLogs()
    expect(logs.some((l) => l.action === 'report.export' && l.objectId === ids.crR2
      && l.result === 'success' && l.actorId === ACTOR.id)).toBe(true)
    const details = JSON.parse(logs.find((l) => l.objectId === ids.crR2)!.detailsJson) as Record<string, unknown>
    expect(details.format).toBe('word')
    expect(details.fileId).toBe(result.fileId)
  })

  it('内容断言（解包）：章节齐全、Table 1.2 八列列头在序、缺口行如实、页眉含「正式」', async () => {
    const result = await generateCrWord(db, ACTOR, ids.crR2, EXPORT_NOW) // 幂等复用上一用例的存档行
    const { document, header } = await readWordParts(readStored(result.fileId).data)
    // 封面标题（报告名）与七个章节标题（封面章节渲染为题头页，无「封面」二字标题）
    expect(document).toContain('Conformance Report 2027（输出用例）')
    for (const title of ['内部评估完成声明', '审计员名册', '运行概况与机队', '参考文件清单', '逐条符合性评估表（Table 1.2）', '问题与整改状态', '覆盖校验']) {
      expect(document).toContain(title)
    }
    // Table 1.2 八列列头（zh 报告——中文对照）按样例列序：从表头行首列起比对（章节标题里的同名词不算）
    const headers = ['专业（Section）', '条款（ISARP）', '最近审计日期', '审计员', '参考文件', '符合性状态', '不符合描述或不适用原因', '数据库引用']
    let cursor = document.indexOf('专业（Section）')
    expect(cursor).toBeGreaterThan(-1)
    for (const h of headers.slice(1)) {
      const at = document.indexOf(h, cursor)
      expect(at).toBeGreaterThan(cursor) // 列头按序出现（列序对拍）
      cursor = at
    }
    // 已采用行带审计事实（ORG 1.1.1 符合）；缺口行如实呈现（（缺口——尚无有效评估））
    expect(document).toContain('1.1.1')
    expect(document).toContain('符合')
    expect(document).toContain('（缺口——尚无有效评估）')
    // 声明图片独立附件说明（PDF-04 的 D-14 待办口径——不合并正文）
    expect(document).toContain('独立附件')
    // 页眉状态标识（PDF-07）：正式
    expect(header).toContain('正式')
  })

  it('草稿/正式/历史三态各导一份：文件名与页眉标注比对（PDF-07）', async () => {
    const draft = await generateCrWord(db, ACTOR, ids.crR3, EXPORT_NOW)
    expect(draft.fileName).toBe(`CR-${ids.crR3}-R3-草稿.docx`)
    const draftParts = await readWordParts(readStored(draft.fileId).data)
    expect(draftParts.header).toContain('草稿')
    const final = await generateCrWord(db, ACTOR, ids.crR2, EXPORT_NOW)
    expect(final.fileName).toBe(`CR-${ids.crR2}-R2-正式.docx`)
    const historical = await generateCrWord(db, ACTOR, ids.crR1, EXPORT_NOW)
    expect(historical.fileName).toBe(`CR-${ids.crR1}-R1-历史修订R1.docx`)
    const historicalParts = await readWordParts(readStored(historical.fileId).data)
    expect(historicalParts.header).toContain('历史修订 R1（第 1 修订）')
    // 三份文件各不相同（不同报告行/不同内容哈希）
    expect(new Set([draft.fileId, final.fileId, historical.fileId]).size).toBe(3)
  })

  it('长文本与特殊字符完整（Word（微软文字处理格式）形态）：补充说明整段落入文档、不截断', async () => {
    const draft = await generateCrWord(db, ACTOR, ids.crR3, EXPORT_NOW)
    const { document } = await readWordParts(readStored(draft.fileId).data)
    const text = xmlText(document)
    expect(text).toContain('长文本与特殊字符用例（中英混排 ABC、括号（圆〔方〕）、引号「直角」\'单\'“双”、连接符‐－——、分号；冒号：）——末尾标记ＺＹＸ９８７')
    expect(text).toContain('后续接续段落。后续接续段落。')
  })

  it('同报告同日同内容重复导出幂等：同一存档行、补记 reused 日志', async () => {
    const first = await generateCrWord(db, ACTOR, ids.crR2, EXPORT_NOW)
    const second = await generateCrWord(db, ACTOR, ids.crR2, EXPORT_NOW)
    expect(second.fileId).toBe(first.fileId)
    const logs = exportLogs().filter((l) => l.objectId === ids.crR2 && l.detailsJson.includes('"format":"word"'))
    expect(logs.length).toBeGreaterThanOrEqual(2)
    const reused = logs.map((l) => JSON.parse(l.detailsJson) as { reused?: boolean }).some((d) => d.reused === true)
    expect(reused).toBe(true)
  })
})

// ———————————————— AR（审计报告）Word（微软文字处理格式）版：四章正文、统计、清单与未实施区块 ————————————————

describe('AR（审计报告）Word（微软文字处理格式）版：四章正文＋实施统计＋关联问题清单＋未实施范围区块', () => {
  it('办结报告导出：编号文件名、四章标题、统计与区块齐全（页眉「正式」）', async () => {
    const row = reportRow(ids.arFinal)
    const result = await generateArWord(db, ACTOR, ids.arFinal, EXPORT_NOW)
    expect(result.fileName).toBe(`${row.name}-R${row.revisionNo}-正式.docx`)
    const { document, header } = await readWordParts(readStored(result.fileId).data)
    for (const title of ['一、审计概况', '二、质量评价', '三、执行情况', '四、后续关注事项']) {
      expect(document).toContain(title)
    }
    expect(document).toContain('实施统计（完成率')
    expect(document).toContain('未实施范围（单独列示')
    expect(document).toContain('关联问题清单（已入账问题')
    expect(document).toContain('审计概况正文（输出用例）。')
    expect(header).toContain('正式')
  })

  it('审核中的修订不可导出：可读拒绝（PDF-07 允许草稿/正式/历史三态）', async () => {
    try {
      await generateArWord(db, ACTOR, ids.arReviewing, EXPORT_NOW)
      expect.unreachable('审核中导出应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(ReportOutputRejected)
      expect(caughtReason(e)).toContain('审核中')
      expect(caughtReason(e)).toContain('待审核办结或修改重提')
    }
  })
})

// ———————————————— PDF（便携文档格式）：跨页表头、页码、水印、中文渲染、快照驱动 ————————————————

describe('PDF 版（pdfmake＋pdf-lib 水印）：跨页表头、页码、水印、中文与输出参数快照', () => {
  it('多页 PDF：逐条表跨页重复表头、页脚页码、水印可见、中文正确（嵌入字体）', async () => {
    const result = await generateReportPdf(db, ACTOR, ids.crR2, EXPORT_NOW)
    expect(result.fileName).toBe(`CR-${ids.crR2}-R2-正式.pdf`)
    const { file, data } = readStored(result.fileId)
    expect(file.mediaType).toBe('application/pdf')
    const pages = await readPdfPages(data)
    expect(pages.length).toBeGreaterThanOrEqual(3) // 封面/声明/名册之外逐条表跨页（实测 4 页上下）
    // 跨页表头（PDF-01）：表头列名出现在第 2 页及以后的页面上（pdfjs 提取会把中文字符逐字分段，
    // 全部中文断言先去空白再比对——squash）
    const pagesWithHeader = pages.filter((p) => squash(p).includes('数据库引用'))
    expect(pagesWithHeader.length).toBeGreaterThanOrEqual(2)
    // 页码（PDF-01）：页脚「第 N 页，共 M 页」（默认 bottom-center 样式）
    expect(anyPageHas(pages, '第1页，共')).toBe(true)
    expect(anyPageHas(pages, `第${pages.length}页，共`)).toBe(true)
    // 水印（PDF-02，pdf-lib 叠加层）：种子默认文案在页面上可见
    expect(anyPageHas(pages, '邮航质量审计内部资料')).toBe(true)
    // 中文渲染（PDF-01）：公司名与章节标题正确读回（豆腐块会读不出或读错）；嵌入字体存在
    expect(squash(pages.join(' '))).toContain(squash('中国邮政航空有限责任公司'))
    expect(squash(pages.join(' '))).toContain(squash('内部评估完成声明'))
    const raw = data.subarray(0, 4096).toString('latin1')
    expect(raw.startsWith('%PDF-')).toBe(true)
    // TrueType 字体已嵌入（非引用系统字体）：pdf-lib 解析后在字体描述符里找 FontFile2
    //（pdfmake 的输出用对象流压缩，裸字符串搜不到键——解析后检查）
    const loaded = await PDFDocument.load(data)
    const fontKeys = loaded.context.enumerateIndirectObjects()
      .filter(([, obj]) => obj.toString().includes('FontFile2'))
    expect(fontKeys.length).toBeGreaterThan(0)
  })

  it('长文本与特殊字符完整（PDF 形态）：草稿补充说明整段读回', async () => {
    const draft = await generateReportPdf(db, ACTOR, ids.crR3, EXPORT_NOW)
    const pages = await readPdfPages(readStored(draft.fileId).data)
    expect(squash(pages.join(' '))).toContain(squash('长文本与特殊字符用例（中英混排ABC、括号（圆〔方〕）、引号「直角」\'单\'“双”、连接符‐－——、分号；冒号：）——末尾标记ＺＹＸ９８７'))
    expect(squash(pages.join(' '))).toContain(squash('后续接续段落。后续接续段落。'))
    // 页眉状态标识（PDF-07）：第 2 页起页眉含「草稿」
    expect(pages.slice(1).some((p) => squash(p).includes(squash('草稿')))).toBe(true)
  })

  it('输出参数快照驱动（PDF-03）：改全局后旧定稿导出水印不变；草稿套用当前参数后随新值', async () => {
    // 改全局 report_output：水印换新文案（新修订自动生效）
    saveReportOutputSetting(db, ACTOR, {
      fonts: [{ family: 'Noto Sans SC（思源黑体）' }],
      watermark: { content: '新全局水印文案（修订二）', opacity: 0.2, position: 'tile', angle: 30 },
      page: { orientation: 'portrait', marginMm: { top: 20, right: 18, bottom: 20, left: 18 }, pageNumber: 'bottom-right' },
    }, EXPORT_LATER)
    // 旧定稿（R2，创建于配置变化前）换日再导：仍用自身快照（旧水印、居中）
    const oldFinal = await generateReportPdf(db, ACTOR, ids.crR2, EXPORT_LATER)
    const oldPages = await readPdfPages(readStored(oldFinal.fileId).data)
    expect(anyPageHas(oldPages, '邮航质量审计内部资料')).toBe(true)
    expect(anyPageHas(oldPages, '新全局水印文案')).toBe(false)
    // 草稿（R3，创建于配置变化前）未套用时也用自身快照；显式套用当前参数后随新值（平铺水印＋页码右置）
    const beforeApply = await generateReportPdf(db, ACTOR, ids.crR3, EXPORT_LATER)
    const beforePages = await readPdfPages(readStored(beforeApply.fileId).data)
    expect(anyPageHas(beforePages, '邮航质量审计内部资料')).toBe(true)
    updateCrBody(db, ACTOR, ids.crR3, {
      updatedRevision: getCrReportDetail(db, ids.crR3).report.updatedRevision,
      applyCurrentOutput: true,
    }, EXPORT_LATER)
    const afterApply = await generateReportPdf(db, ACTOR, ids.crR3, EXPORT_LATER)
    const afterPages = await readPdfPages(readStored(afterApply.fileId).data)
    expect(anyPageHas(afterPages, '新全局水印文案（修订二）')).toBe(true)
    expect(anyPageHas(afterPages, '邮航质量审计内部资料')).toBe(false)
    // 页码样式随快照：套用后 bottom-right（右置）——页脚仍带「第 n 页」文案
    expect(anyPageHas(afterPages, '第1页，共')).toBe(true)
  })

  it('AR（审计报告）PDF 版：四章与未实施区块读回', async () => {
    const result = await generateReportPdf(db, ACTOR, ids.arFinal, EXPORT_NOW)
    const pages = await readPdfPages(readStored(result.fileId).data)
    const all = squash(pages.join(' '))
    for (const title of ['一、审计概况', '二、质量评价', '三、执行情况', '四、后续关注事项', '未实施范围（单独列示']) {
      expect(all).toContain(squash(title))
    }
    expect(result.fileName.endsWith('-正式.pdf')).toBe(true)
  })
})

// ———————————————— Excel（表格软件格式）导出：口径头、行数、防公式注入、日志 ————————————————

describe('看板明细 Excel（表格软件格式）导出（exceljs）：口径说明头、防公式注入、analysis.export 日志', () => {
  it('导出行数＝明细总数；口径头四行在列；注入样本被文本化；日志行落库', async () => {
    const before = db.select().from(operationLog).where(eq(operationLog.action, 'analysis.export')).all().length
    const result = await exportAnalysisExcel(db, ACTOR, {
      panelTitle: '不符合项趋势明细',
      caliber: { condition: '时间 2027-01 至 2027-12、责任单位＝全部', method: '按发现日期按月统计新增问题数（已入账且未撤销）', asOf: '2027-07-03', source: '问题台账（issue）' },
      columns: [
        { key: 'number', header: '问题编号' },
        { key: 'clause', header: '条款' },
        { key: 'note', header: '说明' },
      ],
      rows: [
        { number: 'WT-2027-001', clause: 'ORG 1.5.1', note: '=cmd|"/c calc"!A0' },
        { number: 'WT-2027-002', clause: '+SUM(1,2)', note: '常规文本' },
        { number: 'WT-2027-003', clause: '-2+3', note: '@风险提示' },
        { number: 42, clause: '\t制表开头', note: '9' },
      ],
    }, EXPORT_NOW)
    expect(result.rowCount).toBe(4)
    expect(result.fileName).toBe('不符合项趋势明细-2027-07-03.xlsx')
    // 读回（exceljs）：口径头、列头与数据行
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(result.data)
    const sheet = workbook.worksheets[0]!
    expect(sheet.getCell('A1').value).toBe('不符合项趋势明细——明细导出')
    expect(String(sheet.getCell('A2').value)).toContain('统计条件：时间 2027-01 至 2027-12')
    expect(String(sheet.getCell('A3').value)).toContain('统计口径：按发现日期按月统计')
    expect(String(sheet.getCell('A4').value)).toContain('截至日期：2027-07-03')
    expect(String(sheet.getCell('A5').value)).toContain('数据来源：问题台账（issue）')
    expect(sheet.getRow(7).getCell(1).value).toBe('问题编号')
    expect(sheet.getRow(7).getCell(3).value).toBe('说明')
    expect(sheet.rowCount).toBe(7 + 4) // 列头行（第 7 行）＋4 数据行（口径头 6 行前置——EXPORT-04）
    // 防公式注入（EXPORT-05）：=、+、-、@、制表开头加「'」前缀；数字保持数值
    expect(sheet.getRow(8).getCell(3).value).toBe("'=cmd|\"/c calc\"!A0")
    expect(sheet.getRow(9).getCell(2).value).toBe("'+SUM(1,2)")
    expect(sheet.getRow(10).getCell(2).value).toBe('\'-2+3')
    expect(sheet.getRow(10).getCell(3).value).toBe("'@风险提示")
    expect(sheet.getRow(11).getCell(1).value).toBe(42) // 数字不经文本化
    expect(sheet.getRow(11).getCell(2).value).toBe("'\t制表开头")
    // 无公式单元格（文本化后不是公式）
    for (const row of [8, 9, 10, 11]) {
      const cell = sheet.getRow(row).getCell(3)
      expect(cell.type).not.toBe(ExcelJS.ValueType.Formula)
    }
    // 日志行（analysis.export）
    const logs = db.select().from(operationLog).where(eq(operationLog.action, 'analysis.export')).all()
    expect(logs.length).toBe(before + 1)
    expect(logs[0]!.actorId).toBe(ACTOR.id)
    const details = JSON.parse(logs[0]!.detailsJson) as Record<string, unknown>
    expect(details.panelTitle).toBe('不符合项趋势明细')
    expect(details.rowCount).toBe(4)
  })

  it('长文本、换行与特殊字符完整呈现不截断（R17（第 17 轮）缺失①补齐——票面要求三形态各验一，Excel（表格软件格式）侧）', async () => {
    // 构造：300+ 字长文本（含中英混排、括号引号、连接符）与多行换行文本
    const longText = `长文本样本（${'符合性说明：'.repeat(1)}The finding was verified against ISM（IOSA 标准手册）Ed 18 Rev 1 clause ORG 1.5.1 —「证据链」完整、（括号）"引号"、连字符-与全角——…${'重复段。'.repeat(40)}）`
    const multilineText = '第一行：整改已完成\n第二行：证据见附件（图片）\n第三行：—（无适用条款）'
    const result = await exportAnalysisExcel(db, ACTOR, {
      panelTitle: '长文本形态',
      caliber: { condition: '构造', method: '长文本与换行完整性', asOf: '2027-07-03', source: '构造数据' },
      columns: [
        { key: 'number', header: '编号' },
        { key: 'note', header: '说明' },
      ],
      rows: [
        { number: 'LT-001', note: longText },
        { number: 'LT-002', note: multilineText },
      ],
    }, EXPORT_NOW)
    expect(result.rowCount).toBe(2)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(result.data)
    const sheet = workbook.worksheets[0]!
    // 长文本逐字完整（不截断）——含首尾与中段样本
    const cellLong = String(sheet.getRow(8).getCell(2).value)
    expect(cellLong).toContain('The finding was verified against ISM（IOSA 标准手册）')
    expect(cellLong).toContain('（括号）"引号"')
    expect(cellLong).toContain('重复段。')
    expect(cellLong.startsWith('长文本样本（')).toBe(true)
    expect(cellLong.endsWith('）')).toBe(true)
    // 换行文本保留换行符（Excel（表格软件格式）单元格内换行）
    const cellMulti = String(sheet.getRow(9).getCell(2).value)
    expect(cellMulti).toContain('第一行：整改已完成')
    expect(cellMulti).toContain('第二行：证据见附件（图片）')
    expect(cellMulti).toContain('\n')
  })

  it('sanitizeCellText 单元：注入前缀与数字保真的口径', () => {
    expect(sanitizeCellText('=1+1')).toBe("'=1+1")
    expect(sanitizeCellText('+x')).toBe("'+x")
    expect(sanitizeCellText('-x')).toBe("'-x")
    expect(sanitizeCellText('@x')).toBe("'@x")
    expect(sanitizeCellText('\rx')).toBe("'\rx")
    expect(sanitizeCellText('常规')).toBe('常规')
    expect(sanitizeCellText(42)).toBe(42)
    expect(sanitizeCellText(null)).toBe('')
  })
})

// ———————————————— 权限与受控下载 ————————————————

describe('导出权限（SYS-04/D3）与受控下载（对象归属校验）', () => {
  it('无 report.export 的审计员：生成与下载都被拒（服务层 403 形态）', async () => {
    try {
      await generateCrWord(db, SHI, ids.crR2, EXPORT_NOW)
      expect.unreachable('无权生成应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(ReportOutputDenied)
      expect(caughtReason(e)).toContain('report.export')
    }
    const [anyFile] = db.select({ id: storedFile.id }).from(storedFile)
      .where(eq(storedFile.uploadedBy, ACTOR.id)).limit(1).all()
    try {
      openReportExportFile(db, SHI, anyFile!.id, EXPORT_NOW)
      expect.unreachable('无权下载应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(ReportOutputDenied)
    }
  })

  it('受控打开：按 file_link（audit_report/attachment）定位、返回存档行与绝对路径', async () => {
    const result = await generateCrWord(db, ACTOR, ids.crR2, EXPORT_NOW)
    const opened = openReportExportFile(db, ACTOR, result.fileId, EXPORT_NOW)
    expect(opened.reportId).toBe(ids.crR2)
    expect(opened.fileName).toBe(result.fileName)
    expect(existsSync(opened.absolutePath)).toBe(true)
    // 读回流的前几个字节（docx 是 zip〔压缩包〕——PK 头）
    const chunks: Buffer[] = []
    const stream = createReadStream(opened.absolutePath)
    for await (const chunk of stream) chunks.push(chunk as Buffer)
    expect(Buffer.concat(chunks).subarray(0, 2).toString()).toBe('PK')
  })

  it('非报告附件的文件走报告下载口：404（关联缺失）；不存在的文件：404', () => {
    // 标准导入批次原件（source 用途，不是 audit_report/attachment）
    try {
      openReportExportFile(db, ACTOR, ids.batchFileId, EXPORT_NOW)
      expect.unreachable('非报告附件应 404')
    } catch (e) {
      expect(e).toBeInstanceOf(ReportOutputNotFound)
      expect(caughtReason(e)).toContain('不是任何报告的导出附件')
    }
    try {
      openReportExportFile(db, ACTOR, 999999, EXPORT_NOW)
      expect.unreachable('不存在的文件应 404')
    } catch (e) {
      expect(e).toBeInstanceOf(ReportOutputNotFound)
    }
  })

  it('孤儿附件（报告已删）按 404（归属校验）', async () => {
    // 造一份孤儿：生成后直接删报告行（外键无级联——file_link 与 stored_file 留存）
    const orphanDraft = createCrDraft(db, ACTOR, {
      periodId: ids.periodId, templateId: ids.templateCr, language: 'zh',
      assessmentCutoffOn: '2027-06-30', name: 'Conformance Report 2027（孤儿用例）',
    }, EXPORT_LATER).reportId
    updateCrBody(db, ACTOR, orphanDraft, {
      updatedRevision: getCrReportDetail(db, orphanDraft).report.updatedRevision,
      declarationText: '孤儿用例（导出后删行）。',
    }, EXPORT_LATER)
    const result = await generateCrWord(db, ACTOR, orphanDraft, EXPORT_LATER)
    sqlite.prepare('delete from report_assessment where report_id = ?').run(orphanDraft)
    sqlite.prepare('delete from audit_report where id = ?').run(orphanDraft)
    try {
      openReportExportFile(db, ACTOR, result.fileId, EXPORT_LATER)
      expect.unreachable('孤儿附件应 404')
    } catch (e) {
      expect(e).toBeInstanceOf(ReportOutputNotFound)
      expect(caughtReason(e)).toContain('关联的报告')
    }
  })

  it('format 分派：非法格式给可读拒绝', async () => {
    try {
      await generateReportFile(db, ACTOR, ids.crR2, 'xlsx', EXPORT_NOW)
      expect.unreachable('非法格式应被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(ReportOutputRejected)
      expect(caughtReason(e)).toContain('word')
      expect(caughtReason(e)).toContain('pdf')
    }
  })
})

// ———————————————— 收尾 ————————————————
