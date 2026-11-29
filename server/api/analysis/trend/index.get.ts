// 不符合项趋势统计（M4（里程碑 4，报告）工单 08，6.3.1、ANALYSIS-01/02/03、D10）：GET /api/analysis/trend。
// 查询串：discoveredFrom/discoveredTo（发现日期区间）、departmentId、auditType、category、sourceType。
// 登录即可（只读、不记操作日志——沿「不记一般查询」口径）；口径说明条随结果返回（页面头部展示）。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { querySingleParam } from '../../../utils/http-query'
import { AnalysisNotFound, AnalysisRejected, normalizeAnalysisIssueFilter, trendStats } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const query = getQuery(event)
  return domainResult(() => trendStats(useDb(), normalizeAnalysisIssueFilter({
    discoveredFrom: querySingleParam(query.discoveredFrom),
    discoveredTo: querySingleParam(query.discoveredTo),
    departmentId: querySingleParam(query.departmentId),
    auditType: querySingleParam(query.auditType),
    category: querySingleParam(query.category),
    sourceType: querySingleParam(query.sourceType),
  }), new Date().toISOString()), {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: '趋势统计查询失败',
  })
}))
