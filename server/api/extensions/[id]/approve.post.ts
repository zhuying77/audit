// 批准延期（M3（里程碑 3，整改闭环）工单 03，ACTION-05、ACTION-06、确认记录第 2 节第 13 项、D1 单位领导）：
// POST /api/extensions/[id]/approve。body：{ comment? }（审批意见可空，记延期单行与业务事件）。
// 批准前不改当前期限；批准时核对申请的旧期限仍等于当前期限——漂移则 400 并提示重新申请；批准在同一事务
// 更新 issue.due_on（updated_revision 递增），旧值与新值留延期单行与业务事件。需 rectify.approve
// （无权 403、未登录 401——权限闸在取 body 之前）；延期申请不存在 404、已办结 400。
import { useDb } from '../../../db'
import { approve, ExtensionNotFound, ExtensionRejected } from '../../../utils/extension-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.approve')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = { comment: body !== null && typeof body === 'object' ? body.comment : undefined }
  return domainResult(() => approve(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: ExtensionRejected,
    missing: ExtensionNotFound,
    missingMessage: `延期申请 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
