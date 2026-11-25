// 撤回执行实例（工单 04）：仅限无人填写（first_filled_at 为空）的实例；转 withdrawn 并同步取消下发待办事件；
// 已填写的拒绝并给可读原因。撤回后重新下发走任务的下发接口（复活同一行）。需 plan.write。
import { useDb } from '../../../db'
import { TaskNotFound, TaskRejected, withdraw } from '../../../utils/task-dispatch-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '执行实例')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => withdraw(useDb(), actor, id, new Date().toISOString()), {
    rejected: TaskRejected,
    missing: TaskNotFound,
    missingMessage: `执行实例 ${id} 不存在`,
  })
})
