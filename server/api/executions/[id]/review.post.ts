// 组长复核（工单 07，EXEC-20）：POST /api/executions/[id]/review，请求体 { decision: 'approve' | 'return', comment? }。
// 任务组长（audit_task.leader_id 等于本人或任务成员角色为 leader）办理，非组长 403；通过＝提交 approved、
// 实例 approved（评估与问题来源只读）；退回＝意见必填、实例 returned（可补充后重提，first_submitted_at 不变）。
import { readBody } from 'h3'
import { useDb } from '../../../db'
import { review } from '../../../utils/submission-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../utils/execution-http'

export default defineEventHandler(async (event) => {
  const id = requireExecutionId(event)
  const actor = requireExecutionActor(event)
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return executionResult(() => review(useDb(), actor, id, body, new Date().toISOString()))
})
