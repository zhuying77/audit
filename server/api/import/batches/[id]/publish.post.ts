// 发布执行（T4 第④步）：残余知悉强制勾选（D4）→ 碰撞拦截出差异报告（ITEM-07/08，绝不静默覆盖）→ 事务写入
// 拒绝理由放 message（响应体，用户可读）；与上传接口同一套错误映射原则
// 按人授权（M1（里程碑 1）工单 03）：需 standard.import.write。
// 登录与敏感操作日志（M1（里程碑 1，检查单）工单 05，规格待用户裁定 D21）：发布成功（返回状态是已发布）后记
// standard.publish 一行，对象是批次，详情写入库条数与覆盖条数——批次表里没有发布人身份列，这一行日志就是发布人的留痕；
// 碰撞被拦下、什么都没写时不记
import { useDb } from '../../../../db'
import { recordOperation } from '../../../../utils/operation-log-service'
import { requirePermission } from '../../../../utils/permission-service'
import { PublishNotFound, PublishRejected, publishBatch } from '../../../../utils/publish-service'

export default defineEventHandler(async (event) => {
  const user = requirePermission(event, 'standard.import.write')
  const id = Number(getRouterParam(event, 'id'))
  const body = await readBody<{ residualAcknowledged?: boolean; overwrite?: boolean }>(event)
    .catch(() => ({}) as { residualAcknowledged?: boolean; overwrite?: boolean })
  try {
    const outcome = publishBatch(id, { residualAcknowledged: !!body.residualAcknowledged, overwrite: !!body.overwrite })
    if (outcome.status === 'published' && outcome.summary) {
      recordOperation(useDb(), {
        actorId: user.id,
        actor: { account: user.account, displayName: user.displayName },
        action: 'standard.publish',
        objectType: 'import_batch',
        objectId: id,
        result: 'success',
        details: { itemsPublished: outcome.summary.itemsPublished, overwritten: outcome.summary.overwritten },
      })
    }
    return outcome
  } catch (e) {
    if (e instanceof PublishNotFound) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: e.message })
    if (e instanceof PublishRejected) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })
    throw e
  }
})
