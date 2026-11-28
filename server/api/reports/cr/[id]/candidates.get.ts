// 候选下钻（只读，CR-03/07）：按条目键（entryKey＝目标条款编号）取该条款的取数轨迹——候选清单
// （评估标识、实例、任务、实际日期、复核时间、是否被采用）与排除原因×可读明细、映射依据、
// 关联未关闭问题。轨迹取自 selection_trace_json（创建/刷新时的快照）。登录即可（只读）。
import { useDb } from '../../../../db'
import { getQuery } from 'h3'
import { badRequest } from '../../../../utils/http-errors'
import { requireReportId } from '../../../../utils/report-http'
import { domainResult, withMissingTableReason } from '../../../../utils/http-errors'
import { CrReportNotFound, CrReportRejected, getCrEntryCandidates } from '../../../../utils/cr-report-service'

export default defineEventHandler((event) => withMissingTableReason(() =>
  domainResult(() => {
    const entryKey = getQuery(event).entryKey
    if (typeof entryKey !== 'string' || !entryKey.trim()) throw badRequest('条目键（entryKey）必填——候选下钻按目标条款编号查')
    return getCrEntryCandidates(useDb(), requireReportId(event, '报告'), entryKey)
  }, {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '报告或条目不存在',
  }),
))
