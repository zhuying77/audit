// 检查单版本清单（M1（里程碑 1）工单 06）：M2（里程碑 2，计划与执行）取版本、判断有无新版本也走这里；登录即可。
// 标识不是正整数给 400；检查单不存在给 404。
import { badRequest, notFound, withMissingTableReason } from '../../../../utils/http-errors'
import { listChecklistVersions } from '../../../../utils/checklist-query-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const versions = listChecklistVersions(id)
  if (!versions) throw notFound(`检查单 ${id} 不存在`)
  return { total: versions.length, items: versions }
}))
