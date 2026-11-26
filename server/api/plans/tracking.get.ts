// 计划执行跟踪查询（工单 09，PLAN-21、PLAN-22）：按年度、月份、单位、审计类型、组长筛选任务明细，
// 返回任务行（可展开实例清单）、总体完成率（completionRate 同一份函数）与频次到期预警区数据。
// 读接口，登录即可；全部现算、不回写库（义务③）；筛选值不合法给 400（原因放响应体 message）。
import { useDb } from '../../db'
import { listTracking } from '../../utils/tracking-service'
import { TaskNotFound, TaskRejected } from '../../utils/task-dispatch-service'
import { domainResult } from '../../utils/http-errors'
import { requireLogin } from '../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const query = getQuery(event)
  const single = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
  return domainResult(() => listTracking(useDb(), {
    year: single(query.year),
    month: single(query.month),
    unitId: single(query.unitId),
    auditType: single(query.auditType),
    leaderId: single(query.leaderId),
  }, new Date().toISOString()), {
    rejected: TaskRejected,
    missing: TaskNotFound,
    missingMessage: '跟踪数据不可用',
  })
})
