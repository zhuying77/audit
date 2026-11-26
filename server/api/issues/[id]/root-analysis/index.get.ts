// 根因分析视图（M3（里程碑 3，整改闭环）工单 04，RCA-01、RCA-02）：GET /api/issues/[id]/root-analysis——
// 审批状态、分析内容（方法/过程/分析人员/证据依据说明）、根因条目、提交/审批事实、观察项处置事实、
// root_ 前缀业务事件与动作可用口径（can）；整改办理页根因区块与台账详情根因摘要共用同一数据源。
// 读接口，登录即可（只读全量——4.1 节管理层/查询人员行）；问题不存在 404、标识不合法 400——报错走
// domainResult 共用映射，原因放响应体 message。
import { useDb } from '../../../../db'
import { getRootCauseView, RootCauseNotFound, RootCauseRejected } from '../../../../utils/root-cause-service'
import { domainResult } from '../../../../utils/http-errors'
import { requireLogin } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = Number(getRouterParam(event, 'id'))
  return domainResult(() => getRootCauseView(useDb(), id), {
    rejected: RootCauseRejected,
    missing: RootCauseNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
