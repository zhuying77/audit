// 一次提交的冻结快照（工单 07，EXEC-14）：GET /api/executions/[id]/submissions/[no]。
// 返回解析后的 content_snapshot_json（采用范围、各条评估修订、人员与内容全文、入账问题清单），
// 页面据此做「历次提交与当前记录对比，标明来源与日期」。
import { getRouterParam } from 'h3'
import { useDb } from '../../../../db'
import { getSubmissionSnapshot } from '../../../../utils/submission-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../../utils/execution-http'

export default defineEventHandler((event) => executionResult(() => {
  const id = requireExecutionId(event)
  requireExecutionActor(event)
  const no = Number(getRouterParam(event, 'no'))
  return getSubmissionSnapshot(useDb(), id, no)
}))
