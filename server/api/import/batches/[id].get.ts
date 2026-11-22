// 批次详情：留痕 + 四数字 + 子部分分组（T2 第②步摘要/预览）
import { getBatch } from '../../../utils/import-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  const detail = getBatch(id)
  if (!detail) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '批次不存在' })
  return detail
})
