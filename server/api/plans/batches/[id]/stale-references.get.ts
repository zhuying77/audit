// 编制中引用更新提示（工单 02，ITEM-16 后半句）：列出批次里「预挂时钉的版本 ≠ 当前生效版本」的引用；
// 只对草稿与退回批次给出（已发布批次不提示——发布快照保护）。读接口，登录即可。
import { useDb } from '../../../../db'
import { PlanNotFound, PlanRejected, listStaleReferences } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanId } from '../../../../utils/plan-http'
import { requireLogin } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = requirePlanId(event, '批次')
  return domainResult(() => listStaleReferences(useDb(), id), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${id} 不存在`,
  })
})
