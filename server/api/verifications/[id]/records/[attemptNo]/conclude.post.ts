// 验证办理（M3（里程碑 3，整改闭环）工单 06，VERIFY-01、VERIFY-04、D5）：
// POST /api/verifications/[id]/records/[attemptNo]/conclude。body：{ method, conclusion, comment? }——
// 方式限 onsite（现场验证）/document（文件审核）；结论 pass（通过）/fail（不通过）针对问题整体（不逐措施
// ——domain-002 第 8 条）；fail 意见必填（ck_verification_fail_comment 兜底）；处理结果由结论按
// ck_verification_result_pair 配对推出（pass→close（关闭）、fail→return（退回）），不收客户端的配对值。
// 通过＝同一事务关闭归档（复用工单 04 的 closeAndArchiveTx——不加独立验证审批；关闭只改问题状态，不改
// 原评估、不改实际评估日期、不影响检查完成数——VERIFY-05、RULE-04）；失败＝验证单退回、问题回整改中。
// 办理人须持 rectify.verify（D5——持码者可办理、记录记实际办理人，不提供系统内改派；无权 403、未登录 401
// ——权限闸在取 body 之前；服务层按同一权限码兜底再判一道）。仅待验证且当次记录未办结可办（其余 400
// 可读原因——历次记录冻结只读，VERIFY-03）；验证单或记录不存在 404——报错走 domainResult。
import { useDb } from '../../../../../db'
import {
  VerificationDenied, VerificationNotFound, VerificationRejected, conclude,
} from '../../../../../utils/verification-service'
import { domainResult } from '../../../../../utils/http-errors'
import { requirePermission } from '../../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const attemptNo = Number(getRouterParam(event, 'attemptNo'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.verify')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = body !== null && typeof body === 'object'
    ? { method: body.method, conclusion: body.conclusion, comment: body.comment }
    : {}
  return domainResult(() => conclude(useDb(), actor, id, attemptNo, input, new Date().toISOString()), {
    rejected: VerificationRejected,
    missing: VerificationNotFound,
    forbidden: VerificationDenied,
    missingMessage: `验证单 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
