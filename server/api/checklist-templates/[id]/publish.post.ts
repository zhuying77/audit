// 发布模板草稿修订（工单 10）：草稿转 published 并记发布时间；同编码原发布修订转 historical
// （同编码始终最多一个已发布修订）。按人授权：需 checklist.template.manage。
import { useDb } from '../../../db'
import { requireTemplateActor, requireTemplateId } from '../../../utils/template-http'
import { publishTemplate, TemplateNotFound, TemplateRejected } from '../../../utils/checklist-template-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = requireTemplateId(event)
  const actor = requireTemplateActor(event, 'checklist.template.manage')
  return domainResult(() => publishTemplate(useDb(), actor, id, new Date().toISOString()), {
    rejected: TemplateRejected,
    missing: TemplateNotFound,
    missingMessage: `模板修订 ${id} 不存在`,
  })
})
