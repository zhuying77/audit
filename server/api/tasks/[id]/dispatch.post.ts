// 下发（工单 04，PLAN-13—PLAN-15）：请求体 { planChecklistIds }（单项或批量）。校验每行有生效检查单版本、
// 负责人已分配且授权当天有效；任一行不满足整单拒绝并逐行列出（重复点击不重复生成）。一个事务内逐行创建
// 执行实例与评估行；撤回过的行复活同一实例。需 plan.write；下发事件 assignedTo＝负责人留待办落点（D19）。
import { useDb } from '../../../db'
import { dispatch, TaskNotFound, TaskRejected } from '../../../utils/task-dispatch-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '任务')
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<{ planChecklistIds?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => dispatch(useDb(), actor, id, body.planChecklistIds, new Date().toISOString()), {
    rejected: TaskRejected,
    missing: TaskNotFound,
    missingMessage: `审计任务 ${id} 不存在`,
  })
})
