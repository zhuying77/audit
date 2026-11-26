// 改派检查项分工（工单 05，EXEC-03）：POST /api/executions/[id]/assignments，请求体 { itemKey, userId }。
// 负责人或组长可改派；新分工人限任务成员且专业授权当天有效（义务④——复用工单 04 的整专业授权校验）；
// 改派记业务事件。任务成员可读取实例详情，改派动作在服务层按负责人/组长校验（无权 403）。
import { readBody } from 'h3'
import { useDb } from '../../../db'
import { reassignItem } from '../../../utils/execution-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../utils/execution-http'

export default defineEventHandler(async (event) => {
  const id = requireExecutionId(event)
  const actor = requireExecutionActor(event)
  const body = await readBody<{ itemKey?: unknown; userId?: unknown }>(event).catch(() => null) ?? {}
  return executionResult(() => reassignItem(useDb(), actor, id,
    typeof body.itemKey === 'string' ? body.itemKey : '', body.userId, new Date().toISOString()))
})
