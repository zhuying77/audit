// 提交验证材料的前提预检（M3（里程碑 3，整改闭环）工单 05，D9、ACTION-03、确认记录第 2 节第 21 项）：
// GET /api/issues/[id]/verify-readiness——纯校验、不写库：全部措施 completed（已完成）、每条有执行说明、
// 每条至少一条证据附件，且确认单已生效；缺项逐条报出（ready=false 时 missing 是缺项清单）。
// 整改责任人（rectify.execute）的提交前预检——工单 06 的材料提交复用同一校验函数。需 rectify.execute
// （无权 403、未登录 401）；问题不存在 404、标识不合法 400——报错走 domainResult 共用映射。
import { useDb } from '../../../db'
import { ActionNotFound, ActionRejected, validateReadyForVerification } from '../../../utils/action-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler((event) => {
  // 权限闸在最前（读类预检——整改责任人的提交前自检口径）
  requirePermission(event, 'rectify.execute')
  const id = Number(getRouterParam(event, 'id'))
  return domainResult(() => validateReadyForVerification(useDb(), id), {
    rejected: ActionRejected,
    missing: ActionNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
