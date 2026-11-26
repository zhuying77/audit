// 上传评估证据（工单 06）：POST /api/executions/[id]/assessments/[itemKey]/evidence（multipart（多部分表单），
// 字段名 file）。仅该检查项的当前分工人、实例未锁定时可传（校验在服务层）；类型白名单与 20MB（兆字节）上限；
// 上传成功即锁版（D8）。上传不走权限码（走分工校验——工单 06 做法 2）；未登录 401 由登录门拦。
import { readMultipartFormData } from 'h3'
import { useDb } from '../../../../../db'
import { EvidenceDenied, EvidenceNotFound, EvidenceRejected, uploadEvidence } from '../../../../../utils/evidence-service'
import { badRequest, domainResult } from '../../../../../utils/http-errors'
import { requireExecutionActor, requireExecutionId, requireItemKey } from '../../../../../utils/execution-http'

export default defineEventHandler(async (event) => {
  const id = requireExecutionId(event)
  const itemKey = requireItemKey(event)
  const actor = requireExecutionActor(event)
  const form = await readMultipartFormData(event)
  const file = form?.find((f) => f.name === 'file')
  if (!file?.filename) throw badRequest('缺少证据文件（multipart 字段名 file）')
  return domainResult(() => uploadEvidence(useDb(), actor, id, itemKey, {
    originalName: file.filename!,
    mediaType: file.type,
    data: Buffer.from(file.data),
  }, new Date().toISOString()), {
    rejected: EvidenceRejected,
    missing: EvidenceNotFound,
    missingMessage: '执行实例或检查项不存在',
    forbidden: EvidenceDenied,
  })
})
