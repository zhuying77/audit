// 关闭天数下钻明细（工单 08，ANALYSIS-04）：GET /api/analysis/closing/issues。
// 查询串：closing 页同款（category、closedFrom/closedTo、departmentId、auditType、sourceType）；
// 返回均值样本的已关闭问题明细行（含逐条关闭天数）。登录即可、只读。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { AnalysisNotFound, AnalysisRejected, listClosingIssues } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const query = getQuery(event)
  const single = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
  return domainResult(() => listClosingIssues(useDb(), {
    category: single(query.category),
    closedFrom: single(query.closedFrom),
    closedTo: single(query.closedTo),
    departmentId: single(query.departmentId),
    auditType: single(query.auditType),
    sourceType: single(query.sourceType),
  }), {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: '关闭天数明细查询失败',
  })
}))
