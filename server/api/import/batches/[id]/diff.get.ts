// 差异报告（T4，ITEM-07/08）：批次当前值 ↔ 该版本该专业现行条款。重复导入的文件也用它核对差异
import { PublishNotFound, PublishRejected, diffBatchAgainstLibrary } from '../../../../utils/publish-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  try {
    return diffBatchAgainstLibrary(id)
  } catch (e) {
    if (e instanceof PublishNotFound) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: e.message })
    if (e instanceof PublishRejected) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })
    throw e
  }
})
