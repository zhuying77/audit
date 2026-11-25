// 处置一行残余：请求体 { index, action: 'absorbed' | 'ignored', target?, note? }
// 补录（absorbed）须带 target（补到哪个字段）；忽略（ignored）须带 note（原因）
// 按人授权（M1 工单 03）：需 standard.import.write；校核人与处置记录的「经手人」取当前登录用户
import { requirePermission } from '../../../../../../utils/permission-service'
import { reviewIds, reviewResult } from '../../../../../../utils/review-http'
import { disposeResidual } from '../../../../../../utils/review-service'

export default defineEventHandler(async (event) => {
  const user = requirePermission(event, 'standard.import.write')
  const { batchId, itemId } = reviewIds(event)
  const body = await readBody(event)
  return reviewResult(() => disposeResidual(batchId, itemId, body, { name: user.displayName, userId: user.id }))
})
