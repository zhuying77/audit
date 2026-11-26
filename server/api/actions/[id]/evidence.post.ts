// 上传措施执行证据（M3（里程碑 3，整改闭环）工单 05，义务⑦⑩——ACTION-03 证据随执行维护）：
// POST /api/actions/[id]/evidence（multipart（多部分表单），字段名 file）。问题关闭前可传（关闭后只读）；
// 文件入存档「对象＋日期」子目录（actions/<措施标识>/<年-月-日>/）、元数据入 stored_file、关联入
// file_link（对象类型 corrective_action、用途 evidence（证据））；类型白名单与 20MB（兆字节）上限沿
// 评估证据的同一份。需 rectify.execute（无权 403、未登录 401——权限闸在取表单之前）；状态不符 400、
// 措施不存在 404。上传记 evidence_uploaded 业务事件（对象类型 corrective_action）。
import { readMultipartFormData } from 'h3'
import { useDb } from '../../../db'
import { ActionNotFound, ActionRejected, uploadActionEvidence } from '../../../utils/action-service'
import { badRequest, domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取表单之前
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const form = await readMultipartFormData(event)
  const file = form?.find((f) => f.name === 'file')
  if (!file?.filename) throw badRequest('缺少证据文件（multipart 字段名 file）')
  return domainResult(() => uploadActionEvidence(useDb(), actor, id, {
    originalName: file.filename!,
    mediaType: file.type,
    data: Buffer.from(file.data),
  }, new Date().toISOString()), {
    rejected: ActionRejected,
    missing: ActionNotFound,
    missingMessage: `措施 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
