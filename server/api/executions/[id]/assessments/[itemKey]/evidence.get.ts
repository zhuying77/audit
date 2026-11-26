// 检查项的证据清单（工单 06）：GET /api/executions/[id]/assessments/[itemKey]/evidence。
// 文件名、类型（含中文名）、大小、上传人、上传时间。读接口只要登录（文件本体的预览与下载走
// /api/evidence/[fileId] 的受控路径）。
import { useDb } from '../../../../../db'
import { EvidenceNotFound, listEvidence } from '../../../../../utils/evidence-service'
import { domainResult } from '../../../../../utils/http-errors'
import { requireLogin } from '../../../../../utils/permission-service'
import { requireExecutionId, requireItemKey } from '../../../../../utils/execution-http'

export default defineEventHandler((event) => {
  const id = requireExecutionId(event)
  const itemKey = requireItemKey(event)
  requireLogin(event)
  return domainResult(() => listEvidence(useDb(), id, itemKey), {
    missing: EvidenceNotFound,
    missingMessage: '执行实例或检查项不存在',
  })
})
