// 审批自制检查单版本（M1（里程碑 1，检查单）工单 09）：通过（生效，原生效版本转历史）或退回（意见必填）。
// 按人授权（工单 09 做法 1）：审批要求的权限码以版本上的流程快照为准——取快照里第一节点的权限，
// 快照为空退回读当前生效配置；快照里的权限码不在系统权限表里时直接拒绝（不给兜底放行）。
// 未登录 401；无权 403（并记 permission.denied 日志——requirePermission 的既有行为）。
import { createError } from 'h3'
import { useDb } from '../../../../../db'
import { PERMISSIONS, requirePermission, type PermissionCode } from '../../../../../utils/permission-service'
import { approvePermissionOf, ChecklistNotFound, ChecklistRejected, reviewVersion } from '../../../../../utils/custom-checklist-service'
import { badRequest, domainResult } from '../../../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const revision = Number(getRouterParam(event, 'revision'))
  if (!Number.isInteger(revision) || revision <= 0) throw badRequest('修订号必须是正整数')
  // 审批权限码以版本上的流程快照为准（工单 09）；不在权限表里的码一律拒绝
  const permission = approvePermissionOf(useDb(), id, revision)
  if (!(permission in PERMISSIONS)) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Forbidden',
      message: `流程快照里的审批权限码「${permission}」不是系统登记的权限，拒绝审批`,
    })
  }
  const user = requirePermission(event, permission as PermissionCode)
  const body = await readBody<{ decision?: unknown; comment?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => reviewVersion(
    useDb(),
    { id: user.id, account: user.account, displayName: user.displayName },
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
