// 发起调减申请（工单 03）：POST /api/plans/entries/[id]/changes，请求体 { planChecklistIds, reason }。
// 申请保存为草稿（可改可删），提交审批走 /api/plans/changes/[id]/submit。需 plan.write。
import { readBody } from 'h3'
import { useDb } from '../../../../../db'
import { PlanNotFound, PlanRejected, createReduction } from '../../../../../utils/plan-service'
import { domainResult } from '../../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '条目')
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<{ planChecklistIds?: unknown; reason?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => createReduction(useDb(), actor, id, {
    planChecklistIds: body.planChecklistIds,
    reason: body.reason,
  }, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划条目 ${id} 不存在`,
  })
})
