// 校核接口共用的响应映射：批次/条款不存在 → 404；操作被拒绝 → 400（原因放响应体 message）。
// M1（里程碑 1，检查单）工单 07 起改调 http-errors.ts 的共用映射 domainResult（只换写法、行为一步不变，
// 由既有的校核端到端用例守着）；publish.post.ts / publish.get.ts 里同形的两处本工单不动（票面记为遗留）。
import { domainResult } from './http-errors'
import { ReviewNotFound, ReviewRejected } from './review-service'

export function reviewResult<T>(run: () => T): T {
  return domainResult(run, {
    rejected: ReviewRejected,
    missing: ReviewNotFound,
    missingMessage: '批次不存在',
  })
}

const idOf = (event: Parameters<typeof getRouterParam>[0]) => Number(getRouterParam(event, 'id'))
const itemIdOf = (event: Parameters<typeof getRouterParam>[0]) => Number(getRouterParam(event, 'itemId'))
export const reviewIds = (event: Parameters<typeof getRouterParam>[0]) => ({ batchId: idOf(event), itemId: itemIdOf(event) })
