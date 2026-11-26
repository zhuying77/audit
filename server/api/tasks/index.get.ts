// 月度工作区条目清单（工单 04）：给定月份，列出计划月份区间命中该月的已发布年度条目与全部已批准专项
// （同源视图，不复制计划主数据——PLAN-09）。读接口，登录即可；月份缺失与形状不合法的 400 由服务层
// listMonthlyEntries 的「年-月」校验抛 TaskRejected 映射（R11 判断题，里程碑末专项清理——删去与
// 服务层重复的预检，也不再以 throw domainResult(…) 充当 400 构造器）。
import { useDb } from '../../db'
import { listMonthlyEntries, TaskNotFound, TaskRejected } from '../../utils/task-dispatch-service'
import { domainResult } from '../../utils/http-errors'
import { requireLogin } from '../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const month = getQuery(event).month
  // 纯读列表没有「找不到」的领域异常：missing 只作形状占位
  return domainResult(() => ({ month: month as string, items: listMonthlyEntries(useDb(), month) }), {
    rejected: TaskRejected,
    missing: TaskNotFound,
    missingMessage: '月份不合法',
  })
})
