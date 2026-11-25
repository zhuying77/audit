// 在批次下创建年度条目（工单 01）：年度条目挂批次（批次须在草稿或退回状态）、编号系统生成；
// 可在同一请求里一并预挂（planChecklists）。需 plan.write。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, upsertEntry } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const batchId = requirePlanId(event, '批次')
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => upsertEntry(useDb(), actor, { ...body, sourceType: 'annual', batchId }, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${batchId} 不存在`,
  })
})
