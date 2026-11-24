// 条款库查询（T5）：已发布条款的多维筛选列表。
// 筛选维度：版本 / 专业 / 子部分 / 编号与正文关键词（LIKE（模糊查询）包含）/ 性质 / 标记集（可多选，命中任一）。
import { badRequest, withMissingTableReason } from '../../utils/http-errors'
import { queryStringParam } from '../../utils/http-query'
import { clampPage } from '../../utils/import-service'
import { listPublishedItems } from '../../utils/item-library-service'
import { MARKER_CODES } from '../../utils/ism-parser'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const q = getQuery(event)
  // marker 可重复出现（前端用 URLSearchParams 逐个追加）
  const rawMarkers = Array.isArray(q.marker) ? q.marker : (q.marker ? [q.marker] : [])
  const markers = rawMarkers.filter((m): m is string => typeof m === 'string' && m.length > 0)
  if (markers.some((m) => !(MARKER_CODES as readonly string[]).includes(m)))
    throw badRequest(`标记筛选值不合法（合法值：${MARKER_CODES.join('、')}）`)
  if (q.nature !== undefined && q.nature !== '' && q.nature !== 'S' && q.nature !== 'RP')
    throw badRequest('性质筛选值不合法（合法值：S（强制标准）/ RP（建议措施））')

  const { page, size } = clampPage(q.page, q.size)
  return listPublishedItems({
    version: queryStringParam(q.version),
    discipline: queryStringParam(q.discipline),
    subsection: queryStringParam(q.subsection),
    q: queryStringParam(q.q),
    nature: queryStringParam(q.nature),
    markers,
  }, page, size)
}))
