// 处置一行残余：请求体 { index, action: 'absorbed' | 'ignored', target?, note? }
// 补录（absorbed）须带 target（补到哪个字段）；忽略（ignored）须带 note（原因）
import { reviewIds, reviewResult } from '../../../../../../utils/review-http'
import { disposeResidual } from '../../../../../../utils/review-service'

export default defineEventHandler(async (event) => {
  const { batchId, itemId } = reviewIds(event)
  const body = await readBody(event)
  return reviewResult(() => disposeResidual(batchId, itemId, body))
})
