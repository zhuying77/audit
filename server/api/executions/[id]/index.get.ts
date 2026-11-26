// 执行实例详情（工单 05，EXEC-06 读取侧）：实例头部、全部在范围检查项（来源内容读实例快照）、查看者上下文
// 与提交历史行数（工单 07 产生快照前显示「尚未提交」）。加载时未锁版实例先走执行前版本更新（D9 懒换版——
// refreshVersion 默认真）。可见范围＝负责人、分工成员与任务成员（含组长），持 plan.write 者全量；读取只要登录。
import { useDb } from '../../../db'
import { getExecutionDetail } from '../../../utils/execution-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../utils/execution-http'

export default defineEventHandler((event) => executionResult(() => {
  const id = requireExecutionId(event)
  const actor = requireExecutionActor(event)
  return getExecutionDetail(useDb(), id, { refreshVersion: true }, actor, new Date().toISOString())
}))
