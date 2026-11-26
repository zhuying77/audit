// 提交（工单 07，EXEC-19、EXEC-21）：POST /api/executions/[id]/submit。
// 只有实例负责人可以提交（其他成员含分工成员 403）；通过校验则事务内——不符合项的草稿问题正式入账
// （沿用派生时分配的编号）、建提交记录（快照＝采用范围、各条评估修订、人员与内容全文）、实例转 submitted、
// 首次提交写 first_submitted_at、记提交待办事件（assignedTo＝组长）。重复提交被状态条件挡住。
import { useDb } from '../../../db'
import { submit } from '../../../utils/submission-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../utils/execution-http'

export default defineEventHandler((event) => executionResult(() => {
  const id = requireExecutionId(event)
  const actor = requireExecutionActor(event)
  return submit(useDb(), actor, id, new Date().toISOString())
}))
