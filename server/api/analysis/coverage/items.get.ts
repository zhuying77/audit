// 覆盖率下钻明细（工单 08，ANALYSIS-04 与 6.3.4 的未覆盖条款查询）：GET /api/analysis/coverage/items。
// 查询串：periodId（必填）、cutoffOn、disciplines（同覆盖率统计）＋category（uncovered〔未覆盖〕/all〔全部〕，
// 缺省全部）。返回逐条款明细行（最近有效评估追溯——带评估标识与实例定位键，页面进评估页用）。
// 登录即可、只读。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { badRequest, domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { querySingleParam } from '../../../utils/http-query'
import { AnalysisNotFound, AnalysisRejected, listCoverageDetail } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const query = getQuery(event)
  const rawCategory = querySingleParam(query.category)
  if (rawCategory !== undefined && rawCategory !== null && rawCategory !== '' && rawCategory !== 'uncovered' && rawCategory !== 'all')
    throw badRequest(`明细类别必须是 uncovered（未覆盖）或 all（全部），收到「${String(rawCategory)}」`)
  return domainResult(() => listCoverageDetail(useDb(), {
    periodId: querySingleParam(query.periodId),
    cutoffOn: querySingleParam(query.cutoffOn),
    disciplines: querySingleParam(query.disciplines),
  }, new Date().toISOString(), { category: rawCategory === 'uncovered' ? 'uncovered' : 'all' }), {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: '覆盖率明细查询失败',
  })
}))
