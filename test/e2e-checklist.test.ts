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
import { auditItem, role } from '../server/db/schema'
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

describe('M1（里程碑 1）工单 07：自制检查单的新建、保存、读回、删除', () => {
  it('三种来源新建 → 保存草稿 → 读回 → 删除，全链路走通', async () => {
    // 来源一：空白新建 → 草稿第 1 版、编号 CK（检查单）-年-三位序号
    const blank = await apiFetch<{ checklistId: number; code: string; revisionNo: number }>('/api/checklists', {
      method: 'POST', body: { name: '端到端空白单' },
    })
    expect(blank.revisionNo).toBe(1)
    expect(blank.code).toMatch(/^CK-\d{4}-\d{3}$/)

    // 来源二：从标准检查单引用（ORG 1.1 生效版 4 项照搬）
    const stdList = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?kind=standard&q=ORG 1.1&size=10')
    const std = stdList.items.find((r) => r.code === 'ORG 1.1')!
    const refCreated = await apiFetch<{ checklistId: number; code: string }>('/api/checklists', {
      method: 'POST', body: { name: '端到端引用单', source: { checklistId: std.id } },
    })
    const refItems = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${refCreated.checklistId}/versions/1/items`)
    expect(refItems.items.map((i) => i.code)).toEqual(['ORG 1.1.1', 'ORG 1.1.2', 'ORG 1.1.3', 'ORG 1.1.4'])

    // 来源三：复制自制检查单（空白单加了自定义项后复制）
    await apiFetch(`/api/checklists/${blank.checklistId}/versions/1`, {
      method: 'PUT',
      body: {
        name: '端到端空白单（已编制）',
        items: [{ sourceType: 'internal', requirementText: '端到端自定义项一。', checkInstruction: '核对签署。' }],
      },
    })
    const copy = await apiFetch<{ checklistId: number; code: string }>('/api/checklists', {
      method: 'POST', body: { name: '端到端复制单', source: { checklistId: blank.checklistId } },
    })
    const copyItems = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${copy.checklistId}/versions/1/items`)
    expect(copyItems.items.map((i) => [i.displayNo, i.requirementText, i.checkInstruction])).toEqual([
      ['CUS-1', '端到端自定义项一。', '核对签署。'],
    ])

    // 保存草稿：整版替换、名称写回；键接着已有序号往后排（C:1 → C:2），读回带显示编号
    const saved = await apiFetch<{ checklistId: number; revisionNo: number; itemCount: number }>(
      `/api/checklists/${blank.checklistId}/versions/1`, {
        method: 'PUT',
        body: {
          name: '端到端空白单（改名）',
          items: [{ sourceType: 'internal', requirementText: '端到端自定义项二。' }],
        },
      })
    expect(saved.itemCount).toBe(1)
    const reread = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${blank.checklistId}/versions/1/items`)
    expect(reread.version.status).toBe('draft')
    expect(reread.items[0]).toMatchObject({ displayNo: 'CUS-2', requirementText: '端到端自定义项二。' })

    // 列表读回：自制种类、最新版本状态、关键词命中
    const list = await apiFetch<{ total: number; items: ChecklistListRow[] }>('/api/checklists?kind=custom_standard&q=端到端&size=50')
    expect(list.items.length).toBeGreaterThanOrEqual(3)
    const blankRow = list.items.find((r) => r.id === blank.checklistId)!
    expect(blankRow).toMatchObject({ kind: 'custom_standard', latestRevisionNo: 1, latestRevisionStatus: 'draft' })
    expect(blankRow.name).toBe('端到端空白单（改名）')

    // 删除：仅一个草稿版本且从未提交过 → 连版本与事件一起删；详情 404
    expect(await apiFetch(`/api/checklists/${copy.checklistId}`, { method: 'DELETE' })).toEqual({ deleted: true })
    const gone = await apiFetch(`/api/checklists/${copy.checklistId}`).catch((e: unknown) => e)
    expect((gone as FetchError<any>).statusCode).toBe(404)
  })

  it('标准项引用条款库条款带性质与标记（保存后读回分辨来源）', async () => {
    const stdList = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?kind=standard&q=ORG 1.1&size=10')
    const std = stdList.items.find((r) => r.code === 'ORG 1.1')!
    const created = await apiFetch<{ checklistId: number }>('/api/checklists', {
      method: 'POST', body: { name: '端到端标准项单', source: { checklistId: std.id } },
    })
    const items = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${created.checklistId}/versions/1/items`)
    const first = items.items[0]!
    expect(first.sourceType).toBe('standard')
    expect(first.displayNo).toBe('ORG 1.1.1')
    expect(first.content?.nature).toBe('S')
    expect(Array.isArray(first.content?.markers)).toBe(true)
    // 清理：删掉这张用完即弃的引用单
    expect(await apiFetch(`/api/checklists/${created.checklistId}`, { method: 'DELETE' })).toEqual({ deleted: true })
  })
})

describe('M1（里程碑 1）工单 07：权限与入参校验的形态', () => {
  it('写接口需 checklist.custom.write：无权 403（借直接改测试库临时摘除审计员权限）、未登录 401', async () => {
    // 摘除审计员角色的全部权限（测试库内临时改，finally 还原）：审计员随即对写接口 403
    const [auditorRole] = db.select().from(role).where(eq(role.code, 'auditor')).limit(1).all()
    const originalPermissions = auditorRole!.permissionsJson
    db.update(role).set({ permissionsJson: '[]' }).where(eq(role.id, auditorRole!.id)).run()
    try {
      await loginAs('zhangzhiming')
      const forbidden = await apiFetch('/api/checklists', { method: 'POST', body: { name: '无权单' } }).catch((e: unknown) => e)
      expect((forbidden as FetchError<any>).statusCode).toBe(403)
      expect(rejectReason(forbidden)).toContain('新建、编制、提交自制检查单')
      const forbiddenSave = await apiFetch('/api/checklists/1/versions/1', { method: 'PUT', body: { name: 'x', items: [] } }).catch((e: unknown) => e)
      expect((forbiddenSave as FetchError<any>).statusCode).toBe(403)
      const forbiddenDelete = await apiFetch('/api/checklists/1', { method: 'DELETE' }).catch((e: unknown) => e)
      expect((forbiddenDelete as FetchError<any>).statusCode).toBe(403)
      // 读接口只要登录：无权但已登录也能读
      const readOnly = await apiFetch('/api/checklists?kind=custom_standard')
      expect(readOnly.total).toBeGreaterThanOrEqual(0)
    } finally {
      db.update(role).set({ permissionsJson: originalPermissions }).where(eq(role.id, auditorRole!.id)).run()
      await loginAs('admin')
    }

    // 未登录 401（登录门先拦）：三个写接口各试一次（请求在循环体内逐个发出，避免游离的被拒承诺）
    clearSession()
    const attempts: { path: string; init: Parameters<typeof apiFetch>[1] }[] = [
      { path: '/api/checklists', init: { method: 'POST', body: { name: 'x' } } },
      { path: '/api/checklists/1/versions/1', init: { method: 'PUT', body: { name: 'x', items: [] } } },
      { path: '/api/checklists/1', init: { method: 'DELETE' } },
    ]
    for (const { path, init } of attempts) {
      const err = await apiFetch(path, init).catch((e: unknown) => e)
      expect((err as FetchError<any>).statusCode).toBe(401)
    }
    await loginAs('admin')
  })

  it('入参不合法 400、不存在 404（含对标准检查单写 400）', async () => {
    // 一张现成的自制草稿单：校验类用例打在它上面（用完即删）
    const scratch = await apiFetch<{ checklistId: number }>('/api/checklists', {
      method: 'POST', body: { name: '端到端入参校验单' },
    })

    // 新建：名称必填、来源标识必须是正整数
    const noName = await apiFetch('/api/checklists', { method: 'POST', body: { name: '  ' } }).catch((e: unknown) => e)
    expect((noName as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noName)).toContain('名称必填')
    const badSource = await apiFetch('/api/checklists', { method: 'POST', body: { name: 'x', source: { checklistId: 'abc' } } }).catch((e: unknown) => e)
    expect((badSource as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badSource)).toContain('来源检查单标识必须是正整数')
    const absentSource = await apiFetch('/api/checklists', { method: 'POST', body: { name: 'x', source: { checklistId: 999999 } } }).catch((e: unknown) => e)
    expect((absentSource as FetchError<any>).statusCode).toBe(404)

    // 保存：标识 / 修订号不是正整数 400；校验不通过（自定义项缺中文正文）400；检查单或版本不存在 404
    const badId = await apiFetch('/api/checklists/abc/versions/1', { method: 'PUT', body: { name: 'x', items: [] } }).catch((e: unknown) => e)
    expect((badId as FetchError<any>).statusCode).toBe(400)
    const badRevision = await apiFetch(`/api/checklists/${scratch.checklistId}/versions/0`, { method: 'PUT', body: { name: 'x', items: [] } }).catch((e: unknown) => e)
    expect((badRevision as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badRevision)).toContain('修订号必须是正整数')
    const badItems = await apiFetch(`/api/checklists/${scratch.checklistId}/versions/1`, { method: 'PUT', body: { name: 'x', items: [{ sourceType: 'internal' }] } }).catch((e: unknown) => e)
    expect((badItems as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badItems)).toContain('中文正文必填')
    const absentChecklist = await apiFetch('/api/checklists/999999/versions/1', { method: 'PUT', body: { name: 'x', items: [] } }).catch((e: unknown) => e)
    expect((absentChecklist as FetchError<any>).statusCode).toBe(404)
    const absentVersion = await apiFetch(`/api/checklists/${scratch.checklistId}/versions/99`, { method: 'PUT', body: { name: 'x', items: [] } }).catch((e: unknown) => e)
    expect((absentVersion as FetchError<any>).statusCode).toBe(404)
    expect(await apiFetch(`/api/checklists/${scratch.checklistId}`, { method: 'DELETE' })).toEqual({ deleted: true })

    // 对标准检查单调保存、删除：400（不是 404——对象存在但不受这套流程管）
    const stdList = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?kind=standard&q=ORG 1.1&size=10')
    const std = stdList.items.find((r) => r.code === 'ORG 1.1')!
    const stdSave = await apiFetch(`/api/checklists/${std.id}/versions/1`, { method: 'PUT', body: { name: 'x', items: [] } }).catch((e: unknown) => e)
    expect((stdSave as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(stdSave)).toContain('标准检查单，不可编制保存')
    const stdDelete = await apiFetch(`/api/checklists/${std.id}`, { method: 'DELETE' }).catch((e: unknown) => e)
    expect((stdDelete as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(stdDelete)).toContain('标准检查单，不可删除')

    // 删除不存在的检查单 404
    const absentDelete = await apiFetch('/api/checklists/999999', { method: 'DELETE' }).catch((e: unknown) => e)
    expect((absentDelete as FetchError<any>).statusCode).toBe(404)
    expect(rejectReason(absentDelete)).toContain('不存在')
  })
})

describe('M1（里程碑 1）工单 09：审批、修订、停用与版本差异的完整链路', () => {
  it('新建 → 编制 → 提交 → 退回 → 重提 → 通过生效 → 修订 → 新版本生效（旧版转历史）→ 停用 → 启用', async () => {
    // 新建（从标准检查单引用）并编制第 1 版：一个标准项＋一个自定义项
    const stdList = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?kind=standard&q=ORG 1.1&size=10')
    const std = stdList.items.find((r) => r.code === 'ORG 1.1')!
    const created = await apiFetch<{ checklistId: number; code: string }>('/api/checklists', {
      method: 'POST', body: { name: '端到端审批链单', source: { checklistId: std.id } },
    })
    const id = created.checklistId
    const copied = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${id}/versions/1/items`)
    const stdItemId = copied.items[0]!.standardItemId!
    await apiFetch(`/api/checklists/${id}/versions/1`, {
      method: 'PUT',
      body: {
        name: '端到端审批链单',
        items: [
          { itemKey: 'S:ORG 1.1.1', sourceType: 'standard', standardItemId: stdItemId },
          { sourceType: 'internal', requirementText: '端到端审批项。' },
        ],
      },
    })

    // 提交（先试空白单的 400；再走本单的正常提交）
    const emptyId = await apiFetch<{ checklistId: number }>('/api/checklists', {
      method: 'POST', body: { name: '端到端空白提交单' },
    })
    const emptySubmit = await apiFetch(`/api/checklists/${emptyId.checklistId}/versions/1/submit`, { method: 'POST' }).catch((e: unknown) => e)
    expect((emptySubmit as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(emptySubmit)).toContain('检查项至少一项')

    const submitted = await apiFetch<{ status: string; workflow: { revisionNo: number; nodes: { permission: string }[] } }>(
      `/api/checklists/${id}/versions/1/submit`, { method: 'POST' })
    expect(submitted.status).toBe('under_review')
    expect(submitted.workflow.nodes[0]!.permission).toBe('checklist.custom.approve')

    // 退回：意见必填（400）；填意见退回
    const noComment = await apiFetch(`/api/checklists/${id}/versions/1/review`, {
      method: 'POST', body: { decision: 'return' },
    }).catch((e: unknown) => e)
    expect((noComment as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noComment)).toContain('退回必须填写意见')
    expect(await apiFetch(`/api/checklists/${id}/versions/1/review`, {
      method: 'POST', body: { decision: 'return', comment: '端到端退回：请补充检查说明。' },
    })).toMatchObject({ status: 'returned' })

    // 退回状态可再保存；重提；通过生效
    await apiFetch(`/api/checklists/${id}/versions/1`, {
      method: 'PUT',
      body: {
        name: '端到端审批链单',
        items: [
          { itemKey: 'S:ORG 1.1.1', sourceType: 'standard', standardItemId: stdItemId },
          { itemKey: 'C:1', sourceType: 'internal', requirementText: '端到端审批项。', checkInstruction: '补充的检查说明。' },
        ],
      },
    })
    expect(await apiFetch(`/api/checklists/${id}/versions/1/submit`, { method: 'POST' })).toMatchObject({ status: 'under_review' })
    expect(await apiFetch(`/api/checklists/${id}/versions/1/review`, {
      method: 'POST', body: { decision: 'approve' },
    })).toMatchObject({ status: 'effective' })
    const effectiveDetail = await apiFetch<ChecklistDetail>(`/api/checklists/${id}`)
    expect(effectiveDetail.effectiveRevisionNo).toBe(1)

    // 修订：基于生效版本新建草稿第 2 版（检查项与键照搬），改检查说明后提交、通过 → 第 1 版转历史
    const revision = await apiFetch<{ revisionNo: number; itemCount: number }>(`/api/checklists/${id}/revisions`, { method: 'POST' })
    expect(revision).toMatchObject({ revisionNo: 2, itemCount: 2 })
    const draftItems = await apiFetch<ChecklistVersionItemsResult>(`/api/checklists/${id}/versions/2/items`)
    expect(draftItems.items.map((i) => i.itemKey)).toEqual(['S:ORG 1.1.1', 'C:1']) // 键照搬
    await apiFetch(`/api/checklists/${id}/versions/2`, {
      method: 'PUT',
      body: {
        name: '端到端审批链单',
        items: [
          { itemKey: 'S:ORG 1.1.1', sourceType: 'standard', standardItemId: stdItemId },
          { itemKey: 'C:1', sourceType: 'internal', requirementText: '端到端审批项。', checkInstruction: '第二次修订的检查说明。' },
        ],
      },
    })
    expect(await apiFetch(`/api/checklists/${id}/versions/2/submit`, { method: 'POST' })).toMatchObject({ status: 'under_review' })
    expect(await apiFetch(`/api/checklists/${id}/versions/2/review`, {
      method: 'POST', body: { decision: 'approve' },
    })).toMatchObject({ status: 'effective' })
    const versions = await apiFetch<{ items: { revisionNo: number; status: string }[] }>(`/api/checklists/${id}/versions`)
    expect(versions.items.map((v) => [v.revisionNo, v.status])).toEqual([[2, 'effective'], [1, 'historical']])

    // 业务事件清单：提交、退回、通过都各有一条，提交事件已办结
    const events = await apiFetch<{ id: number; action: string; revisionNo: number | null; actorName: string; comment: string | null; state: string }[]>(`/api/checklists/${id}/events`)
    expect(events.map((e) => e.action)).toEqual([
      'created', 'saved', 'submitted', 'returned', 'saved', 'submitted', 'approved',
      'revision_created', 'saved', 'submitted', 'approved',
    ])
    expect(events.filter((e) => e.action === 'submitted').every((e) => e.state === 'completed')).toBe(true)
    expect(events.find((e) => e.action === 'returned')!.comment).toContain('端到端退回')
    expect(events.every((e) => e.actorName === '演示管理员')).toBe(true)

    // 版本差异：第 1 版与第 2 版比——自定义项检查说明变化，其余未变
    const diff = await apiFetch<{ counts: Record<string, number>; rows: { itemKey: string; kind: string; fields: string[] }[] }>(
      `/api/checklists/${id}/versions/1/diff?against=2`)
    expect(diff.counts).toEqual({ added: 0, removed: 0, changed: 1, order: 0, unchanged: 1 })
    expect(diff.rows.find((r) => r.kind === 'changed')).toMatchObject({ itemKey: 'C:1', fields: ['检查说明'] })

    // 停用（原因必填 400 → 填原因停用）→ 启用
    const noReason = await apiFetch(`/api/checklists/${id}/status`, {
      method: 'POST', body: { action: 'disable' },
    }).catch((e: unknown) => e)
    expect((noReason as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noReason)).toContain('原因必填')
    expect(await apiFetch(`/api/checklists/${id}/status`, {
      method: 'POST', body: { action: 'disable', reason: '端到端演示停用' },
    })).toMatchObject({ status: 'inactive' })
    expect((await apiFetch<ChecklistDetail>(`/api/checklists/${id}`)).status).toBe('inactive')
    expect(await apiFetch(`/api/checklists/${id}/status`, {
      method: 'POST', body: { action: 'enable', reason: '端到端演示恢复' },
    })).toMatchObject({ status: 'active' })
    // 停用期间生效版本原样保留
    expect((await apiFetch<ChecklistDetail>(`/api/checklists/${id}`)).effectiveRevisionNo).toBe(2)
  })

  it('权限与未登录的形态：审批与停用需对应权限（审计员 403），未登录 401；无在办版本时修订 400', async () => {
    // 一张审批中的单：审计员（只有编制权）审批 403；演示管理员（兼审批人员）可审批
    const stdList = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?kind=standard&q=ORG 1.1&size=10')
    const std = stdList.items.find((r) => r.code === 'ORG 1.1')!
    const target = await apiFetch<{ checklistId: number }>('/api/checklists', {
      method: 'POST', body: { name: '端到端审批权用例单', source: { checklistId: std.id } },
    })
    // 审计员先提交（审计员有编制权）
    await loginAs('zhangzhiming')
    expect(await apiFetch(`/api/checklists/${target.checklistId}/versions/1/submit`, { method: 'POST' }))
      .toMatchObject({ status: 'under_review' })
    const forbiddenReview = await apiFetch(`/api/checklists/${target.checklistId}/versions/1/review`, {
      method: 'POST', body: { decision: 'approve' },
    }).catch((e: unknown) => e)
    expect((forbiddenReview as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbiddenReview)).toContain('审批自制检查单')
    const forbiddenDisable = await apiFetch(`/api/checklists/${target.checklistId}/status`, {
      method: 'POST', body: { action: 'disable', reason: '无权也要试' },
    }).catch((e: unknown) => e)
    expect((forbiddenDisable as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbiddenDisable)).toContain('停用与启用自制检查单')
    // 未登录 401：提交、审批、修订、停用
    clearSession()
    for (const attempt of [
      () => apiFetch(`/api/checklists/${target.checklistId}/versions/1/submit`, { method: 'POST' }),
      () => apiFetch(`/api/checklists/${target.checklistId}/versions/1/review`, { method: 'POST', body: { decision: 'approve' } }),
      () => apiFetch(`/api/checklists/${target.checklistId}/revisions`, { method: 'POST' }),
      () => apiFetch(`/api/checklists/${target.checklistId}/status`, { method: 'POST', body: { action: 'disable', reason: 'x' } }),
    ]) {
      const err = await attempt().catch((e: unknown) => e)
      expect((err as FetchError<any>).statusCode).toBe(401)
    }
    await loginAs('admin')
    // 演示管理员（审批人员角色）通过；顺手验证：没有生效版本时修订 400、重复提交 400
    expect(await apiFetch(`/api/checklists/${target.checklistId}/versions/1/review`, {
      method: 'POST', body: { decision: 'approve' },
    })).toMatchObject({ status: 'effective' })
    const draftOnly = await apiFetch<{ checklistId: number }>('/api/checklists', {
      method: 'POST', body: { name: '端到端修订用例单' },
    })
    const noEffective = await apiFetch(`/api/checklists/${draftOnly.checklistId}/revisions`, { method: 'POST' }).catch((e: unknown) => e)
    expect((noEffective as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noEffective)).toContain('只有生效中的检查单可以修订')
    const doubleSubmit = await apiFetch(`/api/checklists/${target.checklistId}/versions/1/submit`, { method: 'POST' }).catch((e: unknown) => e)
    expect((doubleSubmit as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(doubleSubmit)).toContain('只有草稿或已退回的版本可以提交')
  })

  it('提交接口的直接 403（R18 规格轴存疑 2 补）：无 checklist.custom.write 的会话调提交得 403', async () => {
    // 一张现成的草稿单作落点（403 在判权层先抛、不到服务层，用草稿单只为路径真实）；用完即删
    const target = await apiFetch<{ checklistId: number }>('/api/checklists', {
      method: 'POST', body: { name: '端到端提交权用例单' },
    })
    // 摘除审计员角色的全部权限（测试库内临时改，finally 还原）：审计员随即不持 checklist.custom.write
    const [auditorRole] = db.select().from(role).where(eq(role.code, 'auditor')).limit(1).all()
    const originalPermissions = auditorRole!.permissionsJson
    db.update(role).set({ permissionsJson: '[]' }).where(eq(role.id, auditorRole!.id)).run()
    try {
      await loginAs('zhangzhiming')
      const forbidden = await apiFetch(`/api/checklists/${target.checklistId}/versions/1/submit`, { method: 'POST' }).catch((e: unknown) => e)
      expect((forbidden as FetchError<any>).statusCode).toBe(403)
      expect(rejectReason(forbidden)).toContain('新建、编制、提交自制检查单')
    } finally {
      db.update(role).set({ permissionsJson: originalPermissions }).where(eq(role.id, auditorRole!.id)).run()
      await loginAs('admin')
    }
    // 提交被 403 挡下、从未进服务层：版本仍是草稿且从未提交过，可整单删除（清理）
    expect(await apiFetch(`/api/checklists/${target.checklistId}`, { method: 'DELETE' })).toEqual({ deleted: true })
  })

  it('新建修订接口的直接 403（R18 规格轴存疑 2 补）：无 checklist.custom.write 的会话调修订得 403', async () => {
    const target = await apiFetch<{ checklistId: number }>('/api/checklists', {
      method: 'POST', body: { name: '端到端修订权用例单' },
    })
    const [auditorRole] = db.select().from(role).where(eq(role.code, 'auditor')).limit(1).all()
    const originalPermissions = auditorRole!.permissionsJson
    db.update(role).set({ permissionsJson: '[]' }).where(eq(role.id, auditorRole!.id)).run()
    try {
      await loginAs('zhangzhiming')
      const forbidden = await apiFetch(`/api/checklists/${target.checklistId}/revisions`, { method: 'POST' }).catch((e: unknown) => e)
      expect((forbidden as FetchError<any>).statusCode).toBe(403)
      expect(rejectReason(forbidden)).toContain('新建、编制、提交自制检查单')
    } finally {
      db.update(role).set({ permissionsJson: originalPermissions }).where(eq(role.id, auditorRole!.id)).run()
      await loginAs('admin')
    }
    // 修订被 403 挡下、没有新建版本：仍是单草稿版本，可整单删除（清理）
    expect(await apiFetch(`/api/checklists/${target.checklistId}`, { method: 'DELETE' })).toEqual({ deleted: true })
  })
})

afterAll(() => {
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})
