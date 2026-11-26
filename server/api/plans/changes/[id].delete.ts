// 删除草稿调减申请（工单 03）：DELETE /api/plans/changes/[id]。只有草稿可删（已提交的走审批退回）；
// 删除事件随对象一并移除、不留孤儿事件。需 plan.write。
import { useDb } from '../../../db'
import { PlanNotFound, PlanRejected, deleteReduction } from '../../../utils/plan-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '变更单')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => deleteReduction(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划变更单 ${id} 不存在`,
  })
})
