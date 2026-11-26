// 提交核对（M3（里程碑 3，整改闭环）工单 02，CONFIRM-02、义务⑪）：POST /api/issues/[id]/confirmation/submit。
// draft/returned 可提交（退回重提沿用同一单）；首次提交把 confirmation_workflow 配置写进流程快照、此后按快照办理；
// 记 pending（待办）业务事件（assignedTo＝check（核对）节点权限＋同树的第一个在用用户）。
// 需 confirmation.write（无权 403、未登录 401——权限闸在取 body 之前）；状态不符 400、不存在 404。
import { useDb } from '../../../../db'
import { ConfirmationNotFound, ConfirmationRejected, submitConfirmation } from '../../../../utils/confirmation-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  const user = requirePermission(event, 'confirmation.write')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  return domainResult(() => submitConfirmation(useDb(), actor, id, new Date().toISOString()), {
    rejected: ConfirmationRejected,
    missing: ConfirmationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 或其确认单不存在`,
  })
})
