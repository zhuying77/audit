// 延期申请（M3（里程碑 3，整改闭环）工单 03，ACTION-04、确认记录第 2 节第 12 项）：
// POST /api/issues/[id]/extensions。body：{ requestedDueOn, reason }——申请延至的日期（须晚于当前期限，
// ck_extension_forward 兜底）与延期理由（必填）。需 rectify.execute（无权 403、未登录 401——权限闸在取
// body 之前）；due_on 为空（确认单未生效）、已关闭、已有待审批项、日期不合法或倒延各给 400（可读原因）；
// 问题不存在 404。每次申请记业务事件（对象类型 extension_request，pending 待办）。
import { useDb } from '../../../db'
import { ExtensionNotFound, ExtensionRejected, request } from '../../../utils/extension-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = {
    requestedDueOn: body !== null && typeof body === 'object' ? body.requestedDueOn : undefined,
    reason: body !== null && typeof body === 'object' ? body.reason : undefined,
  }
  return domainResult(() => request(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: ExtensionRejected,
    missing: ExtensionNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
