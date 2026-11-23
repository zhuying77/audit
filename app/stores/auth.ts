// 当前登录用户的全局状态（M0 工单 03）：框架壳、登录页与首页共用。
// 状态管理按 ADR（架构决策记录）第 1 号用 Pinia——「当前用户」是项目里第一个跨页面共享的状态，采用 setup store 写法。
// 这里只回答「当前是谁」：不做登录门，也不做权限拦截——没登录照样能打开任何页面、调用任何接口
// （规格：权限拦截本切片不做，按角色与授权的校验随 M1 起逐模块落实）。
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { SessionUser } from '~~/server/utils/session'

export const useAuthStore = defineStore('auth', () => {
  /** 当前用户；没登录（或确认不了登录状态）为空 */
  const user = ref<SessionUser | null>(null)

  /** 向服务端确认当前用户（带着浏览器里的会话标识）；没登录时得到空。
   *  确认不了时静默按未登录处理，不向上抛：登录状态只是框架页的显示信息，不该因为它让既有页面每次打开都报错。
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

  return { user, refresh, login, logout }
})
