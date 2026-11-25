// 一键更新引用（工单 02）：把草稿批次里「有新版本的引用」整批更新到最新生效版本。需 plan.write；
// 只对草稿批次生效（已提交审批与已发布的批次不更新）。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, refreshReferences } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '批次')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => refreshReferences(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${id} 不存在`,
  })
})
