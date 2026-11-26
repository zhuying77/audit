// 上传确认单依据附件（M3（里程碑 3，整改闭环）工单 02，义务⑦⑩）：POST /api/issues/[id]/confirmation/attachment
//（multipart（多部分表单），字段名 file）。编制与重提（draft/returned）时可上传；文件入存档「对象＋日期」子目录、
// 元数据入 stored_file、关联入 file_link（对象类型 problem_confirmation、用途 attachment（附件）、
// content_revision 绑确认单内容版本）；类型白名单与 20MB（兆字节）上限沿评估证据的同一份。
// 需 confirmation.write（无权 403、未登录 401——权限闸在取表单之前）；状态不符 400、不存在 404。
import { readMultipartFormData } from 'h3'
import { useDb } from '../../../../db'
import {
  ConfirmationNotFound, ConfirmationRejected, uploadConfirmationAttachment,
} from '../../../../utils/confirmation-service'
import { badRequest, domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取表单之前
  const user = requirePermission(event, 'confirmation.write')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const form = await readMultipartFormData(event)
  const file = form?.find((f) => f.name === 'file')
  if (!file?.filename) throw badRequest('缺少附件文件（multipart 字段名 file）')
  return domainResult(() => uploadConfirmationAttachment(useDb(), actor, id, {
    originalName: file.filename!,
    mediaType: file.type,
    data: Buffer.from(file.data),
  }, new Date().toISOString()), {
    rejected: ConfirmationRejected,
    missing: ConfirmationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 或其确认单不存在`,
  })
})
