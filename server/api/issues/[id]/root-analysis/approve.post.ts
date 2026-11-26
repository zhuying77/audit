// 通过根因审批（M3（里程碑 3，整改闭环）工单 04，RCA-02、domain-002 第 4 条、D1）：POST /api/issues/[id]/root-analysis/approve。
// 单位领导（rectify.approve——权限闸在取 body 之前）通过待审批的根因：root_approval_status 转 approved
// （写 root_approved_by/at），issue.status 转 action_planning（办理状态映射——规格唯一全列处）；同一事务
// 提交待办置完成。批准后 root_analysis_json 与 root_cause 条目锁定（服务层校验——增/改/删各拒）。
// body：{ comment? }（审批意见可空，记业务事件）。仅 submitted（待审批）可办（其余状态各 400 可读原因）；
// 问题不存在 404。
import { useDb } from '../../../../db'
import { approveRootCause, RootCauseNotFound, RootCauseRejected } from '../../../../utils/root-cause-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.approve')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = { comment: body !== null && typeof body === 'object' ? body.comment : undefined }
  return domainResult(() => approveRootCause(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: RootCauseRejected,
    missing: RootCauseNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
