// 选中账号即登录（假登录，无密码）：把账号名写进仅 HTTP（超文本传输协议）可读的 Cookie（会话小甜饼），返回当前用户。
// 请求体 { account }。被拒绝时返回 400，原因放响应体 message（用户可读）；statusMessage 只用标准状态短语
import { badRequest, withMissingTableReason } from '../../utils/http-errors'
import { LoginRejected, login } from '../../utils/session'

export default defineEventHandler(async (event) => {
  const body = await readBody(event) as { account?: unknown } | null | undefined
  const account = typeof body?.account === 'string' ? body.account.trim() : ''
  return withMissingTableReason(() => {
    try {
      return login(event, account)
    } catch (e) {
      if (e instanceof LoginRejected) throw badRequest(e.message)
      throw e
    }
  })
})
