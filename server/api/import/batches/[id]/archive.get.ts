// 批次原件存档的受控下载（对应标准导入工单 03「指向批次存档」）。
// 受控有两层，都在本接口做到（按人授权由 M1 工单 02 补做——架构决策记录第 2 号修订 3 的延期项就此完成）：
// ①按人授权：只放行持有「下载标准导入批次原件」（standard.archive.download）权限的登录用户
//   （permission-service.ts 的 requirePermission）——未登录 401（登录门先拦），无权限 403 并带可读原因；
//   权限闸在取批次之前，所以批次不存在时无权者也得到 403，而不是用 404 探测批次的存否。
// ②资源层：只接受批次号，不接受任何路径；存档路径由服务端从库里取，
//   并限定在存档根目录之内；文件不在就拒绝。
import { createReadStream, existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { eq } from 'drizzle-orm'
import { useDb } from '../../../../db'
import { importBatch } from '../../../../db/schema'
import { uploadDir } from '../../../../utils/import-service'
import { requirePermission } from '../../../../utils/permission-service'

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export default defineEventHandler((event) => {
  // 按人授权（M1 工单 02）：无权限的访问在取批次之前就被拒绝
  requirePermission(event, 'standard.archive.download')
  const id = Number(getRouterParam(event, 'id'))
  const [batch] = useDb().select().from(importBatch).where(eq(importBatch.id, id)).limit(1).all()
  if (!batch) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '批次不存在' })

  const root = resolve(uploadDir())
  const file = resolve(batch.uploadPath)
  const insideArchiveRoot = file.startsWith(root + sep)
  if (!insideArchiveRoot || !existsSync(file))
    throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '该批次的原件存档缺失' })

  setHeader(event, 'Content-Type', DOCX_MIME)
  // 通用文件名用 ASCII（美国信息交换标准代码），原文件名用编码形式附带，避免中文名在下载时乱码
  setHeader(
    event,
    'Content-Disposition',
    `attachment; filename="batch-${id}-archive.docx"; filename*=UTF-8''${encodeURIComponent(batch.fileName)}`,
  )
  return sendStream(event, createReadStream(file))
})
