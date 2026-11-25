// 批次原件存档的受控下载（对应标准导入工单 03「指向批次存档」）。
// 受控有三层，都在本接口做到（按人授权由 M1（里程碑 1）工单 02 补做——架构决策记录第 2 号修订 3 的延期项就此完成）：
// ①按人授权：只放行持有「下载标准导入批次原件」（standard.archive.download）权限的登录用户
//   （permission-service.ts 的 requirePermission）——未登录 401（登录门先拦），无权限 403 并带可读原因；
//   权限闸在取批次之前，所以批次不存在时无权者也得到 403，而不是用 404 探测批次的存否。
// ②资源层：只接受批次号，不接受任何路径；存档路径由服务端从库里取，
//   并限定在存档根目录之内；文件不在就拒绝。
// ③登录与敏感操作日志（M1（里程碑 1，检查单）工单 05）：把批次（对象类型与标识）传给权限判定——
//   被拒时 requirePermission 先记一行 permission.denied（详情带被拒的权限码，对象记进日志的对象列）再抛 403；
//   下载成功在发送文件之前记一行 archive.download（对象为批次）。
import { createReadStream, existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { eq } from 'drizzle-orm'
import { useDb } from '../../../../db'
import { importBatch } from '../../../../db/schema'
import { uploadDir } from '../../../../utils/import-service'
import { recordOperation } from '../../../../utils/operation-log-service'
import { requirePermission } from '../../../../utils/permission-service'

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export default defineEventHandler((event) => {
  // 按人授权（M1（里程碑 1）工单 02）：无权限的访问在取批次之前就被拒绝。对象信息（M1（里程碑 1）工单 05）：
  // 路径参数是整数时把批次号传给权限判定，拒绝日志据此记「对哪个批次的下载被拒」；不是整数（如 abc）时不带对象，
  // 无权者照样 403（闸在取批次之前），有权者随后按「批次不存在」404
  const rawId = Number(getRouterParam(event, 'id'))
  const target = Number.isInteger(rawId) ? { objectType: 'import_batch' as const, objectId: rawId } : undefined
  const user = requirePermission(event, 'standard.archive.download', target)
  const id = rawId
  const [batch] = useDb().select().from(importBatch).where(eq(importBatch.id, id)).limit(1).all()
  if (!batch) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '批次不存在' })

  const root = resolve(uploadDir())
  const file = resolve(batch.uploadPath)
  const insideArchiveRoot = file.startsWith(root + sep)
  if (!insideArchiveRoot || !existsSync(file))
    throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '该批次的原件存档缺失' })

  // 发送文件之前记下载日志（工单 05）：能走到这里说明权限与存档都过了
  recordOperation(useDb(), {
    actorId: user.id,
    actor: { account: user.account, displayName: user.displayName },
    action: 'archive.download',
    objectType: 'import_batch',
    objectId: id,
    result: 'success',
    details: { fileName: batch.fileName },
  })
  setHeader(event, 'Content-Type', DOCX_MIME)
  // 通用文件名用 ASCII（美国信息交换标准代码），原文件名用编码形式附带，避免中文名在下载时乱码
  setHeader(
    event,
    'Content-Disposition',
    `attachment; filename="batch-${id}-archive.docx"; filename*=UTF-8''${encodeURIComponent(batch.fileName)}`,
  )
  return sendStream(event, createReadStream(file))
})
