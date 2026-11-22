// API（应用程序接口）端到端测试（T2 验收）：上传→批次→预览链路，含 .doc 拒绝与重复哈希两分支
// 期望值来自独立真值源：Python spike（原型验证）基准（77 条款/四数字）
// 注意：@nuxt/test-utils 的 setup 必须在文件顶层调用（内部挂 vitest 钩子），不能放 beforeAll
import { readFileSync, rmSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils/e2e'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../server/db'

const TEST_DB = 'data/test-e2e.db'
const GOLDEN_DOCX = readFileSync('materials/standards/ism-ed18-checklist/ism-org-en.docx')

for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) rmSync(f, { force: true })
rmSync('data/uploads', { recursive: true, force: true })
process.env.DATABASE_URL = TEST_DB
migrate(useDb(TEST_DB), { migrationsFolder: 'server/db/migrations' })

await setup({ build: true, env: { DATABASE_URL: TEST_DB } })

async function uploadFile(name: string, data: Buffer) {
  const fd = new FormData()
  fd.append('file', new Blob([data]), name)
  return $fetch<any>('/api/import/upload', { method: 'POST', body: fd })
}

describe('T2 受控导入 API 端到端', () => {
  it('.doc（Word 97-2003 二进制）被拒并提示转换（D2）', async () => {
    await expect(uploadFile('old-format.doc', Buffer.from('fake'))).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: expect.stringContaining('.docx'),
    })
  })

  it('上传真实 ORG（组织）分册 → 存档+批次+解析一气呵成（验收 1）', async () => {
    const res = await uploadFile('ism-org-en.docx', GOLDEN_DOCX)
    expect(res.status).toBe('created')
    expect(res.stats.provisionCount).toBe(77)
    expect(res.stats.fillRate).toBe(1)
    expect(res.stats.residualCount).toBe(0)
    expect(res.stats.annexCount).toBe(0)

    const detail = await $fetch<any>(`/api/import/batches/${res.batchId}`)
    expect(detail.batch.fileName).toBe('ism-org-en.docx')
    expect(detail.batch.versionCode).toBe('Ed18R1')
    expect(detail.subsections.length).toBeGreaterThanOrEqual(15)
    expect(detail.subsections.reduce((s: number, x: any) => s + x.count, 0)).toBe(77)

    const page = await $fetch<any>(`/api/import/batches/${res.batchId}/items?subsection=1.1`)
    expect(page.items.length).toBeGreaterThan(0)
    expect(page.items[0].code).toBe('ORG 1.1.1')
    expect(page.items[0].provision.maturity.tiers).toHaveLength(3)
  })

  it('重复上传同一文件 → 识别为重复并指向已有批次（验收 3）', async () => {
    const again = await uploadFile('改名再传.docx', GOLDEN_DOCX)
    expect(again.status).toBe('duplicate')
    expect(again.existing.id).toBeGreaterThan(0)
    expect(again.existing.fileName).toBe('ism-org-en.docx') // 指向最早入库的批次
  })
}, 300_000)
