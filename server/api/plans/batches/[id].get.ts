// 计划批次详情（工单 01、02）：批次行＋条目（带预挂行与展示信息）＋批次事件（提交、审批、发布——
// 审批意见与流程快照随事件带出）。读接口，登录即可。
import { useDb } from '../../../db'
import { getBatchDetail, PlanNotFound, PlanRejected } from '../../../utils/plan-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanId } from '../../../utils/plan-http'
import { requireLogin } from '../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = requirePlanId(event, '批次')
  return domainResult(() => getBatchDetail(useDb(), id), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${id} 不存在`,
  })
})
