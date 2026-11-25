// 某个版本的检查项（M1（里程碑 1）工单 06）：标准项带签名口径九项内容与「是否为生成时的冻结内容」标记；
// 历史版本读到的也是生成时的内容（内容快照），不跳去读现行条款；登录即可（读接口）。
// 标识或修订号不是正整数给 400；检查单或版本不存在给 404，原因放响应体 message。
import { badRequest, notFound, withMissingTableReason } from '../../../../../utils/http-errors'
import { getChecklistVersionItems } from '../../../../../utils/checklist-query-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const revision = Number(getRouterParam(event, 'revision'))
  if (!Number.isInteger(revision) || revision <= 0) throw badRequest('修订号必须是正整数')
  const lookup = getChecklistVersionItems(id, revision)
  if (!lookup.ok) {
    if (lookup.reason === 'checklist') throw notFound(`检查单 ${id} 不存在`)
    throw notFound(`检查单 ${id} 没有第 ${revision} 版`)
  }
  return lookup.result
}))
