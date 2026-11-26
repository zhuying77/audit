// 措施视图（M3（里程碑 3，整改闭环）工单 05，ACTION-01、ACTION-03）：GET /api/issues/[id]/actions——
// 按根因分组的措施清单（类型/描述/执行状态/执行说明/完成时刻/证据清单/事件轨迹）、问题的当前期限
//（措施无独立期限——责任部门与完成日期继承问题）与提交验证前提校验的缺项清单（纯现算随视图带回）。
// 读接口，登录即可（只读全量——4.1 节管理层/查询人员行）；问题不存在 404、标识不合法 400——报错走
// domainResult 共用映射，原因放响应体 message。
import { useDb } from '../../../../db'
import { ActionNotFound, ActionRejected, getActionView } from '../../../../utils/action-service'
import { domainResult } from '../../../../utils/http-errors'
import { requireLogin } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = Number(getRouterParam(event, 'id'))
  return domainResult(() => getActionView(useDb(), id), {
    rejected: ActionRejected,
    missing: ActionNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
