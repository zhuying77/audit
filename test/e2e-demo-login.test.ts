// 演示登录、登录门与基础查询接口的端到端测试（M0（里程碑 0）工单 03 验收；登录门是 M1（里程碑 1，检查单）工单 01）：登录 → 当前用户 → 退出；名册（组织树、按专业与单位筛选）；配置版本；登录门。
// 期望值来自独立真值源：样例名册的独立抄录（姓名、职务、折算后的整专业，不引用种子常量自推）、规格登记的九个配置键名、
// 规格登记的公开接口清单与未登录文案。
// M1（里程碑 1，检查单）工单 02：会话用户多带 roles（角色编码）与 permissions（权限码）——期望值按规格「按人授权」
// 的矩阵独立给定；配置编码从七个变八个（新增 checklist_workflow）。
// M1（里程碑 1，检查单）工单 04：名册改按角色取数——入册看「在用、当天在有效期内、角色在用」的审计员绑定（有效期边界
// 用服务层 listAuditors 传固定「今天」验证，接口用例用确定早于真实今天的日期）；库里没有任何在用的角色绑定时接口返回
// 空清单并带可读提示 notice；按专业筛选只算「记录状态有效且当天在有效期内」的授权。
//
// 隔离约定同既有端到端文件：只用 data/test-m0 前缀的专属库与存档目录（本文件不上传文件，存档目录只是占位）；
// 专属库先跑完整条迁移链再执行种子；结束时比对真实存档目录 data/uploads 与开发库 data/audit.db 的快照，证明测试没有触碰它们。
// 会话靠 Cookie（会话小甜饼）维持，由 test/helpers/api-session.ts 保管：登录后记下响应设置的会话标识，之后每个请求像浏览器一样自动带上；
// 另有一项把服务停掉再起，验证会话不依赖服务端内存。
// M1（里程碑 1，检查单）工单 01 的登录门：未登录调受保护接口 401、访问页面地址 302 到登录页并带回跳地址；公开的只有登录、账号清单、当前用户、退出、健康检查五个接口。
// 「演示登录」一节的用例各自管理会话（多数从清掉会话开始）；名册与配置两节的取数辅助函数都带着会话（服务起来后先以演示管理员登录一次）。
// 末尾两项守着「库还没有迁移」的情形：出错翻译只认「库里没有这张表」；零张表的空库上登录门照常工作（页面地址 302、未登录 401，都不查库），
// 需要查库的接口如实说明原因（库是全新的空文件，也在隔离前缀内；用完删除，最后把服务切回种子库）。
// 库、种子、服务与登录的引导收在 test/helpers/api-session.ts 的 setupSeededServer 里，在文件顶层 await 它
//（@nuxt/test-utils 的 setup 内部挂 vitest 钩子，必须在文件顶层求值期间调用，不能放进 beforeAll）。
import { afterAll, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { startServer, stopServer, $fetch, fetch } from '@nuxt/test-utils/e2e'
import { eq, sql } from 'drizzle-orm'
import { appUser, auditorAuthorization, userRole } from '../server/db/schema'
import { badRequest, missingTableReason, withMissingTableReason } from '../server/utils/http-errors'
import { listAuditors } from '../server/utils/user-service'
import type { OrgNode, UserProfile } from '../server/utils/user-service'
import type { SessionUser } from '../server/utils/session'
import type { SettingVersion } from '../server/utils/setting-service'
import { DEMO_ADMIN, SEEDED_AT, apiFetch, apiRequest, clearSession, currentSession, loginAs, postJson, sessionCookies, setSession, setupSeededServer } from './helpers/api-session'
import { createTestIsolation } from './helpers/test-isolation'

const TEST_DB = 'data/test-m0-login.db'
const TEST_UPLOADS = 'data/test-m0-login-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
/** 规格登记的未登录文案：受保护接口未登录时响应体里的原因（独立抄录，不引用服务端常量） */
const UNAUTHENTICATED = '未登录或登录已失效，请重新登录'
/** 断言重定向的请求要带的选项：默认会跟着跳走，看到的是登录页的 200；带它才能看到 302 与跳转地址 */
const MANUAL: RequestInit = { redirect: 'manual' }

/** 样例名册的独立抄录（姓名、职务、折算后的整专业），出处同种子测试：符合性报告（CR）样例第 3 页 */
const ROSTER: { name: string; jobTitle: string; disciplines: string[] }[] = [
  { name: '于晓晨', jobTitle: '内审员', disciplines: ['FLT'] },
  { name: '何佳', jobTitle: '内审员', disciplines: ['FLT'] },
  { name: '何羿', jobTitle: '内审员', disciplines: ['FLT'] },
  { name: '史国向', jobTitle: '内审员', disciplines: ['ORG'] },
  { name: '周昊阳', jobTitle: '内审员', disciplines: ['FLT'] },
  { name: '张志明', jobTitle: '内审员', disciplines: ['GRH', 'ORG'] },
  { name: '张远逸', jobTitle: '飞行员', disciplines: ['FLT', 'GRH'] },
  { name: '曹俊颖', jobTitle: '职员', disciplines: ['FLT'] },
  { name: '李国珍', jobTitle: '内审员', disciplines: ['CGO', 'GRH'] },
  { name: '李文彬', jobTitle: '职员', disciplines: ['MNT'] },
  { name: '李晓春', jobTitle: '副经理', disciplines: ['FLT'] },
  { name: '王晶晶', jobTitle: '职员', disciplines: ['ORG'] },
  { name: '王珊华', jobTitle: '内审员', disciplines: ['ORG'] },
  { name: '王璐', jobTitle: '内审员', disciplines: ['MNT'] },
  { name: '王鑫', jobTitle: '内审员', disciplines: ['MNT'] },
  { name: '王鸿威', jobTitle: '机长/内审员', disciplines: ['FLT'] },
  { name: '茹金', jobTitle: '内审员', disciplines: ['MNT'] },
  { name: '薛晓青', jobTitle: '内审员', disciplines: ['MNT'] },
  { name: '郭华', jobTitle: '内审员', disciplines: ['SEC'] },
  { name: '郭磊', jobTitle: '飞行员/内审员', disciplines: ['FLT'] },
  { name: '陈文轩', jobTitle: '内审员', disciplines: ['DSP', 'GRH', 'ORG'] },
  { name: '黄皝', jobTitle: '内审员', disciplines: ['MNT'] },
]
/** 八个专业分册的专业码与中文名（专业字典与「授权专业用中文名显示」的独立期望值） */
const DISCIPLINE_NAMES: Record<string, string> = {
  ORG: '组织与管理', FLT: '飞行', DSP: '签派', CAB: '客舱',
  MNT: '维修', GRH: '地面保障', CGO: '货运', SEC: '安保',
}
/** 规格登记的九个配置键名与种子里的中文名 */
const SETTING_NAMES: Record<string, string> = {
  risk_matrix: '风险矩阵', deadline_rule: '期限规则', audit_frequency: '审计频次', numbering: '编号样式',
  notification_thresholds: '通知阈值', calendar: '工作日历', company_profile: '公司资料',
  checklist_workflow: '自制检查单审批流程', plan_workflow: '计划审批流程（年度批次、专项立项与计划变更）',
  confirmation_workflow: '确认单流程（接口人核对与单位领导签认）', rectify_workflow: '根因与延期审批流程',
  report_workflow: '任务报告审核流程', report_output: '报告输出参数',
}
/** 规格与种子票面列出的八个计划实证单位 */
const UNITS = ['机务工程部', '飞机维修部', '飞行技术部', '飞行部', '运行控制中心', '网络保障部', '保卫部', '南京分公司']

// 测试隔离辅助（清理白名单、真实数据快照与指纹）从 test/helpers/test-isolation.ts 引入，几个测试文件共用一份实现
const { removeTestPath, snapshot, fileStamp } = createTestIsolation('data/test-m0')

const realUploadsBefore = snapshot(REAL_UPLOADS)
/** 真实开发库的三个文件：主文件、预写日志、共享内存。库一旦被打开，后两个就可能被改动，所以三个文件一起比 */
const REAL_DB_FILES = [REAL_DB, `${REAL_DB}-wal`, `${REAL_DB}-shm`]
const realDbBefore = REAL_DB_FILES.map(fileStamp)

// 引导（收在 test/helpers/api-session.ts 的 setupSeededServer 里）：清掉上一次留下的专属库、存档目录与空库一族（末尾的空库用例用），
// 专属库跑完整条迁移链并开启外键（与种子测试同一做法）、装入种子，起真实构建的服务，
// 服务起来后先以演示管理员登录一次——登录门之后名册、配置等接口都要求登录，取数辅助函数不带会话选项的调用都带着它
const { db: testDb } = await setupSeededServer({
  dbPath: TEST_DB,
  uploadsPath: TEST_UPLOADS,
  isolationPrefix: 'data/test-m0',
  alsoRemove: ['data/test-m0-empty.db', 'data/test-m0-empty.db-wal', 'data/test-m0-empty.db-shm'],
})

const rejectReason = async (res: Response) => String(((await res.json()) as { message?: string }).message ?? '')
/** 当前用户（带着会话标识） */
const me = async (): Promise<SessionUser | null> => {
  const body = (await (await apiRequest('/api/auth/me')).json()) as { user: SessionUser | null }
  return body.user
}
/** 名册接口返回的清单（接口不分页、一次给全，没有另给总数） */
const auditorsOf = async (query = ''): Promise<UserProfile[]> => {
  const url: string = query ? `/api/roster/auditors?${query}` : '/api/roster/auditors'
  const { items } = await apiFetch<{ items: UserProfile[] }>(url)
  return items
}
const namesOf = (rows: UserProfile[]) => rows.map((r) => r.displayName)
/** 发一个应当被拒绝的名册请求，返回状态码与响应体里的原因 */
async function rosterRejection(query: string): Promise<[number, string]> {
  const res = await apiRequest(`/api/roster/auditors?${query}`)
  return [res.status, await rejectReason(res)]
}
const tree = async () => (await apiFetch<{ items: OrgNode[] }>('/api/roster/organizations')).items
const settings = async () => (await apiFetch<{ items: SettingVersion[] }>('/api/settings')).items

afterAll(() => {
  // 测试期间真实存档目录与开发库不应被创建、删除或改写。
  // 开发库连预写日志、共享内存两个文件一起比：库哪怕只是被打开过，这两个文件也会变；原本不存在的文件不能被创建出来
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(REAL_DB_FILES.map(fileStamp)).toEqual(realDbBefore)
})

describe('演示登录（M0（里程碑 0）工单 03）', () => {
  it('未登录：当前用户接口正常回答「空用户」（200，不是报错也不是跳转）；账号清单列出种子账号（演示管理员加 22 名审计员，各带姓名与岗位）', async () => {
    clearSession()
    const res = await apiRequest('/api/auth/me')
    // 没登录是一种正常状态：状态码 200、响应体里用户为空，不重定向
    expect([res.status, res.headers.get('location')]).toEqual([200, null])
    expect(await res.json()).toEqual({ user: null })
    expect(await me()).toBeNull()

    const { items } = await $fetch<{ items: { account: string; displayName: string; jobTitle: string | null }[] }>('/api/auth/accounts')
    expect(items).toHaveLength(ROSTER.length + 1)
    // 演示管理员排在最前（录入在先）；其余 22 人与样例名册逐人一致，顺序不变
    expect(items[0]).toMatchObject({ account: 'admin', displayName: '演示管理员', jobTitle: '系统管理员' })
    expect(items.slice(1).map((a) => [a.displayName, a.jobTitle])).toEqual(ROSTER.map((r) => [r.name, r.jobTitle]))
    // 账号各不相同；清单只有账号、姓名、岗位三项——假登录没有密码，也不下发别的字段
    expect(new Set(items.map((a) => a.account)).size).toBe(items.length)
    for (const a of items) expect(Object.keys(a).sort()).toEqual(['account', 'displayName', 'jobTitle'])
  })

  it('登录门（页面地址）：未登录访问各页面地址，服务端 302 到登录页并带回跳地址（路径加查询串）；登录页与框架内部路径（/_nuxt/…）不受限', async () => {
    clearSession()
    // 单页应用形态：每个页面地址原本返回的都是同一份页面壳。登录门之后，未登录的请求在服务端就被重定向到登录页，
    // 回跳地址是原地址（路径加查询串）编码后的值
    for (const path of ['/', '/auditors', '/settings', '/items', '/items/import', '/items/import-review', '/items/import?batch=3&step=publish']) {
      const res = await apiRequest(path, MANUAL)
      expect([res.status, res.headers.get('location')], path).toEqual([302, `/login?redirect=${encodeURIComponent(path)}`])
    }
    // 对照：不带 redirect: 'manual' 时请求跟着跳到登录页，看到的是 200——所以断言重定向必须带 redirect: 'manual'
    const followed = await apiRequest('/auditors')
    const final = new URL(followed.url)
    expect([followed.status, `${final.pathname}${final.search}`]).toEqual([200, '/login?redirect=%2Fauditors'])

    // 登录页本身不受限：照常返回页面壳
    const login = await apiRequest('/login', MANUAL)
    expect([login.status, login.headers.get('location'), login.headers.get('content-type')]).toEqual([200, null, expect.stringContaining('text/html')])
    const shell = await login.text()
    expect(shell).toContain('id="__nuxt"')
    // 框架内部路径与静态资源不受限：页面壳引用的构建产物（/_nuxt/…）未登录也照常取到，否则登录页的脚本与样式都加载不了
    const assets = [...new Set([...shell.matchAll(/(?:src|href)="(\/_nuxt\/[^"]+)"/g)].map((m) => m[1]))]
    expect(assets.length).toBeGreaterThan(0)
    for (const asset of assets) {
      const res = await apiRequest(asset, MANUAL)
      expect([res.status, res.headers.get('location')], asset).toEqual([200, null])
    }
  })

  it('登录门（接口）：未登录调用受保护接口一律 401，响应体 message 是可读原因；五个公开接口不要求登录，行为与加登录门之前一致', async () => {
    clearSession()
    // 受保护接口：读、写、上传、原件下载都一样，而且先于接口自己的判断（批次不存在不再得到 404）
    const protectedCalls: [string, RequestInit][] = [
      ['/api/roster/auditors', {}], ['/api/roster/organizations', {}], ['/api/disciplines', {}], ['/api/settings', {}],
      ['/api/standard/items', {}], ['/api/standard/versions', {}], ['/api/standard/checklists', {}],
      ['/api/import/batches/999999', {}], ['/api/import/batches/999999/archive', {}], ['/api/import/batches/999999/review', {}],
      ['/api/import/upload', { method: 'POST' }], ['/api/import/batches/999999/publish', { method: 'POST' }],
      ['/api/standard/pdf-check', { method: 'POST' }],
    ]
    for (const [path, init] of protectedCalls) {
      const res = await apiRequest(path, init)
      expect([res.status, await rejectReason(res)], path).toEqual([401, UNAUTHENTICATED])
    }
    // 报错形态：状态码 401、标准状态短语、原因放响应体 message（页面上的提示取的就是它）
    expect(await (await apiRequest('/api/roster/auditors')).json()).toMatchObject({
      statusCode: 401, statusMessage: 'Unauthorized', message: UNAUTHENTICATED,
    })

    // 五个公开接口：不带会话标识，照常得到接口自己的回答
    const health = await fetch('/api/health')
    expect([health.status, await health.json()]).toEqual([200, { ok: true }])
    const meRes = await fetch('/api/auth/me')
    expect([meRes.status, await meRes.json()]).toEqual([200, { user: null }])
    const accounts = await fetch('/api/auth/accounts')
    expect([accounts.status, ((await accounts.json()) as { items: unknown[] }).items.length]).toEqual([200, ROSTER.length + 1])
    // 登录接口自己的校验照常：被拒绝的登录是 400 并说明原因，不是 401
    const rejected = await fetch('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: 'nobody-here' }),
    })
    expect([rejected.status, await rejectReason(rejected)]).toEqual([400, '账号不存在'])
    const signedOut = await fetch('/api/auth/logout', { method: 'POST' })
    expect([signedOut.status, await signedOut.json()]).toEqual([200, { ok: true }])
  })

  it('登录门（路径变体）：大小写、结尾斜杠、连续斜杠、百分号编码、尾随空格、路径穿越写法，要么 401、要么 302 到登录页，没有一个能拿到 200 的数据', async () => {
    clearSession()
    // 六种写法都到不了数据：/API（应用程序接口）/… 大小写不同、不在公开接口清单里，落进页面分支；其余的路径部分经框架解码或前缀比对后
    // 仍以 /api/ 开头，落进接口分支（/%61pi/… 解码一次后就是 /api/…，与明文写法同一判定，见 server/middleware/auth-gate.ts 的注释）。
    // 两类落点都安全，所以只断言「不是 200 带数据」，不把用例拴在某一种解码行为上
    for (const variant of ['/API/roster/auditors', '/api/roster/auditors/', '/api//roster/auditors', '/%61pi/roster/auditors', '/api/roster/auditors%20', '/api/roster/auditors/..;/x']) {
      const res = await apiRequest(variant, MANUAL)
      const location = res.headers.get('location') ?? ''
      expect(res.status === 401 || (res.status === 302 && location.startsWith('/login?redirect=')), variant).toBe(true)
      // 响应体里没有名册数据：两类落点的正文分别是拒绝原因与跳转提示
      expect(await res.text(), variant).not.toContain('于晓晨')
    }
  })

  it('选中账号即登录：返回当前用户，并把账号名写进仅 HTTP（超文本传输协议）可读的 Cookie（会话小甜饼）', async () => {
    clearSession()
    const res = await postJson('/api/auth/login', { account: 'zhangzhiming' })
    expect(res.status).toBe(200)

    const user = (await res.json()) as SessionUser
    // 姓名、岗位取自样例名册；等级样例里没有，如实为空；所属单位是公司根节点
    expect(user).toMatchObject({ account: 'zhangzhiming', displayName: '张志明', jobTitle: '内审员', grade: null })
    expect(user.organization.name).toBe('中国邮政航空有限责任公司')
    // 授权专业是整专业（样例的检查单范围是地面保障第 2—4 子部分、组织第 1—4 子部分，按整专业折算成两个专业），用中文名显示；
    // 每条带截止日，界面据此标「已过期」
    expect([...user.disciplines].sort((a, b) => a.code.localeCompare(b.code))).toEqual([
      { code: 'GRH', name: '地面保障', validUntil: '2027-12-31' }, { code: 'ORG', name: '组织与管理', validUntil: '2027-12-31' },
    ])
    // M1（里程碑 1）工单 02：会话用户带角色与权限——审计员绑「审计员」；
    // M3（里程碑 3，整改闭环）工单 01 起审计员另持确认单编制（confirmation.write）与验证办理（rectify.verify）
    expect(user.roles).toEqual(['auditor'])
    expect(user.permissions).toEqual(['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify'])
    expect(user).not.toHaveProperty('status')
    expect(user).not.toHaveProperty('authorizations')

    // 会话标识：值是账号名；页面脚本读不到（HttpOnly）；七天有效；同站请求才会带上
    const [cookie] = sessionCookies(res)
    if (!cookie) throw new Error('登录响应没有设置会话标识')
    const attributes = cookie.split(';').map((a) => a.trim().toLowerCase())
    expect(cookie.startsWith('audit_session=zhangzhiming')).toBe(true)
    expect(attributes).toContain('httponly')
    expect(attributes).toContain('samesite=lax')
    expect(attributes).toContain('path=/')
    expect(attributes).toContain('max-age=604800')
    expect(currentSession()).toBe('zhangzhiming')
  })

  it('演示管理员的角色与权限（M1（里程碑 1）工单 02，M2（里程碑 2）并入四码，M3（里程碑 3）并入六码与三个单位侧角色，M4（里程碑 4，报告）工单 01 并入五码）：绑六个角色、并集持有全部二十三个权限码；「当前用户」接口返回同一份', async () => {
    clearSession()
    const admin = (await (await postJson('/api/auth/login', { account: DEMO_ADMIN })).json()) as SessionUser
    // 六个角色按绑定写入顺序；M4（里程碑 4，报告）工单 01 起二十三个权限码 =
    // qa_manager（16 个）∪ approver（2 个）∪ sys_admin（1 个）∪ unit_signer（3 个）∪ rectifier（2 个）∪ verifier（2 个），恰好全表（viewer 未绑定，其 report.export（报告导出）与 qa_manager 重复、不影响覆盖）
    expect(admin.roles).toEqual(['qa_manager', 'approver', 'sys_admin', 'unit_signer', 'rectifier', 'verifier'])
    expect([...admin.permissions].sort()).toEqual([
      'checklist.custom.approve', 'checklist.custom.disable', 'checklist.custom.write',
      'checklist.template.manage', 'confirmation.sign', 'confirmation.write', 'evidence.download',
      'ledger.manage', 'log.operation.view', 'offline.transfer', 'plan.approve', 'plan.write',
      'rectify.approve', 'rectify.execute', 'rectify.verify',
      'report.export', 'report.finalize', 'report.review', 'report.template.manage', 'report.write',
      'standard.archive.download', 'standard.checklist.sync', 'standard.import.write',
    ])
    // 「当前用户」接口据此取到同一份角色与权限
    const meUser = await me()
    expect(meUser?.roles).toEqual(admin.roles)
    expect(meUser?.permissions).toEqual(admin.permissions)
  })

  it('会话保持有效：之后的请求只带着会话标识，查到的仍是这位用户；换一个账号登录后才换成另一个人', async () => {
    clearSession()
    const first = (await (await postJson('/api/auth/login', { account: 'guohua' })).json()) as SessionUser
    expect(currentSession()).toBe('guohua')
    expect(first).toMatchObject({ account: 'guohua', displayName: '郭华', jobTitle: '内审员' })
    expect(first.disciplines).toEqual([{ code: 'SEC', name: '安保', validUntil: '2027-12-31' }])
    // 之后的请求不再提供账号，只带会话标识——查到的仍是同一个人、内容不变
    expect(await me()).toEqual(first)
    expect(await me()).toEqual(first)

    // 换人登录：会话标识随之更换，当前用户变成新账号
    const second = (await (await postJson('/api/auth/login', { account: 'liguozhen' })).json()) as SessionUser
    expect(currentSession()).toBe('liguozhen')
    expect(await me()).toEqual(second)
    expect(await me()).toMatchObject({ account: 'liguozhen', displayName: '李国珍' })
    // 不带标识的请求仍是未登录
    expect((await $fetch<{ user: SessionUser | null }>('/api/auth/me')).user).toBeNull()
  })

  it('登录校验：账号缺失、类型不对、格式不对、不存在都被拒绝，且不建立会话', async () => {
    const bad = [undefined, {}, { account: 42 }, { account: '' }, { account: '   ' }, { account: 'not an account!' }, { account: 'nobody-here' }]
    for (const body of bad) {
      setSession('sentinel') // 已有登录不变：被拒绝的登录既不建立新会话，也不改写已有标识
      const res = await postJson('/api/auth/login', body)
      expect([res.status, sessionCookies(res).length, currentSession()], JSON.stringify(body)).toEqual([400, 0, 'sentinel'])
    }
    expect(await rejectReason(await postJson('/api/auth/login', { account: 'nobody-here' }))).toBe('账号不存在')
    expect(await rejectReason(await postJson('/api/auth/login', { account: 'not an account!' }))).toBe('账号格式不正确')
    clearSession()
  })

  it('已停用的账号不能登录、不出现在账号清单，带着它的旧会话标识也不算已登录；恢复在用后一切照旧', async () => {
    const setStatus = (status: 'active' | 'inactive') =>
      testDb.run(sql`update app_user set status = ${status} where account = 'wanglu'`)
    try {
      // 先登录拿到会话标识，再把账号停用：模拟「登录之后被停用」
      await postJson('/api/auth/login', { account: 'wanglu' })
      expect(await me()).toMatchObject({ account: 'wanglu', displayName: '王璐' })
      setStatus('inactive')

      expect(await me()).toBeNull()
      const res = await postJson('/api/auth/login', { account: 'wanglu' })
      expect([res.status, await rejectReason(res)]).toEqual([400, '账号已停用，不能登录'])
      const { items } = await $fetch<{ items: { account: string }[] }>('/api/auth/accounts')
      expect(items.map((a) => a.account)).not.toContain('wanglu')
      expect(items).toHaveLength(ROSTER.length)
    } finally {
      setStatus('active')
    }
    expect((await postJson('/api/auth/login', { account: 'wanglu' })).status).toBe(200)
    expect(await me()).toMatchObject({ account: 'wanglu', displayName: '王璐' })
  })

  it('手工伪造或过期的会话标识不被认作已登录：指向不存在的账号、格式不对的值都按未登录处理', async () => {
    for (const cookie of ['audit_session=nobody-here', 'audit_session=', 'audit_session=%3Cscript%3E', `audit_session=${'a'.repeat(40)}`]) {
      const { user } = await $fetch<{ user: SessionUser | null }>('/api/auth/me', { headers: { cookie } })
      expect(user, cookie).toBeNull()
    }
  })

  it('登录门只认有效会话：伪造、过期、指向已停用账号的会话标识，接口 401、页面 302，和没带标识一样；有效会话不受影响', async () => {
    const PROTECTED = '/api/roster/auditors'
    /** 登录门对这一次请求的判定：受保护接口的状态码与原因、页面地址的状态码与跳转地址。
     *  给了请求选项就原样发（伪造的标识）；不带就带着现有的会话标识 */
    const verdict = async (forged?: RequestInit) => {
      const send = forged ? fetch : apiRequest
      const api = await send(PROTECTED, forged)
      const page = await send('/auditors', { ...forged, ...MANUAL })
      return [[api.status, await rejectReason(api)], [page.status, page.headers.get('location')]]
    }
    const SIGNED_OUT = [[401, UNAUTHENTICATED], [302, '/login?redirect=%2Fauditors']]
    const SIGNED_IN = [[200, ''], [200, null]]

    // 没带标识：会话过期（七天）后浏览器不再带它，等同这一种
    clearSession()
    expect(await verdict()).toEqual(SIGNED_OUT)
    // 伪造：不存在的账号、空值、形态不对、超长
    for (const value of ['nobody-here', '', '%3Cscript%3E', 'a'.repeat(40)]) {
      expect(await verdict({ headers: { cookie: `audit_session=${value}` } }), `audit_session=${value}`).toEqual(SIGNED_OUT)
    }
    // 有效会话：接口照常回答，页面地址不跳转
    await loginAs('wanglu')
    expect(await verdict()).toEqual(SIGNED_IN)
    // 登录之后账号被停用：同一个标识立刻不算已登录；恢复在用后同一枚标识重新有效
    const setStatus = (status: 'active' | 'inactive') =>
      testDb.run(sql`update app_user set status = ${status} where account = 'wanglu'`)
    try {
      setStatus('inactive')
      expect(await verdict()).toEqual(SIGNED_OUT)
      expect(await me()).toBeNull()
    } finally {
      setStatus('active')
    }
    expect(await verdict()).toEqual(SIGNED_IN)
    clearSession()
  })

  it('退出登录：服务端让浏览器清除会话标识，之后查当前用户为空；没有会话时退出也照常成功', async () => {
    await postJson('/api/auth/login', { account: 'chenwenxuan' })
    expect(await me()).toMatchObject({ account: 'chenwenxuan', displayName: '陈文轩' })

    const res = await postJson('/api/auth/logout')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    const [cookie] = sessionCookies(res)
    if (!cookie) throw new Error('退出响应没有清除会话标识')
    expect(cookie.split(';').map((a) => a.trim().toLowerCase())).toContain('max-age=0')
    expect(currentSession()).toBeNull() // 浏览器据此丢弃标识
    expect(await me()).toBeNull()

    expect((await postJson('/api/auth/logout')).status).toBe(200)
    expect(await me()).toBeNull()
  })

  it('服务重启后会话仍然有效：会话不记在服务端内存里，重启后带着同一个标识查到的还是这位用户', async () => {
    await postJson('/api/auth/login', { account: 'shiguoxiang' })
    const before = await me()
    expect(before).toMatchObject({ account: 'shiguoxiang', displayName: '史国向' })

    await stopServer()
    await startServer()

    expect(await me()).toEqual(before)
    expect(currentSession()).toBe('shiguoxiang')
  })
})

describe('审计员名册（M0（里程碑 0）工单 03；M1（里程碑 1）工单 04 起按角色取数）', () => {
  it('组织树：公司根节点下挂八个计划实证单位，层级与编码齐全', async () => {
    const items = await tree()
    expect(items).toHaveLength(1)
    const [company] = items
    if (!company) throw new Error('组织树没有根节点')
    expect(company).toMatchObject({ name: '中国邮政航空有限责任公司', kind: 'company', parentId: null })
    expect(company.children.map((c) => c.name)).toEqual(UNITS)
    for (const unit of company.children) {
      expect(unit.parentId, unit.name).toBe(company.id)
      expect(unit.children, unit.name).toEqual([])
    }
    const codes = [company, ...company.children].map((o) => o.code)
    expect(codes.every((c) => typeof c === 'string' && c.length > 0)).toBe(true)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('专业字典：八个专业、中文名齐全，客舱标记不适用', async () => {
    const { items } = await apiFetch<{ items: { code: string; name: string; notApplicable: boolean }[] }>('/api/disciplines')
    expect(items.map((d) => d.code)).toEqual(['ORG', 'FLT', 'DSP', 'CAB', 'MNT', 'GRH', 'CGO', 'SEC'])
    for (const d of items) expect([d.code, d.name]).toEqual([d.code, DISCIPLINE_NAMES[d.code]])
    expect(items.filter((d) => d.notApplicable).map((d) => d.code)).toEqual(['CAB'])
  })

  it('名册：22 名审计员逐人核对姓名、岗位与授权专业；演示管理员不在册；等级全部未登记（不编造）', async () => {
    const items = await auditorsOf()
    expect(items).toHaveLength(ROSTER.length)
    expect(namesOf(items)).toEqual(ROSTER.map((r) => r.name)) // 顺序与样例一致
    expect(items.some((r) => r.account === 'admin')).toBe(false)
    for (const [i, row] of items.entries()) {
      const expected = ROSTER[i]
      if (!expected) throw new Error(`名册多出一人：${row.displayName}`)
      expect([row.displayName, row.jobTitle]).toEqual([expected.name, expected.jobTitle])
      expect(row.grade, row.displayName).toBeNull() // 样例名册没有等级一栏：如实为空
      expect([row.status, row.organization.name], row.displayName)
        .toEqual(['active', '中国邮政航空有限责任公司'])
      // 授权是整专业记录：专业码、中文名、有效期与状态都如实返回
      const codes = row.authorizations.map((a) => a.disciplineCode).sort()
      expect(codes, row.displayName).toEqual([...expected.disciplines].sort())
      for (const a of row.authorizations) {
        expect(a.disciplineName, row.displayName).toBe(DISCIPLINE_NAMES[a.disciplineCode])
        expect([a.status, a.validFrom, a.validUntil], row.displayName).toEqual(['active', '2026-01-01', '2027-12-31'])
      }
    }
    // 22 人合计 27 条整专业授权
    expect(items.reduce((n, r) => n + r.authorizations.length, 0)).toBe(27)
  })

  it('按专业筛选：八个专业各自的结果与样例名册折算的整专业一致（客舱没有人）', async () => {
    for (const code of Object.keys(DISCIPLINE_NAMES)) {
      const expected = ROSTER.filter((r) => r.disciplines.includes(code)).map((r) => r.name)
      expect(namesOf(await auditorsOf(`discipline=${code}`)), code).toEqual(expected)
    }
    // 抽查两个人数：飞行 9 人（于晓晨、何佳、何羿、周昊阳、张远逸、曹俊颖、李晓春、王鸿威、郭磊），维修 6 人
    expect(namesOf(await auditorsOf('discipline=FLT'))).toEqual([
      '于晓晨', '何佳', '何羿', '周昊阳', '张远逸', '曹俊颖', '李晓春', '王鸿威', '郭磊',
    ])
    expect(await auditorsOf('discipline=MNT')).toHaveLength(6)
    expect(await auditorsOf('discipline=CAB')).toEqual([])
  })

  it('按单位筛选：公司（含全部下级）名下 22 人；部门名下暂时没有人；可以与专业筛选叠加', async () => {
    const [company] = await tree()
    if (!company) throw new Error('组织树没有根节点')
    const companyQuery = `organizationId=${company.id}`
    expect(namesOf(await auditorsOf(companyQuery))).toEqual(ROSTER.map((r) => r.name))

    // 种子数据里 22 人统一挂公司根节点（样例没有部门一栏），所以按部门筛不到人——如实为空，不是接口出错
    for (const unit of company.children) {
      expect(await auditorsOf(`organizationId=${unit.id}`), unit.name).toEqual([])
    }

    // 叠加：公司名下 + 维修专业 = 名册里有维修授权的 6 个人
    const maintenance = ROSTER.filter((r) => r.disciplines.includes('MNT')).map((r) => r.name)
    expect(namesOf(await auditorsOf(`${companyQuery}&discipline=MNT`))).toEqual(maintenance)
  })

  it('授权记录的状态如实返回：按专业筛选只算「有效」记录；暂停或撤销不改变名册人数', async () => {
    const setAuthorizationStatus = (account: string, disciplineCode: string, status: string) =>
      testDb.run(sql`update auditor_authorization set status = ${status}
        where user_id = (select id from app_user where account = ${account}) and discipline_code = ${disciplineCode}`)
    try {
      setAuthorizationStatus('chenwenxuan', 'DSP', 'revoked') // 他另有地面保障、组织两个专业
      setAuthorizationStatus('guohua', 'SEC', 'suspended') // 他只有安保一个专业
      const items = await auditorsOf()
      expect(items).toHaveLength(ROSTER.length) // 两人都仍在册
      const chen = items.find((r) => r.account === 'chenwenxuan')
      const guo = items.find((r) => r.account === 'guohua')
      expect(chen?.authorizations.find((a) => a.disciplineCode === 'DSP')).toMatchObject({ status: 'revoked', disciplineName: '签派' })
      expect(guo?.authorizations.map((a) => [a.disciplineCode, a.status])).toEqual([['SEC', 'suspended']])

      // 筛选只认「有效」记录：签派、安保现在都没有人；地面保障不受影响
      expect(await auditorsOf('discipline=DSP')).toEqual([])
      expect(await auditorsOf('discipline=SEC')).toEqual([])
      expect(namesOf(await auditorsOf('discipline=GRH'))).toEqual(['张志明', '张远逸', '李国珍', '陈文轩'])
    } finally {
      setAuthorizationStatus('chenwenxuan', 'DSP', 'active')
      setAuthorizationStatus('guohua', 'SEC', 'active')
    }
    expect(namesOf(await auditorsOf('discipline=DSP'))).toEqual(['陈文轩'])
    expect(namesOf(await auditorsOf('discipline=SEC'))).toEqual(['郭华'])
  })

  it('名册口径（M1（里程碑 1）工单 04）：入册看「审计员」角色绑定，不看授权——删光某人的授权他仍在册；给演示管理员一条授权他也不入册（他没有这个绑定）', async () => {
    const userIdOf = (account: string) => sql`(select id from app_user where account = ${account})`
    const grantsOf = (account: string) =>
      testDb.select().from(auditorAuthorization).where(eq(auditorAuthorization.userId, userIdOf(account))).all()
    const [admin] = testDb.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, 'admin')).all()
    if (!admin) throw new Error('种子库里没有演示管理员')
    // 郭华只有安保一个专业：把他的授权行全部删掉；再给演示管理员临时补一条组织专业的授权
    const backup = grantsOf('guohua')
    expect(backup).toHaveLength(1)
    testDb.run(sql`delete from auditor_authorization where user_id = ${userIdOf('guohua')}`)
    testDb.insert(auditorAuthorization).values({
      userId: admin.id, disciplineCode: 'ORG', validFrom: '2026-01-01', validUntil: '2027-12-31',
      status: 'active', basis: '测试临时插入', grantedBy: admin.id, grantedAt: SEEDED_AT,
    }).run()
    try {
      const items = await auditorsOf()
      expect(items).toHaveLength(ROSTER.length)
      const guo = items.find((r) => r.account === 'guohua')
      expect(guo).toMatchObject({ displayName: '郭华' })
      expect(guo?.authorizations).toEqual([]) // 没有任何授权记录也在册：授权专业一栏显示「无」
      expect(items.some((r) => r.account === 'admin')).toBe(false)
      // 按专业筛选筛的仍是授权：安保现在没有人；组织专业多出的那条属于演示管理员，不进名册
      expect(await auditorsOf('discipline=SEC')).toEqual([])
      expect(namesOf(await auditorsOf('discipline=ORG'))).toEqual(['史国向', '张志明', '王晶晶', '王珊华', '陈文轩'])
    } finally {
      testDb.run(sql`delete from auditor_authorization where user_id in (${userIdOf('guohua')}, ${userIdOf('admin')})`)
      testDb.insert(auditorAuthorization).values(backup).run()
    }
    expect((await auditorsOf()).reduce((n, r) => n + r.authorizations.length, 0)).toBe(27)
  })

  it('入册看在用且当天有效的绑定（M1（里程碑 1）工单 04）：解除审计员绑定就不在册；绑定到期也不在册、截止日当天仍在册、还没生效也不在册（服务层传固定「今天」）', async () => {
    // 郭华的审计员绑定按（账号, 角色编码）定位；先验证基线在册
    expect(namesOf(await auditorsOf())).toContain('郭华')
    const setBindingStatus = (status: string) =>
      testDb.run(sql`update user_role set status = ${status}
        where user_id = (select id from app_user where account = 'guohua') and role_id = (select id from role where code = 'auditor')`)
    const setBindingValidity = (validFrom: string, validUntil: string | null) =>
      testDb.run(sql`update user_role set valid_from = ${validFrom}, valid_until = ${validUntil}
        where user_id = (select id from app_user where account = 'guohua') and role_id = (select id from role where code = 'auditor')`)
    // 服务层用例固定的「今天」（远期，与真实日期无关）：有效期边界按它断言
    const FIXED_TODAY = '2030-01-01'
    try {
      // 解除（撤销）绑定：接口名册里立刻没有他；恢复后在册
      setBindingStatus('revoked')
      expect(namesOf(await auditorsOf())).not.toContain('郭华')
      expect(await auditorsOf()).toHaveLength(ROSTER.length - 1)
      setBindingStatus('active')
      expect(namesOf(await auditorsOf())).toContain('郭华')

      // 到期日早于固定的今天：服务层名册（传固定「今天」）里没有他——接口（用真实「今天」）仍在册，
      // 恰好证明「今天」确实是可传入的参数，两边取的是不同的日期
      setBindingValidity('2026-01-01', '2029-12-31')
      expect(namesOf(listAuditors({}, testDb, FIXED_TODAY))).not.toContain('郭华')
      expect(namesOf(await auditorsOf())).toContain('郭华')
      // 截止日当天仍算有效（与权限判定 permissionsOf 同一口径）
      setBindingValidity('2026-01-01', FIXED_TODAY)
      expect(namesOf(listAuditors({}, testDb, FIXED_TODAY))).toContain('郭华')
      // 生效日晚于固定的今天：绑定还没生效，不在册
      setBindingValidity('2030-01-02', null)
      expect(namesOf(listAuditors({}, testDb, FIXED_TODAY))).not.toContain('郭华')
    } finally {
      // 恢复种子原状：生效日 2026-01-01、不设到期、在用
      testDb.run(sql`update user_role set valid_from = '2026-01-01', valid_until = null, status = 'active'
        where user_id = (select id from app_user where account = 'guohua') and role_id = (select id from role where code = 'auditor')`)
    }
    expect(await auditorsOf()).toHaveLength(ROSTER.length)
    expect(namesOf(await auditorsOf())).toContain('郭华')
  })

  it('库里没有任何在用的角色绑定时（M1（里程碑 1）工单 04）：名册接口返回空清单并带可读提示 notice；绑定恢复后名册照常、提示消失', async () => {
    const backup = testDb.select().from(userRole).all()
    expect(backup.length).toBeGreaterThanOrEqual(ROSTER.length) // 22 名审计员各一条，演示管理员另有三条
    testDb.run(sql`delete from user_role`)
    try {
      const res = await apiRequest('/api/roster/auditors')
      expect(res.status).toBe(200)
      const body = (await res.json()) as { items: UserProfile[]; notice?: string }
      expect(body.items).toEqual([])
      expect(body.notice).toBe('这个库还没有装入角色绑定数据。名册按『审计员』角色取人，请重跑种子。')
    } finally {
      testDb.insert(userRole).values(backup).run()
    }
    // 绑定恢复：名册回到 22 人，提示不再出现；有绑定时的空清单（客舱没有人）也不带提示——提示只说明「没装绑定数据」
    const restored = await apiFetch<{ items: UserProfile[]; notice?: string }>('/api/roster/auditors')
    expect(restored.items).toHaveLength(ROSTER.length)
    expect(restored.notice).toBeUndefined()
    const cabin = await apiFetch<{ items: UserProfile[]; notice?: string }>('/api/roster/auditors?discipline=CAB')
    expect(cabin.items).toEqual([])
    expect(cabin.notice).toBeUndefined()
  })

  it('按专业筛选只算当天仍在有效期内的授权（M1（里程碑 1）工单 04）：到期改到过去或生效日改到未来都筛不到他；名册本身与授权的如实展示不受影响', async () => {
    // 郭华只有安保一个专业：把这条授权的有效期改掉
    const setValidity = (validFrom: string, validUntil: string) =>
      testDb.run(sql`update auditor_authorization set valid_from = ${validFrom}, valid_until = ${validUntil}
        where user_id = (select id from app_user where account = 'guohua') and discipline_code = 'SEC'`)
    try {
      // 授权已过期：按安保筛不到他，但名册本身仍在册（入册看角色绑定），授权记录照实返回（页面据此标「已过期」）
      setValidity('2019-01-01', '2020-01-01')
      expect(await auditorsOf('discipline=SEC')).toEqual([])
      expect(await auditorsOf()).toHaveLength(ROSTER.length)
      const guo = (await auditorsOf()).find((r) => r.account === 'guohua')
      expect(guo?.authorizations).toEqual([
        { disciplineCode: 'SEC', disciplineName: '安保', status: 'active', validFrom: '2019-01-01', validUntil: '2020-01-01' },
      ])
      // 生效日改到未来：还没生效，同样筛不到
      setValidity('2099-01-01', '2099-12-31')
      expect(await auditorsOf('discipline=SEC')).toEqual([])
    } finally {
      setValidity('2026-01-01', '2027-12-31')
    }
    expect(namesOf(await auditorsOf('discipline=SEC'))).toEqual(['郭华'])
  })

  it('筛选值不合法：未知的专业码、不存在的单位、不是正整数的单位标识都返回 400 并说明原因；空串视为不限', async () => {
    expect(await rosterRejection('discipline=XYZ')).toEqual([400, '未知的专业编码：XYZ'])
    expect(await rosterRejection('discipline=mnt')).toEqual([400, '未知的专业编码：mnt']) // 专业码区分大小写
    expect(await rosterRejection('organizationId=999999')).toEqual([400, '组织不存在'])
    for (const bad of ['abc', '-1', '1.5', '0']) {
      expect(await rosterRejection(`organizationId=${bad}`), bad).toEqual([400, '组织标识必须是正整数'])
    }
    expect(await auditorsOf('discipline=&organizationId=')).toHaveLength(ROSTER.length)
  })

  it('登录门：名册、组织树、专业字典与配置版本未登录 401，登录后照常查看（按角色与授权的拦截随后续工单落实）', async () => {
    const paths = ['/api/roster/auditors', '/api/roster/organizations', '/api/disciplines', '/api/settings']
    clearSession()
    for (const path of paths) {
      const res = await apiRequest(path)
      expect([res.status, await rejectReason(res)], path).toEqual([401, UNAUTHENTICATED])
    }
    await loginAs(DEMO_ADMIN)
    for (const path of paths) {
      expect((await apiRequest(path)).status, path).toBe(200)
    }
  })
})

describe('配置版本（M0（里程碑 0）工单 03）', () => {
  it('十三个编码各一个版本，都是当前生效（修订号 1）；录入人与录入时间照种子；取值已解析成对象', async () => {
    const items = await settings()
    expect(items).toHaveLength(13)
    expect([...new Set(items.map((s) => s.code))].sort()).toEqual(Object.keys(SETTING_NAMES).sort())
    for (const s of items) {
      expect([s.name, s.status, s.revisionNo], s.code).toEqual([SETTING_NAMES[s.code], 'active', 1])
      expect([s.effectiveAt, s.createdBy, s.createdAt], s.code).toEqual(['2026-01-01', '演示管理员', SEEDED_AT])
      expect(typeof s.value, s.code).toBe('object')
      expect(s, s.code).not.toHaveProperty('valueJson') // 下发的是解析后的取值，不是存储用的文本
    }
    // 取值抽查：证明已解析且内容与种子一致（完整取值由种子测试逐项核对）
    const valueOf = (code: string) => {
      const item = items.find((s) => s.code === code)
      if (!item) throw new Error(`缺少配置 ${code}`)
      return item.value as Record<string, unknown>
    }
    expect(valueOf('deadline_rule')).toMatchObject({ defaultWorkdays: 10 })
    expect(valueOf('calendar')).toMatchObject({ year: 2026 })
    const levels = (valueOf('risk_matrix').levels as { level: number; min: number; max: number }[])
      .map((l) => [l.level, l.min, l.max])
    expect(levels).toEqual([[1, 1, 3], [2, 4, 12], [3, 15, 16], [4, 20, 25]])
  })

  it('同一编码的多个版本都列出（修订号从大到小），状态照实返回；每个编码最多一个「当前生效」版本', async () => {
    testDb.run(sql`insert into app_setting (code, revision_no, name, value_json, status, effective_at, created_by, created_at)
      values ('numbering', 2, '编号样式', '{"pattern":"demo"}', 'draft', null,
              (select id from app_user where account = 'admin'), '2026-11-24T01:00:00.000Z')`)
    try {
      const items = await settings()
      expect(items).toHaveLength(14)
      const numbering = items.filter((s) => s.code === 'numbering')
      expect(numbering.map((s) => [s.revisionNo, s.status, s.effectiveAt])).toEqual([[2, 'draft', null], [1, 'active', '2026-01-01']])
      expect(numbering.map((s) => s.value)).toEqual([{ pattern: 'demo' }, expect.any(Object)])
      const active = items.filter((s) => s.status === 'active')
      expect(active).toHaveLength(13)
      expect(new Set(active.map((s) => s.code)).size).toBe(13)
    } finally {
      testDb.run(sql`delete from app_setting where code = 'numbering' and revision_no = 2`)
    }
    expect(await settings()).toHaveLength(13)
  })

  it('只读：配置接口没有写入口，写请求进不了任何处理器，版本列表不变', async () => {
    const before = await settings()
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      // 带着会话发：不带会话会先被登录门挡成 401，测不到接口自己有没有写入口
      const res = await apiRequest('/api/settings', {
        method, headers: { 'content-type': 'application/json' },
        body: method === 'DELETE' ? undefined : JSON.stringify({ code: 'numbering', revisionNo: 1, value: { pattern: 'tampered' } }),
      })
      // 这个地址只注册了读取处理器：写请求匹配不到任何处理器，框架照例回单页应用的页面壳（超文本标记语言），
      // 不会是接口结果。将来若补上写接口，这里的响应会变成 JSON（JavaScript 对象表示法），断言随之提醒更新
      expect(res.headers.get('content-type') ?? '', method).not.toContain('application/json')
    }
    expect(await settings()).toEqual(before)
  })
})

describe('操作日志（M1（里程碑 1，检查单）工单 05：登录、退出与日志查询）', () => {
  /** 日志查询接口的返回体形状（服务端 listOperationLogs 的输出加操作人下拉用的 actors） */
  interface LogsBody {
    total: number
    items: {
      id: number; occurredAt: string; action: string; actionName: string
      actorId: number | null; actor: { account: string; displayName?: string }
      objectType: string | null; objectId: number | null; result: string; details: Record<string, unknown>
    }[]
    actors: { id: number; account: string; displayName: string }[]
  }
  const logs = async (query = ''): Promise<LogsBody> => apiFetch<LogsBody>(`/api/logs/operations${query ? `?${query}` : ''}`)
  const userIdOf = (account: string) =>
    (testDb.all(sql`select id from app_user where account = ${account}`) as { id: number }[])[0]!.id

  it('登录成功、登录失败、退出各写一行：成功行带操作人标识与快照；失败行操作人标识为空、快照记被尝试的账号、详情只有原因；没有会话时退出不记', async () => {
    clearSession()
    // 登录成功（王璐是种子里的审计员）
    const res = await postJson('/api/auth/login', { account: 'wanglu' })
    expect(res.status).toBe(200)
    // 登录失败：账号不存在（带着有效会话发起，被拒绝的登录不改写会话——这里只关心日志）
    const rejected = await postJson('/api/auth/login', { account: 'nobody-here' })
    expect(rejected.status).toBe(400)
    // 退出（有效会话）
    expect((await postJson('/api/auth/logout')).status).toBe(200)
    const wanglu = userIdOf('wanglu')
    // 没有会话时再退出一次：照常成功，但不记日志（先换管理员登录拿到查询权，再核对条数）
    expect((await postJson('/api/auth/logout')).status).toBe(200)
    await loginAs(DEMO_ADMIN)

    // 登录成功行：操作人标识、账号与姓名快照齐全，动作与结果正确
    const successes = await logs(`actor=${wanglu}&action=login.success`)
    expect(successes.items[0]).toMatchObject({
      action: 'login.success', actionName: '登录成功', actorId: wanglu, result: 'success',
      actor: { account: 'wanglu', displayName: '王璐' }, objectType: null, objectId: null,
    })
    // 登录失败行（最近一条就是上面那次）：操作人标识为空，快照记被尝试的账号，详情只有原因——没有任何凭据字段
    const failures = await logs('action=login.failure')
    expect(failures.items[0]).toMatchObject({
      action: 'login.failure', actionName: '登录失败', actorId: null, result: 'failure',
      actor: { account: 'nobody-here' },
    })
    expect(failures.items[0]!.details).toEqual({ reason: '账号不存在' })
    // 退出行：王璐只有一条（第二次退出没有会话，没有再记）
    const logouts = await logs(`actor=${wanglu}&action=logout`)
    expect(logouts.total).toBe(1)
    expect(logouts.items[0]).toMatchObject({ action: 'logout', actionName: '退出登录', actorId: wanglu, result: 'success' })
    // 按时间倒序：同一份结果里发生时间不增
    const any = await logs('size=50')
    for (let i = 1; i < any.items.length; i += 1) {
      expect(any.items[i - 1]!.occurredAt >= any.items[i]!.occurredAt, `第 ${i} 行`).toBe(true)
    }
    // 操作人下拉的取人：只在日志里实际出现过的人（演示管理员登录过、王璐登录过；快照姓名带全）
    const actorOptions = any.actors.map((a) => a.account)
    for (const account of ['admin', 'wanglu']) expect(actorOptions, account).toContain(account)
  })

  it('日志查询接口：未登录 401、无权限 403 并带可读原因；入参不合法 400 并说明原因；分页夹取不报错', async () => {
    // 未登录：登录门先拦
    clearSession()
    const anon = await apiRequest('/api/logs/operations')
    expect([anon.status, await rejectReason(anon)]).toEqual([401, UNAUTHENTICATED])
    // 审计员（张志明只持有自制检查单的编制权）：403，原因按权限矩阵独立抄录
    await loginAs('zhangzhiming')
    const denied = await apiRequest('/api/logs/operations')
    expect(denied.status).toBe(403)
    expect(((await denied.json()) as { message?: string }).message).toBe('没有「查看操作日志」权限')

    // 演示管理员（绑系统管理员）：照常查询
    await loginAs(DEMO_ADMIN)
    const ok = await apiRequest('/api/logs/operations')
    expect(ok.status).toBe(200)

    // 入参不合法：操作人、动作、日期形态、起止关系、半边区间
    const bad = async (query: string, reason: string) => {
      const res = await apiRequest(`/api/logs/operations?${query}`)
      expect([res.status, await rejectReason(res)], query).toEqual([400, reason])
    }
    await bad('actor=abc', '操作人必须是正整数')
    await bad('actor=0', '操作人必须是正整数')
    await bad('actor=-1', '操作人必须是正整数')
    await bad('action=bogus', '未知的动作：bogus')
    await bad('from=2026/11/25&to=2026/11/26', '起始日期必须是「年-月-日」的真实日期，形如 2026-11-25')
    await bad('from=2026-11-25&to=2026-13-01', '截止日期必须是「年-月-日」的真实日期，形如 2026-11-25')
    await bad('from=2026-11-26&to=2026-11-25', '起始日期不能晚于截止日期')
    await bad('from=2026-11-25', '起止日期要一起给出')
    // 合法筛选：动作只出该动作的行；分页参数不合法也不报错（夹取：页码回 1、0 条回默认 20、超上限回 100）
    const failures = await logs('action=login.failure&size=5')
    expect(failures.items.every((r) => r.action === 'login.failure')).toBe(true)
    expect(failures.items.length).toBeLessThanOrEqual(5)
    const clamped = await logs('page=-1&size=0')
    expect(clamped.items.length).toBeLessThanOrEqual(20)
    const big = await logs('size=1000')
    expect(big.items.length).toBeLessThanOrEqual(100)
    expect(big.total).toBe(clamped.total) // 同一份无筛选条件，只是分页参数不同
  })
})

describe('库还没有迁移时（M0（里程碑 0）工单 03）', () => {
  const MISSING = (table: string) => `数据库里没有数据表「${table}」：这个库可能还没有执行迁移，或者连接的不是预期的库`

  it('报错的统一出口：400 带上原因；只把「库里没有这张表」译成可读原因，别的错误原样抛出', () => {
    // 请求被拒绝：状态码 400，原因放响应体
    expect(badRequest('组织标识必须是正整数')).toMatchObject({ statusCode: 400, statusMessage: 'Bad Request', message: '组织标识必须是正整数' })
    expect(missingTableReason(new Error('no such table: app_user'))).toBe(MISSING('app_user'))
    for (const other of [new Error('no such column: "importer_user_id"'), new Error('database is locked'), 'no such table: x', null, undefined]) {
      expect(missingTableReason(other)).toBeNull()
    }
    // 正常返回值原样透传；别的错误是同一个对象原样再抛出，不改写
    expect(withMissingTableReason(() => 42)).toBe(42)
    const original = new Error('磁盘已满')
    let thrown: unknown
    try { withMissingTableReason(() => { throw original }) } catch (e) { thrown = e }
    expect(thrown).toBe(original)
    // 没有表：仍按服务端故障 500 返回，原因放响应体
    let missing: unknown
    try { withMissingTableReason(() => { throw new Error('no such table: app_setting') }) } catch (e) { missing = e }
    expect(missing).toMatchObject({ statusCode: 500, message: MISSING('app_setting') })
  })

  it('零张表的空库：未登录访问业务页 302 到登录页、登录页照常返回、受保护接口未登录 401（都不查库）；要查库的接口如实说明「库里没有这张表」；回到种子库后一切照旧', async () => {
    const EMPTY_DB = 'data/test-m0-empty.db'
    const emptyFiles = [EMPTY_DB, `${EMPTY_DB}-wal`, `${EMPTY_DB}-shm`]
    for (const f of emptyFiles) removeTestPath(f)
    new Database(EMPTY_DB).close() // 全新的空库：零张表（只在隔离前缀内）
    clearSession()
    await stopServer()
    await startServer({ env: { DATABASE_URL: EMPTY_DB } })
    try {
      // 没登录：「当前用户」不查库，照常回答空用户
      const meRes = await apiRequest('/api/auth/me')
      expect([meRes.status, await meRes.json()]).toEqual([200, { user: null }])
      // 登录门不查库，空库上照常工作：业务页 302 到登录页，登录页照常返回页面壳
      for (const path of ['/', '/items/import', '/auditors']) {
        const res = await apiRequest(path, MANUAL)
        expect([res.status, res.headers.get('location')], path).toEqual([302, `/login?redirect=${encodeURIComponent(path)}`])
      }
      const login = await apiRequest('/login', MANUAL)
      expect([login.status, login.headers.get('location'), login.headers.get('content-type')]).toEqual([200, null, expect.stringContaining('text/html')])
      // 受保护接口未登录：401（先于接口自己的判断，所以碰不到缺表）
      for (const path of ['/api/roster/auditors', '/api/roster/organizations', '/api/disciplines', '/api/settings']) {
        const res = await fetch(path)
        expect([res.status, await rejectReason(res)], path).toEqual([401, UNAUTHENTICATED])
      }
      // 账号清单：如实说明为什么列不出账号（未处理的服务端错误会被框架统一成「Server Error」，所以接口要自己给出原因）
      const accounts = await apiRequest('/api/auth/accounts')
      expect([accounts.status, await rejectReason(accounts)]).toEqual([500, MISSING('app_user')])
      // 带着旧的会话标识来问当前用户：同样如实说明
      const stale = { headers: { cookie: 'audit_session=zhangzhiming' } }
      const staleMe = await fetch('/api/auth/me', stale)
      expect([staleMe.status, await rejectReason(staleMe)]).toEqual([500, MISSING('app_user')])
      // 带着旧的会话标识调受保护接口：登录门查用户时撞上缺表，如实说明是哪张表（仍按服务端故障 500 返回）
      for (const path of ['/api/roster/organizations', '/api/disciplines', '/api/settings', '/api/roster/auditors']) {
        const res = await fetch(path, stale)
        expect([res.status, await rejectReason(res)], path).toEqual([500, MISSING('app_user')])
      }
      // 带着旧的会话标识访问业务页：查不出有效账号，同样按未登录送到登录页（原因由登录页的账号清单说明），不报 500
      const stalePage = await fetch('/auditors', { ...stale, ...MANUAL })
      expect([stalePage.status, stalePage.headers.get('location')]).toEqual([302, '/login?redirect=%2Fauditors'])
    } finally {
      await stopServer()
      await startServer()
      clearSession()
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          for (const f of emptyFiles) removeTestPath(f)
          break
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 300)) // 进程刚结束，文件句柄可能还没放开
        }
      }
    }
    // 回到种子库：一切照旧
    expect(await me()).toBeNull()
    expect((await $fetch<{ items: unknown[] }>('/api/auth/accounts')).items).toHaveLength(ROSTER.length + 1)
  })
})
