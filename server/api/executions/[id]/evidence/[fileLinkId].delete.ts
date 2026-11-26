// 移除证据关联（工单 06）：DELETE /api/executions/[id]/evidence/[fileLinkId]。
// 仅删 file_link 行（文件本体与元数据保留，不物理删）；仅该检查项的当前分工人、实例未锁定时可移除。
// 上传与移除不走权限码（走分工校验）；未登录 401 由登录门拦。
import { getRouterParam } from 'h3'
import { useDb } from '../../../../db'
import { EvidenceDenied, EvidenceNotFound, EvidenceRejected, removeEvidence } from '../../../../utils/evidence-service'
import { badRequest, domainResult } from '../../../../utils/http-errors'
import { requireExecutionActor, requireExecutionId } from '../../../../utils/execution-http'

export default defineEventHandler((event) => {
  const id = requireExecutionId(event)
  const actor = requireExecutionActor(event)
  const linkId = Number(getRouterParam(event, 'fileLinkId'))
  if (!Number.isInteger(linkId) || linkId <= 0) throw badRequest('证据关联标识必须是正整数')
  return domainResult(() => removeEvidence(useDb(), actor, linkId, new Date().toISOString()), {
    rejected: EvidenceRejected,
    missing: EvidenceNotFound,
    missingMessage: `证据关联 ${linkId} 不存在`,
    forbidden: EvidenceDenied,
  })
})
