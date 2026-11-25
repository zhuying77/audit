// 保存人工修正：请求体 { provision } 为修正后的完整九字段
// 按人授权（M1 工单 03）：需 standard.import.write；校核人取当前登录用户（姓名与身份列一并写入）
import { requirePermission } from '../../../../../utils/permission-service'
import { reviewIds, reviewResult } from '../../../../../utils/review-http'
import { saveRevision } from '../../../../../utils/review-service'

export default defineEventHandler(async (event) => {
  const user = requirePermission(event, 'standard.import.write')
  const { batchId, itemId } = reviewIds(event)
  const body = await readBody<{ provision?: unknown }>(event)
  return reviewResult(() => saveRevision(batchId, itemId, body?.provision, { name: user.displayName, userId: user.id }))
})
