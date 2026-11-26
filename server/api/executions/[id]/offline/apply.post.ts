// 回传应用（工单 08，OFFLINE-06—OFFLINE-08）：POST /api/executions/[id]/offline/apply。
// 请求体＝离线包文件 JSON（JavaScript 对象表示法）。应用时全部重验（OFFLINE-06），事务内对采用项走工单 05
// 的保存路径（含锁版与草稿问题派生）；offline_transfer 记 returned_hash/by/at、状态与 result_json（采用与失败
// 明细）；同一文件（同哈希）重复导入被唯一索引挡住并给可读原因；不建提交记录、不写 first_submitted_at
// （提交只能在线办理）。权限：offline.transfer＋任务成员（服务层校验）；成功记操作日志 offline.return。
// 注意：报错映射的 domainResult（共用函数）只捕同步异常——先 await 读请求体，再把同步的服务调用交给它包。
import { readBody } from 'h3'
import { useDb } from '../../../../db'
import { applyOfflineReturn, type OfflineReturnPayload } from '../../../../utils/offline-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../../utils/execution-http'
import { recordOperation } from '../../../../utils/operation-log-service'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = requireExecutionId(event)
  const user = requirePermission(event, 'offline.transfer')
  const actor = requireExecutionActor(event)
  const body = await readBody(event) as OfflineReturnPayload
  // 哈希的输入＝请求体的规范化序列化：同一文件的两次上传得到同一对象、同一序列化、同一哈希（重复导入据此识别）
  const result = executionResult(() =>
    applyOfflineReturn(useDb(), actor, id, body, JSON.stringify(body), new Date().toISOString()))
  recordOperation(useDb(), {
    actorId: user.id,
    actor: { account: user.account, displayName: user.displayName },
    action: 'offline.return',
    objectType: 'offline_transfer',
    objectId: result.transferId,
    result: 'success',
    details: { executionId: id, status: result.status, adopted: result.adoptCount, failed: result.failedCount },
  })
  return result
})
