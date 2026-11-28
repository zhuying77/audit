// 保存报告模板草稿（编辑仅草稿）：名称、章节配置（八项校验）、校核说明与适用标准版本选择性修改
//（省略的键不动；applicableStandardVersionId 显式 null＝清为不限）。已发布/历史/停用修订保存得 400。
// 按人授权：需 report.template.manage——权限闸在取 body 之前。保存记业务事件（对象类型 report_template）。
import { useDb } from '../../../db'
import { requireReportActor, requireReportId } from '../../../utils/report-http'
import { ReportTemplateNotFound, ReportTemplateRejected, saveReportTemplateDraft } from '../../../utils/report-template-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = requireReportId(event, '报告模板修订')
  const actor = requireReportActor(event, 'report.template.manage')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => saveReportTemplateDraft(useDb(), actor, id, body, new Date().toISOString()), {
    rejected: ReportTemplateRejected,
    missing: ReportTemplateNotFound,
    missingMessage: `报告模板修订 ${id} 不存在`,
  })
})
