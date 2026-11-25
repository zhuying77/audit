// 整批发布（工单 02）：需 plan.write；仅「审批已通过（以审批事件判定）且未发布」可发布——事务内冻结
// 整批快照与各条目发布范围快照、original_selection_json 定格为发布时选择、年度条目转 active。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, publishPlanBatch } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '批次')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => publishPlanBatch(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${id} 不存在`,
  })
})
