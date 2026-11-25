// 专项条目提交审批（工单 02）：独立提交——流程快照写进条目、提交事件先记 pending 待办。需 plan.write。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, submitSpecialEntry } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '条目')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => submitSpecialEntry(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划条目 ${id} 不存在`,
  })
})
