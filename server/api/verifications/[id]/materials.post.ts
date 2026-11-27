// 上传验证材料（M3（里程碑 3，整改闭环）工单 06，义务⑦⑩——另附材料随验证单）：
// POST /api/verifications/[id]/materials（multipart（多部分表单），字段名 file）。验证单已存在且问题未
// 关闭可传（通过关闭后只读）；文件入存档「对象＋日期」子目录（verifications/<验证单标识>/<年-月-日>/）、
// 元数据入 stored_file、关联入 file_link（对象类型 problem_verification、用途 evidence（证据））；
// 类型白名单与 20MB（兆字节）上限沿评估证据的同一份。需 rectify.execute（无权 403、未登录 401——权限闸
// 在取表单之前；服务层按同一权限码兜底再判一道）；状态不符 400、验证单不存在 404。
// 上传记 material_uploaded 业务事件（对象类型 problem_verification）。
import { readMultipartFormData } from 'h3'
import { useDb } from '../../../db'
import { VerificationDenied, VerificationNotFound, VerificationRejected, uploadMaterial } from '../../../utils/verification-service'
import { badRequest, domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取表单之前；服务层兜底校验的拒绝同样映射 403（纯兜底路径）
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const form = await readMultipartFormData(event)
  const file = form?.find((f) => f.name === 'file')
  if (!file?.filename) throw badRequest('缺少材料文件（multipart 字段名 file）')
  return domainResult(() => uploadMaterial(useDb(), actor, id, {
    originalName: file.filename!,
    mediaType: file.type,
    data: Buffer.from(file.data),
  }, new Date().toISOString()), {
    rejected: VerificationRejected,
    missing: VerificationNotFound,
    forbidden: VerificationDenied,
    missingMessage: `验证单 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
