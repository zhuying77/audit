// 模板修订详情（工单 10）：修订行＋检查项清单＋适用范围；登录即可（读接口）。
// 标识不是正整数给 400；修订不存在给 404（getTemplateRevision 抛 TemplateNotFound，经 domainResult 映射）。
import { useDb } from '../../db'
import { domainResult } from '../../utils/http-errors'
import { getTemplateRevision, TemplateNotFound } from '../../utils/checklist-template-service'
import { requireTemplateId } from '../../utils/template-http'

export default defineEventHandler((event) => {
  const id = requireTemplateId(event)
  return domainResult(() => getTemplateRevision(useDb(), id), {
    missing: TemplateNotFound,
    missingMessage: `模板修订 ${id} 不存在`,
  })
})
