// 发布执行（T4 第④步）：残余知悉强制勾选（D4）→ 碰撞拦截出差异报告（ITEM-07/08，绝不静默覆盖）→ 事务写入
// 拒绝理由放 message（响应体，用户可读）；与上传接口同一套错误映射原则
import { PublishNotFound, PublishRejected, publishBatch } from '../../../../utils/publish-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ residualAcknowledged?: boolean; overwrite?: boolean }>(event)
    .catch(() => ({}) as { residualAcknowledged?: boolean; overwrite?: boolean })
  try {
    return publishBatch(id, { residualAcknowledged: !!body.residualAcknowledged, overwrite: !!body.overwrite })
  } catch (e) {
    if (e instanceof PublishNotFound) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: e.message })
    if (e instanceof PublishRejected) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })
    throw e
  }
})
