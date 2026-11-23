// 批次原件存档的受控下载（对应工单 03「指向批次存档」）。
// 受控在这里能做到的部分：只接受批次号，不接受任何路径；存档路径由服务端从库里取，
// 并限定在存档根目录之内；文件不在就拒绝。
// 需求 SYS-04 还要求「授权校验」（按人授权）。演示版目前没有登录身份，服务端拿不到「谁在请求」，
// 这一层要等身份体系实施后补上，已如实记在工单 03 里，不在此冒充已满足。
import { createReadStream, existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { eq } from 'drizzle-orm'
import { useDb } from '../../../../db'
import { importBatch } from '../../../../db/schema'
import { uploadDir } from '../../../../utils/import-service'

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export default defineEventHandler((event) => {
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
