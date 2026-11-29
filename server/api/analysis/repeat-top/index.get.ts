// 重复问题 TOP10（前十）统计（工单 08，6.3.2、确认记录第 17 项）：GET /api/analysis/repeat-top。
// 查询串：discoveredFrom/discoveredTo、departmentId、auditType、category（不设来源筛选——只有标准项参评，
// ANALYSIS-02「不适用的维度不显示为有效筛选」）。结果恒带「重复候选——不据此推断事实或根因相同」标注。
// 登录即可、只读。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { querySingleParam } from '../../../utils/http-query'
import { AnalysisNotFound, AnalysisRejected, normalizeAnalysisIssueFilter, repeatTopStats } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const query = getQuery(event)
  return domainResult(() => repeatTopStats(useDb(), normalizeAnalysisIssueFilter({
    discoveredFrom: querySingleParam(query.discoveredFrom),
    discoveredTo: querySingleParam(query.discoveredTo),
    departmentId: querySingleParam(query.departmentId),
    auditType: querySingleParam(query.auditType),
    category: querySingleParam(query.category),
  }), new Date().toISOString()), {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: 'TOP10（前十）统计查询失败',
  })
}))
