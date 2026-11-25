// 停用模板（工单 10）：原因必填，效果作用于整个编码（已发布与草稿修订一并转 inactive，历史保持历史）；
// 停用后不能再编辑、发布、生成检查单。按人授权：需 checklist.template.manage。
import { useDb } from '../../../db'
import { requireTemplateActor, requireTemplateId } from '../../../utils/template-http'
import { disableTemplate, TemplateNotFound, TemplateRejected } from '../../../utils/checklist-template-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = requireTemplateId(event)
  const actor = requireTemplateActor(event, 'checklist.template.manage')
  const body = await readBody<{ reason?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => disableTemplate(useDb(), actor, id, body.reason, new Date().toISOString()), {
    rejected: TemplateRejected,
    missing: TemplateNotFound,
    missingMessage: `模板修订 ${id} 不存在`,
  })
})
