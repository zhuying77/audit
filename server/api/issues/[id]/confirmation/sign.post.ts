// 单位领导签认生效（M3（里程碑 3，整改闭环）工单 02，CONFIRM-03、COMMON-02、D2）：
// POST /api/issues/[id]/confirmation/sign。body：{ comment? }（记事件不落列）。同一事务内写签认四列
// （signer_snapshot_json 绑签认人姓名/单位/持码角色与所签内容版本）、issue.status 转 root_analysis（办理状态映射）、
// 调期限计算位（工单 03 接入——本票空实现，期限三列保持空）。需 confirmation.sign（无权 403、未登录 401——
// 权限闸在取 body 之前）；同树校验在服务层（非同树 403 并记 permission.denied）；状态不符 400、不存在 404。
import { useDb } from '../../../../db'
import {
  ConfirmationDenied, ConfirmationNotFound, ConfirmationRejected, signConfirmation,
} from '../../../../utils/confirmation-service'
import { domainResult } from '../../../../utils/http-errors'
import { recordOperation } from '../../../../utils/operation-log-service'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前
  const user = requirePermission(event, 'confirmation.sign')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = { comment: body !== null && typeof body === 'object' ? body.comment : undefined }
  const db = useDb()
  return domainResult(() => {
    try {
      return signConfirmation(db, actor, id, input, new Date().toISOString())
    } catch (e) {
      // 非同树拒绝（D2）：记 permission.denied（对象带确认单标识——ConfirmationDenied 上带着）再抛 403
      if (e instanceof ConfirmationDenied) {
        recordOperation(db, {
          actorId: actor.id,
          actor: { account: actor.account, displayName: actor.displayName },
          action: 'permission.denied',
          objectType: e.confirmationId !== undefined ? 'problem_confirmation' : undefined,
          objectId: e.confirmationId,
          result: 'failure',
          details: { permission: 'confirmation.sign', scope: 'same_org_tree_as_responsible_department' },
        })
      }
      throw e
    }
  }, {
    rejected: ConfirmationRejected,
    missing: ConfirmationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 或其确认单不存在`,
    forbidden: ConfirmationDenied,
  })
})
