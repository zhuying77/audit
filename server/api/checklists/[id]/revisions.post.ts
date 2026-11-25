// 新建自制检查单修订版本（M1（里程碑 1，检查单）工单 09）：生效中的检查单基于生效版本新建草稿版本
// （修订号加一，检查项与键照搬）。按人授权：需 checklist.custom.write——未登录 401，无权 403。
import { useDb } from '../../../db'
import { requirePermission } from '../../../utils/permission-service'
import { ChecklistNotFound, ChecklistRejected, createRevision } from '../../../utils/custom-checklist-service'
import { badRequest, domainResult } from '../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const user = requirePermission(event, 'checklist.custom.write')
  return domainResult(() => createRevision(
    useDb(),
    { id: user.id, account: user.account, displayName: user.displayName },
    id,
    new Date().toISOString(),
  ), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
