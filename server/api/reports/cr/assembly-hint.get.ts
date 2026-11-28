// 汇编向导的模板适用版本提示（只读）：注册期目标版本与模板适用版本不一致时返回可读提示、不拦截
// （REPORT-01「记录来源和适用版本」的提示落点——判定复用工单 01 模板服务的 templateApplicabilityHint）。
// 登录即可（只读）。查询参数：periodId＋templateId（都必填，非法给 400 可读）。
import { useDb } from '../../../db'
import { getQuery } from 'h3'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { crAssemblyHint, CrReportNotFound, CrReportRejected } from '../../../utils/cr-report-service'

export default defineEventHandler((event) => withMissingTableReason(() =>
  domainResult(() => {
    const query = getQuery(event)
    const periodId = Number(query.periodId)
    const templateId = Number(query.templateId)
    return { hint: crAssemblyHint(useDb(), periodId, templateId) }
  }, {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '注册期或模板不存在',
  }),
))
