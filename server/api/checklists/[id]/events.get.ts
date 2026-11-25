// 自制检查单的业务事件清单（M1（里程碑 1，检查单）工单 09）：动作、操作人、时间、意见、修订号。
// 登录即可（读接口）；详情页「审批记录」「变更记录」两个页签共用（页签名不叫「操作日志」：
// 它展示的是业务事件，与工单 05 按需求 SYS-08 记录的系统操作日志是两回事）。
import { useDb } from '../../../db'
import { listChecklistEvents, ChecklistNotFound } from '../../../utils/custom-checklist-service'
import { badRequest, domainResult } from '../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  return domainResult(() => listChecklistEvents(useDb(), id), {
    // 纯读接口没有「被拒绝」的领域异常，省略 rejected（共用映射的可选参数）
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
