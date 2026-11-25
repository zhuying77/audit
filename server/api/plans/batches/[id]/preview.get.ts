// 覆盖预演（工单 01）：对批次内条目按单位×专业推导上次审计日期、下次到期日、本批是否已安排、
// 缺项与逾期提示、拟派组长月份冲突提醒——全部只读（推导不回写库，必列义务③）。读接口，登录即可。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected } from '../../../../utils/plan-service'
import { coveragePreview } from '../../../../utils/plan-derivation'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanId } from '../../../../utils/plan-http'
import { requireLogin } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = requirePlanId(event, '批次')
  return domainResult(() => coveragePreview(useDb(), id, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${id} 不存在`,
  })
})
