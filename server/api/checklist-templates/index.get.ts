// 模板列表（工单 10；工单 11 加落点参数 published）：按编码汇总的列表；登录即可（读接口）。
// published=true 是留给 M2（里程碑 2，计划与执行）计划预挂的落点查询：只返回已发布修订
// （标识、编码、修订号、名称、检查项数、标准版本、专业、发布时间）——规格「M2（里程碑 2，计划与执行）的落点」。
import { useDb } from '../../db'
import { badRequest, withMissingTableReason } from '../../utils/http-errors'
import { queryStringParam } from '../../utils/http-query'
import { listTemplates } from '../../utils/checklist-template-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const q = getQuery(event)
  const publishedParam = queryStringParam(q.published)
  if (publishedParam !== undefined && publishedParam !== 'true')
    throw badRequest(`published 筛选值不合法：${publishedParam}（只认 true）`)
  return listTemplates(useDb(), {
    q: queryStringParam(q.q),
    published: publishedParam === 'true',
  }, q.page, q.size)
}))
