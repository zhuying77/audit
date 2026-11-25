// 两个版本的检查项差异（M1（里程碑 1，检查单）工单 09）：按键匹配，分新增、移除、内容或检查说明变化、
// 顺序变化、未变五类，读取时现算。查询参数 against=<修订号> 指定对比的 B 版（本版本为 A 版）。
// 登录即可（读接口）。
import { useDb } from '../../../../../db'
import { diffVersions, ChecklistNotFound, ChecklistRejected } from '../../../../../utils/custom-checklist-service'
import { badRequest, domainResult } from '../../../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const revision = Number(getRouterParam(event, 'revision'))
  if (!Number.isInteger(revision) || revision <= 0) throw badRequest('修订号必须是正整数')
  const against = Number(getQuery(event).against)
  if (!Number.isInteger(against) || against <= 0) throw badRequest('对比修订号 against 必须是正整数')
  return domainResult(() => diffVersions(useDb(), id, revision, against), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
