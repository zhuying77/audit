// 创建年度计划批次（工单 01）：编号 PB（计划批次）-<年>-<三位序号> 系统生成不可改、年份必填、草稿状态。
// 编制类写接口需 plan.write（规格「权限与菜单」）；服务端校验不依赖页面按钮显隐。
import { useDb } from '../../../db'
import { createBatch, PlanNotFound, PlanRejected } from '../../../utils/plan-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor } from '../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => createBatch(useDb(), actor, body, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: '计划批次不存在',
  })
})
