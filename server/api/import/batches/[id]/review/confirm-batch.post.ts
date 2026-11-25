// 批量确认整批：只确认「待校核且可确认」的条款，其余逐条返回原因。
// 不接受指定条款：显式传空列表或请求体读不出来时若按整批处理，等于在出错时放开了影响最大的操作。
// 按人授权（M1 工单 03）：需 standard.import.write；校核人取当前登录用户，只写进被确认的那些行
import { requirePermission } from '../../../../../utils/permission-service'
import { reviewIds, reviewResult } from '../../../../../utils/review-http'
import { confirmMany } from '../../../../../utils/review-service'

export default defineEventHandler((event) => {
  const user = requirePermission(event, 'standard.import.write')
  const { batchId } = reviewIds(event)
  return reviewResult(() => confirmMany(batchId, { name: user.displayName, userId: user.id }))
})
