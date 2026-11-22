// 校核台首页：进度统计 + 条款列表（需关注置顶）
import { reviewResult, reviewIds } from '../../../../../utils/review-http'
import { getReviewOverview } from '../../../../../utils/review-service'

export default defineEventHandler((event) =>
  reviewResult(() => getReviewOverview(reviewIds(event).batchId)))
