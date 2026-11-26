// 接口人核对（M3（里程碑 3，整改闭环）工单 02，CONFIRM-02、D2）：POST /api/issues/[id]/confirmation/check。
// body：{ decision: pass|return, comment }——退回意见必填（记事件不落列）；通过转 signing、退回转 returned。
// 需 confirmation.sign（无权 403、未登录 401——权限闸在取 body 之前）；同树校验在服务层
// （非同树 403 并记 permission.denied——对象带确认单标识，拒绝日志经共用辅助 withConfirmationDeniedLog）；
// 状态不符或意见缺失 400、不存在 404。
import { useDb } from '../../../../db'
import {
  checkConfirmation, ConfirmationDenied, ConfirmationNotFound, ConfirmationRejected, withConfirmationDeniedLog,
} from '../../../../utils/confirmation-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前
  const user = requirePermission(event, 'confirmation.sign')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = {
    decision: body !== null && typeof body === 'object' ? body.decision : undefined,
    comment: body !== null && typeof body === 'object' ? body.comment : undefined,
  }
  const db = useDb()
  return domainResult(() => withConfirmationDeniedLog(db, actor, () =>
    checkConfirmation(db, actor, id, input, new Date().toISOString())), {
    rejected: ConfirmationRejected,
    missing: ConfirmationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 或其确认单不存在`,
    forbidden: ConfirmationDenied,
  })
})
