// 发布预览（T4 第④步）：校核进度、残余处置统计、「已知悉」勾选所需的 N、与现行标准的重叠数
import { PublishNotFound, getPublishPreview } from '../../../../utils/publish-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  try {
    const preview = getPublishPreview(id)
    if (!preview) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '批次不存在' })
    return preview
  } catch (e) {
    if (e instanceof PublishNotFound) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: e.message })
    throw e
  }
})
