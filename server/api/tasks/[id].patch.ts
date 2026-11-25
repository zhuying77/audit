// 任务维护（工单 04）：分段请求体——schedule（任务起止日期、各计划行计划执行日、组长）、members（成员整组
// 替换）、owner（分配检查单负责人，带授权校验）、preparation（审前准备条目化记录）。至少一段，否则 400；
// 各段依次执行（前段成功后段被拒时前段已生效——页面按单段提交）。需 plan.write。
import { useDb } from '../../db'
import {
  assignOwner, getTaskDetail, savePreparation, setMembers, TaskNotFound, TaskRejected, updateSchedule,
} from '../../utils/task-dispatch-service'
import { badRequest, domainResult } from '../../utils/http-errors'
import { requirePlanActor, requirePlanId } from '../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '任务')
  const actor = requirePlanActor(event, 'plan.write')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  const now = new Date().toISOString()
  const db = useDb()
  let touched = false
  if (body.schedule !== undefined) {
    domainResult(() => updateSchedule(db, actor, id, body.schedule as Record<string, unknown>, now), {
      rejected: TaskRejected, missing: TaskNotFound, missingMessage: `审计任务 ${id} 不存在`,
    })
    touched = true
  }
  if (body.members !== undefined) {
    domainResult(() => setMembers(db, actor, id, body.members, now), {
      rejected: TaskRejected, missing: TaskNotFound, missingMessage: `审计任务 ${id} 不存在`,
    })
    touched = true
  }
  if (body.owner !== undefined) {
    const owner = (body.owner && typeof body.owner === 'object' && !Array.isArray(body.owner)
      ? body.owner
      : {}) as { planChecklistId?: unknown; userId?: unknown }
    domainResult(() => assignOwner(db, actor, id, owner.planChecklistId, owner.userId, now), {
      rejected: TaskRejected, missing: TaskNotFound, missingMessage: `审计任务 ${id} 不存在`,
    })
    touched = true
  }
  if (body.preparation !== undefined) {
    domainResult(() => savePreparation(db, actor, id, body.preparation, now), {
      rejected: TaskRejected, missing: TaskNotFound, missingMessage: `审计任务 ${id} 不存在`,
    })
    touched = true
  }
  if (!touched) throw badRequest('请求体不含任何可更新段：schedule（排期与组长）/ members（成员）/ owner（负责人）/ preparation（审前准备）至少一段')
  return domainResult(() => getTaskDetail(db, id, now), {
    missing: TaskNotFound,
    missingMessage: `审计任务 ${id} 不存在`,
  })
})
