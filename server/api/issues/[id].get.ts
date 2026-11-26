// 问题详情（M3（里程碑 3，整改闭环）工单 01，ISSUE-01、ISSUE-03、ARCH-03）：事实、风险三值与矩阵快照、
// 来源与追溯区块（评估→实例→任务→条目）、按 issue 读业务事件的办理时间线；确认单/根因/措施/验证四个区块
// 占位（随工单 02—06 逐张点亮）。读接口，登录即可（页面与时间线对全体登录用户开放——4.1 节管理层/查询人员行）。
import { useDb } from '../../db'
import { getIssueDetail, IssueLedgerNotFound, IssueLedgerRejected } from '../../utils/issue-ledger-service'
import { domainResult } from '../../utils/http-errors'
import { requireLogin } from '../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = Number(getRouterParam(event, 'id'))
  return domainResult(() => getIssueDetail(useDb(), id), {
    rejected: IssueLedgerRejected,
    missing: IssueLedgerNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
