// 回传预览（工单 08，OFFLINE-04—OFFLINE-05）：POST /api/executions/[id]/offline/preview。
// 请求体＝离线包文件 JSON（JavaScript 对象表示法）。只分类不写库：结构校验（格式标记、结构版本号、任务与
// 实例匹配、重复条款——400）＋逐项分类（未知检查项、越权、冲突、字段不合法——逐项原因），返回「将采用/
// 将拒绝」清单。权限：offline.transfer＋任务成员（服务层校验）；预览不记操作日志（不在动作清单十个里）。
// 注意：报错映射的 domainResult（共用函数）只捕同步异常——先 await 读请求体，再把同步的服务调用交给它包。
import { readBody } from 'h3'
import { useDb } from '../../../../db'
import { previewOfflineReturn, type OfflineReturnPayload } from '../../../../utils/offline-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../../utils/execution-http'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = requireExecutionId(event)
  requirePermission(event, 'offline.transfer')
  const actor = requireExecutionActor(event)
  const body = await readBody(event) as OfflineReturnPayload
  return executionResult(() => previewOfflineReturn(useDb(), actor, id, body))
})
