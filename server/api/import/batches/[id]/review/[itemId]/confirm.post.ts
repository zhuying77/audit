// 确认一条（有未处置残余或必填缺失时拒绝）
// 按人授权（M1 工单 03）：需 standard.import.write；校核人取当前登录用户（姓名与身份列一并写入）
import { requirePermission } from '../../../../../../utils/permission-service'
import { reviewIds, reviewResult } from '../../../../../../utils/review-http'
import { confirmItem } from '../../../../../../utils/review-service'

export default defineEventHandler((event) => {
  const user = requirePermission(event, 'standard.import.write')
  const { batchId, itemId } = reviewIds(event)
  return reviewResult(() => confirmItem(batchId, itemId, { name: user.displayName, userId: user.id }))
})
