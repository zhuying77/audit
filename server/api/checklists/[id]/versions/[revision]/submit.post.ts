// 提交自制检查单版本审批（M1（里程碑 1，检查单）工单 09）：只有最新修订号、草稿或退回状态的版本可提交，
// 提交时写流程快照、提交事件记为待办。按人授权：需 checklist.custom.write——未登录 401，无权 403。
import { useDb } from '../../../../../db'
import { requirePermission } from '../../../../../utils/permission-service'
import { ChecklistNotFound, ChecklistRejected, submitVersion } from '../../../../../utils/custom-checklist-service'
import { badRequest, domainResult } from '../../../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const revision = Number(getRouterParam(event, 'revision'))
  if (!Number.isInteger(revision) || revision <= 0) throw badRequest('修订号必须是正整数')
  const user = requirePermission(event, 'checklist.custom.write')
  return domainResult(() => submitVersion(
    useDb(),
    { id: user.id, account: user.account, displayName: user.displayName },
    id,
    revision,
    new Date().toISOString(),
  ), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
