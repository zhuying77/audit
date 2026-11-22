// API（应用程序接口）端到端测试（工单 T2、T3 验收）：上传 → 批次 → 预览 → 人工校核
// 期望值来自独立真值源：真实 ORG（组织）分册的已知散列值与段落行数、Python 基准、构造样本的已知形态
//
// 隔离约定（重要）：测试只使用 data/test-e2e 前缀的专属库与存档目录，清理函数带路径白名单；
// 并在结束时比对真实存档目录 data/uploads 的快照，证明测试没有触碰它。
// @nuxt/test-utils 的 setup 必须在文件顶层调用（内部挂 vitest 钩子），不能放进 beforeAll。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils/e2e'
import { FetchError } from 'ofetch'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../server/db'
import { FIVE, buildDocx, headRows, main, p, subsectionHeading, tc, tr } from './helpers/docx-fixture'

const TEST_DB = 'data/test-e2e.db'
const TEST_UPLOADS = 'data/test-e2e-uploads'
const REAL_UPLOADS = 'data/uploads'
const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'

/** 已知正确值：由 Python 标准库独立计算的真实分册 SHA-256（安全散列算法 256 位） */
const GOLDEN_SHA256 = '0f43ebc01157e711a4141cf29825c00129e5484bbc4b88b1113a57d26b9a0ee3'
/** 已知正确值：基准中 ORG（组织）分册的子部分码共 22 个，自 1.1 至 4.3 */
const SUBSECTION_COUNT = 22
/** 已知正确值：首次读文件时 Python 脚本独立抽取到 ORG 1.1.1 一条条款占 48 个非空段落 */
const ORG_1_1_1_SOURCE_LINES = 48
/** 演示版的操作人由服务端给定（规格：导入/校核/发布为同一演示账号） */
const DEMO_ACTOR = '演示账号'

/** 只清理测试专属路径；路径白名单，防止误删真实存档或数据库 */
function removeTestPath(p: string) {
  if (!p.startsWith('data/test-e2e')) throw new Error(`拒绝清理非测试专属路径：${p}`)
  rmSync(p, { recursive: true, force: true })
}

/** 目录内各文件的散列快照；目录不存在返回 null */
function snapshot(dir: string): Record<string, string> | null {
  if (!existsSync(dir)) return null
  const out: Record<string, string> = {}
  for (const f of readdirSync(dir).sort()) {
    const full = `${dir}/${f}`
    if (statSync(full).isFile()) out[f] = createHash('sha256').update(readFileSync(full)).digest('hex')
  }
  return out
}

const realUploadsBefore = snapshot(REAL_UPLOADS)

for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) removeTestPath(f)
removeTestPath(TEST_UPLOADS)
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = TEST_UPLOADS
migrate(useDb(TEST_DB), { migrationsFolder: 'server/db/migrations' })

await setup({ build: true, env: { DATABASE_URL: TEST_DB, UPLOAD_DIR: TEST_UPLOADS } })

async function uploadFile(name: string, data: Buffer, extra: Record<string, string> = {}) {
  const fd = new FormData()
  fd.append('file', new Blob([data]), name)
  for (const [k, v] of Object.entries(extra)) fd.append(k, v)
  return $fetch<any>('/api/import/upload', { method: 'POST', body: fd })
}

/** 保证测试库中存在真实分册的批次，返回其编号（各用例自包含，不依赖执行顺序） */
async function ensureGoldenBatch(): Promise<number> {
  const res = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
  return res.status === 'created' ? res.batchId : res.existing.id
}
const reviewUrl = (batchId: number) => `/api/import/batches/${batchId}/review`
const rejectReason = (e: unknown) => JSON.stringify((e as FetchError<any>).data)

afterAll(() => {
  // 测试期间真实存档目录不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
})

describe('T2 受控导入 API（应用程序接口）端到端', () => {
  it('.doc（Word 97-2003 二进制）被拒，且拒绝理由是完整的中文提示（D2）', async () => {
    const err = await uploadFile('old-format.doc', Buffer.from('fake')).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect(err).toMatchObject({ statusCode: 400 })
    expect(rejectReason(err)).toContain('已拒绝 .doc')
    expect(rejectReason(err)).toContain('请先用 Word 另存为 .docx')
  })

  it('上传真实 ORG（组织）分册 → 批次、逐条结果、存档一次写全（验收 1）', async () => {
    const res = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX), {
      importer: '客户端伪造的导入人', versionCode: 'FAKE',
    })
    expect(res.status).toBe('created')
    expect(res.stats).toMatchObject({ provisionCount: 77, fillRate: 1, residualCount: 0, annexCount: 0 })

    const detail = await $fetch<any>(`/api/import/batches/${res.batchId}`)
    // 留痕字段由服务端给定，客户端表单里的伪造值不生效
    expect(detail.batch).toMatchObject({ fileName: 'ism-org-en.docx', versionCode: 'Ed18R1', importer: DEMO_ACTOR })
    // 存档：路径已入库、文件确实存在
    expect(detail.batch.uploadPath).toContain('test-e2e-uploads')
    expect(detail.archiveExists).toBe(true)
    // 存档即原件：字节级完全相等（不依赖散列实现，也不经过任何手抄的值）
    expect(readFileSync(detail.batch.uploadPath).equals(readFileSync(GOLDEN_DOCX))).toBe(true)
    // 库中记录的散列是原件的散列，且等于 Python 标准库独立算出的已知值
    expect(detail.batch.fileHash).toBe(createHash('sha256').update(readFileSync(GOLDEN_DOCX)).digest('hex'))
    expect(detail.batch.fileHash).toBe(GOLDEN_SHA256)
    // 存档只落在测试专属目录
    expect(detail.batch.uploadPath.startsWith(`${TEST_UPLOADS}/`)).toBe(true)
  })

  it('预览按子部分码精确分组，自 1.1 至 4.3（验收 4）', async () => {
    const id = await ensureGoldenBatch()
    const detail = await $fetch<any>(`/api/import/batches/${id}`)
    const codes = detail.subsections.map((s: any) => s.code)
    expect(codes).toHaveLength(SUBSECTION_COUNT)
    expect(codes[0]).toBe('1.1')
    expect(codes[codes.length - 1]).toBe('4.3')
    expect(detail.subsections.reduce((s: number, x: any) => s + x.count, 0)).toBe(77)

    const sub = detail.subsections.find((s: any) => s.code === '1.1')
    const page = await $fetch<any>(`/api/import/batches/${id}/items?subsection=1.1`)
    expect(page.total).toBe(sub.count)
    expect(page.items.every((i: any) => i.provision.subsection.startsWith('1.1 '))).toBe(true)
    expect(page.items[0]).toMatchObject({ code: 'ORG 1.1.1', confidence: 'ok' })
    expect(page.items[0].provision.maturity.tiers).toHaveLength(3)
  })

  it('同一文件改名重传 → 识别为重复并指向已有批次（验收 3）', async () => {
    const id = await ensureGoldenBatch()
    const again = await uploadFile('改名再传.docx', readFileSync(GOLDEN_DOCX))
    expect(again).toEqual({
      status: 'duplicate',
      existing: { id, fileName: 'ism-org-en.docx', importTime: expect.any(String), importer: DEMO_ACTOR },
    })
  })

  it('边界：非法分页参数被夹取；不存在的批次返回 404', async () => {
    const id = await ensureGoldenBatch()
    const page = await $fetch<any>(`/api/import/batches/${id}/items?page=-1&size=0`)
    expect(page.total).toBe(77)
    expect(page.items.length).toBeGreaterThan(0)
    expect(page.items[0].code).toBe('ORG 1.1.1')

    await expect($fetch('/api/import/batches/999999')).rejects.toMatchObject({ statusCode: 404 })
    await expect($fetch('/api/import/batches/999999/items')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('T3 人工校核 API（应用程序接口）端到端', () => {
  const listItem = async (batchId: number, code: string) =>
    (await $fetch<any>(reviewUrl(batchId))).items.find((i: any) => i.code === code)
  const detailOf = (batchId: number, itemId: number) => $fetch<any>(`${reviewUrl(batchId)}/${itemId}`)

  it('概览：77 条全部待校核、置信全部正常、未处置残余 0；列表按编号顺序（验收 3）', async () => {
    const id = await ensureGoldenBatch()
    const ov = await $fetch<any>(reviewUrl(id))
    expect(ov.total).toBe(77)
    expect(ov.byStatus).toEqual({ pending: 77, confirmed: 0, corrected: 0 })
    expect(ov.byConfidence).toEqual({ ok: 77, residual: 0, structural: 0, incomplete: 0 })
    expect(ov.openResiduals).toBe(0)
    expect(ov.attentionCount).toBe(0)
    expect(ov.items.slice(0, 3).map((i: any) => i.code)).toEqual(['ORG 1.1.1', 'ORG 1.1.2', 'ORG 1.1.3'])
  })

  it('详情：含解析原值、原文段落行、无修正、待校核、可以确认', async () => {
    const id = await ensureGoldenBatch()
    const d = await detailOf(id, (await listItem(id, 'ORG 1.1.1')).id)
    expect(d.reviewStatus).toBe('pending')
    expect(d.revised).toBe(false)
    expect(d.reviewer).toBeNull()
    expect(d.confirmBlocker).toBeNull()
    expect(d.parsed.text).toMatch(/^The Operator shall have a management system/)
    expect(d.provision).toEqual(d.parsed)
    // 左侧源文：条款主表内的原文段落行，48 行，首行是条款号
    expect(d.sourceLines).toHaveLength(ORG_1_1_1_SOURCE_LINES)
    expect(d.sourceLines[0]).toBe('ORG 1.1.1')
    expect(d.sourceLines).toContain('Assessment Tool')
  })

  it('修正：改 ORG 1.1.2 的正文 → 已修正；当前值是修正值，解析原值不变；预览列表读回修正值（验收 1）', async () => {
    const id = await ensureGoldenBatch()
    const itemId = (await listItem(id, 'ORG 1.1.2')).id
    const before = await detailOf(id, itemId)
    const newText = `${before.provision.text} （人工补充的说明）`

    const saved = await $fetch<any>(`${reviewUrl(id)}/${itemId}`, {
      method: 'PATCH', body: { provision: { ...before.provision, text: newText } },
    })
    expect(saved.reviewStatus).toBe('corrected')
    expect(saved.revised).toBe(true)
    expect(saved.provision.text).toBe(newText)
    expect(saved.parsed.text).toBe(before.parsed.text) // 解析原值留痕不动
    expect(saved.reviewer).toBe(DEMO_ACTOR)
    expect(saved.reviewedAt).toEqual(expect.any(String))

    const again = await detailOf(id, itemId)
    expect(again.provision.text).toBe(newText)
    expect(again.parsed.text).toBe(before.parsed.text)

    const page = await $fetch<any>(`/api/import/batches/${id}/items?subsection=1.1`)
    const row = page.items.find((i: any) => i.code === 'ORG 1.1.2')
    expect(row.provision.text).toBe(newText)
    expect(row).toMatchObject({ revised: true, reviewStatus: 'corrected' })
  })

  it('确认：记录校核人与时间；已修正的条款确认后仍显示「已修正」（验收 3）', async () => {
    const id = await ensureGoldenBatch()
    const plain = await $fetch<any>(`${reviewUrl(id)}/${(await listItem(id, 'ORG 1.1.3')).id}/confirm`, { method: 'POST', body: {} })
    expect(plain).toMatchObject({ code: 'ORG 1.1.3', reviewStatus: 'confirmed', reviewer: DEMO_ACTOR, revised: false })
    expect(plain.reviewedAt).toEqual(expect.any(String))

    const fixed = await $fetch<any>(`${reviewUrl(id)}/${(await listItem(id, 'ORG 1.1.2')).id}/confirm`, { method: 'POST', body: {} })
    expect(fixed).toMatchObject({ code: 'ORG 1.1.2', reviewStatus: 'corrected', revised: true })
  })

  it('批量确认：其余 75 条全部确认；已是「已确认 / 已修正」的 2 条逐条报出；再确认一次不重复计数（验收 3、4）', async () => {
    const id = await ensureGoldenBatch()
    const fixedId = (await listItem(id, 'ORG 1.1.2')).id
    const plainId = (await listItem(id, 'ORG 1.1.3')).id
    // 前两个用例已把 1.1.3 确认、把 1.1.2 修正并确认——它们不是待校核状态，批量确认不处理，但会逐条报出来
    expect(await $fetch<any>(`${reviewUrl(id)}/confirm-batch`, { method: 'POST', body: {} }))
      .toEqual({
        confirmed: 75,
        skipped: [
          { id: fixedId, code: 'ORG 1.1.2', reason: '不是待校核状态' },
          { id: plainId, code: 'ORG 1.1.3', reason: '不是待校核状态' },
        ],
      })
    const ov = await $fetch<any>(reviewUrl(id))
    expect(ov.byStatus).toEqual({ pending: 0, confirmed: 76, corrected: 1 })
    expect(ov.items.every((i: any) => i.reviewStatus !== 'pending')).toBe(true)

    const again = await $fetch<any>(`${reviewUrl(id)}/confirm-batch`, { method: 'POST', body: {} })
    expect(again.confirmed).toBe(0)
    expect(again.skipped).toHaveLength(77)
    expect(again.skipped.every((s: any) => s.reason === '不是待校核状态')).toBe(true)
  })

  it('有残余的条款：未处置不能确认；补录会真的追加到字段；忽略必须写原因；处置后才能确认（验收 2、4）', async () => {
    // 现场构造一个批次（先放子部分标题，与真实分册一致）：一条正常，一条五选一只有 4 段（产生 4 行结构异常残余）
    const broken = headRows('ORG 8.1.2', 'The Operator shall be checked.')
    broken[2] = tr([tc(FIVE.slice(0, 4).map(p).join(''))])
    const up = await uploadFile('fixture-with-residuals.docx', await buildDocx(
      subsectionHeading('1.1', 'Management System Overview') + main(headRows('ORG 8.1.1', 'The Operator shall be fine.')) + main(broken)))
    expect(up.status).toBe('created')
    const id = up.batchId

    // 需关注的条款置顶
    const ov0 = await $fetch<any>(reviewUrl(id))
    expect(ov0).toMatchObject({ total: 2, attentionCount: 1, openResiduals: 4 })
    expect(ov0.byConfidence).toEqual({ ok: 1, residual: 0, structural: 1, incomplete: 0 })
    expect(ov0.items.map((i: any) => i.code)).toEqual(['ORG 8.1.2', 'ORG 8.1.1'])
    const itemId = ov0.items[0].id

    // 未处置残余：单条确认与批量确认都不放行，且说明原因
    const blocked = await $fetch(`${reviewUrl(id)}/${itemId}/confirm`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect(blocked).toMatchObject({ statusCode: 400 })
    expect(rejectReason(blocked)).toContain('还有 4 行未识别残余未处置')
    expect(await $fetch<any>(`${reviewUrl(id)}/confirm-batch`, { method: 'POST', body: {} }))
      .toEqual({ confirmed: 1, skipped: [{ id: itemId, code: 'ORG 8.1.2', reason: '还有 4 行未识别残余未处置' }] })

    // 校验：忽略必须写原因；补录必须指定字段
    const noReason = await $fetch(`${reviewUrl(id)}/${itemId}/residuals`, { method: 'POST', body: { index: 0, action: 'ignored', note: '  ' } }).catch((e: unknown) => e)
    expect(noReason).toMatchObject({ statusCode: 400 })
    expect(rejectReason(noReason)).toContain('必须填写原因')
    const noTarget = await $fetch(`${reviewUrl(id)}/${itemId}/residuals`, { method: 'POST', body: { index: 0, action: 'absorbed' } }).catch((e: unknown) => e)
    expect(noTarget).toMatchObject({ statusCode: 400 })
    expect(rejectReason(noTarget)).toContain('必须指定补到哪个字段')

    // 补录第 1 行到「审计行动」：服务端把该行追加进当前值，状态变为已修正
    const absorbed = await $fetch<any>(`${reviewUrl(id)}/${itemId}/residuals`, { method: 'POST', body: { index: 0, action: 'absorbed', target: 'actions', note: '模板行误判' } })
    expect(absorbed.openResiduals).toBe(3)
    expect(absorbed.reviewStatus).toBe('corrected')
    expect(absorbed.provision.actions).toEqual(['Do the audit thing.', 'Documented and Implemented (Conformity)'])
    expect(absorbed.parsed.actions).toEqual(['Do the audit thing.']) // 解析原值不变
    expect(absorbed.residuals[0].disposition.note).toContain('审计行动')

    // 其余 3 行忽略并写原因
    for (const index of [1, 2, 3]) {
      const r = await $fetch<any>(`${reviewUrl(id)}/${itemId}/residuals`, { method: 'POST', body: { index, action: 'ignored', note: '五选一模板段数异常，不影响条款内容' } })
      expect(r.openResiduals).toBe(3 - index)
    }
    const settled = await detailOf(id, itemId)
    expect(settled.confirmBlocker).toBeNull()
    expect(settled.residuals.every((r: any) => r.disposition !== null)).toBe(true)

    // 处置完毕后可以确认；因为有过补录修正，状态是「已修正」
    const done = await $fetch<any>(`${reviewUrl(id)}/${itemId}/confirm`, { method: 'POST', body: {} })
    expect(done).toMatchObject({ reviewStatus: 'corrected', openResiduals: 0 })
    expect((await $fetch<any>(reviewUrl(id))).byStatus).toEqual({ pending: 0, confirmed: 1, corrected: 1 })
  })

  it('校验：修正值缺必填内容 → 400；残余序号无效 → 400；不存在的条款或批次 → 404', async () => {
    const id = await ensureGoldenBatch()
    const itemId = (await listItem(id, 'ORG 1.1.4')).id
    const bad = await $fetch(`${reviewUrl(id)}/${itemId}`, { method: 'PATCH', body: { provision: { text: '只有正文' } } }).catch((e: unknown) => e)
    expect(bad).toMatchObject({ statusCode: 400 })
    expect(rejectReason(bad)).toContain('必填内容')
    expect((await detailOf(id, itemId)).reviewStatus).toBe('confirmed') // 被拒绝的修正没有生效

    const badIndex = await $fetch(`${reviewUrl(id)}/${itemId}/residuals`, { method: 'POST', body: { index: 9, action: 'ignored', note: 'x' } }).catch((e: unknown) => e)
    expect(badIndex).toMatchObject({ statusCode: 400 })
    expect(rejectReason(badIndex)).toContain('残余序号无效')

    await expect($fetch(`${reviewUrl(id)}/999999`)).rejects.toMatchObject({ statusCode: 404 })
    await expect($fetch(`${reviewUrl(id)}/999999/confirm`, { method: 'POST', body: {} })).rejects.toMatchObject({ statusCode: 404 })
    await expect($fetch(reviewUrl(999999))).rejects.toMatchObject({ statusCode: 404 })
  })
})
