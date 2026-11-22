// 单条详情：当前值、解析原值、原文段落行、残余及处置、校核状态
import { reviewIds, reviewResult } from '../../../../../utils/review-http'
import { getReviewItem } from '../../../../../utils/review-service'

export default defineEventHandler((event) => {
  const { batchId, itemId } = reviewIds(event)
  return reviewResult(() => getReviewItem(batchId, itemId))
})
