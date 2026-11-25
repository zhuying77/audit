// 新建自制检查单修订版本（M1（里程碑 1，检查单）工单 09）：生效中的检查单基于生效版本新建草稿版本
// （修订号加一，检查项与键照搬）。按人授权：需 checklist.custom.write——未登录 401，无权 403。
import { useDb } from '../../../db'
import { requireChecklistActor, requireChecklistId } from '../../../utils/checklist-http'
import { ChecklistNotFound, ChecklistRejected, createRevision } from '../../../utils/custom-checklist-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = requireChecklistId(event)
  const actor = requireChecklistActor(event, 'checklist.custom.write')
  return domainResult(() => createRevision(
    useDb(),
    actor,
    id,
    new Date().toISOString(),
  ), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
