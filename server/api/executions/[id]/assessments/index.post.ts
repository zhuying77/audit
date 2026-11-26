// 追加临时检查项（工单 05，EXEC-18）：POST /api/executions/[id]/assessments。
// 请求体 { requirementText, requirementTextEn?, checkInstruction?, appendReason }——检查要求与追加理由必填；
// 键 T:<序号>（实例内只增不减）、追加人自动记录、分工默认＝追加人；不锁版。任务成员可追加（服务层校验）。
import { readBody } from 'h3'
import { useDb } from '../../../../db'
import { appendTemporaryItem } from '../../../../utils/execution-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../../utils/execution-http'

export default defineEventHandler(async (event) => {
  const id = requireExecutionId(event)
  const actor = requireExecutionActor(event)
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return executionResult(() => appendTemporaryItem(useDb(), actor, id, body, new Date().toISOString()))
})
