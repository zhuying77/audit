// 条款库查询 + 标准检查单页的 API（应用程序接口）端到端测试（工单 T5 验收 1–3）。
// 期望值来自独立真值源：Python 基准 JSON（JavaScript 对象表示法）（77 条九字段）与发布摘要的已知组单计数。
//
// 数据准备：发布真实 ORG（组织）分册（77 条 / 22 组单）+ 一份构造样本批次（4 条挂在子部分 9.3，
// 分别控制性质 shall/should、标记 [MA]/(GM)/[SMS]、无标记与附件标记），合计库内 81 条、23 组检查单。
// 隔离约定同既有端到端文件：只用 data/test-t5 前缀的专属库与存档目录，结束时比对真实存档与开发库快照。
// M1（里程碑 1，检查单）工单 01 的登录门之后，这些接口都要求登录：专属库先装种子，服务起来后以演示管理员真实登录取得会话标识，
// 之后的请求经 test/helpers/api-session.ts 的包装自动带上它；用例的断言不变。
// @nuxt/test-utils 的 setup 必须在文件顶层调用（内部挂 vitest 钩子），不能放进 beforeAll。
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setup } from '@nuxt/test-utils/e2e'
import { FetchError } from 'ofetch'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import type { ChecklistContent, ChecklistGroup, ItemDetail, LibraryItemRow } from '../server/utils/item-library-service'
import { DEMO_ADMIN, SEEDED_AT, apiFetch, loginAs } from './helpers/api-session'
import { createTestIsolation } from './helpers/test-isolation'
import { buildDocx, drawing, headRows, main, p, subsectionHeading, tc, tr } from './helpers/docx-fixture'

const TEST_DB = 'data/test-t5.db'
const TEST_UPLOADS = 'data/test-t5-uploads'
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
/** 已知正确值：真实分册的组单 22 组（T4 发布摘要实测同值） */
const GOLDEN_GROUPS = 22
/** 构造样本的条款数（含 1 条带附件标记） */
const FIXTURE_ITEMS = 4

// 测试隔离辅助（白名单前缀 data/test-t5）
const { removeTestPath, snapshot, fileStamp } = createTestIsolation('data/test-t5')

const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) removeTestPath(f)
removeTestPath(TEST_UPLOADS)
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = TEST_UPLOADS
// 专属库：跑完整条迁移链，再装入种子（登录要有账号可登）
const testDb = useDb(TEST_DB)
migrate(testDb, { migrationsFolder: 'server/db/migrations' })
seed(testDb, SEEDED_AT)

await setup({ build: true, env: { DATABASE_URL: TEST_DB, UPLOAD_DIR: TEST_UPLOADS } })
// 登录门之后受保护接口都要会话标识：之后不带会话选项的调用都带着它。
// 服务由 setup 登记的启动钩子拉起，那个钩子在本文件顶层代码跑完之后才执行，顶层代码里发不了请求——
// 所以登录登记在它后面的启动钩子里（先登记的先执行）
beforeAll(async () => {
  await loginAs(DEMO_ADMIN)
})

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

/** 条款查询：参数用 URLSearchParams 拼（marker 多选 = 同名参数逐个追加，与页面的拼法一致） */
function itemQuery(params: Record<string, string | string[]> = {}): string {
  const qp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    for (const one of Array.isArray(v) ? v : [v]) qp.append(k, one)
  }
  return qp.toString()
}
const queryItems = async (params: Record<string, string | string[]> = {}) =>
  apiFetch<{ total: number; items: LibraryItemRow[] }>(`/api/standard/items?${itemQuery(params)}`)

// —— 数据准备：发布真实分册 + 构造样本 ——
let fixtureBatchId = 0

describe('T5 数据准备（发布两个批次作为查询数据源）', () => {
  it('发布真实 ORG（组织）分册 → 77 条入库（组单 22 组），构造样本 4 条入库（子部分 9.3）', async () => {
    const golden = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
    expect(golden.status).toBe('created')
    await reviewAll(golden.batchId!)
    const pub = await apiFetch(`/api/import/batches/${golden.batchId}/publish`, { method: 'POST', body: {} })
    expect(pub).toMatchObject({ status: 'published' })
    expect(pub.summary.checklistGroups).toHaveLength(GOLDEN_GROUPS)

    // 构造样本：性质 shall/should、标记 [MA]/(GM)/[SMS]、无标记、附件标记各一条
    const clause = (code: string, text: string, annex = false) => {
      const rows = headRows(code, text)
      if (annex) rows[5] = tr([tc(p('Guidance') + p('Refer to the IRM.') + drawing())])
      return main(rows)
    }
    const body = subsectionHeading('9.3', 'Fixture T5 Filters') +
      clause('ORG 9.1.1', 'The Operator shall maintain a marker-filter sample with [MA] and (GM) tags.') +
      clause('ORG 9.1.2', 'The Operator should consult the recommended-practice sample marked [SMS].') +
      clause('ORG 9.1.3', 'The Operator shall keep an unmarked plain sample.') +
      clause('ORG 9.1.4', 'The Operator shall archive an annex sample.', true)
    const res = await uploadFile('fixture-t5-filters.docx', await buildDocx(body))
    expect(res.status).toBe('created')
    fixtureBatchId = res.batchId!
    await reviewAll(fixtureBatchId)
    // 附件条款带来 1 行残余（已忽略处置）：发布须勾「已知悉」（D4）
    const out = await apiFetch(`/api/import/batches/${fixtureBatchId}/publish`, { method: 'POST', body: { residualAcknowledged: true } })
    expect(out).toMatchObject({ status: 'published' })

    const all = await queryItems({ size: '100' })
    expect(all.total).toBe(77 + FIXTURE_ITEMS)
  })
})

describe('T5 条款查询：多维筛选组合', () => {
  it('全量查询：条数正确、按（专业, 编号自然序）排序——ORG（组织）1.2.1 排在 1.10.x 之前', async () => {
    const all = await queryItems({ size: '100' })
    expect(all.total).toBe(81)
    expect(all.items).toHaveLength(81)
    expect(all.items[0]!.code).toBe('ORG 1.1.1')
    // 独立于实现的真值排序：把编号拆成数字元组逐位比较
    const keys = all.items.map((i) => i.code.split(/\s+/).slice(1).flatMap((part) => part.split('.')).map(Number))
    for (let i = 1; i < keys.length; i += 1) {
      const [a, z] = [keys[i - 1]!, keys[i]!]
      let cmp = 0
      for (let j = 0; j < Math.max(a.length, z.length) && cmp === 0; j += 1)
        cmp = (a[j] ?? 0) - (z[j] ?? 0)
      expect(cmp).toBeLessThanOrEqual(0)
    }
    // 每行都带子部分标题与翻译状态（D3：pending = 待翻译）
    const first = all.items[0]!
    expect(first.subsectionCode).toBe('1.1')
    expect(first.subsectionTitle).toBe('Management System Overview')
    expect(first.translationStatus).toBe('pending')
    expect(first.versionCode).toBe('Ed18R1')
  })

  it('子部分精确筛选：1.1 有 4 条（与发布组单计数一致）、9.3 有 4 条构造条款', async () => {
    const sub11 = await queryItems({ subsection: '1.1' })
    expect(sub11.total).toBe(4)
    expect(sub11.items.every((i) => i.subsectionCode === '1.1')).toBe(true)
    const sub93 = await queryItems({ subsection: '9.3' })
    expect(sub93.total).toBe(FIXTURE_ITEMS)
    expect(sub93.items.map((i) => i.code)).toEqual(['ORG 9.1.1', 'ORG 9.1.2', 'ORG 9.1.3', 'ORG 9.1.4'])
  })

  it('性质筛选：S（强制）/ RP（建议）各自只返回对应性质，计数与基准一致', async () => {
    const rpInSpike = spike.filter((x) => x.nature === 'RP').length
    const s = await queryItems({ nature: 'S' })
    const rp = await queryItems({ nature: 'RP' })
    expect(s.items.every((i) => i.nature === 'S')).toBe(true)
    expect(rp.items.every((i) => i.nature === 'RP')).toBe(true)
    expect(rp.total).toBe(rpInSpike + 1) // 基准 RP 数 + 构造样本的 1 条 should 条款
    expect(s.total + rp.total).toBe(81)
  })

  it('标记筛选：单选与多选（任一命中）；计数与基准一致', async () => {
    const maInSpike = spike.filter((x) => x.markers.includes('[MA]')).length
    const ma = await queryItems({ marker: '[MA]' })
    expect(ma.total).toBe(maInSpike + 1) // 基准 20 条带 [MA]（成熟度评估）+ 构造样本 1 条
    expect(ma.items.every((i) => i.markers.includes('[MA]'))).toBe(true)

    const unionInSpike = spike.filter((x) => x.markers.includes('[MA]') || x.markers.includes('[SMS]')).length
    const both = await queryItems({ marker: ['[MA]', '[SMS]'], size: '100' }) // 取全量页，验证清单里能看到排序在末尾的构造条款
    expect(both.total).toBe(unionInSpike + 2) // 构造样本两条命中：9.1.1（[MA]）与 9.1.2（[SMS]）
    expect(both.items.every((i) => i.markers.includes('[MA]') || i.markers.includes('[SMS]'))).toBe(true)
    // 交集语义的对照：同时带 [MA] 与 (GM) 的构造条款能被两个标记同时选中命中
    expect(both.items.some((i) => i.code === 'ORG 9.1.1' && i.markers.includes('(GM)'))).toBe(true)
  })

  it('关键词检索：编号与正文任一命中、不区分英文大小写、通配符按字面匹配', async () => {
    const byCode = await queryItems({ q: 'ORG 4.3.2' })
    expect(byCode.total).toBe(1)
    expect(byCode.items[0]!.code).toBe('ORG 4.3.2')

    // 编号关键词也会命中正文里的交叉引用：ORG（组织）1.1.2 的正文写着「as specified in ORG 1.1.1」——如实返回两条
    const byCrossRef = await queryItems({ q: 'ORG 1.1.1' })
    expect(byCrossRef.total).toBe(2)
    expect(byCrossRef.items.map((i) => i.code)).toEqual(['ORG 1.1.1', 'ORG 1.1.2'])

    const byText = await queryItems({ q: 'continuity throughout the organization' })
    expect(byText.total).toBe(1)
    expect(byText.items[0]!.code).toBe('ORG 1.1.1')

    const upper = await queryItems({ q: 'CONTINUITY THROUGHOUT' })
    expect(upper.total).toBe(1)
    expect(upper.items[0]!.code).toBe('ORG 1.1.1')

    // % 与 _ 是普通字符：不会变成通配符，也不会报错
    const literal = await queryItems({ q: '100%' })
    expect(literal.total).toBe(0)
  })

  it('多维组合：版本 + 专业 + 子部分 + 性质 + 标记 + 关键词同时生效，命中唯一条款', async () => {
    const hit = await queryItems({
      version: 'Ed18R1', discipline: 'ORG', subsection: '9.3',
      nature: 'RP', marker: '[SMS]', q: 'recommended-practice',
    })
    expect(hit.total).toBe(1)
    expect(hit.items[0]).toMatchObject({ code: 'ORG 9.1.2', nature: 'RP' })
    expect(hit.items[0]!.markers).toEqual(['[SMS]'])
    // 收窄维度的反向验证：换成强制性质则一条不剩
    const none = await queryItems({
      version: 'Ed18R1', discipline: 'ORG', subsection: '9.3',
      nature: 'S', marker: '[SMS]', q: 'recommended-practice',
    })
    expect(none.total).toBe(0)
  })

  it('分页：默认每页 20、第 5 页只剩最后 1 条；页码与每页条数被夹取', async () => {
    const fifth = await queryItems({ page: '5' }) // 默认每页 20：81 条 → 第 5 页剩 1 条
    expect(fifth.total).toBe(81)
    expect(fifth.items).toHaveLength(1)
    expect(fifth.items[0]!.code).toBe('ORG 9.1.4')
    const tail = await queryItems({ page: '9', size: '10' }) // 每页 10：81 条 → 第 9 页剩最后 1 条
    expect(tail.items).toHaveLength(1)
    expect(tail.items[0]!.code).toBe('ORG 9.1.4')
    const clamped = await queryItems({ page: '-1', size: '0' })
    expect(clamped.items).toHaveLength(20)
    expect(clamped.items[0]!.code).toBe('ORG 1.1.1')
  })

  it('非法筛选值被拒绝（400 可读原因），不引发服务端错误', async () => {
    const badNature = await apiFetch(`/api/standard/items?${itemQuery({ nature: 'X' })}`).catch((e: unknown) => e)
    expect(badNature).toBeInstanceOf(FetchError)
    expect((badNature as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badNature)).toContain('性质筛选值不合法')

    const badMarker = await apiFetch(`/api/standard/items?${itemQuery({ marker: '<BOGUS>' })}`).catch((e: unknown) => e)
    expect(badMarker).toBeInstanceOf(FetchError)
    expect((badMarker as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badMarker)).toContain('标记筛选值不合法')
  })
})

describe('T5 条款详情：九字段 + 判据三档 + 中文待翻译', () => {
  /** 用关键词定位一条条款再取其 id：关键词可能同时命中正文里的交叉引用，所以在结果里按编号精确挑 */
  const idOf = async (code: string) => {
    const res = await queryItems({ q: code, size: '100' })
    const hit = res.items.find((i) => i.code === code)
    expect(hit, `关键词 ${code} 应命中该条款（实得 ${res.total} 条）`).toBeDefined()
    return hit!.id
  }

  it('带判据条款（ORG（组织）1.1.1）：九字段与 Python 基准逐项一致，判据三档完整', async () => {
    const detail = await apiFetch<ItemDetail>(`/api/standard/items/${await idOf('ORG 1.1.1')}`)
    const truth = spikeByCode.get('ORG 1.1.1')!
    expect(detail).toMatchObject({
      code: 'ORG 1.1.1', versionCode: 'Ed18R1', disciplineCode: 'ORG', disciplineName: '组织与管理',
      textEn: truth.text, nature: truth.nature, markers: truth.markers,
      actions: truth.actions, guidance: truth.guidance,
      translationStatus: 'pending', annex: { hasAnnex: false, batchId: expect.any(Number) }, // 发布时已回填来源批次（无附件）
    })
    expect(detail.textZh).toBeNull() // D3：只入库英文原文
    expect(detail.versionName).toBe('ISM（IOSA 标准手册）Ed 18 Rev 1')
    expect(detail.maturity).not.toBeNull()
    expect(detail.maturity!.desired).toBe(truth.maturity?.desired ?? null)
    expect(detail.maturity!.suitability).toBe(truth.maturity?.suitability ?? null)
    expect(detail.maturity!.tiers).toEqual(truth.maturity?.tiers ?? [])
    expect(detail.maturity!.tiers).toHaveLength(3) // 三档：Established / Mature / Leading
  })

  it('不带判据的条款：maturity 为 null；构造条款的性质与标记如实返回', async () => {
    // 真实分册的不带判据条款（ORG（组织）1.1.3，无 [MA]（成熟度评估）标记）
    const plain = await apiFetch<ItemDetail>(`/api/standard/items/${await idOf('ORG 1.1.3')}`)
    expect(plain.maturity).toBeNull()
    expect(plain.nature).toBe(spikeByCode.get('ORG 1.1.3')!.nature)
    expect(plain.markers).toEqual(spikeByCode.get('ORG 1.1.3')!.markers)
    // 构造样本：无标记的 9.1.3 与建议性质的 9.1.2
    const unmarked = await apiFetch<ItemDetail>(`/api/standard/items/${await idOf('ORG 9.1.3')}`)
    expect(unmarked.markers).toEqual([])
    expect(unmarked.nature).toBe('S')
    const rp = await apiFetch<ItemDetail>(`/api/standard/items/${await idOf('ORG 9.1.2')}`)
    expect(rp.nature).toBe('RP')
    expect(rp.markers).toEqual(['[SMS]'])
  })

  it('带附件的条款：附件引用标记为真并指向来源批次（D7：只标记不提取）', async () => {
    const annex = await apiFetch<ItemDetail>(`/api/standard/items/${await idOf('ORG 9.1.4')}`)
    expect(annex.annex).toEqual({ hasAnnex: true, batchId: fixtureBatchId })
  })

  it('不存在的条款 → 404', async () => {
    await expect(apiFetch('/api/standard/items/999999')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('T5 标准检查单：组单列表与内容（D1 只读视图，22 组口径）', () => {
  it('组单列表：22 + 1 组、编号自然序、计数与发布摘要一致', async () => {
    const res = await apiFetch<{ total: number; groups: ChecklistGroup[] }>('/api/standard/checklists')
    expect(res.total).toBe(GOLDEN_GROUPS + 1)
    expect(res.groups).toHaveLength(GOLDEN_GROUPS + 1)
    expect(res.groups[0]).toMatchObject({
      versionCode: 'Ed18R1', disciplineCode: 'ORG', subsectionCode: '1.1',
      subsectionTitle: 'Management System Overview', itemCount: 4, disciplineName: '组织与管理',
    })
    expect(res.groups.at(-1)).toMatchObject({ subsectionCode: '9.3', itemCount: FIXTURE_ITEMS })
    // 检查项数总和 = 库内条款总数（每条条款恰属于一组）
    expect(res.groups.reduce((s, g) => s + g.itemCount, 0)).toBe(81)
  })

  it('组单筛选：专业、版本、关键词（编号或名称命中）', async () => {
    const byCode = await apiFetch<{ total: number; groups: ChecklistGroup[] }>(`/api/standard/checklists?${itemQuery({ q: '9.3' })}`)
    expect(byCode.total).toBe(1)
    expect(byCode.groups[0]).toMatchObject({ subsectionCode: '9.3', subsectionTitle: 'Fixture T5 Filters' })

    const byTitle = await apiFetch<{ total: number; groups: ChecklistGroup[] }>(`/api/standard/checklists?${itemQuery({ q: 'management system overview' })}`)
    expect(byTitle.total).toBe(1)
    expect(byTitle.groups[0]!.subsectionCode).toBe('1.1')

    const byDiscipline = await apiFetch<{ total: number; groups: ChecklistGroup[] }>(`/api/standard/checklists?${itemQuery({ discipline: 'ORG', version: 'Ed18R1' })}`)
    expect(byDiscipline.total).toBe(GOLDEN_GROUPS + 1)
    const none = await apiFetch<{ total: number; groups: ChecklistGroup[] }>(`/api/standard/checklists?${itemQuery({ version: 'NoSuch' })}`)
    expect(none.total).toBe(0)
  })

  it('检查单内容：条款按编号自然序、正文与标记如实返回，只读引用不另存副本', async () => {
    const qp = itemQuery({ version: 'Ed18R1', discipline: 'ORG', subsection: '1.1' })
    const content = await apiFetch<ChecklistContent>(`/api/standard/checklists/content?${qp}`)
    expect(content.itemCount).toBe(4)
    expect(content.items.map((i) => i.code)).toEqual(['ORG 1.1.1', 'ORG 1.1.2', 'ORG 1.1.3', 'ORG 1.1.4'])
    expect(content.items[0]!.textEn).toBe(spikeByCode.get('ORG 1.1.1')!.text)
    expect(content.items[0]!.markers).toEqual(spikeByCode.get('ORG 1.1.1')!.markers)
    expect(content.items[0]).not.toHaveProperty('revised') // 库视图不携带校核态等批次字段
  })

  it('内容接口校验：缺参数 400、不存在的检查单 404', async () => {
    const missing = await apiFetch('/api/standard/checklists/content?discipline=ORG').catch((e: unknown) => e)
    expect(missing).toBeInstanceOf(FetchError)
    expect((missing as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(missing)).toContain('version')

    const absent = await apiFetch(`/api/standard/checklists/content?${itemQuery({ version: 'Ed18R1', discipline: 'ORG', subsection: '8.8' })}`).catch((e: unknown) => e)
    expect(absent).toBeInstanceOf(FetchError)
    expect((absent as FetchError<any>).statusCode).toBe(404)
  })

  it('版本清单：已发布版本作为筛选下拉的数据源', async () => {
    const res = await apiFetch<{ items: { code: string; name: string }[] }>('/api/standard/versions')
    expect(res.items).toEqual([{ code: 'Ed18R1', name: 'ISM（IOSA 标准手册）Ed 18 Rev 1' }])
  })
})

afterAll(() => {
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})
