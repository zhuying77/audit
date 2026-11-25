// 测试辅助：端到端测试的登录会话。M1（里程碑 1，检查单）工单 01「登录门」之后，四个端到端测试文件共用这一份。
// 登录门之后，受保护的接口必须带着会话标识调用。这里模拟浏览器对 Cookie（会话小甜饼）的处理：
// 登录（POST /api/auth/login）后记下响应设置的会话标识，之后每个请求自动带上；响应清除或改写标识时同步更新。
// 提供两种调用：
// - apiFetch：带类型的 $fetch 包装。出错时照旧抛出错误（FetchError，带 statusCode 与响应体 data），用法与 $fetch 相同；
// - apiRequest：原生 fetch 包装。返回响应对象，供断言状态码与响应头（重定向、下载等）；登录、退出也走它。
// 会话原先由 test/e2e-demo-login.test.ts 自己保管，本工单迁到这里。
// 另有 setupSeededServer：端到端文件顶层 await 的一次性引导（清理专属路径、装种子、起服务、真实登录），四个端到端文件共用。
import { beforeAll } from 'vitest'
import { $fetch, fetch, setup } from '@nuxt/test-utils/e2e'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../../server/db'
import { seed } from '../../server/db/seed'
import type { SessionUser } from '../../server/utils/session'
import { createTestIsolation } from './test-isolation'

/** 会话标识所在的 Cookie（会话小甜饼）名：独立抄录，不引用服务端常量（服务端改名时这里的断言会失败，提醒核对） */
const SESSION_COOKIE = 'audit_session'

/** 种子写入时间固定：断言录入时间时要有确定的期望值；几个端到端文件沿用同一个值 */
export const SEEDED_AT = '2026-11-23T12:00:00.000Z'
/** 演示管理员的账号名：既有端到端文件都用它登录 */
export const DEMO_ADMIN = 'admin'

/** 当前会话标识（账号名）；未登录或被清除时为空 */
let session: string | null = null

/** 当前会话标识（个别用例要断言「服务端设的标识是谁」） */
export const currentSession = (): string | null => session

/** 直接改写会话标识（模拟浏览器里已有一个标识，例如别的用例留下的） */
export const setSession = (value: string | null): void => {
  session = value
}

/** 清掉会话标识（模拟浏览器丢弃标识）：之后的请求不带标识，即未登录 */
export const clearSession = (): void => setSession(null)

/** 响应里设置会话标识的 Set-Cookie 头；响应没有动它时返回空数组 */
export const sessionCookies = (res: Response): string[] =>
  res.headers.getSetCookie().filter((c) => c.startsWith(`${SESSION_COOKIE}=`))

/** 响应设置的会话标识；被清除或没有设置时为空 */
function sessionFrom(res: Response): string | null {
  const [cookie] = sessionCookies(res)
  if (!cookie) return null
  const [head, ...attributes] = cookie.split(';')
  const pair = head ?? ''
  return attributes.some((a) => /^\s*max-age=0$/i.test(a)) ? null : pair.slice(SESSION_COOKIE.length + 1)
}

/** 原生 fetch 的包装：像浏览器一样发请求——自动带上已有的会话标识，并记下响应新设的标识 */
export async function apiRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (session) headers.set('cookie', `${SESSION_COOKIE}=${session}`)
  const res = await fetch(path, { ...init, headers })
  if (sessionCookies(res).length) session = sessionFrom(res)
  return res
}

/** 以 JSON（JavaScript 对象表示法）请求体发 POST；请求体省略时发空串（与登录页、退出接口的实际请求一致） */
export const postJson = (path: string, body?: unknown): Promise<Response> => apiRequest(path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body),
})

/** 真实登录：选中账号即登录（POST /api/auth/login）。成功时会话标识已被记下，返回当前用户；被拒绝时抛出带状态码与原因的错误 */
export async function loginAs(account: string): Promise<SessionUser> {
  const res = await postJson('/api/auth/login', { account })
  if (!res.ok) throw new Error(`登录 ${account} 失败：${res.status} ${await res.text()}`)
  // 会话标识的值就是账号名：登录响应没有把它换成这个账号，说明登录并没有真正生效
  if (session !== account) throw new Error(`登录 ${account} 的响应没有把会话标识设成这个账号`)
  return (await res.json()) as SessionUser
}

/** 带类型的 $fetch 包装：自动带上会话标识，其余选项原样交给 $fetch；响应体按给定的类型返回。
 *  只用于不会改写会话的接口；登录、退出请走 loginAs、postJson（它们要读响应头里的新标识） */
export function apiFetch<T = any>(path: string, options?: Parameters<typeof $fetch>[1]): Promise<T> {
  if (!session) return $fetch<T>(path, options)
  const headers = new Headers(options?.headers)
  headers.set('cookie', `${SESSION_COOKIE}=${session}`)
  return $fetch<T>(path, { ...options, headers })
}

// —————————————————— 端到端测试的引导：专属库装种子、起服务、真实登录 ——————————————————

/** 端到端测试文件顶层 await 的一次性引导：清掉上一次留下的专属库与存档目录，给专属库跑完整条迁移链并装入种子
 *  （登录要有账号可登；useDb 自带开启外键），起真实构建的服务（@nuxt/test-utils 的 setup），
 *  并登记启动钩子在服务起来后以演示管理员真实登录——登录门之后受保护接口都要会话标识，
 *  之后不带会话选项的调用都带着它。
 *  服务由 setup 登记的启动钩子拉起，那个钩子在本函数返回之后才执行，文件顶层代码里发不了请求——
 *  所以登录登记在它后面的启动钩子里（先登记的先执行）。
 *  返回装好种子的专属库句柄：用例要直接改库时用（如演示登录文件的停用账号用例） */
export async function setupSeededServer(options: {
  /** 专属库文件（如 data/test-e2e.db） */
  dbPath: string
  /** 专属存档目录（如 data/test-e2e-uploads） */
  uploadsPath: string
  /** 清理共用的隔离前缀（必须以 data/test- 开头，见 test/helpers/test-isolation.ts） */
  isolationPrefix: string
  /** 除专属库与存档目录外还要一并清理的路径（如演示登录文件的空库一族），同样必须在隔离前缀内 */
  alsoRemove?: string[]
}) {
  for (const path of [options.dbPath, options.uploadsPath]) {
    if (!path.startsWith('data/test-')) throw new Error(`端到端的专属库与存档目录必须以 data/test- 开头：${path}`)
  }
  const { removeTestPath } = createTestIsolation(options.isolationPrefix)
  for (const f of [options.dbPath, `${options.dbPath}-wal`, `${options.dbPath}-shm`]) removeTestPath(f)
  removeTestPath(options.uploadsPath)
  for (const f of options.alsoRemove ?? []) removeTestPath(f)
  // 目标库与存档目录经环境变量显式给到服务端：不设的话服务端会缺省连开发库 data/audit.db
  process.env.DATABASE_URL = options.dbPath
  process.env.UPLOAD_DIR = options.uploadsPath
  const db = useDb(options.dbPath)
  migrate(db, { migrationsFolder: 'server/db/migrations' })
  seed(db, SEEDED_AT)
  await setup({ build: true, env: { DATABASE_URL: options.dbPath, UPLOAD_DIR: options.uploadsPath } })
  beforeAll(async () => {
    await loginAs(DEMO_ADMIN)
  })
  return { db }
}
