// 现场问题确认单列表（原型 m5（整改闭环）「现场问题确认单」页签）：GET /api/confirmations?status=&departmentId=&keyword=。
// 只读、登录即可（与不符合项台账读口径一致）；一个问题一份确认单，列表逐单列出，办理仍在台账详情里。
import { useDb } from '../../db'
import { ConfirmationRejected, listConfirmations } from '../../utils/confirmation-service'
import { badRequest } from '../../utils/http-errors'
import { queryStringParam, queryStringParamTrimmed } from '../../utils/http-query'
import { requireLogin } from '../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const query = getQuery(event)
  try {
    return listConfirmations(useDb(), {
      status: queryStringParam(query.status),
      departmentId: queryStringParam(query.departmentId),
      keyword: queryStringParamTrimmed(query.keyword),
    })
  } catch (e) {
    if (e instanceof ConfirmationRejected) throw badRequest(e.message)
    throw e
  }
})
