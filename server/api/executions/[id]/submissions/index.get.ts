// 提交历史（工单 07，EXEC-14）：GET /api/executions/[id]/submissions——历次提交的清单（编号、时间、人员、
// 复核状态与意见）。快照本体走 /submissions/[no]。读取只要登录（实例可见性由详情接口同一口径在服务层把握）。
import { useDb } from '../../../../db'
import { listSubmissions } from '../../../../utils/submission-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../../utils/execution-http'

export default defineEventHandler((event) => executionResult(() => {
  const id = requireExecutionId(event)
  requireExecutionActor(event)
  return listSubmissions(useDb(), id)
}))
