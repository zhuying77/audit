// 年度计划批次列表（工单 01）：读接口，登录即可（规格「权限与菜单」）；按年度、状态、关键词筛选。
import { useDb } from '../../../db'
import { listBatches } from '../../../utils/plan-service'
import { badRequest, withMissingTableReason } from '../../../utils/http-errors'
import { queryStringParam } from '../../../utils/http-query'
import { requireLogin } from '../../../utils/permission-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const q = getQuery(event)
  const planYearParam = queryStringParam(q.planYear)
  let planYear: number | undefined
  if (planYearParam !== undefined) {
    planYear = Number(planYearParam)
    if (!Number.isInteger(planYear)) throw badRequest('计划年度必须是整数年份')
  }
  return listBatches(useDb(), {
    planYear,
    status: queryStringParam(q.status),
    q: queryStringParam(q.q),
  })
}))
