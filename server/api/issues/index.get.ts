// 不符合项台账列表（M3（里程碑 3，整改闭环）工单 01，ISSUE-01）：只展示已入账问题（撤销的保留展示、
// 草稿不入台账）；八项筛选——责任单位、任务、条款编号（按来源快照检索）、类别、风险等级、办理状态、
// 发现日期区间、关闭日期区间。读接口，登录即可且全量（需求 4.1 节管理层/查询人员行）；
// 台账查询不记操作日志（沿 M1（里程碑 1，检查单）「不记一般查询」口径）。筛选值不合法给 400（原因放响应体 message）。
// 查询参数经共用提取器取值（R04（第 4 轮）处置：数组等非字符串视为没传——http-query.ts 的共用约定，不再各端点各写一份）
import { useDb } from '../../db'
import { IssueLedgerNotFound, IssueLedgerRejected, listIssues } from '../../utils/issue-ledger-service'
import { domainResult } from '../../utils/http-errors'
import { queryStringParam, queryStringParamTrimmed } from '../../utils/http-query'
import { requireLogin } from '../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const query = getQuery(event)
  return domainResult(() => listIssues(useDb(), {
    departmentId: queryStringParam(query.departmentId),
    taskId: queryStringParam(query.taskId),
    clauseNo: queryStringParamTrimmed(query.clauseNo),
    category: queryStringParam(query.category),
    riskLevel: queryStringParam(query.riskLevel),
    status: queryStringParam(query.status),
    discoveredFrom: queryStringParam(query.discoveredFrom),
    discoveredTo: queryStringParam(query.discoveredTo),
    closedFrom: queryStringParam(query.closedFrom),
    closedTo: queryStringParam(query.closedTo),
    rootApprovalStatus: queryStringParam(query.rootApprovalStatus),
    keyword: queryStringParamTrimmed(query.keyword),
  }), {
    rejected: IssueLedgerRejected,
    missing: IssueLedgerNotFound,
    missingMessage: '台账数据不可用',
  })
})
