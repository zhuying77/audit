// 当前登录用户的全局状态（M0（里程碑 0）工单 03）：框架壳、登录页与首页共用；M1（里程碑 1）工单 01 起，登录门的客户端路由中间件（app/middleware/auth.global.ts）也靠它。
// 状态管理按 ADR（架构决策记录）第 1 号用 Pinia——「当前用户」是项目里第一个跨页面共享的状态，采用 setup store 写法。
// 这里回答「当前是谁、持有什么」：登录门在服务端中间件 server/middleware/auth-gate.ts 与客户端路由中间件里；
// 权限判定在服务端 permission-service.ts（M1（里程碑 1）工单 02）——页面里的 can() 只用来显示或隐藏受控入口，
// 服务端校验不依赖它，直接调接口仍会被判权。
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { SessionUser } from '~~/server/utils/session'
import type { PermissionCode } from '~~/server/utils/permission-service'

export const useAuthStore = defineStore('auth', () => {
  /** 当前用户；没登录（或确认不了登录状态）为空 */
  const user = ref<SessionUser | null>(null)

  /** 向服务端确认当前用户（带着浏览器里的会话标识）；没登录时得到空。
   *  这次确认回答「当前是谁」，两处消费：客户端路由中间件（app/middleware/auth.global.ts）拿它决定改不改道，
   *  框架页的顶栏与首页档案卡拿它显示。只确认一次、失败不重试（见 ensureChecked）——
   *  会话在服务端失效（例如登录之后账号被停用）后，已经打开的页面不会自动重查：接口报 401、页面如实显示原因，
   *  刷新页面或下一次整页打开才回到登录页（已知局限，记在工单 01 的「没有实测的地方」，待后续票接住 401 时一并做）。
   *  确认不了时静默按未登录处理，不向上抛：不该因为这次确认让既有页面每次打开都报错。
   *  例如库还没迁移时，带着旧的会话标识来问，这个接口会报「没有这张表」。
   *  真正该报错的地方照旧报：登录页加载账号清单失败时如实显示原因 */
  async function refresh() {
    try {
      const me = await $fetch<{ user: SessionUser | null }>('/api/auth/me')
      user.value = me.user
    } catch {
      user.value = null
    }
  }

  /** 登录状态确认完成的承诺：第一次用到时向服务端问一次「当前是谁」，之后复用同一个结果，不重复发请求、失败也不重试。
   *  路由中间件每次跳转前都等它；应用启动时确认登录状态的那一次请求也由它发出（只发一次） */
  let checked: Promise<void> | null = null
  function ensureChecked(): Promise<void> {
    checked ??= refresh()
    return checked
  }

  /** 当前用户是否持有某权限码（M1（里程碑 1）工单 02）：页面据此显示或隐藏受控入口；服务端校验不依赖链接是否显示。
   *  权限码的口径在 server/utils/permission-service.ts 的 PERMISSIONS（八个）——参数收成 PermissionCode
   *  联合类型（R08 规范轴建议 3），页面写错权限码类型检查会拦 */
  function can(code: PermissionCode): boolean {
    return user.value?.permissions.includes(code) ?? false
  }

  /** 选中账号即登录：服务端写入会话标识后，当前用户随之更新（跳转由 app.vue 统一处理） */
  async function login(account: string) {
    const me = await $fetch<SessionUser>('/api/auth/login', { method: 'POST', body: { account } })
    user.value = me
  }

  /** 退出登录：服务端让浏览器丢弃会话标识，当前用户清空（之后的跳转由框架壳处理） */
  async function logout() {
    await $fetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' })
    user.value = null
  }

  return { user, can, refresh, ensureChecked, login, logout }
})
