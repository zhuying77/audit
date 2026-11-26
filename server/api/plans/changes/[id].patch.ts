// 修改草稿调减申请（工单 03）：PATCH /api/plans/changes/[id]，请求体 { planChecklistIds, reason }。
// 只有草稿或已退回的申请可改（退回后改了重提）；行清单与原因整组校验替换。需 plan.write。
import { readBody } from 'h3'
import { useDb } from '../../../db'
import { PlanNotFound, PlanRejected, updateReduction } from '../../../utils/plan-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '变更单')
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<{ planChecklistIds?: unknown; reason?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => updateReduction(useDb(), actor, id, {
    planChecklistIds: body.planChecklistIds,
    reason: body.reason,
  }, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划变更单 ${id} 不存在`,
  })
})
