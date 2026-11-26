// 驳回延期（M3（里程碑 3，整改闭环）工单 03）：POST /api/extensions/[id]/reject。body：{ comment }——
// 驳回意见必填（记延期单行与业务事件）；不改问题的当前期限。需 rectify.approve（无权 403、未登录 401——
// 权限闸在取 body 之前）；延期申请不存在 404、已办结或意见为空 400（报错走共用映射，原因放响应体 message）。
import { useDb } from '../../../db'
import { ExtensionNotFound, ExtensionRejected, rejectRequest } from '../../../utils/extension-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.approve')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = { comment: body !== null && typeof body === 'object' ? body.comment : undefined }
  return domainResult(() => rejectRequest(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: ExtensionRejected,
    missing: ExtensionNotFound,
    missingMessage: `延期申请 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
