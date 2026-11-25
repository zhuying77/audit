// 提交自制检查单版本审批（M1（里程碑 1，检查单）工单 09）：只有最新修订号、草稿或退回状态的版本可提交，
// 提交时写流程快照、提交事件记为待办。按人授权：需 checklist.custom.write——未登录 401，无权 403。
import { useDb } from '../../../../../db'
import { requireChecklistActor, requireChecklistId, requireChecklistRevision } from '../../../../../utils/checklist-http'
import { ChecklistNotFound, ChecklistRejected, submitVersion } from '../../../../../utils/custom-checklist-service'
import { domainResult } from '../../../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = requireChecklistId(event)
  const revision = requireChecklistRevision(event)
  const actor = requireChecklistActor(event, 'checklist.custom.write')
  return domainResult(() => submitVersion(
    useDb(),
    actor,
    id,
    revision,
    new Date().toISOString(),
  ), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
