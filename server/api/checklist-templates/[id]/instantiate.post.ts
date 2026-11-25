// 从已发布模板生成检查单（工单 10；M2（里程碑 2，计划与执行）落点接口——计划条目把预挂模板转成检查单时调用）：
// 请求体 { name }，返回新生成的检查单（草稿第 1 版、种类 custom_standard、检查项照搬、独立身份与生命周期）。
// 按人授权：需 checklist.custom.write——从模板生成是在新建检查单，要的是编制权，不是模板维护权（规格「按人授权」）。
import { useDb } from '../../../db'
import { requireTemplateActor, requireTemplateId } from '../../../utils/template-http'
import { instantiateTemplate, TemplateNotFound, TemplateRejected } from '../../../utils/checklist-template-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = requireTemplateId(event)
  const actor = requireTemplateActor(event, 'checklist.custom.write')
  const body = await readBody<{ name?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => instantiateTemplate(useDb(), actor, id, body.name, new Date().toISOString()), {
    rejected: TemplateRejected,
    missing: TemplateNotFound,
    missingMessage: `模板修订 ${id} 不存在`,
  })
})
