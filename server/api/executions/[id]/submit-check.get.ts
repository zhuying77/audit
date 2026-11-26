// 提交预检（工单 07，EXEC-09）：GET /api/executions/[id]/submit-check。
// 不写库的纯校验：全部在范围检查项（含临时项）有结论（D10）、逐项有实际评估日期、不适用有理由、每个不符合项
// 的草稿问题资料齐全（对齐 ck_issue_registered_complete）；缺项逐条列出并可定位到检查项。读取只要登录；
// 预检返回实例级拦阻（状态不符）与缺项清单，页面据此弹出缺项清单并跳转。
import { useDb } from '../../../db'
import { validateSubmission } from '../../../utils/submission-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../utils/execution-http'

export default defineEventHandler((event) => executionResult(() => {
  const id = requireExecutionId(event)
  requireExecutionActor(event)
  return validateSubmission(useDb(), id)
}))
