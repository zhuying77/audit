// 报告模板修订详情（只读）：修订行＋章节配置（按显示序排好）＋校核说明＋适用标准版本编码。登录即可。
import { useDb } from '../../../db'
import { requireReportId } from '../../../utils/report-http'
import { getReportTemplateRevision, ReportTemplateNotFound } from '../../../utils/report-template-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = requireReportId(event, '报告模板修订')
  return domainResult(() => getReportTemplateRevision(useDb(), id), {
    missing: ReportTemplateNotFound,
    missingMessage: `报告模板修订 ${id} 不存在`,
  })
})
