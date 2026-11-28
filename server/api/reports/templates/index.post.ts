// 新建报告模板：三种来源——空白（新编码 RT（报告模板）-三位序号，种类必填）/ 复制另一张模板（新编码草稿）/
// 基于来源模板修订（asNewRevision＝「修订」：同一编码、修订号加一的草稿；已有草稿时拒绝）。
// 按人授权：需 report.template.manage——权限闸在取 body 之前。创建记业务事件（对象类型 report_template）。
// 报错映射走共用函数 domainResult。
import { useDb } from '../../../db'
import { requireReportActor } from '../../../utils/report-http'
import { createReportTemplate, ReportTemplateNotFound, ReportTemplateRejected } from '../../../utils/report-template-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.template.manage')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => createReportTemplate(
    useDb(),
    actor,
    body,
    new Date().toISOString(),
  ), {
    rejected: ReportTemplateRejected,
    missing: ReportTemplateNotFound,
    missingMessage: '来源模板修订不存在',
  })
})
