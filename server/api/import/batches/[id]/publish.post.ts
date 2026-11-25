// 发布执行（T4 第④步）：残余知悉强制勾选（D4）→ 碰撞拦截出差异报告（ITEM-07/08，绝不静默覆盖）→ 事务写入
// 拒绝理由放 message（响应体，用户可读）；与上传接口同一套错误映射原则
// 按人授权（M1 工单 03）：需 standard.import.write。发布人在批次表里没有身份列可记，记入操作日志是工单 05 的事
import { requirePermission } from '../../../../utils/permission-service'
import { PublishNotFound, PublishRejected, publishBatch } from '../../../../utils/publish-service'

export default defineEventHandler(async (event) => {
  requirePermission(event, 'standard.import.write')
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
