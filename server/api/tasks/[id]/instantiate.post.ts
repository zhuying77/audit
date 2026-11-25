// 模板行「转为检查单」（工单 04，D4）：调模板服务的 instantiateTemplate 生成草稿第 1 版检查单，
// plan_checklist 行原地转引用（行标识不变、原选择保留）；转出的检查单须按自制检查单流程审批生效后才能下发。
// 需 plan.write（规格「权限与菜单」：转单属月度排期分工一类）；请求体 { planChecklistId, name? }（名称省略沿用模板名）。
import { useDb } from '../../../db'
import { instantiatePlanTemplate, TaskNotFound, TaskRejected } from '../../../utils/task-dispatch-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '任务')
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<{ planChecklistId?: unknown; name?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => instantiatePlanTemplate(useDb(), actor, id, body.planChecklistId, body.name, new Date().toISOString()), {
    rejected: TaskRejected,
    missing: TaskNotFound,
    missingMessage: `审计任务 ${id} 不存在`,
  })
})
