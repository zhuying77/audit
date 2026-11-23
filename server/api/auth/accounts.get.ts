// 登录页的账号清单：在用的全部用户（演示管理员在首位），只给账号、姓名与岗位——假登录无密码，不涉及任何凭据
import { withMissingTableReason } from '../../utils/http-errors'
import { listAccounts } from '../../utils/user-service'

// 库还没有迁移（没有用户表）时如实说明原因：登录页靠它告诉演示者为什么列不出账号
export default defineEventHandler(() => withMissingTableReason(() => ({ items: listAccounts() })))
