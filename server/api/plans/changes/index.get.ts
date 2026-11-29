// 全部计划变更单（2026-11-30 UI（用户界面）对齐：原型「年度审计计划 › 计划变更」页签）：读接口，登录即可，
// 与条目的变更记录接口（GET /api/plans/entries/[id]/changes）同口径；可按计划年度过滤。
// 变更单的发起、修改、提交与审批仍走既有的条目级接口，本接口只读。
import { useDb } from '../../../db'
import { listAllChanges } from '../../../utils/plan-service'
import { badRequest, withMissingTableReason } from '../../../utils/http-errors'
import { queryStringParam } from '../../../utils/http-query'
import { requireLogin } from '../../../utils/permission-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const planYearParam = queryStringParam(getQuery(event).planYear)
  let planYear: number | undefined
  if (planYearParam !== undefined) {
    planYear = Number(planYearParam)
    if (!Number.isInteger(planYear)) throw badRequest('计划年度必须是整数年份')
  }
  return { changes: listAllChanges(useDb(), { planYear }) }
}))
