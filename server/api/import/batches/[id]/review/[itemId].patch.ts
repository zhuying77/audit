// 保存人工修正：请求体 { provision } 为修正后的完整九字段
import { reviewIds, reviewResult } from '../../../../../utils/review-http'
import { saveRevision } from '../../../../../utils/review-service'

export default defineEventHandler(async (event) => {
  const { batchId, itemId } = reviewIds(event)
  const body = await readBody<{ provision?: unknown }>(event)
  return reviewResult(() => saveRevision(batchId, itemId, body?.provision))
})
