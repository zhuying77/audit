// 制定措施（M3（里程碑 3，整改闭环）工单 05，ACTION-01、domain-002 第 2、3、5 条）：
// POST /api/issues/[id]/actions。body：{ rootCauseId, actionType, description }——措施只能挂在已批准的
// 根因下（服务层校验 root_approval_status=approved）；类型限 corrective（纠正）/preventive（预防）
// （ck_action_type 兜底）；描述必填；责任部门与完成日期继承问题（措施不设独立列）。需 rectify.execute
// （无权 403、未登录 401——权限闸在取 body 之前）；形状不合法、阶段不符各 400（可读原因）；问题不存在 404。
// 制定记 action_created 业务事件（对象类型 corrective_action）。
import { useDb } from '../../../../db'
import { ActionNotFound, ActionRejected, createAction } from '../../../../utils/action-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = body !== null && typeof body === 'object'
    ? { rootCauseId: body.rootCauseId, actionType: body.actionType, description: body.description }
    : {}
  return domainResult(() => createAction(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: ActionRejected,
    missing: ActionNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
