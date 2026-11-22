// 校核接口共用的响应映射：批次/条款不存在 → 404；操作被拒绝 → 400（原因放响应体 message）
import { ReviewNotFound, ReviewRejected } from './review-service'

export function reviewResult<T>(run: () => T): T {
  try {
    const result = run()
    if (result === null)
      throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '批次不存在' })
    return result
  } catch (e) {
    if (e instanceof ReviewRejected)
      throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })
    if (e instanceof ReviewNotFound)
      throw createError({ statusCode: 404, statusMessage: 'Not Found', message: e.message })
    throw e
  }
}

const idOf = (event: Parameters<typeof getRouterParam>[0]) => Number(getRouterParam(event, 'id'))
const itemIdOf = (event: Parameters<typeof getRouterParam>[0]) => Number(getRouterParam(event, 'itemId'))
export const reviewIds = (event: Parameters<typeof getRouterParam>[0]) => ({ batchId: idOf(event), itemId: itemIdOf(event) })
