// M1（里程碑 1，检查单）工单 01「登录门」：未登录不能进业务页、不能调接口。放在 Nuxt 的服务端中间件目录里，对每个请求生效，先于全部接口与页面。
// 依据是规格（.scratch/checklist-m1/spec.md「登录门」）：
// - 公开的只有五个接口：登录、账号清单、当前用户、退出、健康检查；其余以 /api/ 开头的接口一律要求登录，未登录返回 401，
//   原因放响应体 message（页面上的提示取的就是它）；
// - 页面地址未登录时在服务端就重定向（302）到登录页，并带回原地址（路径加查询串），登录后回到原来要去的页面。
//   单页应用形态下页面壳不含业务数据，接口才是硬边界；这道页面门管的是浏览器直接打开地址，应用内跳转由客户端路由中间件管
//   （app/middleware/auth.global.ts）；
// - 框架内部路径与静态资源（/_nuxt/… 等以 /_ 开头的）和登录页不受限。项目现有的静态资源都在 /_nuxt/ 下；
//   根目录下的静态文件（如 /favicon.ico，项目里目前没有）不以 /_ 开头，未登录时会被当成页面地址重定向——以后放这类文件时要在这里放行。
// 没有任何绕过开关：不读环境变量、配置项或请求头，判定只看会话标识能不能查到一个在用的账号（server/utils/session.ts 的 currentUser）。
// 伪造、过期、指向已停用账号的标识都算未登录。按角色与授权的拦截不在这里（工单 02）。
import { createError, defineEventHandler, sendRedirect, type H3Event } from 'h3'
import { missingTableReason, withMissingTableReason } from '../utils/http-errors'
import { currentUser } from '../utils/session'

/** 不要求登录的五个接口（规格「登录门」的公开接口白名单）；按路径精确匹配 */
const PUBLIC_APIS = new Set(['/api/auth/login', '/api/auth/accounts', '/api/auth/me', '/api/auth/logout', '/api/health'])
const API_PREFIX = '/api/'
const LOGIN_PATH = '/login'

/** 未登录调用受保护接口时的拒绝：状态码 401，原因放响应体 message */
const unauthenticated = () =>
  createError({ statusCode: 401, statusMessage: 'Unauthorized', message: '未登录或登录已失效，请重新登录' })

/** 页面门用：这次请求算不算已登录。
 *  查当前用户时库里没有用户表（库还没有执行迁移）：这枚标识不可能对应在用的账号，按未登录处理，浏览器被送到登录页，
 *  登录页加载账号清单时会如实说明缺表；别的查询错误原样抛出。
 *  接口那边不这样处理：调用方看到的是接口的响应，所以照既有做法返回 500 并带上可读原因 */
function isSignedInForPage(event: H3Event): boolean {
  try {
    return currentUser(event) !== null
  } catch (error) {
    if (missingTableReason(error)) return false
    throw error
  }
}

export default defineEventHandler((event: H3Event) => {
  // 请求路径（不含查询串）。event.path 的路径部分是框架解码一次之后的（2026-11-25 用本机安装的 h3 1.15.11 实测：
  // /%61pi/x 到达中间件时已是 /api/x，服务端路由匹配用的也是这份路径，所以这里的判断与实际分派一致）；查询串保持原样不解码。
  // 编码变体的落点：/%61pi/… 解码后与明文写法同样落进接口分支；/%25%61pi/…（双重编码）解码一次后是 /%25api/…、不再以 /api/
  // 开头，落进页面分支；%2F（编码的斜杠）不解码——两个方向都到不了数据（端到端的路径变体用例守着）
  const queryAt = event.path.indexOf('?')
  const path = queryAt === -1 ? event.path : event.path.slice(0, queryAt)

  if (path.startsWith(API_PREFIX)) {
    if (PUBLIC_APIS.has(path)) return
    // 没带会话标识时 currentUser 不查库，直接为空；带了标识而库里没有用户表时，换成带可读原因的 500
    if (!withMissingTableReason(() => currentUser(event))) throw unauthenticated()
    return
  }

  // 框架内部路径与静态资源、登录页：不受限
  if (path.startsWith('/_') || path === LOGIN_PATH || path === `${LOGIN_PATH}/`) return

  if (isSignedInForPage(event)) return
  // 回跳地址取浏览器发来时的原地址（路径加查询串），编码后放进查询串
  return sendRedirect(event, `${LOGIN_PATH}?redirect=${encodeURIComponent(event.node.req.originalUrl || event.path)}`, 302)
})
