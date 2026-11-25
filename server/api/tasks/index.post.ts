// 对条目首次排期时幂等创建任务（工单 04，D3）：重复操作返回同一任务；编号 AP（审计项目）-<年>-<三位序号>。
// 排期类写接口需 plan.write（规格「权限与菜单」）；条目须为生效状态（年度随批次发布、专项已批准）。
import { useDb } from '../../db'
import { ensureTask, TaskNotFound, TaskRejected } from '../../utils/task-dispatch-service'
import { domainResult } from '../../utils/http-errors'
import { requirePlanActor } from '../../utils/plan-http'
import { badRequest } from '../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<{ planEntryId?: unknown }>(event).catch(() => null) ?? {}
  if (!Number.isInteger(body.planEntryId) || (body.planEntryId as number) <= 0)
    throw badRequest('条目标识（planEntryId）必须是正整数')
  return domainResult(() => ensureTask(useDb(), actor, body.planEntryId as number, new Date().toISOString()), {
    rejected: TaskRejected,
    missing: TaskNotFound,
    missingMessage: `计划条目 ${String(body.planEntryId)} 不存在`,
  })
})
