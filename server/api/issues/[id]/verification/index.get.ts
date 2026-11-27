// 验证视图（M3（里程碑 3，整改闭环）工单 06，listRecords 语义——历次记录与材料聚合）：
// GET /api/issues/[id]/verification——问题侧口径（办理状态、默认验证人＝原发现审计员——D5）、验证单事实
//（一对一——还没有验证单为 null）、历次验证记录（每次的提交/办理人员、方式、结论、意见与材料快照）、
// 验证材料清单与动作可用口径（can）。读接口，登录即可（只读全量——4.1 节管理层/查询人员行）；
// 问题不存在 404、标识不合法 400——报错走 domainResult 共用映射，原因放响应体 message。
import { useDb } from '../../../../db'
import { VerificationNotFound, VerificationRejected, getVerificationView } from '../../../../utils/verification-service'
import { domainResult } from '../../../../utils/http-errors'
import { requireLogin } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = Number(getRouterParam(event, 'id'))
  return domainResult(() => getVerificationView(useDb(), id), {
    rejected: VerificationRejected,
    missing: VerificationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
