// 实施队列两页（工单 05，EXEC-01、EXEC-02）：GET /api/executions?view=pending|done。
// 待实施＝已下发且状态 not_started/filling/returned；已实施＝first_submitted_at 非空（退回补充的同时出现在
// 两页——D11）。可见范围：本人为负责人或分工成员，持 plan.write 者全量（过滤在服务层做）；读取只要登录。
import { getQuery } from 'h3'
import { useDb } from '../../db'
import { listQueue } from '../../utils/execution-service'
import { executionResult, requireExecutionActor } from '../../utils/execution-http'

export default defineEventHandler((event) => executionResult(() => {
  const actor = requireExecutionActor(event)
  const query = getQuery(event)
  return listQueue(useDb(), { view: typeof query.view === 'string' ? query.view : 'pending', actor }, new Date().toISOString())
}))
