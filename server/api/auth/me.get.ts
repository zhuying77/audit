// 当前用户：带有效会话标识时返回用户，否则 user 为空（不算错误——没登录是一种正常状态）。
// 没带标识时不查库，所以库还没有迁移也照常回答；带了标识而库里没有用户表时，如实说明原因
import { withMissingTableReason } from '../../utils/http-errors'
import { currentUser } from '../../utils/session'

export default defineEventHandler((event) => withMissingTableReason(() => ({ user: currentUser(event) })))
