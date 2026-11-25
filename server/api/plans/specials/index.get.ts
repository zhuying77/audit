// 专项条目列表（工单 01）：来源类型 special 的条目（独立立项、不挂批次）。读接口，登录即可。
import { useDb } from '../../../db'
import { listSpecialEntries } from '../../../utils/plan-service'
import { withMissingTableReason } from '../../../utils/http-errors'
import { queryStringParam } from '../../../utils/http-query'
import { requireLogin } from '../../../utils/permission-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const q = getQuery(event)
  return listSpecialEntries(useDb(), {
    status: queryStringParam(q.status),
    q: queryStringParam(q.q),
  })
}))
