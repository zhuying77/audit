// 月度工作区条目清单（工单 04）：给定月份，列出计划月份区间命中该月的已发布年度条目与全部已批准专项
// （同源视图，不复制计划主数据——PLAN-09）。读接口，登录即可；月份形状不合法给 400。
import { useDb } from '../../db'
import { listMonthlyEntries, TaskNotFound, TaskRejected } from '../../utils/task-dispatch-service'
import { domainResult } from '../../utils/http-errors'
import { requireLogin } from '../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const month = getQuery(event).month
  if (month === undefined || month === null || Array.isArray(month))
    throw domainResult(() => { throw new TaskRejected('缺少月份参数（month，格式如 2027-03）') }, {
      rejected: TaskRejected,
      missing: TaskNotFound,
      missingMessage: '月份不合法',
    })
  // 纯读列表没有「找不到」的领域异常：missing 只作形状占位；月份形状不合法的 400 由服务层抛 TaskRejected 映射
  return domainResult(() => ({ month: month as string, items: listMonthlyEntries(useDb(), month) }), {
    rejected: TaskRejected,
    missing: TaskNotFound,
    missingMessage: '月份不合法',
  })
})
