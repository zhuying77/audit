// 措施执行流转（M3（里程碑 3，整改闭环）工单 05，ACTION-03）：POST /api/actions/[id]/transition。
// body：{ to, executionNote? }——to 只收 in_progress（执行中）/completed（已完成）且必须恰是下一态
// （planned（待执行）直提 completed（已完成）是跳级，400 可读原因）；转 completed 时 completed_at 记实际
// 完成事实；首条措施转执行中时问题联动转 rectifying（整改中）。每次流转记业务事件（对象类型
// corrective_action）。需 rectify.execute（无权 403、未登录 401——权限闸在取 body 之前）；措施不存在 404。
import { useDb } from '../../../db'
import { ActionNotFound, ActionRejected, transitionAction } from '../../../utils/action-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = body !== null && typeof body === 'object'
    ? { to: body.to, executionNote: body.executionNote }
    : {}
  return domainResult(() => transitionAction(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: ActionRejected,
    missing: ActionNotFound,
    missingMessage: `措施 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
