// 保存模板草稿（工单 10）：名称＋整版检查项；只有草稿修订可保存（已发布、历史、停用的修订得 400，
// 已发布模板的修改走「编辑新修订」）。按人授权：需 checklist.template.manage。
import { useDb } from '../../db'
import { requireTemplateActor, requireTemplateId } from '../../utils/template-http'
import { saveTemplateDraft, TemplateNotFound, TemplateRejected } from '../../utils/checklist-template-service'
import { domainResult } from '../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = requireTemplateId(event)
  const actor = requireTemplateActor(event, 'checklist.template.manage')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => saveTemplateDraft(useDb(), actor, id, body, new Date().toISOString()), {
    rejected: TemplateRejected,
    missing: TemplateNotFound,
    missingMessage: `模板修订 ${id} 不存在`,
  })
})
