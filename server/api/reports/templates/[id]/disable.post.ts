// 停用报告模板（published→inactive；照检查单模板先例作用于整个编码——已发布与草稿修订一并转停用）。
// 原因必填（body.reason）。按人授权：需 report.template.manage——权限闸在取 body 之前。
// 停用记业务事件（对象类型 report_template）。
import { useDb } from '../../../../db'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { disableReportTemplate, ReportTemplateNotFound, ReportTemplateRejected } from '../../../../utils/report-template-service'
import { domainResult } from '../../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = requireReportId(event, '报告模板修订')
  const actor = requireReportActor(event, 'report.template.manage')
  const body = await readBody<{ reason?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => disableReportTemplate(useDb(), actor, id, body.reason, new Date().toISOString()), {
    rejected: ReportTemplateRejected,
    missing: ReportTemplateNotFound,
    missingMessage: `报告模板修订 ${id} 不存在`,
  })
})
