// 提交验证材料（M3（里程碑 3，整改闭环）工单 06，D9、确认记录第 2 节第 21 项）：
// POST /api/issues/[id]/verification/materials。整改责任人持 rectify.execute 提交（无权 403、未登录 401
// ——权限闸在取 body 之前；服务层按同一权限码兜底再判一道）：前提校验复用工单 05 的
// validateReadyForVerification（缺项逐条报出 400）；首提建验证单（VR（整改验证单）编号、复合外键钉住
// 本问题自己的确认单）与第 1 条验证记录，再提追加下一条（attempt_no（次数）递增）；验证单与问题同事务
// 转 awaiting_verification（待验证）。首提/再提各记业务事件（对象类型 problem_verification /
// verification_record）。状态不符 400、问题不存在 404——报错走 domainResult。
import { useDb } from '../../../../db'
import { VerificationDenied, VerificationNotFound, VerificationRejected, submitMaterials } from '../../../../utils/verification-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）；服务层兜底校验的拒绝同样映射 403（纯兜底路径）
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  return domainResult(() => submitMaterials(useDb(), actor, id, new Date().toISOString()), {
    rejected: VerificationRejected,
    missing: VerificationNotFound,
    forbidden: VerificationDenied,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
