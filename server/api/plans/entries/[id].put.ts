// 更新计划条目（工单 01）：只有草稿条目可改（所属批次须在草稿或退回状态）；字段整组校验替换，
// 带 planChecklists 时整组替换预挂行。需 plan.write。
import { useDb } from '../../../db'
import { PlanNotFound, PlanRejected, upsertEntry } from '../../../utils/plan-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '条目')
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => upsertEntry(useDb(), actor, { ...body, entryId: id }, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划条目 ${id} 不存在`,
  })
})
