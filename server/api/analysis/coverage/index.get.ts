// 审计覆盖率统计（工单 08，6.3.4——复用工单 02 引擎的聚合视图）：GET /api/analysis/coverage。
// 查询串：periodId（必填）、cutoffOn（统计截止日，缺省今天）、disciplines（逗号分隔专业编码，缺省注册期
// 范围）。返回引擎聚合（整体＋按专业分组的计数、逐条款明细）＋非完整标准库提示＋补审安排入口提示。
// 登录即可、只读。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { querySingleParam } from '../../../utils/http-query'
import { AnalysisNotFound, AnalysisRejected, coverageView } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const query = getQuery(event)
  return domainResult(() => coverageView(useDb(), {
    periodId: querySingleParam(query.periodId),
    cutoffOn: querySingleParam(query.cutoffOn),
    disciplines: querySingleParam(query.disciplines),
  }, new Date().toISOString()), {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: '覆盖率统计查询失败',
  })
}))
