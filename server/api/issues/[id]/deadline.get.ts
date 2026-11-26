// 期限视图（M3（里程碑 3，整改闭环）工单 03）：GET /api/issues/[id]/deadline——当前期限、初始期限与
// 计算依据快照（起算日、规则取值、日历配置标识与修订号、实际采用的工作日清单、届满日），
// 整改办理页的期限区块据此展示并对照快照里的工作日清单核对届满日。读接口，登录即可（只读全量——
// 4.1 节管理层/查询人员行）；问题不存在 404、标识不合法 400——报错与其余四个期限/延期接口同走
// domainResult 共用映射（R10 判断题④：getDeadlineView 抛类型化异常，接口不手写分支），原因放响应体 message。
import { useDb } from '../../../db'
import { getDeadlineView, DeadlineNotFound, DeadlineRejected } from '../../../utils/deadline-service'
import { domainResult } from '../../../utils/http-errors'
import { requireLogin } from '../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = Number(getRouterParam(event, 'id'))
  return domainResult(() => getDeadlineView(useDb(), id), {
    rejected: DeadlineRejected,
    missing: DeadlineNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
