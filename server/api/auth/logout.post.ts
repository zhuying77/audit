// 退出登录：让浏览器丢弃会话标识。没有会话时调用也照常成功
import { logout } from '../../utils/session'

export default defineEventHandler((event) => {
  logout(event)
  return { ok: true }
})
