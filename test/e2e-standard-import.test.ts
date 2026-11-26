// API（应用程序接口）端到端测试（工单 T2、T3 验收）：上传 → 批次 → 预览 → 人工校核
// 期望值来自独立真值源：真实 ORG（组织）分册的已知散列值与段落行数、Python 基准、构造样本的已知形态
//
// 用例自包含：改状态的用例各自上传一份专用样本（正文里带用例标签，保证是新批次）；真实分册的批次只做只读断言。
// 隔离约定（重要）：测试只使用 data/test-e2e 前缀的专属库与存档目录，清理函数带路径白名单；
// 并在结束时比对真实存档目录 data/uploads 与开发库 data/audit.db 的快照，证明测试没有触碰它们。
// M1（里程碑 1）工单 01 的登录门之后，这些接口都要求登录：专属库先装种子，服务起来后以演示管理员真实登录取得会话标识，
// 之后的请求经 test/helpers/api-session.ts 的包装自动带上它；用例的断言不变。
// M1（里程碑 1）工单 02：批次原件下载加按人授权——审计员会话 403 并带可读原因、库里没有在用绑定时提示重跑种子、未登录 401；
// 用例沿用工单 01 的会话辅助换账号登录，结束时恢复演示管理员会话与种子绑定。
// M1（里程碑 1）工单 03：标准导入的七个写接口加按人授权（审计员 403、未登录 401、演示管理员照常），只读接口只要登录；
// 上传与四类校核写入把当前登录用户记进身份列与姓名列（直接查测试库核对），批量确认只改它确认的那些行。
// 库、种子、服务与登录的引导收在 test/helpers/api-session.ts 的 setupSeededServer 里，在文件顶层 await 它
//（@nuxt/test-utils 的 setup 内部挂 vitest 钩子，必须在文件顶层求值期间调用，不能放进 beforeAll）。
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { fetch } from '@nuxt/test-utils/e2e'
import { FetchError } from 'ofetch'
import { sql } from 'drizzle-orm'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import type { ConfirmManyResult } from '../server/utils/review-service'
import { DEMO_ADMIN, SEEDED_AT, apiFetch, apiRequest, loginAs, setupSeededServer } from './helpers/api-session'
import { FIVE, buildDocx, drawing, headRows, main, p, subsectionHeading, tc, tr } from './helpers/docx-fixture'
import { createTestIsolation } from './helpers/test-isolation'

const TEST_DB = 'data/test-e2e.db'
const TEST_UPLOADS = 'data/test-e2e-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'

/** 已知正确值：由 Python 标准库独立计算的真实分册 SHA-256（安全散列算法 256 位） */
const GOLDEN_SHA256 = '0f43ebc01157e711a4141cf29825c00129e5484bbc4b88b1113a57d26b9a0ee3'
/** 已知正确值：基准中 ORG（组织）分册的子部分码共 22 个，自 1.1 至 4.3 */
const SUBSECTION_COUNT = 22
/** 已知正确值：首次读文件时 Python 脚本独立抽取到 ORG（组织）1.1.1 一条条款占 48 个非空段落 */
const ORG_1_1_1_SOURCE_LINES = 48
/** 演示管理员的姓名：M1（里程碑 1）工单 03 起登录账号的姓名被服务端记为导入人与校核人（此前是固定的「演示账号」） */
const ADMIN_DISPLAY = '演示管理员'

// 测试隔离辅助（清理白名单、真实数据快照与指纹）从 test/helpers/test-isolation.ts 引入，三个测试文件共用一份实现
const { removeTestPath, snapshot, fileStamp } = createTestIsolation('data/test-e2e')

/** 目录下的全部文件（正式存档按「对象+日期」分目录，所以要递归取） */
function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`
    return e.isDirectory() ? listFiles(p) : [p]
  })
}

const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 引导（收在 test/helpers/api-session.ts 的 setupSeededServer 里）：清掉上一次留下的专属库与存档目录，
// 专属库跑完整条迁移链、装入种子（登录要有账号可登），起真实构建的服务，
// 服务起来后以演示管理员真实登录——登录门之后受保护接口都要会话标识，之后不带会话选项的调用都带着它。
// testDb：按人授权用例要在库里删除并重装角色绑定（M1（里程碑 1）工单 02）
const { db: testDb } = await setupSeededServer({ dbPath: TEST_DB, uploadsPath: TEST_UPLOADS, isolationPrefix: 'data/test-e2e' })

async function uploadFile(name: string, data: Buffer, extra: Record<string, string> = {}) {
  const fd = new FormData()
  fd.append('file', new Blob([data]), name)
  for (const [k, v] of Object.entries(extra)) fd.append(k, v)
  return apiFetch<any>('/api/import/upload', { method: 'POST', body: fd })
}

/** 保证测试库中存在真实分册的批次，返回其编号。本文件的用例只读取它，不改它的状态 */
async function ensureGoldenBatch(): Promise<number> {
  const res = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
  return res.status === 'created' ? res.batchId : res.existing.id
}

/** 上传一份只供一个用例使用的样本，返回新批次编号：3 条正常条款（ORG（组织）9.1.1–9.1.3），可再加一条带残余或附件的 ORG（组织）9.1.4 */
async function uploadFixture(tag: string, opts: { brokenFive?: number; annex?: boolean } = {}): Promise<number> {
  const line = (n: number) => `The Operator shall be checked for ${tag} item ${n}.`
  let body = subsectionHeading('1.1', `Fixture ${tag}`) +
    main(headRows('ORG 9.1.1', line(1))) + main(headRows('ORG 9.1.2', line(2))) + main(headRows('ORG 9.1.3', line(3)))
  if (opts.brokenFive || opts.annex) {
    const rows = headRows('ORG 9.1.4', line(4))
    if (opts.brokenFive) rows[2] = tr([tc(FIVE.slice(0, opts.brokenFive).map(p).join(''))])
    if (opts.annex) rows[5] = tr([tc(p('Guidance') + p('Refer to the IRM.') + drawing())])
    body += main(rows)
  }
  const res = await uploadFile(`fixture-${tag}.docx`, await buildDocx(body))
  if (res.status !== 'created' || res.batchId === undefined) throw new Error(`样本 ${tag} 没有生成新批次`)
  return res.batchId
}

const reviewUrl = (batchId: number) => `/api/import/batches/${batchId}/review`
const rejectReason = (e: unknown) => JSON.stringify((e as FetchError<any>).data)
const statusOf = async (batchId: number) => (await apiFetch<any>(reviewUrl(batchId))).byStatus

afterAll(() => {
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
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

    const detail = await apiFetch<any>(`/api/import/batches/${res.batchId}`)
    // 留痕字段由服务端按当前登录用户写入（M1（里程碑 1）工单 03），客户端表单里的伪造值不生效
    expect(detail.batch).toMatchObject({ fileName: 'ism-org-en.docx', versionCode: 'Ed18R1', importer: ADMIN_DISPLAY })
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
    const detail = await apiFetch<any>(`/api/import/batches/${id}`)
    const codes = detail.subsections.map((s: any) => s.code)
    expect(codes).toHaveLength(SUBSECTION_COUNT)
    expect(codes[0]).toBe('1.1')
    expect(codes[codes.length - 1]).toBe('4.3')
    expect(detail.subsections.reduce((s: number, x: any) => s + x.count, 0)).toBe(77)

    const sub = detail.subsections.find((s: any) => s.code === '1.1')
    const page = await apiFetch<any>(`/api/import/batches/${id}/items?subsection=1.1`)
    expect(page.total).toBe(sub.count)
    expect(page.items.every((i: any) => i.provision.subsection.startsWith('1.1 '))).toBe(true)
    expect(page.items[0]).toMatchObject({ code: 'ORG 1.1.1', confidence: 'ok', reviewStatus: 'pending', revised: false })
    expect(page.items[0].provision.maturity.tiers).toHaveLength(3)
  })

  it('同一文件改名重传 → 识别为重复并指向已有批次（验收 3）', async () => {
    const id = await ensureGoldenBatch()
    const again = await uploadFile('改名再传.docx', readFileSync(GOLDEN_DOCX))
    expect(again).toEqual({
      status: 'duplicate',
      existing: { id, fileName: 'ism-org-en.docx', importTime: expect.any(String), importer: ADMIN_DISPLAY },
    })
  })

  it('同一文件并发上传两次 → 只入库一个批次、另一个按重复处理；成功批次的原件完好，不留临时文件', async () => {
    const data = await buildDocx(
      subsectionHeading('1.1', 'Fixture concurrent') + main(headRows('ORG 9.7.1', 'The Operator shall be uploaded twice at once.')))
    const both = await Promise.all([uploadFile('concurrent.docx', data), uploadFile('concurrent-again.docx', data)])
    expect(both.map((r) => r.status).sort()).toEqual(['created', 'duplicate'])

    const created = both.find((r) => r.status === 'created')!
    const duplicate = both.find((r) => r.status === 'duplicate')!
    expect(duplicate.existing.id).toBe(created.batchId)
    // 关键：按重复处理的那个请求，不能删掉成功批次的原件存档
    const detail = await apiFetch<any>(`/api/import/batches/${created.batchId}`)
    expect(detail.archiveExists).toBe(true)
    expect(readFileSync(detail.batch.uploadPath).equals(Buffer.from(data))).toBe(true)
    // 存档目录是整个测试文件共用的（前面的用例也往里存过档），这里只检查：本批次的存档在，且没有残留的临时文件
    const names = listFiles(TEST_UPLOADS)
    const finalName = `${createHash('sha256').update(Buffer.from(data)).digest('hex')}.docx`
    expect(names.some((p) => p.endsWith(`/${finalName}`))).toBe(true)
    expect(names.filter((p) => p.endsWith('.part'))).toEqual([])
  })

  it('批次原件的受控下载：按批次号取、内容等于原件；批次不存在、存档缺失、路径越出存档目录都拒绝', async () => {
    const data = await buildDocx(
      subsectionHeading('1.1', 'Fixture archive') + main(headRows('ORG 9.8.1', 'The Operator shall be downloadable.')))
    const id = (await uploadFile('archive.docx', data)).batchId
    const archiveUrl = `/api/import/batches/${id}/archive`

    const res = await apiRequest(archiveUrl)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(res.headers.get('content-disposition')).toContain('attachment')
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(data))).toBe(true)

    // 批次不存在
    await expect(apiFetch('/api/import/batches/999999/archive')).rejects.toMatchObject({ statusCode: 404 })
    // 直接改测试库里这条批次的存档路径：先指向不存在的文件，再指向存档目录之外的文件——都必须拒绝
    const db = useDb(TEST_DB)
    db.run(sql`update import_batch set upload_path = ${`${TEST_UPLOADS}/not-there.docx`} where id = ${id}`)
    await expect(apiFetch(archiveUrl)).rejects.toMatchObject({ statusCode: 404 })
    db.run(sql`update import_batch set upload_path = ${'package.json'} where id = ${id}`)
    await expect(apiFetch(archiveUrl)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('批次原件下载的按人授权（M1（里程碑 1）工单 02）：审计员会话 403 并带可读原因；库里没有在用绑定时提示重跑种子；未登录 401；管理员放行', async () => {
    const id = await ensureGoldenBatch()
    const archiveUrl = `/api/import/batches/${id}/archive`

    // 换审计员登录（会话辅助记录新标识，之后的请求自动带上它）：审计员只有自制检查单的编制权，没有下载权限。
    // 权限闸在取批次之前：就算批次不存在，无权者也得到 403 而不是 404
    await loginAs('zhangzhiming')
    const denied = await apiRequest(archiveUrl)
    expect(denied.status).toBe(403)
    // 期望值按规格「按人授权」矩阵独立抄录（standard.archive.download 的中文名）；库里在用绑定非零，不提示重跑种子
    expect(((await denied.json()) as { message?: string }).message).toBe('没有「下载标准导入批次原件」权限')
    await expect(apiFetch('/api/import/batches/999999/archive')).rejects.toMatchObject({ statusCode: 403 })

    // 库里完全没有在用的角色绑定（开发库尚未重跑种子的情形）：403 原因里提示重跑种子
    testDb.run(sql`delete from user_role`)
    const noRole = await apiRequest(archiveUrl)
    expect(noRole.status).toBe(403)
    expect(((await noRole.json()) as { message?: string }).message)
      .toBe('没有「下载标准导入批次原件」权限。这个库还没有装入角色数据，请重跑种子后再试')
    // 重装种子恢复绑定：绑定按（用户, 角色）先查后插，删除掉的行会被重建（删除不是撤销）；
    // M3（里程碑 3，整改闭环）工单 01 起演示管理员追加三个单位侧角色绑定——在用绑定合计 28 条
    seed(testDb, SEEDED_AT)
    expect((testDb.all(sql`select count(*) as n from user_role where status = 'active'`) as { n: number }[])[0]?.n).toBe(28)

    // 换回演示管理员：放行（内容与原件逐字节一致已在上一个用例断言）
    await loginAs(DEMO_ADMIN)
    expect((await apiRequest(archiveUrl)).status).toBe(200)

    // 未登录：登录门先拦（不携带会话标识的裸请求），401 与原因和登录门一致，到不了判权这一层
    const anon = await fetch(archiveUrl)
    expect([anon.status, ((await anon.json()) as { message?: string }).message]).toEqual([401, '未登录或登录已失效，请重新登录'])
  })

  it('原件存档归位失败 → 返回可读的原因、库里不留批次；排除故障后重传同一文件正常入库，不留临时文件', async () => {
    const data = await buildDocx(
      subsectionHeading('1.1', 'Fixture rename failure') + main(headRows('ORG 9.9.1', 'The Operator shall survive a failed archive rename.')))
    // 让「临时存档改名为正式存档」这一步真实失败：预先在正式存档的位置放一个同名目录（文件不能改名成目录）。
    // 正式存档按「对象 + 日期 + 内容散列」命名（q002 选项 C），位置可以事先算出——日期与服务端同一条规则（导入时间的那天）；
    // 上传接口本身没有任何可注入的测试入口。若用例恰在跨日零点前后执行，这个算出的日期可能与服务端差一天，属已知局限。
    const day = new Date().toISOString().slice(0, 10)
    const finalName = `${createHash('sha256').update(Buffer.from(data)).digest('hex')}.docx`
    const finalPath = `${TEST_UPLOADS}/standard-import/${day}/${finalName}`
    const count = () => useDb(TEST_DB).all(sql`select count(*) as n from import_batch`) as { n: number }[]
    const before = count()
    mkdirSync(finalPath, { recursive: true })
    try {
      const err = await uploadFile('rename-failure.docx', data).catch((e: unknown) => e) as FetchError<any>
      // 是服务端故障（500），但原因与下一步必须让用户看见，不能被框架替换成「Server Error」
      expect(err.statusCode).toBe(500)
      expect(err.data.message).toContain('本次导入已撤销')
      expect(count()).toEqual(before) // 库里没有留下批次
      expect(readdirSync(TEST_UPLOADS).filter((f) => f.endsWith('.part'))).toEqual([])
    } finally {
      removeTestPath(finalPath)
    }

    const res = await uploadFile('rename-failure.docx', data)
    expect(res.status).toBe('created') // 没有被残留记录判成重复
    expect(count()).toEqual([{ n: before[0]!.n + 1 }])
    expect(readFileSync(finalPath).equals(Buffer.from(data))).toBe(true)
    expect(readdirSync(TEST_UPLOADS).filter((f) => f.endsWith('.part'))).toEqual([])
  })

  it('分页参数被夹取到 1–100 条、页码不小于 1；不存在的批次返回 404', async () => {
    const id = await ensureGoldenBatch()
    const items = async (query: string) => apiFetch<any>(`/api/import/batches/${id}/items?${query}`)
    // 负页码与 0 条每页：页码夹到 1，每页回到默认 20 条；内容与「不分页取全量」的前 20 条一致
    const all = (await items('size=1000')).items
    expect(all).toHaveLength(77) // 上限 100：不足 100 条时返回全部
    const clamped = await items('page=-1&size=0')
    expect(clamped.total).toBe(77)
    expect(clamped.items).toHaveLength(20)
    expect(clamped.items).toEqual(all.slice(0, 20))
    expect(clamped.items[0].code).toBe('ORG 1.1.1')
    // 指定每页 3 条、第 2 页：子部分 1.1 有 4 条、1.2 有 3 条（见预览下拉的计数），所以第 4–6 条是这三条
    const second = await items('size=3&page=2')
    expect(second.items.map((i: any) => i.code)).toEqual(['ORG 1.1.4', 'ORG 1.2.1', 'ORG 1.2.2'])

    await expect(apiFetch('/api/import/batches/999999')).rejects.toMatchObject({ statusCode: 404 })
    await expect(apiFetch('/api/import/batches/999999/items')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('T3 人工校核 API（应用程序接口）端到端', () => {
  const itemOf = async (batchId: number, code: string) =>
    (await apiFetch<any>(reviewUrl(batchId))).items.find((i: any) => i.code === code)
  const detailOf = (batchId: number, itemId: number) => apiFetch<any>(`${reviewUrl(batchId)}/${itemId}`)
  const confirm = (batchId: number, itemId: number) =>
    apiFetch<any>(`${reviewUrl(batchId)}/${itemId}/confirm`, { method: 'POST', body: {} })

  it('概览：真实分册 77 条全部待校核、置信全部正常、每条都可以确认（验收 3）', async () => {
    const id = await ensureGoldenBatch()
    const ov = await apiFetch<any>(reviewUrl(id))
    expect(ov.total).toBe(77)
    expect(ov.byStatus).toEqual({ pending: 77, confirmed: 0, corrected: 0 })
    expect(ov.byConfidence).toEqual({ ok: 77, residual: 0, structural: 0, incomplete: 0 })
    expect(ov.openResiduals).toBe(0)
    expect(ov.attentionCount).toBe(0)
    expect(ov.annexCount).toBe(0)
    expect(ov.items).toHaveLength(77)
    expect(ov.items.slice(0, 3).map((i: any) => i.code)).toEqual(['ORG 1.1.1', 'ORG 1.1.2', 'ORG 1.1.3'])
    expect(ov.items.every((i: any) => i.confirmable && !i.needsAttention && !i.hasAnnex)).toBe(true)
  })

  it('详情：含解析原值、原文段落行、无修正、可以确认；不下发服务器上的文件路径', async () => {
    const id = await ensureGoldenBatch()
    const d = await detailOf(id, (await itemOf(id, 'ORG 1.1.1')).id)
    expect(d.reviewStatus).toBe('pending')
    expect(d.revised).toBe(false)
    expect(d.reviewer).toBeNull()
    expect(d.confirmBlocker).toBeNull()
    expect(d.hasAnnex).toBe(false)
    expect(d.parsed.text).toMatch(/^The Operator shall have a management system/)
    expect(d.provision).toEqual(d.parsed)
    // 左侧源文：条款主表内的原文段落行，48 行，首行是条款号
    expect(d.sourceLines).toHaveLength(ORG_1_1_1_SOURCE_LINES)
    expect(d.sourceLines[0]).toBe('ORG 1.1.1')
    expect(d.sourceLines).toContain('Assessment Tool')
    // 服务器上的存档路径不随详情接口下发
    expect(d).not.toHaveProperty('archivePath')
    expect(JSON.stringify(d)).not.toContain(TEST_UPLOADS)
  })

  it('修正：保存后状态「已修正」，当前值是修正值、解析原值不变，预览列表读回修正值（验收 1）', async () => {
    const id = await uploadFixture('revise')
    const itemId = (await itemOf(id, 'ORG 9.1.2')).id
    const before = await detailOf(id, itemId)
    const newText = `${before.provision.text} （人工补充的说明）`

    const saved = await apiFetch<any>(`${reviewUrl(id)}/${itemId}`, {
      method: 'PATCH', body: { provision: { ...before.provision, text: newText } },
    })
    expect(saved.reviewStatus).toBe('corrected')
    expect(saved.revised).toBe(true)
    expect(saved.provision.text).toBe(newText)
    expect(saved.parsed.text).toBe(before.parsed.text) // 解析原值留痕不动
    expect(saved.reviewer).toBe(ADMIN_DISPLAY) // 校核人＝当前登录用户（M1（里程碑 1）工单 03）
    expect(saved.reviewedAt).toEqual(expect.any(String))

    const again = await detailOf(id, itemId)
    expect(again.provision.text).toBe(newText)
    expect(again.parsed.text).toBe(before.parsed.text)

    const page = await apiFetch<any>(`/api/import/batches/${id}/items?subsection=1.1`)
    const row = page.items.find((i: any) => i.code === 'ORG 9.1.2')
    expect(row.provision.text).toBe(newText)
    expect(row).toMatchObject({ revised: true, reviewStatus: 'corrected' })
    expect(await statusOf(id)).toEqual({ pending: 2, confirmed: 0, corrected: 1 })
  })

  it('确认：记录校核人与时间；已修正的确认后仍是「已修正」；已确认的条款还能再修正，状态随之回到「已修正」（验收 3）', async () => {
    const id = await uploadFixture('confirm')
    const plain = await confirm(id, (await itemOf(id, 'ORG 9.1.3')).id)
    expect(plain).toMatchObject({ code: 'ORG 9.1.3', reviewStatus: 'confirmed', reviewer: ADMIN_DISPLAY, revised: false })
    expect(plain.reviewedAt).toEqual(expect.any(String))

    const fixedId = (await itemOf(id, 'ORG 9.1.2')).id
    await apiFetch(`${reviewUrl(id)}/${fixedId}`, { method: 'PATCH', body: { provision: { ...(await detailOf(id, fixedId)).provision, guidance: '人工补充的指导材料。' } } })
    const fixed = await confirm(id, fixedId)
    expect(fixed).toMatchObject({ code: 'ORG 9.1.2', reviewStatus: 'corrected', revised: true })

    // 已确认后仍可修正（校核员发现已确认的有错时还能改），状态回到「已修正」并更新校核人时间
    const plainId = plain.id
    const reFixed = await apiFetch<any>(`${reviewUrl(id)}/${plainId}`, { method: 'PATCH', body: { provision: { ...plain.provision, text: `${plain.provision.text} （确认后补充）` } } })
    expect(reFixed).toMatchObject({ reviewStatus: 'corrected', revised: true, reviewer: ADMIN_DISPLAY })
    expect(await statusOf(id)).toEqual({ pending: 1, confirmed: 0, corrected: 2 })
  })

  it('批量确认：只确认待校核且可确认的条款，其余逐条报出原因；重复执行不重复计数（验收 3、4）', async () => {
    // 全新的批次：全部确认
    const fresh = await uploadFixture('batch-fresh')
    expect(await apiFetch<ConfirmManyResult>(`${reviewUrl(fresh)}/confirm-batch`, { method: 'POST' }))
      .toEqual({ confirmed: 3, skipped: [] })
    expect(await statusOf(fresh)).toEqual({ pending: 0, confirmed: 3, corrected: 0 })
    expect(await apiFetch<ConfirmManyResult>(`${reviewUrl(fresh)}/confirm-batch`, { method: 'POST' }))
      .toEqual({ confirmed: 0, skipped: [
        { id: expect.any(Number), code: 'ORG 9.1.1', reason: '不是待校核状态' },
        { id: expect.any(Number), code: 'ORG 9.1.2', reason: '不是待校核状态' },
        { id: expect.any(Number), code: 'ORG 9.1.3', reason: '不是待校核状态' },
      ] })

    // 已有两条校核过的批次：只确认剩下的一条，另两条如实报出
    const mixed = await uploadFixture('batch-mixed')
    const fixedId = (await itemOf(mixed, 'ORG 9.1.2')).id
    await apiFetch(`${reviewUrl(mixed)}/${fixedId}`, { method: 'PATCH', body: { provision: { ...(await detailOf(mixed, fixedId)).provision, guidance: '人工补充。' } } })
    await confirm(mixed, fixedId)
    const plainId = (await itemOf(mixed, 'ORG 9.1.3')).id
    await confirm(mixed, plainId)
    expect(await apiFetch<ConfirmManyResult>(`${reviewUrl(mixed)}/confirm-batch`, { method: 'POST' }))
      .toEqual({ confirmed: 1, skipped: [
        { id: fixedId, code: 'ORG 9.1.2', reason: '不是待校核状态' },
        { id: plainId, code: 'ORG 9.1.3', reason: '不是待校核状态' },
      ] })
    expect(await statusOf(mixed)).toEqual({ pending: 0, confirmed: 2, corrected: 1 })
  })

  it('有残余的条款：未处置不能确认；补录会真的追加到字段且只能做一次；忽略必须写原因；处置完才能确认（验收 2、4）', async () => {
    const id = await uploadFixture('residual', { brokenFive: 4 }) // ORG（组织）9.1.4 的五选一只有 4 段 → 4 行结构异常残余
    const ov0 = await apiFetch<any>(reviewUrl(id))
    expect(ov0).toMatchObject({ total: 4, attentionCount: 1, openResiduals: 4, annexCount: 0 })
    expect(ov0.byConfidence).toEqual({ ok: 3, residual: 0, structural: 1, incomplete: 0 })
    expect(ov0.items[0]).toMatchObject({ code: 'ORG 9.1.4', needsAttention: true, confirmable: false, openResiduals: 4 })
    expect(ov0.items.slice(1).every((i: any) => i.confirmable && !i.needsAttention)).toBe(true)
    const itemId = ov0.items[0].id

    // 未处置残余：单条确认与批量确认都不放行，且说明原因
    const blocked = await confirm(id, itemId).catch((e: unknown) => e)
    expect(blocked).toMatchObject({ statusCode: 400 })
    expect(rejectReason(blocked)).toContain('还有 4 行未识别残余未处置')
    expect(await apiFetch<ConfirmManyResult>(`${reviewUrl(id)}/confirm-batch`, { method: 'POST' }))
      .toEqual({ confirmed: 3, skipped: [{ id: itemId, code: 'ORG 9.1.4', reason: '还有 4 行未识别残余未处置' }] })

    // 校验：忽略必须写原因；补录必须指定字段；残余序号无效
    const dispose = (body: unknown) => apiFetch(`${reviewUrl(id)}/${itemId}/residuals`, { method: 'POST', body }).catch((e: unknown) => e)
    expect(rejectReason(await dispose({ index: 0, action: 'ignored', note: '  ' }))).toContain('必须填写原因')
    expect(rejectReason(await dispose({ index: 0, action: 'absorbed' }))).toContain('必须指定补到哪个字段')
    expect(rejectReason(await dispose({ index: 9, action: 'ignored', note: 'x' }))).toContain('残余序号无效')
    expect((await detailOf(id, itemId)).openResiduals).toBe(4) // 被拒绝的处置都没有生效

    // 补录第 1 行到「审计行动」：服务端把该行追加进当前值，状态变为已修正
    const absorbed = await apiFetch<any>(`${reviewUrl(id)}/${itemId}/residuals`, { method: 'POST', body: { index: 0, action: 'absorbed', target: 'actions', note: '模板行误判' } })
    expect(absorbed.openResiduals).toBe(3)
    expect(absorbed.reviewStatus).toBe('corrected')
    expect(absorbed.provision.actions).toEqual(['Do the audit thing.', 'Documented and Implemented (Conformity)'])
    expect(absorbed.parsed.actions).toEqual(['Do the audit thing.']) // 解析原值不变
    expect(absorbed.residuals[0].disposition.note).toContain('审计行动')

    // 已处置的行不能再处置：无论补录还是忽略都被拒绝，内容没有重复追加
    const again = await dispose({ index: 0, action: 'absorbed', target: 'actions' })
    expect(again).toMatchObject({ statusCode: 400 })
    expect(rejectReason(again)).toContain('已经处置过')
    expect(rejectReason(await dispose({ index: 0, action: 'ignored', note: '改主意了' }))).toContain('已经处置过')
    const after = await detailOf(id, itemId)
    expect(after.provision.actions).toHaveLength(2)
    expect(after.openResiduals).toBe(3)

    // 其余 3 行忽略并写原因
    for (const index of [1, 2, 3]) {
      const r = await apiFetch<any>(`${reviewUrl(id)}/${itemId}/residuals`, { method: 'POST', body: { index, action: 'ignored', note: '五选一模板段数异常，不影响条款内容' } })
      expect(r.openResiduals).toBe(3 - index)
    }
    const settled = await detailOf(id, itemId)
    expect(settled.confirmBlocker).toBeNull()
    expect(settled.residuals.map((r: any) => r.disposition.action)).toEqual(['absorbed', 'ignored', 'ignored', 'ignored'])

    // 处置完毕后可以确认；因为有过补录修正，状态是「已修正」
    const done = await confirm(id, itemId)
    expect(done).toMatchObject({ reviewStatus: 'corrected', openResiduals: 0 })
    expect(await statusOf(id)).toEqual({ pending: 0, confirmed: 3, corrected: 1 })
  })

  it('带附件的条款：标记为含附件并进残余清单，确认前必须处置；标记随概览与详情返回', async () => {
    const id = await uploadFixture('annex', { annex: true })
    const ov = await apiFetch<any>(reviewUrl(id))
    expect(ov.annexCount).toBe(1)
    expect(ov.items.map((i: any) => i.hasAnnex)).toEqual([true, false, false, false]) // 带附件的那条需关注，置顶
    expect(ov.items[0]).toMatchObject({ code: 'ORG 9.1.4', confidence: 'residual', openResiduals: 1, confirmable: false })
    const d = await detailOf(id, ov.items[0].id)
    expect(d.residuals).toEqual([{ index: 0, where: '附件 · 条款主表（含图片或嵌入对象）', line: expect.stringContaining('含附件'), disposition: null }])
    expect(d.provision).toMatchObject({ text: 'The Operator shall be checked for annex item 4.', guidance: 'Refer to the IRM.' }) // 九字段照常
    expect(rejectReason(await confirm(id, d.id).catch((e: unknown) => e))).toContain('还有 1 行未识别残余未处置')
    await apiFetch(`${reviewUrl(id)}/${d.id}/residuals`, { method: 'POST', body: { index: 0, action: 'ignored', note: '已对照原件核对，附件不影响条款正文' } })
    expect(await confirm(id, d.id)).toMatchObject({ reviewStatus: 'confirmed', hasAnnex: true })
  })

  it('校验：修正值缺必填内容 → 400 且不生效；不认识的标记代码不收；不存在的条款或批次 → 404', async () => {
    const id = await uploadFixture('validate')
    const itemId = (await itemOf(id, 'ORG 9.1.1')).id
    const bad = await apiFetch(`${reviewUrl(id)}/${itemId}`, { method: 'PATCH', body: { provision: { text: '只有正文' } } }).catch((e: unknown) => e)
    expect(bad).toMatchObject({ statusCode: 400 })
    expect(rejectReason(bad)).toContain('必填内容')
    expect(await detailOf(id, itemId)).toMatchObject({ reviewStatus: 'pending', revised: false })

    const withBogus = await apiFetch<any>(`${reviewUrl(id)}/${itemId}`, { method: 'PATCH', body: {
      provision: { subsection: '1.1 Fixture validate', text: 'The Operator shall be checked.', nature: 'S', markers: ['[MA]', '(GM)', 'BOGUS', '<script>'] },
    } })
    expect(withBogus.provision.markers).toEqual(['[MA]', '(GM)'])

    await expect(apiFetch(`${reviewUrl(id)}/999999`)).rejects.toMatchObject({ statusCode: 404 })
    await expect(apiFetch(`${reviewUrl(id)}/999999/confirm`, { method: 'POST', body: {} })).rejects.toMatchObject({ statusCode: 404 })
    await expect(apiFetch(reviewUrl(999999))).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('M1（里程碑 1）工单 03：标准导入写接口的按人授权与操作人留痕', () => {
  /** 期望值按规格「按人授权」矩阵独立抄录（standard.import.write 的中文名）；测试库在用绑定非零，不提示重跑种子 */
  const DENY_MESSAGE = '没有「标准导入的上传、校核、发布与交叉校验」权限'
  const itemRowOf = (itemId: number) =>
    testDb.all(sql`select code, review_status, reviewer, reviewer_user_id from import_item_result where id = ${itemId}`) as {
      code: string; review_status: string; reviewer: string | null; reviewer_user_id: number | null
    }[]
  const adminId = () => (testDb.all(sql`select id from app_user where account = ${DEMO_ADMIN}`) as { id: number }[])[0]!.id

  it('操作人留痕：上传记导入人、保存修正/处置残余/确认/批量确认记校核人（姓名列与身份列直接查测试库核对）；批量确认只改它确认的那些行', async () => {
    await loginAs(DEMO_ADMIN)
    const id = await uploadFixture('actor-single', { brokenFive: 4 })
    // 上传：姓名列是当前用户的姓名，身份列是他的标识（存量行不回填——没有任何回填逻辑）
    const batch = testDb.all(sql`select importer, importer_user_id from import_batch where id = ${id}`) as {
      importer: string; importer_user_id: number | null
    }[]
    expect(batch).toEqual([{ importer: ADMIN_DISPLAY, importer_user_id: adminId() }])

    const find = async (code: string) => {
      const ov = await apiFetch<any>(reviewUrl(id))
      return ov.items.find((i: any) => i.code === code) as { id: number }
    }

    // 保存修正：ORG 9.1.1
    const fixId = (await find('ORG 9.1.1')).id
    const before = await apiFetch<any>(`${reviewUrl(id)}/${fixId}`)
    await apiFetch(`${reviewUrl(id)}/${fixId}`, { method: 'PATCH', body: { provision: { ...before.provision, guidance: '人工补充的指导材料。' } } })
    expect(itemRowOf(fixId)).toEqual([{ code: 'ORG 9.1.1', review_status: 'corrected', reviewer: ADMIN_DISPLAY, reviewer_user_id: adminId() }])

    // 处置残余（补录）：ORG 9.1.4 的第 0 行——处置记录的「经手人」同样取当前用户
    const residId = (await find('ORG 9.1.4')).id
    const absorbed = await apiFetch<any>(`${reviewUrl(id)}/${residId}/residuals`, {
      method: 'POST', body: { index: 0, action: 'absorbed', target: 'actions', note: '模板行误判' },
    })
    expect(absorbed.residuals[0].disposition.by).toBe(ADMIN_DISPLAY)
    expect(itemRowOf(residId)).toEqual([{ code: 'ORG 9.1.4', review_status: 'corrected', reviewer: ADMIN_DISPLAY, reviewer_user_id: adminId() }])

    // 确认一条：ORG 9.1.2
    const plainId = (await find('ORG 9.1.2')).id
    await apiFetch(`${reviewUrl(id)}/${plainId}/confirm`, { method: 'POST', body: {} })
    expect(itemRowOf(plainId)).toEqual([{ code: 'ORG 9.1.2', review_status: 'confirmed', reviewer: ADMIN_DISPLAY, reviewer_user_id: adminId() }])

    // 批量确认（另一个批次）：只确认「待校核且可确认」的三条；被残余拦住的 ORG 9.1.4 保持待校核、两列都为空
    const other = await uploadFixture('actor-many', { brokenFive: 4 })
    const r = await apiFetch<ConfirmManyResult>(`${reviewUrl(other)}/confirm-batch`, { method: 'POST' })
    expect(r.confirmed).toBe(3)
    const rows = testDb.all(sql`select code, review_status, reviewer, reviewer_user_id from import_item_result where batch_id = ${other} order by code`) as {
      code: string; review_status: string; reviewer: string | null; reviewer_user_id: number | null
    }[]
    expect(rows).toHaveLength(4)
    for (const row of rows.filter((x) => x.code !== 'ORG 9.1.4'))
      expect(row, row.code).toEqual({ code: row.code, review_status: 'confirmed', reviewer: ADMIN_DISPLAY, reviewer_user_id: adminId() })
    expect(rows.find((x) => x.code === 'ORG 9.1.4')).toEqual({ code: 'ORG 9.1.4', review_status: 'pending', reviewer: null, reviewer_user_id: null })
  })

  it('七个写接口：审计员会话一律 403 并带可读原因；只读接口照常 200；未登录 401；换回演示管理员照常', async () => {
    await loginAs(DEMO_ADMIN)
    const id = await uploadFixture('perm-gate', { brokenFive: 4 })
    const ov = await apiFetch<any>(reviewUrl(id))
    const fixId = (ov.items.find((i: any) => i.code === 'ORG 9.1.1') as { id: number }).id
    const residId = (ov.items.find((i: any) => i.code === 'ORG 9.1.4') as { id: number }).id

    // 未登录（裸请求不带会话标识）：登录门先拦，与登录门同一句原因
    const anon = await fetch('/api/import/upload', { method: 'POST' })
    expect([anon.status, ((await anon.json()) as { message?: string }).message]).toEqual([401, '未登录或登录已失效，请重新登录'])

    try {
      // 换审计员登录（zhangzhiming 只持有自制检查单的编制权，没有标准导入写权限）
      await loginAs('zhangzhiming')
      const denied = async (path: string, init: RequestInit = {}) => {
        const res = await apiRequest(path, init)
        const label = `${init.method ?? 'GET'} ${path}`
        expect(res.status, label).toBe(403)
        expect(((await res.json()) as { message?: string }).message, label).toBe(DENY_MESSAGE)
      }
      const json = { 'content-type': 'application/json' } as const
      // 七个写接口各一条：上传、保存修正、处置残余、确认一条、批量确认、发布、PDF（便携文档格式）交叉校验
      const pdfForm = new FormData()
      pdfForm.append('files', new Blob([Buffer.from('%fake-pdf')]), 'cross.pdf')
      await denied('/api/import/upload', { method: 'POST', body: new FormData() })
      await denied(`/api/import/batches/${id}/review/${fixId}`, { method: 'PATCH', headers: json, body: JSON.stringify({ provision: {} }) })
      await denied(`/api/import/batches/${id}/review/${residId}/residuals`, { method: 'POST', headers: json, body: JSON.stringify({ index: 0, action: 'ignored', note: 'x' }) })
      await denied(`/api/import/batches/${id}/review/${fixId}/confirm`, { method: 'POST' })
      await denied(`/api/import/batches/${id}/review/confirm-batch`, { method: 'POST' })
      await denied(`/api/import/batches/${id}/publish`, { method: 'POST' })
      await denied('/api/standard/pdf-check', { method: 'POST', body: pdfForm })
      // 权限闸在取批次之前：无权者对不存在的批次也得到 403，而不是 404
      const probe = await apiRequest(`/api/import/batches/999999/publish`, { method: 'POST' })
      expect(probe.status).toBe(403)

      // 只读接口只要登录：批次详情、逐条解析结果、差异报告、发布预览、校核台两个读取、条款库查询与派生视图
      const readable = async (path: string) => expect((await apiRequest(path)).status, path).toBe(200)
      await readable(`/api/import/batches/${id}`)
      await readable(`/api/import/batches/${id}/items`)
      await readable(`/api/import/batches/${id}/diff`)
      await readable(`/api/import/batches/${id}/publish`)
      await readable(reviewUrl(id))
      await readable(`${reviewUrl(id)}/${fixId}`)
      await readable('/api/standard/items')
      await readable('/api/standard/checklists')
      await readable('/api/standard/versions')
    } finally {
      // 恢复演示管理员会话，后面的用例（与别的文件共用引导的惯例）不受影响
      await loginAs(DEMO_ADMIN)
    }

    // 演示管理员照常：同一条确认接口从 403 变为放行
    const allowed = await apiRequest(`/api/import/batches/${id}/review/${fixId}/confirm`, { method: 'POST' })
    expect(allowed.status).toBe(200)
  })
})

describe('M1（里程碑 1，检查单）工单 05：标准发布与批次原件下载的操作日志', () => {
  /** 操作日志的一行（直接查测试库核对，字段名照表列） */
  interface OpLogRow {
    id: number
    actor_id: number | null
    actor_snapshot_json: string
    action: string
    object_type: string | null
    object_id: number | null
    result: string
    details_json: string
  }
  const opLogRows = (action: string, objectId?: number): OpLogRow[] =>
    (objectId === undefined
      ? testDb.all(sql`select id, actor_id, actor_snapshot_json, action, object_type, object_id, result, details_json
          from operation_log where action = ${action} order by id`)
      : testDb.all(sql`select id, actor_id, actor_snapshot_json, action, object_type, object_id, result, details_json
          from operation_log where action = ${action} and object_id = ${objectId} order by id`)) as OpLogRow[]
  const userIdOf = (account: string) =>
    (testDb.all(sql`select id from app_user where account = ${account}`) as { id: number }[])[0]!.id

  it('标准发布：成功记一行（对象为批次，详情有入库与覆盖条数，操作人是发布人）；碰撞被拦下不记；覆盖发布再记一行；被权限拒绝记 permission.denied（无对象）', async () => {
    await loginAs(DEMO_ADMIN)
    // 首次发布：全新批次（ORG（组织）9.1.1–9.1.3 三条，内容带用例标签）
    const first = await uploadFixture('oplog-publish')
    await apiFetch(`${reviewUrl(first)}/confirm-batch`, { method: 'POST' })
    const published = await apiFetch<any>(`/api/import/batches/${first}/publish`, { method: 'POST', body: {} })
    expect(published.status).toBe('published')
    // 发布人只在操作日志里留痕（批次表没有发布人身份列，规格待用户裁定 D21）：核对这一行
    expect(opLogRows('standard.publish', first)).toEqual([
      {
        id: expect.any(Number),
        actor_id: userIdOf(DEMO_ADMIN),
        actor_snapshot_json: JSON.stringify({ account: DEMO_ADMIN, displayName: ADMIN_DISPLAY }),
        action: 'standard.publish',
        object_type: 'import_batch',
        object_id: first,
        result: 'success',
        details_json: JSON.stringify({ itemsPublished: 3, overwritten: 0 }),
      },
    ])

    // 同编号的另一份样本：先碰撞（什么都不写，不记日志），再覆盖发布（记一行，覆盖条数入详情）
    const second = await uploadFixture('oplog-overwrite')
    await apiFetch(`${reviewUrl(second)}/confirm-batch`, { method: 'POST' })
    const collision = await apiFetch<any>(`/api/import/batches/${second}/publish`, { method: 'POST', body: {} })
    expect(collision.status).toBe('collision')
    expect(opLogRows('standard.publish', second)).toEqual([]) // 碰撞被拦下、什么都没写：不记
    const overwrite = await apiFetch<any>(`/api/import/batches/${second}/publish`, { method: 'POST', body: { overwrite: true } })
    expect(overwrite.status).toBe('published')
    expect(overwrite.summary).toMatchObject({ itemsPublished: 3, overwritten: 3 })
    expect(opLogRows('standard.publish', second)).toHaveLength(1)
    expect(JSON.parse(opLogRows('standard.publish', second)[0]!.details_json)).toEqual({ itemsPublished: 3, overwritten: 3 })

    // 审计员发起发布：被权限拒绝，记 permission.denied（发布接口不传对象信息，对象列为空；详情带被拒的权限码）
    const denialsBefore = opLogRows('permission.denied').filter((r) => r.actor_id === userIdOf('zhangzhiming')).length
    await loginAs('zhangzhiming')
    const denied = await apiRequest(`/api/import/batches/${second}/publish`, { method: 'POST' })
    expect(denied.status).toBe(403)
    const zhangDenials = opLogRows('permission.denied').filter((r) => r.actor_id === userIdOf('zhangzhiming'))
    expect(zhangDenials).toHaveLength(denialsBefore + 1)
    const denial = zhangDenials.at(-1)!
    expect(denial).toMatchObject({
      action: 'permission.denied', actor_id: userIdOf('zhangzhiming'),
      object_type: null, object_id: null, result: 'failure',
    })
    expect(JSON.parse(denial.details_json)).toEqual({ permission: 'standard.import.write' })
    await loginAs(DEMO_ADMIN)
  })

  it('批次原件下载：成功记一行 archive.download（对象为批次、详情带文件名）；被权限拒绝记 permission.denied（带对象与权限码）；批次不存在不记', async () => {
    await loginAs(DEMO_ADMIN)
    const id = await uploadFixture('oplog-archive')
    const archiveUrl = `/api/import/batches/${id}/archive`

    // 批次不存在：404，不记下载日志（只记成功的下载）
    expect((await apiRequest('/api/import/batches/999999/archive')).status).toBe(404)
    expect(opLogRows('archive.download', 999999)).toEqual([])

    // 下载成功：记一行
    expect((await apiRequest(archiveUrl)).status).toBe(200)
    expect(opLogRows('archive.download', id)).toEqual([
      {
        id: expect.any(Number),
        actor_id: userIdOf(DEMO_ADMIN),
        actor_snapshot_json: JSON.stringify({ account: DEMO_ADMIN, displayName: ADMIN_DISPLAY }),
        action: 'archive.download',
        object_type: 'import_batch',
        object_id: id,
        result: 'success',
        details_json: JSON.stringify({ fileName: 'fixture-oplog-archive.docx' }),
      },
    ])

    // 审计员下载：403 之前先记 permission.denied——详情带被拒的权限码，对象列就是被拒下载的批次
    await loginAs('zhangzhiming')
    const denied = await apiRequest(archiveUrl)
    expect(denied.status).toBe(403)
    expect(opLogRows('permission.denied', id)).toEqual([
      {
        id: expect.any(Number),
        actor_id: userIdOf('zhangzhiming'),
        actor_snapshot_json: JSON.stringify({ account: 'zhangzhiming', displayName: '张志明' }),
        action: 'permission.denied',
        object_type: 'import_batch',
        object_id: id,
        result: 'failure',
        details_json: JSON.stringify({ permission: 'standard.archive.download' }),
      },
    ])
    // 未登录：登录门先拦，到不了判权这一层，也不记（没有可记的操作人）
    const before = opLogRows('permission.denied', id).length
    const anon = await fetch(archiveUrl)
    expect(anon.status).toBe(401)
    expect(opLogRows('permission.denied', id)).toHaveLength(before)
    await loginAs(DEMO_ADMIN)
  })
})
