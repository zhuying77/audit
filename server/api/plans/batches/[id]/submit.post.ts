// 整批提交审批（工单 02）：读取当前生效的 plan_workflow 写进批次的流程快照、提交事件先记 pending 待办
// （assignedTo 指向审批人）。需 plan.write；库里没有生效配置或配置不是单节点时拒绝提交。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, submitBatch } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '批次')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => submitBatch(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${id} 不存在`,
  })
})
