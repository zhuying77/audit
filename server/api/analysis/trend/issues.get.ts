// 趋势下钻明细（工单 08，ANALYSIS-04）：GET /api/analysis/trend/issues。
// 查询串：month（年-月，必填——图表点击的月份）＋趋势页同款筛选；返回该月（或全筛选域）的问题明细行
//（含任务/实例定位键，页面进一步跳详情页用）。登录即可、只读。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { AnalysisNotFound, AnalysisRejected, listTrendIssues, normalizeAnalysisIssueFilter } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const query = getQuery(event)
  const single = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
  return domainResult(() => listTrendIssues(useDb(), normalizeAnalysisIssueFilter({
    month: single(query.month),
    discoveredFrom: single(query.discoveredFrom),
    discoveredTo: single(query.discoveredTo),
    departmentId: single(query.departmentId),
    auditType: single(query.auditType),
    category: single(query.category),
    sourceType: single(query.sourceType),
  })), {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: '趋势明细查询失败',
  })
}))
