// 退出登录：让浏览器丢弃会话标识。没有会话时调用也照常成功。
// 登录与敏感操作日志（M1（里程碑 1，检查单）工单 05）：带着有效会话退出时记一行 logout；
// 没有会话（或会话已失效、账号已停用）时查不到操作人，不记。写日志失败只在「库里没有操作日志表」时跳过（规格待用户裁定 D11）
import { useDb } from '../../db'
import { recordOperation } from '../../utils/operation-log-service'
import { currentUser, logout } from '../../utils/session'

export default defineEventHandler((event) => {
  // 先取当前用户再清标识：清掉之后同一个请求里就查不到了。取不到（未登录、会话失效）就不记日志
  const user = currentUser(event)
  logout(event)
  if (user) {
    recordOperation(useDb(), {
      actorId: user.id,
      actor: { account: user.account, displayName: user.displayName },
      action: 'logout',
      result: 'success',
    })
  }
  return { ok: true }
})
