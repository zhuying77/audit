// 批量确认：请求体 { itemIds? }；不传则处理整批。只确认「待校核且可确认」的条款，其余逐条返回原因
import { reviewIds, reviewResult } from '../../../../../utils/review-http'
import { confirmMany } from '../../../../../utils/review-service'

export default defineEventHandler(async (event) => {
  const { batchId } = reviewIds(event)
  const body = await readBody<{ itemIds?: number[] }>(event).catch(() => ({}) as { itemIds?: number[] })
  const itemIds = Array.isArray(body?.itemIds) ? body.itemIds.filter((n) => Number.isInteger(n)) : undefined
  return reviewResult(() => confirmMany(batchId, itemIds))
})
