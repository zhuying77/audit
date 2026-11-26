// 修改措施（M3（里程碑 3，整改闭环）工单 05，ACTION-03——执行说明与内容随执行维护）：
// PUT /api/actions/[id]。body：{ actionType?, description?, executionNote? }（省略的键不动；执行说明可传
// null 清空）。问题关闭前可增改（记 action_updated 业务事件——旧值留事件快照）；问题关闭后只读 400；
// 根因批准不锁措施（domain-002 第 4 条字面只锁根因与分析说明）。需 rectify.execute（无权 403、未登录 401
// ——权限闸在取 body 之前）；形状不合法 400；措施不存在 404。
import { useDb } from '../../db'
import { ActionNotFound, ActionRejected, updateAction } from '../../utils/action-service'
import { domainResult } from '../../utils/http-errors'
import { requirePermission } from '../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = body !== null && typeof body === 'object'
    ? { actionType: body.actionType, description: body.description, executionNote: body.executionNote }
    : {}
  return domainResult(() => updateAction(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: ActionRejected,
    missing: ActionNotFound,
    missingMessage: `措施 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
