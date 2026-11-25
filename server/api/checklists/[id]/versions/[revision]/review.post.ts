// 审批自制检查单版本（M1（里程碑 1）工单 09）：通过（生效，原生效版本转历史）或退回（意见必填）。
// 按人授权（工单 09 做法 1）：审批要求的权限码以版本上的流程快照为准——取快照里第一节点的权限，
// 快照为空退回读当前生效配置；快照里的权限码不在系统权限表里时直接拒绝（不给兜底放行）。
// 未登录 401；无权 403（并记 permission.denied 日志——requirePermission 的既有行为）。
// 登录判定先于快照权限码校验（R18 规格轴存疑 1，里程碑末专项清理修正）：先 requireLogin（401）再看快照码（403）——
// 未登录者不因坏快照码得到 403 而非 401；登录门中间件虽在前面拦一层，处理器自身也保持这个次序，不依赖外层。
import { createError } from 'h3'
import { useDb } from '../../../../../db'
import { PERMISSIONS, requireLogin, type PermissionCode } from '../../../../../utils/permission-service'
import { recordOperation } from '../../../../../utils/operation-log-service'
import { approvePermissionOf, ChecklistNotFound, ChecklistRejected, reviewVersion } from '../../../../../utils/custom-checklist-service'
import { requireChecklistActor, requireChecklistId, requireChecklistRevision } from '../../../../../utils/checklist-http'
import { domainResult } from '../../../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = requireChecklistId(event)
  const revision = requireChecklistRevision(event)
  // 先确认登录（401），再看快照权限码（403）——次序见文件头注释
  requireLogin(event)
  // 审批权限码以版本上的流程快照为准（工单 09）；不在权限表里的码一律拒绝
  // （R19 兜底评审规格轴存疑 2：这里的 403 也是权限拒绝，补记 permission.denied 日志后再抛——与 requirePermission 的拒绝行为一致）
  const permission = approvePermissionOf(useDb(), id, revision)
  if (!(permission in PERMISSIONS)) {
    const user = requireLogin(event)
    recordOperation(useDb(), {
      actorId: user.id,
      actor: { account: user.account, displayName: user.displayName },
      action: 'permission.denied',
      result: 'failure',
      // 操作日志的对象类型按规格只有批次与模板两种（业务事件才有检查单），对象信息放详情里
      details: { permission, checklistId: id, revision },
    })
    throw createError({
      statusCode: 403,
      statusMessage: 'Forbidden',
      message: `流程快照里的审批权限码「${permission}」不是系统登记的权限，拒绝审批`,
    })
  }
  const actor = requireChecklistActor(event, permission as PermissionCode)
  const body = await readBody<{ decision?: unknown; comment?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => reviewVersion(
    useDb(),
    actor,
    id,
    revision,
    { decision: body.decision as 'approve' | 'return', comment: typeof body.comment === 'string' ? body.comment : null },
    new Date().toISOString(),
  ), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
