// 删除自制检查单（M1（里程碑 1，检查单）工单 07）：只有「仅一个草稿版本且从未提交过」的检查单可删，
// 连同检查项、版本、业务事件一起删。按人授权：需 checklist.custom.write——未登录 401，无权 403。
// 标识不是正整数给 400；不存在给 404；不可删给 400（原因放响应体 message）。
import { useDb } from '../../db'
import { requirePermission } from '../../utils/permission-service'
import { ChecklistNotFound, ChecklistRejected, deleteChecklist } from '../../utils/custom-checklist-service'
import { badRequest, domainResult } from '../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const user = requirePermission(event, 'checklist.custom.write')
  return domainResult(() => deleteChecklist(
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
