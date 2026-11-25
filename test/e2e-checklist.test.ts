// 标准检查单受控化的接口层端到端测试（M1（里程碑 1）工单 06）：
// 生成动作、22 张 / 77 条与派生接口逐组比对、查询接口（列表 / 详情 / 版本 / 检查项）、权限（403 / 401）、
// 入参校验（400 / 404）、幂等、冻结标记，以及状态接口「待生成或需更新数」与生成用同一个比较——
// 用直接改测试库的值模拟覆盖发布（先确认服务进程读的就是同一个库文件，再用服务端响应作证）。
// 路由先后实证：/api/checklists/standard/status 与 /api/checklists/standard/sync 是静态段，
// 与参数段 /api/checklists/[id] 并存——用例断言两者各自按本路由响应（状态码 200、返回本接口的形状），
// 没有被 [id] 当成标识接走（那会是 400「检查单标识必须是正整数」）。
//
// 期望值来自独立真值源：Python 基准 JSON（JavaScript 对象表示法）（77 条九字段）与发布摘要的已知组单计数（22 组）。
// 隔离约定同既有端到端文件：只用 data/test-m1-checklist 前缀的专属库与存档目录，结束时比对真实存档与开发库快照。
// 库、种子、服务与登录的引导收在 test/helpers/api-session.ts 的 setupSeededServer 里，在文件顶层 await 它。
// 后面的工单（07—11）都往这个文件里增补用例。
import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { FetchError } from 'ofetch'
import { eq } from 'drizzle-orm'
import { auditItem } from '../server/db/schema'
import type { ChecklistDetail, ChecklistListRow, ChecklistVersionItemsResult } from '../server/utils/checklist-query-service'
import type { ChecklistGroup } from '../server/utils/item-library-service'
import { apiFetch, apiRequest, clearSession, loginAs, setupSeededServer } from './helpers/api-session'
import { createTestIsolation } from './helpers/test-isolation'

const TEST_DB = 'data/test-m1-checklist.db'
const TEST_UPLOADS = 'data/test-m1-checklist-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'

/** 独立真值源：Python 基准（顶层数组，77 条九字段），按显示编号建索引 */
const spike = JSON.parse(readFileSync('.scratch/spike-org-result.json', 'utf-8')) as {
  code: string; text: string; nature: string; markers: string[]; actions: string[]
  guidance: string | null
  maturity?: { desired?: string; suitability?: string; tiers?: { level: string; items: { seq: string; text: string }[] }[] } | null
}[]
const spikeByCode = new Map(spike.map((x) => [`ORG ${x.code}`, x]))
/** 已知正确值：真实分册的组单 22 组、条款 77 条 */
const GOLDEN_GROUPS = 22
const GOLDEN_ITEMS = 77

// 测试隔离辅助（白名单前缀 data/test-m1-checklist）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m1-checklist')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 引导：清掉上一次留下的专属库与存档目录，专属库跑完整条迁移链、装入种子，起真实构建的服务，
// 服务起来后以演示管理员真实登录；返回装好种子的专属库句柄——用例直接改测试库时用（与服务进程同一个库文件）
const { db } = await setupSeededServer({ dbPath: TEST_DB, uploadsPath: TEST_UPLOADS, isolationPrefix: 'data/test-m1-checklist' })

const uploadFile = async (name: string, data: Buffer) => {
  const fd = new FormData()
  fd.append('file', new Blob([data]), name)
  return apiFetch<{ status: string; batchId?: number; existing?: { id: number } }>('/api/import/upload', { method: 'POST', body: fd })
}
const reviewUrl = (id: number) => `/api/import/batches/${id}/review`
/** 把一个批次的全部条款推进到「已校核」：逐条处置残余（忽略+原因）并批量确认 */
async function reviewAll(batchId: number) {
  const ov = await apiFetch<{ items: { id: number }[] }>(reviewUrl(batchId))
  for (const it of ov.items) {
    const d = await apiFetch<{ residuals: { index: number; disposition: unknown }[] }>(`${reviewUrl(batchId)}/${it.id}`)
    for (const r of d.residuals) {
      if (!r.disposition)
        await apiFetch(`${reviewUrl(batchId)}/${it.id}/residuals`, { method: 'POST', body: { index: r.index, action: 'ignored', note: '测试处置：已对照原件核对' } })
    }
  }
  await apiFetch(`${reviewUrl(batchId)}/confirm-batch`, { method: 'POST', body: {} })
}
const rejectReason = (e: unknown) => JSON.stringify((e as FetchError<any>).data)

describe('M1（里程碑 1）工单 06 数据准备：发布真实分册', () => {
  it('发布真实 ORG（组织）分册 → 77 条入库（分组 22 组）', async () => {
    const golden = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
    expect(golden.status).toBe('created')
    await reviewAll(golden.batchId!)
    const pub = await apiFetch(`/api/import/batches/${golden.batchId}/publish`, { method: 'POST', body: {} })
    expect(pub).toMatchObject({ status: 'published' })
  })
})

describe('M1（里程碑 1）工单 06：路由先后实证与生成', () => {
  it('静态段不被参数段接走：status / sync 各自按本路由响应（生成前 22 组待生成）', async () => {
    // 若被 /api/checklists/[id] 接走，这里会是 400「检查单标识必须是正整数」
    const res = await apiRequest('/api/checklists/standard/status')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ publishedGroups: GOLDEN_GROUPS, generated: 0, pending: GOLDEN_GROUPS })

    const syncRes = await apiRequest('/api/checklists/standard/sync', { method: 'POST' })
    expect(syncRes.status).toBe(200)
    expect(await syncRes.json()).toEqual({ created: GOLDEN_GROUPS, updated: 0, unchanged: 0 })
  })

  it('生成后：22 张受控检查单、检查项合计 77 条，与派生接口 /api/standard/checklists 逐组一致', async () => {
    const controlled = await apiFetch<{ total: number; items: ChecklistListRow[] }>('/api/checklists?kind=standard&size=100')
    expect(controlled.total).toBe(GOLDEN_GROUPS)
    expect(controlled.items.reduce((s, r) => s + r.itemCount, 0)).toBe(GOLDEN_ITEMS)
    const derived = await apiFetch<{ total: number; groups: ChecklistGroup[] }>('/api/standard/checklists')
    expect(derived.total).toBe(GOLDEN_GROUPS)
    // 逐组比对：编号、当前标准版本与检查项数
    const byCode = new Map(controlled.items.map((r) => [r.code, r]))
    for (const g of derived.groups) {
      const row = byCode.get(`${g.disciplineCode} ${g.subsectionCode}`)
      expect(row, `缺少受控检查单 ${g.disciplineCode} ${g.subsectionCode}`).toBeDefined()
      expect(row!.itemCount).toBe(g.itemCount)
      expect(row!.standardVersion).toBe(g.versionCode)
      expect(row!.effectiveRevisionNo).toBe(1)
      expect(row!.latestRevisionStatus).toBe('effective')
    }
  })

  it('详情与检查项：版本清单、冻结标记、签名口径内容与 Python 基准一致', async () => {
    const list = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?kind=standard&q=ORG 1.1&size=10')
    const row = list.items.find((r) => r.code === 'ORG 1.1')!
    expect(row).toBeDefined()
    const detail = await apiFetch<ChecklistDetail>(`/api/checklists/${row.id}`)
    expect(detail.versions).toEqual([
      expect.objectContaining({ revisionNo: 1, status: 'effective', itemCount: 4 }),
    ])
    const versions = await apiFetch<{ total: number; items: { revisionNo: number }[] }>(`/api/checklists/${row.id}/versions`)
    expect(versions.items.map((v) => v.revisionNo)).toEqual([1])

    const items = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${row.id}/versions/1/items`)
    expect(items.version).toMatchObject({ revisionNo: 1, status: 'effective', frozen: true, itemCount: 4 })
    expect(items.version.scope).toEqual({ standardVersion: 'Ed18R1', disciplines: ['ORG'], subsection: '1.1' })
    expect(items.items.map((i) => i.code)).toEqual(['ORG 1.1.1', 'ORG 1.1.2', 'ORG 1.1.3', 'ORG 1.1.4'])
    expect(items.items.every((i) => i.frozen && i.sourceType === 'standard')).toBe(true)
    // 内容与基准一致（签名口径九项里的代表性字段；判据清单含档名 / 序号 / 文本）
    const first = items.items[0]!
    const truth = spikeByCode.get('ORG 1.1.1')!
    expect(first.content).toMatchObject({
      textEn: truth.text, textZh: null, nature: truth.nature,
      guidance: truth.guidance, actions: truth.actions, markers: truth.markers,
      maturityDesired: truth.maturity?.desired ?? null,
      maturitySuitability: truth.maturity?.suitability ?? null,
    })
    expect(first.content!.criteria).toEqual(
      truth.maturity!.tiers!.flatMap((t) => t.items.map((i) => ({ tierLevel: t.level, seq: i.seq, text: i.text }))))
  })
})

describe('M1（里程碑 1）工单 06：权限与幂等', () => {
  it('生成接口需 standard.checklist.sync：审计员 403、未登录 401（查询接口未登录也是 401）', async () => {
    await loginAs('zhangzhiming') // 审计员：只有自制检查单的编制权
    const forbidden = await apiFetch('/api/checklists/standard/sync', { method: 'POST' }).catch((e: unknown) => e)
    expect(forbidden).toBeInstanceOf(FetchError)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbidden)).toContain('生成与更新标准检查单')

    clearSession()
    const unauth = await apiFetch('/api/checklists/standard/sync', { method: 'POST' }).catch((e: unknown) => e)
    expect(unauth).toBeInstanceOf(FetchError)
    expect((unauth as FetchError<any>).statusCode).toBe(401)
    const unauthList = await apiFetch('/api/checklists?kind=standard').catch((e: unknown) => e)
    expect((unauthList as FetchError<any>).statusCode).toBe(401)

    await loginAs('admin')
  })

  it('幂等：再生成一次不新增检查单、版本或事件', async () => {
    expect(await apiFetch('/api/checklists/standard/sync', { method: 'POST' })).toEqual({ created: 0, updated: 0, unchanged: GOLDEN_GROUPS })
    const again = await apiFetch<{ total: number; items: ChecklistListRow[] }>('/api/checklists?kind=standard&size=100')
    expect(again.total).toBe(GOLDEN_GROUPS)
    expect(again.items.every((r) => r.effectiveRevisionNo === 1)).toBe(true)
  })
})

describe('M1（里程碑 1）工单 06：状态接口与生成用同一个比较', () => {
  it('直接改测试库模拟覆盖发布：需更新 1 张 → 生成出新版本 → 回到 0；历史版本显示生成时的内容', async () => {
    // 先确认服务进程读的是同一个库文件：直接改一条条款的指导材料，服务端条款详情立即能看到新值
    const sentinel = 'Sentinel guidance written directly to the test database (simulating overwrite publish).'
    db.update(auditItem).set({ guidance: sentinel })
      .where(eq(auditItem.code, 'ORG 1.1.1')).run()
    const hit = await apiFetch<{ items: { id: number; code: string }[] }>('/api/standard/items?q=ORG 1.1.1&size=10')
    const id = hit.items.find((i) => i.code === 'ORG 1.1.1')!.id
    const detail = await apiFetch<{ guidance: string | null }>(`/api/standard/items/${id}`)
    expect(detail.guidance).toBe(sentinel) // 同一个库文件：直写的值服务端读得到

    // 状态接口显示需更新 1 张（与生成用同一个比较）
    expect(await apiFetch('/api/checklists/standard/status')).toEqual({ publishedGroups: GOLDEN_GROUPS, generated: GOLDEN_GROUPS - 1, pending: 1 })

    // 生成 → ORG 1.1 出第 2 版并生效、第 1 版转历史；状态回到 0
    expect(await apiFetch('/api/checklists/standard/sync', { method: 'POST' })).toEqual({ created: 0, updated: 1, unchanged: GOLDEN_GROUPS - 1 })
    expect(await apiFetch('/api/checklists/standard/status')).toEqual({ publishedGroups: GOLDEN_GROUPS, generated: GOLDEN_GROUPS, pending: 0 })

    const list = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?kind=standard&q=ORG 1.1&size=10')
    const row = list.items.find((r) => r.code === 'ORG 1.1')!
    expect(row.effectiveRevisionNo).toBe(2)
    const versions = await apiFetch<{ items: { revisionNo: number; status: string }[] }>(`/api/checklists/${row.id}/versions`)
    expect(versions.items).toEqual([
      expect.objectContaining({ revisionNo: 2, status: 'effective' }),
      expect.objectContaining({ revisionNo: 1, status: 'historical' }),
    ])

    // 冻结：第 1 版的检查项仍是生成时的内容（指导材料是基准原文），第 2 版是新值
    const v1 = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${row.id}/versions/1/items`)
    const v2 = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${row.id}/versions/2/items`)
    expect(v1.version).toMatchObject({ status: 'historical', frozen: true })
    expect(v2.version).toMatchObject({ status: 'effective', frozen: true })
    expect(v1.items.find((i) => i.code === 'ORG 1.1.1')!.content!.guidance).toBe(spikeByCode.get('ORG 1.1.1')!.guidance)
    expect(v2.items.find((i) => i.code === 'ORG 1.1.1')!.content!.guidance).toBe(sentinel)
  })
})

describe('M1（里程碑 1）工单 06：查询接口的入参校验', () => {
  it('入参不合法 400（种类 / 标识 / 修订号），不存在 404（检查单 / 版本）', async () => {
    const badKind = await apiFetch('/api/checklists?kind=bogus').catch((e: unknown) => e)
    expect((badKind as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badKind)).toContain('种类筛选值不合法')

    const badId = await apiFetch('/api/checklists/abc').catch((e: unknown) => e)
    expect((badId as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badId)).toContain('检查单标识必须是正整数')

    const absent = await apiFetch('/api/checklists/999999').catch((e: unknown) => e)
    expect((absent as FetchError<any>).statusCode).toBe(404)
    expect(rejectReason(absent)).toContain('不存在')

    const absentVersions = await apiFetch('/api/checklists/999999/versions').catch((e: unknown) => e)
    expect((absentVersions as FetchError<any>).statusCode).toBe(404)

    const badRevision = await apiFetch('/api/checklists/1/versions/0/items').catch((e: unknown) => e)
    expect((badRevision as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badRevision)).toContain('修订号必须是正整数')

    const absentRevision = await apiFetch('/api/checklists/1/versions/99/items').catch((e: unknown) => e)
    expect((absentRevision as FetchError<any>).statusCode).toBe(404)
    expect(rejectReason(absentRevision)).toContain('没有第 99 版')
  })
})

afterAll(() => {
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})
