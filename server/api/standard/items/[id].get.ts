// 条款详情（T5）：一条已发布条款的九字段 + 成熟度判据三档 + 附件引用，只读。
import { createError } from 'h3'
import { withMissingTableReason } from '../../../utils/http-errors'
import { getItemDetail } from '../../../utils/item-library-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '条款不存在' })
  const detail = getItemDetail(id)
  if (!detail) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '条款不存在（可能尚未发布或已随版本变更移除）' })
  return detail
}))
