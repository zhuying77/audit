// 停用 / 启用自制检查单（M1（里程碑 1，检查单）工单 09）：原因必填（D18）；停用要求有生效版本且没有审批中的版本，
// 停用后不可编制、提交、修订，生效版本原样保留。按人授权：需 checklist.custom.disable——未登录 401，无权 403。
import { useDb } from '../../../db'
import { requirePermission } from '../../../utils/permission-service'
import { ChecklistNotFound, ChecklistRejected, setChecklistStatus } from '../../../utils/custom-checklist-service'
import { badRequest, domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  const user = requirePermission(event, 'checklist.custom.disable')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => setChecklistStatus(
    useDb(),
    { id: user.id, account: user.account, displayName: user.displayName },
    id,
    body,
    new Date().toISOString(),
  ), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
