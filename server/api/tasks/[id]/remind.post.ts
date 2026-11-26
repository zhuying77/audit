// 催办（工单 09，PLAN-23 的最简落实、D19）：只对临期/逾期任务——给组长与未完成实例的负责人各写一行
// 站内通知（notification，event_key 按任务＋日期去重——uq_notification_event 兜底）＋一条业务事件
// （对象类型 audit_task）。需 plan.write（无权 403）；通知中心页面与邮件延后（D19）。
import { useDb } from '../../../db'
import { remindTask } from '../../../utils/tracking-service'
import { TaskNotFound, TaskRejected } from '../../../utils/task-dispatch-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../../utils/plan-http'

export default defineEventHandler((event) => {
  const id = requirePlanId(event, '任务')
  const actor = requirePlanActor(event, 'plan.write')
  return domainResult(() => remindTask(useDb(), actor, id, new Date().toISOString()), {
    rejected: TaskRejected,
    missing: TaskNotFound,
    missingMessage: `审计任务 ${id} 不存在`,
  })
})
