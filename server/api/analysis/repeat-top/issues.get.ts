// TOP10（前十）下钻明细（工单 08，ANALYSIS-04）：GET /api/analysis/repeat-top/issues。
// 查询串：itemId（标准条款标识，必填）＋榜单页同款筛选；返回该条款跨任务的问题明细行。登录即可、只读。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { AnalysisNotFound, AnalysisRejected, listRepeatIssues, normalizeAnalysisIssueFilter } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const query = getQuery(event)
  const single = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
  return domainResult(() => listRepeatIssues(useDb(), normalizeAnalysisIssueFilter({
    itemId: single(query.itemId),
    discoveredFrom: single(query.discoveredFrom),
    discoveredTo: single(query.discoveredTo),
    departmentId: single(query.departmentId),
    auditType: single(query.auditType),
    category: single(query.category),
  })), {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: 'TOP10（前十）明细查询失败',
  })
}))
