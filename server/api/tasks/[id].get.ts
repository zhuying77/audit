// 任务详情（工单 04）：排期工作区的全部数据——任务与条目概况、成员、预挂行视图（版本/状态、计划执行日、
// 负责人、实例状态、授权警示与不能下发的明确提示——打开时现算、不回写）、审前准备与任务事件。读接口，登录即可。
import { useDb } from '../../db'
import { getTaskDetail, TaskNotFound } from '../../utils/task-dispatch-service'
import { domainResult } from '../../utils/http-errors'
import { requirePlanId } from '../../utils/plan-http'
import { requireLogin } from '../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = requirePlanId(event, '任务')
  return domainResult(() => getTaskDetail(useDb(), id, new Date().toISOString()), {
    missing: TaskNotFound,
    missingMessage: `审计任务 ${id} 不存在`,
  })
})
