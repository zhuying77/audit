// API（应用程序接口）端到端测试（工单 T2 验收）：上传 → 批次 → 预览链路
// 期望值来自独立真值源：真实 ORG（组织）分册的已知散列值与 Python spike（原型验证）基准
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

const TEST_DB = 'data/test-e2e.db'
const TEST_UPLOADS = 'data/test-e2e-uploads'
const REAL_UPLOADS = 'data/uploads'
const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'

/** 已知正确值：由 Python 标准库独立计算的真实分册 SHA-256（安全散列算法 256 位） */
const GOLDEN_SHA256 = '0f43ebc01157e711a4141cf29825c00129e5484bbc4b88b1113a57d26b9a0ee3'
/** 已知正确值：spike 基准中 ORG（组织）分册的子部分码共 22 个，自 1.1 至 4.3 */
const SUBSECTION_COUNT = 22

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

afterAll(() => {
  // 测试期间真实存档目录不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
})

describe('T2 受控导入 API（应用程序接口）端到端', () => {
  it('.doc（Word 97-2003 二进制）被拒，且拒绝理由是完整的中文提示（D2）', async () => {
    const err = await uploadFile('old-format.doc', Buffer.from('fake')).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect(err).toMatchObject({ statusCode: 400 })
    const body = (err as FetchError<any>).data
    const reason = JSON.stringify(body)
    expect(reason).toContain('已拒绝 .doc')
    expect(reason).toContain('请先用 Word 另存为 .docx')
  })

  it('上传真实 ORG（组织）分册 → 批次、逐条结果、存档一次写全（验收 1）', async () => {
    const res = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX), {
      importer: '客户端伪造的导入人', versionCode: 'FAKE',
    })
    expect(res.status).toBe('created')
    expect(res.stats).toMatchObject({ provisionCount: 77, fillRate: 1, residualCount: 0, annexCount: 0 })

    const detail = await $fetch<any>(`/api/import/batches/${res.batchId}`)
    // 留痕字段由服务端给定，客户端表单里的伪造值不生效
    expect(detail.batch).toMatchObject({ fileName: 'ism-org-en.docx', versionCode: 'Ed18R1', importer: '演示账号' })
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
      existing: { id, fileName: 'ism-org-en.docx', importTime: expect.any(String), importer: '演示账号' },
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
