// 复制计划条目（工单 01）：预挂照搬（检查单行带当时的版本钉版与原选择）、新编号系统生成。需 plan.write。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, copyEntry } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '条目')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => copyEntry(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划条目 ${id} 不存在`,
  })
})
