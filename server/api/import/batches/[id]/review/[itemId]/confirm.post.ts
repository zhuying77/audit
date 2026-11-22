// 确认一条（有未处置残余或必填缺失时拒绝）
import { reviewIds, reviewResult } from '../../../../../../utils/review-http'
import { confirmItem } from '../../../../../../utils/review-service'

export default defineEventHandler((event) => {
  const { batchId, itemId } = reviewIds(event)
  return reviewResult(() => confirmItem(batchId, itemId))
})
