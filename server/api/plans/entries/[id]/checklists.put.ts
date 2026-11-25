// 整组替换条目的预挂行（工单 01 的 setPlanChecklists，预挂抽屉的保存落点）：检查单行钉当前生效版本、
// 模板行须已发布修订、同一条目同一检查单只挂一次。需 plan.write。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, setPlanChecklists } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '条目')
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<{ planChecklists?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => setPlanChecklists(useDb(), actor, id, body.planChecklists ?? [], new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划条目 ${id} 不存在`,
  })
})
