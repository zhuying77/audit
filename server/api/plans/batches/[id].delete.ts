// 删除未发布批次（工单 01）：连同条目与预挂行整批删除；只有草稿批次可删，已提交审批或已发布的不可删。
// 需 plan.write。
import { useDb } from '../../../db'
import { deleteBatch, PlanNotFound, PlanRejected } from '../../../utils/plan-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '批次')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => deleteBatch(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${id} 不存在`,
  })
})
