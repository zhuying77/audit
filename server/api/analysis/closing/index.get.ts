// 平均关闭天数＋整改关闭率统计（工单 08，6.3.3、2.5、确认记录第 18 项、D10）：
// GET /api/analysis/closing。查询串：category（缺省 finding〔发现项〕，可切 observation〔观察项〕）、
// closedFrom/closedTo（关闭日期区间——只作用于均值样本）、departmentId、auditType、sourceType。
// 登录即可、只读。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { AnalysisNotFound, AnalysisRejected, closingStats } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  const query = getQuery(event)
  const single = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
  return domainResult(() => closingStats(useDb(), {
    category: single(query.category),
    closedFrom: single(query.closedFrom),
    closedTo: single(query.closedTo),
    departmentId: single(query.departmentId),
    auditType: single(query.auditType),
    sourceType: single(query.sourceType),
  }, new Date().toISOString()), {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: '关闭天数统计查询失败',
  })
}))
