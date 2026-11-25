// 选中账号即登录（假登录，无密码）：把账号名写进仅 HTTP（超文本传输协议）可读的 Cookie（会话小甜饼），返回当前用户。
// 请求体 { account }。被拒绝时返回 400，原因放响应体 message（用户可读）；statusMessage 只用标准状态短语。
// 登录与敏感操作日志（M1（里程碑 1，检查单）工单 05）：成功记 login.success 一行；被拒绝（账号格式不对、不存在、已停用）
// 记 login.failure 一行——操作人标识为空，快照记被尝试的账号，详情只写原因（假登录本无凭据，任何情况下都不记凭据字段）。
// 写日志只在「库里没有操作日志表」时跳过，其他错误照常抛出（登录也会因此失败，规格待用户裁定 D11）
import { useDb } from '../../db'
import { recordOperation } from '../../utils/operation-log-service'
import { badRequest, withMissingTableReason } from '../../utils/http-errors'
import { LoginRejected, login } from '../../utils/session'

export default defineEventHandler(async (event) => {
  const body = await readBody(event) as { account?: unknown } | null | undefined
  const account = typeof body?.account === 'string' ? body.account.trim() : ''
  return withMissingTableReason(() => {
    try {
      const user = login(event, account)
      recordOperation(useDb(), {
        actorId: user.id,
        actor: { account: user.account, displayName: user.displayName },
        action: 'login.success',
        result: 'success',
      })
      return user
    } catch (e) {
      if (e instanceof LoginRejected) {
        recordOperation(useDb(), {
          actor: { account },
          action: 'login.failure',
          result: 'failure',
          details: { reason: e.message },
        })
        throw badRequest(e.message)
      }
      throw e
    }
  })
})
