// 发布报告模板草稿修订：草稿转 published，同编码原发布修订自动转 historical
//（uq_report_template_published 部分唯一索引单活跃兜底并发，后到者收到可读错误）。
// 按人授权：需 report.template.manage——权限闸在取 body 之前。发布记业务事件（对象类型 report_template）。
import { useDb } from '../../../../db'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { publishReportTemplate, ReportTemplateNotFound, ReportTemplateRejected } from '../../../../utils/report-template-service'
import { domainResult } from '../../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = requireReportId(event, '报告模板修订')
  const actor = requireReportActor(event, 'report.template.manage')
  return domainResult(() => publishReportTemplate(useDb(), actor, id, new Date().toISOString()), {
    rejected: ReportTemplateRejected,
    missing: ReportTemplateNotFound,
    missingMessage: `报告模板修订 ${id} 不存在`,
  })
})
