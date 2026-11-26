// 提交调减申请（工单 03）：POST /api/plans/changes/[id]/submit。流程快照照工单 02 的机制
// （plan_workflow 单节点）；提交事件先记 pending 待办（assignedTo 指向审批人）。需 plan.write。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, submitReduction } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '变更单')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => submitReduction(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划变更单 ${id} 不存在`,
  })
})
