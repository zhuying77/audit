// 检查单详情（M1（里程碑 1）工单 06）：含版本清单（最新在前）；登录即可（读接口）。
// 标识不是正整数给 400；不存在给 404，原因放响应体 message。
import { badRequest, notFound, withMissingTableReason } from '../../utils/http-errors'
import { getChecklistDetail } from '../../utils/checklist-query-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const detail = getChecklistDetail(id)
  if (!detail) throw notFound(`检查单 ${id} 不存在`)
  return detail
}))
