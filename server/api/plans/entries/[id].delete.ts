// 删除草稿条目（工单 01）：连同预挂行一起删；年度条目要求所属批次在草稿或退回状态、专项条目须是草稿。
// 需 plan.write。
import { useDb } from '../../../db'
import { PlanNotFound, PlanRejected, deleteEntry } from '../../../utils/plan-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '条目')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => deleteEntry(useDb(), actor, id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划条目 ${id} 不存在`,
  })
})
