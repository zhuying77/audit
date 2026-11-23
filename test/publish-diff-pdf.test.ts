// 发布入库 + 差异报告 + PDF（便携文档格式）交叉校验的端到端测试（工单 T4 验收）。
// 期望值来自独立真值源：Python 基准 JSON（JavaScript 对象表示法）的判据行数、真实 Ed17 两本 PDF（便携文档格式）的实测页数与编号数。
//
// 用例顺序敏感（发布动作改变库内容），按文件内顺序执行：首发 → 重发拒绝 → 知悉勾选拦截 → 碰撞拦截与覆盖 → 差异报告 → 事务回滚 → PDF 校验。
// 隔离约定同既有端到端文件：只用 data/test-t4 前缀的专属库与存档目录，结束时比对真实存档与开发库快照。
// @nuxt/test-utils 的 setup 必须在文件顶层调用（内部挂 vitest 钩子），不能放进 beforeAll。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils/e2e'
import { FetchError } from 'ofetch'
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../server/db'
import { auditItem, importBatch, maturityCriteria, standardDiscipline, standardSubsection, standardVersion } from '../server/db/schema'
import { publishBatch } from '../server/utils/publish-service'
import type { DiffReport, PublishOutcome, PublishPreview } from '../server/utils/publish-service'
import type { PdfCheckReport } from '../server/utils/pdf-check-service'
import { buildDocx, headRows, main, p, subsectionHeading, tc, tr, FIVE } from './helpers/docx-fixture'

const TEST_DB = 'data/test-t4.db'
const TEST_UPLOADS = 'data/test-t4-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'
/** 真实 Ed17 两本 PDF（便携文档格式）：交叉校验的真值夹具（设计文档 §4） */
const ED17_MAIN = 'materials/standards/ISM-17-EN.pdf'
const ED17_MATURITY = 'materials/standards/ISM-Ed.17-Maturity-Assessment-Ed-03.1.pdf'
/** 已知正确值（一次性探测脚本对真实夹具实测）：主册 700 页 977 个编号；成熟度册 52 页，编号均为主册子集，并集 977 */
const ED17_MAIN_PAGES = 700
const ED17_MATURITY_PAGES = 52
const ED17_UNION_CODES = 977

/** 独立真值源：Python 基准（顶层数组，77 条）的判据总行数（发布入库的判据行数必须与基准一致） */
const spike = JSON.parse(readFileSync('.scratch/spike-org-result.json', 'utf-8')) as {
  maturity?: { tiers?: { items?: unknown[] }[] }
}[]
const SPIKE_CRITERIA_ROWS = spike
  .reduce((s, x) => s + (x.maturity?.tiers ?? []).reduce((t, tier) => t + (tier.items?.length ?? 0), 0), 0)

function removeTestPath(pth: string) {
  if (!pth.startsWith('data/test-t4')) throw new Error(`拒绝清理非测试专属路径：${pth}`)
  rmSync(pth, { recursive: true, force: true })
}
function snapshot(dir: string): Record<string, string> | null {
  if (!existsSync(dir)) return null
  const out: Record<string, string> = {}
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, z) => a.name.localeCompare(z.name))) {
      const full = `${d}/${e.name}`
      if (e.isDirectory()) walk(full)
      else out[full.slice(dir.length + 1)] = createHash('sha256').update(readFileSync(full)).digest('hex')
    }
  }
  walk(dir)
  return out
}
function fileStamp(pth: string): string | null {
  if (!existsSync(pth)) return null
  const s = statSync(pth)
  return `${s.size}:${s.mtimeMs}`
}

const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) removeTestPath(f)
removeTestPath(TEST_UPLOADS)
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = TEST_UPLOADS
migrate(useDb(TEST_DB), { migrationsFolder: 'server/db/migrations' })

await setup({ build: true, env: { DATABASE_URL: TEST_DB, UPLOAD_DIR: TEST_UPLOADS } })

const uploadFile = async (name: string, data: Buffer) => {
  const fd = new FormData()
  fd.append('file', new Blob([data]), name)
  return $fetch<{ status: string; batchId?: number; existing?: { id: number } }>('/api/import/upload', { method: 'POST', body: fd })
}
const reviewUrl = (id: number) => `/api/import/batches/${id}/review`
const rejectReason = (e: unknown) => JSON.stringify((e as FetchError<any>).data)
/** 把一个批次的全部条款推进到「已校核」：逐条处置残余（忽略+原因）并确认 */
async function reviewAll(batchId: number) {
  const ov = await $fetch<{ items: { id: number }[] }>(reviewUrl(batchId))
  for (const it of ov.items) {
    const d = await $fetch<{ residuals: { index: number; disposition: unknown }[] }>(`${reviewUrl(batchId)}/${it.id}`)
    for (const r of d.residuals) {
      if (!r.disposition)
        await $fetch(`${reviewUrl(batchId)}/${it.id}/residuals`, { method: 'POST', body: { index: r.index, action: 'ignored', note: '测试处置：已对照原件核对' } })
    }
    await $fetch(`${reviewUrl(batchId)}/${it.id}/confirm`, { method: 'POST', body: {} })
  }
}
/** 上传一份构造样本：若干条款（默认挂在子部分 9.1 下），可选正文残缺与自定子部分标题 */
async function uploadFixture(tag: string, clauses: { code: string; text: string; brokenFive?: boolean }[], sub = '9.1'): Promise<number> {
  let body = subsectionHeading(sub, `Fixture ${tag}`)
  for (const c of clauses) {
    const rows = headRows(c.code, c.text)
    if (c.brokenFive) rows[2] = tr([tc(FIVE.slice(0, 2).map(p).join(''))]) // 五选一只有 2 段（应为 5 段）→ 解析器把 2 行都报为残余
    body += main(rows)
  }
  const res = await uploadFile(`fixture-${tag}.docx`, await buildDocx(body))
  if (res.status !== 'created' || res.batchId === undefined) throw new Error(`样本 ${tag} 没有生成新批次`)
  return res.batchId
}

afterAll(() => {
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})

let goldenBatchId = 0

describe('T4 发布入库：首发、事务与留痕', () => {
  it('真实 ORG（组织）分册：校核完成后发布 → 77 条 + 判据行数与基准一致 + 组单 22 组（验收 1）', async () => {
    const res = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
    expect(res.status).toBe('created')
    goldenBatchId = res.batchId!
    await reviewAll(goldenBatchId)

    const outcome = await $fetch<PublishOutcome>(`/api/import/batches/${goldenBatchId}/publish`, { method: 'POST', body: {} })
    expect(outcome.status).toBe('published')
    expect(outcome.summary).toMatchObject({
      batchId: goldenBatchId, versionCode: 'Ed18R1', disciplineCode: 'ORG',
      itemsPublished: 77, overwritten: 0, criteriaItems: 20, criteriaRows: SPIKE_CRITERIA_ROWS, subsections: 22,
    })
    expect(outcome.summary!.checklistGroups).toHaveLength(22)
    expect(outcome.summary!.checklistGroups[0]).toMatchObject({ code: '1.1', count: 4 })
    expect(outcome.summary!.checklistGroups.at(-1)).toMatchObject({ code: '4.3' })
  })

  it('发布后库内：条款 77、判据行数与基准一致、子部分 22、版本置为已发布、专业入表、批次留痕', () => {
    const db = useDb()
    expect(db.select().from(auditItem).where(eq(auditItem.versionCode, 'Ed18R1')).all()).toHaveLength(77)
    const criteria = db.select().from(maturityCriteria).where(eq(maturityCriteria.versionCode, 'Ed18R1')).all()
    expect(criteria).toHaveLength(SPIKE_CRITERIA_ROWS)
    expect(db.select().from(standardSubsection).where(eq(standardSubsection.versionCode, 'Ed18R1')).all()).toHaveLength(22)
    expect(db.select().from(standardVersion).where(eq(standardVersion.code, 'Ed18R1')).all()[0])
      .toMatchObject({ code: 'Ed18R1', status: 'published' })
    expect(db.select().from(standardDiscipline).where(eq(standardDiscipline.code, 'ORG')).all()[0])
      .toMatchObject({ code: 'ORG', notApplicable: false })
    const [batch] = db.select().from(importBatch).where(eq(importBatch.id, goldenBatchId)).all()
    expect(batch.status).toBe('published')
    expect(batch.publishTime).toBeTruthy()
    expect(batch.publishResidualAck).toBeNull() // 无残余批次：没有勾选动作可留痕
  })

  it('未校核完成的批次不能发布（服务端拦截，不以页面状态为准）', async () => {
    const id = await uploadFixture('not-reviewed', [{ code: 'ORG 9.2.1', text: 'The Operator shall test publish gating.' }])
    const err = await $fetch(`/api/import/batches/${id}/publish`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect((err as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(err)).toContain('待校核')
    expect(useDb().select().from(importBatch).where(eq(importBatch.id, id)).all()[0].status).toBe('parsed')
  })

  it('已发布批次不能再次发布；重复导入同一文件被散列查重拦下，差异报告可用且不覆盖（验收 1、3）', async () => {
    const err = await $fetch(`/api/import/batches/${goldenBatchId}/publish`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect((err as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(err)).toContain('已发布过')

    const again = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
    expect(again).toMatchObject({ status: 'duplicate', existing: { id: goldenBatchId } })
    const diff = await $fetch<DiffReport>(`/api/import/batches/${goldenBatchId}/diff`)
    expect(diff).toMatchObject({ versionCode: 'Ed18R1', disciplineCode: 'ORG', added: [], conflicts: 77 })
    expect(useDb().select().from(auditItem).where(eq(auditItem.versionCode, 'Ed18R1')).all()).toHaveLength(77)
  })
})

describe('T4 发布入库：知悉勾选（D4）与碰撞拦截（ITEM-07/08）', () => {
  it('有残余的批次：不勾「已知悉」被 400 拦截；勾选后发布成功且勾选留痕（验收 2）', async () => {
    const id = await uploadFixture('residual-ack', [
      { code: 'ORG 9.1.1', text: 'The Operator shall be checked for residual ack item 1.' },
      { code: 'ORG 9.1.2', text: 'The Operator shall be checked for residual ack item 2.' },
      { code: 'ORG 9.1.3', text: 'The Operator shall be checked for residual ack item 3.', brokenFive: true },
    ])
    await reviewAll(id) // 处置残余（忽略+原因）并确认

    const preview = await $fetch<PublishPreview>(`/api/import/batches/${id}/publish`)
    // 五选一残缺（2 段）被解析器逐行报残余：1 条条款带 2 行残余
    expect(preview).toMatchObject({ ready: true, residualRows: 2, openResidualRows: 0, residualIgnored: 2, libraryCount: 77, collisionCount: 0 })

    const err = await $fetch(`/api/import/batches/${id}/publish`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect((err as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(err)).toContain('已知悉未识别残余')

    const outcome = await $fetch<PublishOutcome>(`/api/import/batches/${id}/publish`, {
      method: 'POST', body: { residualAcknowledged: true },
    })
    expect(outcome.status).toBe('published')
    expect(outcome.summary!.itemsPublished).toBe(3)
    expect(useDb().select().from(importBatch).where(eq(importBatch.id, id)).all()[0].publishResidualAck).toBe(true)
  })

  it('与现行重叠：发布被拦截并返回差异报告（新增/独有/修订对照），不写任何数据；显式覆盖后才更新（验收 1）', async () => {
    const revisedText = 'The Operator shall have a management system (batch-C overwrite).'
    const id = await uploadFixture('collision', [
      { code: 'ORG 1.1.1', text: revisedText }, // 与现行重叠（现行=真实分册正文）
      { code: 'ORG 9.9.9', text: 'The Operator shall be a newly added clause.' }, // 现行没有
    ])
    await reviewAll(id)

    const outcome = await $fetch<PublishOutcome>(`/api/import/batches/${id}/publish`, { method: 'POST', body: {} })
    expect(outcome.status).toBe('collision')
    const diff = outcome.diff!
    expect(diff.conflicts).toBe(1)
    expect(diff.added).toEqual(['ORG 9.9.9'])
    expect(diff.revised).toHaveLength(1)
    expect(diff.revised[0].code).toBe('ORG 1.1.1')
    const textChange = diff.revised[0].changed.find((c) => c.label === '标准要求')
    expect(textChange?.new).toBe(revisedText)
    expect(textChange?.old).toMatch(/^The Operator shall have a management system/) // 真实分册的正文

    // 拦截后什么都没写：条款数不变、正文未变、批次仍是已解析
    const db = useDb()
    expect(db.select().from(auditItem).where(eq(auditItem.versionCode, 'Ed18R1')).all()).toHaveLength(80) // 77 + 9.1.x 3 条
    expect(db.select().from(auditItem).where(and(eq(auditItem.code, 'ORG 1.1.1'), eq(auditItem.versionCode, 'Ed18R1'))).all()[0].textEn)
      .not.toBe(revisedText)
    expect(db.select().from(importBatch).where(eq(importBatch.id, id)).all()[0].status).toBe('parsed')

    const ok = await $fetch<PublishOutcome>(`/api/import/batches/${id}/publish`, {
      method: 'POST', body: { overwrite: true },
    })
    expect(ok.status).toBe('published')
    expect(ok.summary).toMatchObject({ itemsPublished: 2, overwritten: 1 })
    expect(db.select().from(auditItem).where(and(eq(auditItem.code, 'ORG 1.1.1'), eq(auditItem.versionCode, 'Ed18R1'))).all()[0].textEn)
      .toBe(revisedText)
    expect(db.select().from(auditItem).where(and(eq(auditItem.code, 'ORG 9.9.9'), eq(auditItem.versionCode, 'Ed18R1'))).all()).toHaveLength(1)
  })
})

describe('T4 差异报告与事务回滚', () => {
  it('差异报告三种成分齐全：修订（新旧对照）、批次新增、现行独有', async () => {
    const id = await uploadFixture('diff-report', [
      { code: 'ORG 9.1.1', text: 'The Operator shall be checked for diff report item 1 (changed).' }, // 与现行（ack 批次入库的值）不同 → 修订
      { code: 'ORG 9.1.2', text: 'The Operator shall be checked for residual ack item 2.' }, // 与现行一致 → 不变
      { code: 'ORG 9.1.7', text: 'The Operator shall be a diff-report-only clause.' }, // 现行没有 → 新增
    ])
    await reviewAll(id)
    const diff = await $fetch<DiffReport>(`/api/import/batches/${id}/diff`)
    expect(diff.added).toContain('ORG 9.1.7')
    expect(diff.removed).toContain('ORG 1.1.1') // 现行独有（真实分册条款不在本批次）
    expect(diff.removed).toContain('ORG 9.9.9')
    const rev = diff.revised.find((r) => r.code === 'ORG 9.1.1')
    expect(rev).toBeDefined()
    const textChange = rev!.changed.find((c) => c.label === '标准要求')
    expect(textChange?.old).toBe('The Operator shall be checked for residual ack item 1.')
    expect(textChange?.new).toContain('(changed)')
    expect(diff.unchanged).toBe(1) // ORG 9.1.2 与现行一致
  })

  it('批内重复编号：预检直接拒绝（400 可读原因），不产生任何库内残留；修正后可重新发布（验收 3）', async () => {
    const id = await uploadFixture('rollback', [
      { code: 'ORG 8.8.8', text: 'The Operator shall survive a rollback test (first).' },
      { code: 'ORG 8.8.8', text: 'The Operator shall survive a rollback test (second).' },
    ])
    await reviewAll(id)
    const err = await $fetch(`/api/import/batches/${id}/publish`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect((err as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(err)).toContain('批次内存在重复条款编号')
    expect(rejectReason(err)).toContain('ORG 8.8.8')

    const db = useDb()
    expect(db.select().from(auditItem).where(eq(auditItem.code, 'ORG 8.8.8')).all()).toHaveLength(0)
    expect(db.select().from(maturityCriteria).where(eq(maturityCriteria.itemCode, 'ORG 8.8.8')).all()).toHaveLength(0)
    expect(db.select().from(importBatch).where(eq(importBatch.id, id)).all()[0].status).toBe('parsed')
    // 重传修复路径不被残留记录挡住：修正后（去掉重复）重新发布成功
    const fixed = await uploadFixture('rollback-fixed', [{ code: 'ORG 8.8.8', text: 'The Operator shall survive a rollback test (fixed).' }])
    await reviewAll(fixed)
    const outcome = await $fetch<PublishOutcome>(`/api/import/batches/${fixed}/publish`, { method: 'POST', body: {} })
    expect(outcome.status).toBe('published')
  })

  it('事务中途失败（测试注入点）→ 已写入的版本/子部分/条款/判据整体回滚，批次仍是已解析（验收 3）', async () => {
    // 独立子部分 7.7：事务里会真的新增子部分行，回滚后必须不留痕迹
    const id = await uploadFixture('rollback-tx', [
      { code: 'ORG 8.8.9', text: 'The Operator shall survive a mid-transaction failure.' },
    ], '7.7')
    await reviewAll(id)

    const db = useDb()
    const before = {
      items: db.select().from(auditItem).where(eq(auditItem.versionCode, 'Ed18R1')).all().length,
      subs: db.select().from(standardSubsection).where(eq(standardSubsection.versionCode, 'Ed18R1')).all().length,
      criteria: db.select().from(maturityCriteria).where(eq(maturityCriteria.versionCode, 'Ed18R1')).all().length,
    }
    // 服务层直调（与上传接口同一实现），在事务中途注入失败——API 层不接受这个参数，客户端无法注入
    let caught: unknown = null
    try {
      publishBatch(id, { interruptTx: () => { throw new Error('模拟事务中途失败') } })
    } catch (e) { caught = e }
    expect((caught as Error | null)?.message).toContain('模拟事务中途失败')
    expect(db.select().from(auditItem).where(eq(auditItem.code, 'ORG 8.8.9')).all()).toHaveLength(0)
    expect(db.select().from(standardSubsection).where(and(
      eq(standardSubsection.disciplineCode, 'ORG'), eq(standardSubsection.code, '7.7'))).all()).toHaveLength(0)
    expect(db.select().from(auditItem).where(eq(auditItem.versionCode, 'Ed18R1')).all().length).toBe(before.items)
    expect(db.select().from(standardSubsection).where(eq(standardSubsection.versionCode, 'Ed18R1')).all().length).toBe(before.subs)
    expect(db.select().from(maturityCriteria).where(eq(maturityCriteria.versionCode, 'Ed18R1')).all().length).toBe(before.criteria)
    expect(db.select().from(importBatch).where(eq(importBatch.id, id)).all()[0].status).toBe('parsed')

    // 不注入失败时同一批次正常发布成功（注入点不干扰正常路径）
    const fixed = await $fetch<PublishOutcome>(`/api/import/batches/${id}/publish`, { method: 'POST', body: {} })
    expect(fixed.status).toBe('published')
  })
})

describe('T4 PDF（便携文档格式）交叉校验（漏条款验证器，真实 Ed17 夹具）', () => {
  it('两本真实 Ed17 PDF（便携文档格式）：编号清单与库内条款双向比对，版本差异如实呈现（验收 4）', { timeout: 180_000 }, async () => {
    const fd = new FormData()
    fd.append('files', new Blob([readFileSync(ED17_MAIN)]), 'ISM-17-EN.pdf')
    fd.append('files', new Blob([readFileSync(ED17_MATURITY)]), 'ISM-Ed.17-Maturity-Assessment-Ed-03.1.pdf')
    const report = await $fetch<PdfCheckReport>('/api/standard/pdf-check', { method: 'POST', body: fd })

    expect(report.versionCode).toBe('Ed18R1')
    expect(report.files).toHaveLength(2)
    expect(report.files[0]).toMatchObject({ fileName: 'ISM-17-EN.pdf', pages: ED17_MAIN_PAGES })
    expect(report.files[1]).toMatchObject({ fileName: 'ISM-Ed.17-Maturity-Assessment-Ed-03.1.pdf', pages: ED17_MATURITY_PAGES })
    expect(report.pdfCodeCount).toBe(ED17_UNION_CODES)
    // 库内条款数 = 77（真实分册）+ 3（ack 批次）+ 1（9.9.9 覆盖发布新增）+ 1（8.8.8 修正重发）+ 1（8.8.9 注入测试后的正常发布）= 83
    expect(report.libraryCodeCount).toBe(83)
    // 双向清单互为完备：每个编号恰好落在「一致 / 仅 PDF / 仅库内」之一
    expect(report.matched + report.missingInPdf.length).toBe(report.libraryCodeCount)
    expect(report.matched + report.missingInLibrary.length).toBe(report.pdfCodeCount)
    expect(report.matched).toBeGreaterThan(0)
    // 库内真实分册的条款不在 Ed17 清单里才可能是漏条款候选；Ed17 与 Ed18 的差异如实进入报告
    expect(report.missingInLibrary.some((c) => c.startsWith('ORG '))).toBe(true) // Ed17 ORG 81 条 vs Ed18 77 条，必有 Ed17 独有编号
    expect(report.missingInLibrary.some((c) => !c.startsWith('ORG '))).toBe(true) // 其余专业不在演示库内，全部如实列出
  })

  it('没带文件或非 PDF（便携文档格式）内容 → 明确的 400 提示', async () => {
    const empty = await $fetch('/api/standard/pdf-check', { method: 'POST', body: new FormData() }).catch((e: unknown) => e)
    expect(empty).toBeInstanceOf(FetchError)
    expect((empty as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(empty)).toContain('缺少 PDF')

    const bad = new FormData()
    bad.append('files', new Blob([Buffer.from('not a pdf')]), 'broken.pdf')
    const err = await $fetch('/api/standard/pdf-check', { method: 'POST', body: bad }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect((err as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(err)).toContain('无法读取')
  })
})
