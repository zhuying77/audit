// M1（里程碑 1，检查单）工单 01「登录门」的客户端一半：管应用内跳转（侧栏与页内链接、浏览器的前进后退）。
// 服务端那一半在 server/middleware/auth-gate.ts，管浏览器直接打开地址与全部接口；依据是规格（.scratch/checklist-m1/spec.md「登录门」）。
// - 去登录页：已登录 → 去回跳地址（校验后）或首页；未登录 → 放行；
// - 去其他页：未登录 → 去登录页并带回跳地址（要去的完整地址），登录后回到它。
// 判断之前先等登录状态确认完成（状态仓库里只发一次的「当前是谁」请求），免得把已登录的人误送去登录页。
// 这里只看状态仓库里的当前用户；会话在服务端已失效而页面还不知道的情形（例如登录之后账号被停用），
// 由接口返回的 401 与页面上的提示照实说明，刷新页面后回到登录页。
import { useAuthStore } from '~/stores/auth'
import { LOGIN_ROUTE_NAME, loginRedirectTarget } from '~/utils/login-redirect'

export default defineNuxtRouteMiddleware(async (to) => {
  const auth = useAuthStore()
  await auth.ensureChecked()
  // 登录页：已登录 → 去回跳地址（校验后）或首页；未登录 → 放行
  if (to.name === LOGIN_ROUTE_NAME) {
    if (!auth.user) return
    return navigateTo(loginRedirectTarget(to.query.redirect), { replace: true })
  }
  if (auth.user) return
  return navigateTo({ path: '/login', query: { redirect: to.fullPath } }, { replace: true })
})
