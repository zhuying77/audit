// 保存自制检查单草稿版本（M1（里程碑 1，检查单）工单 07）：整版替换检查项并可改名称。
// 按人授权：需 checklist.custom.write——未登录 401（登录门先拦），无权 403。
// 标识或修订号不是正整数给 400；检查单或版本不存在给 404；状态或校验不通过给 400（原因放响应体 message）。
import { useDb } from '../../../../db'
import { requireChecklistActor, requireChecklistId, requireChecklistRevision } from '../../../../utils/checklist-http'
import { ChecklistNotFound, ChecklistRejected, saveDraftVersion } from '../../../../utils/custom-checklist-service'
import { domainResult } from '../../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = requireChecklistId(event)
  const revision = requireChecklistRevision(event)
  const actor = requireChecklistActor(event, 'checklist.custom.write')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => saveDraftVersion(
    useDb(),
    actor,
    id,
    revision,
    body,
    new Date().toISOString(),
  ), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: `检查单 ${id} 不存在`,
  })
})
