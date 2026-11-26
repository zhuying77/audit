// 退回根因（M3（里程碑 3，整改闭环）工单 04，RCA-02、D1）：POST /api/issues/[id]/root-analysis/return。
// 单位领导（rectify.approve——权限闸在取 body 之前）把待审批的根因退回整改责任人：root_approval_status 转
// returned、意见必填入 root_approval_comment（历次意见同时留业务事件），issue 停在 root_analysis（根因分析）
// 阶段——可补充后重提（重提走 submit 接口）；提交待办置完成、给提交人留 pending 待办。
// body：{ comment }（必填，空白 400 可读原因）；仅 submitted（待审批）可办；问题不存在 404。
import { useDb } from '../../../../db'
import { returnRootCause, RootCauseNotFound, RootCauseRejected } from '../../../../utils/root-cause-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.approve')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = { comment: body !== null && typeof body === 'object' ? body.comment : undefined }
  return domainResult(() => returnRootCause(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: RootCauseRejected,
    missing: RootCauseNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
