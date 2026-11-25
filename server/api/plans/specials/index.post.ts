// 专项立项（工单 01）：专项条目独立立项（草稿），不挂批次；可一并预挂（planChecklists）。需 plan.write。
import { useDb } from '../../../db'
import { PlanNotFound, PlanRejected, upsertEntry } from '../../../utils/plan-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor } from '../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => upsertEntry(useDb(), actor, { ...body, sourceType: 'special', batchId: null }, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: '计划条目不存在',
  })
})
