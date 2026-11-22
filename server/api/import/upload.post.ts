// 受控导入：multipart 上传（T2 第①步）
import { ImportRejected, importDocx } from '../../utils/import-service'

export default defineEventHandler(async (event) => {
  const form = await readMultipartFormData(event)
  const file = form?.find((f) => f.name === 'file')
  if (!file) throw createError({ statusCode: 400, statusMessage: '缺少 file 字段' })
  const fileName = file.filename ?? 'unknown.docx'
  const fields: Record<string, string> = {}
  for (const f of form ?? []) if (f.name && f.name !== 'file') fields[f.name] = f.data.toString()
  try {
    return await importDocx(fileName, Buffer.from(file.data), fields.versionCode || 'Ed18R1', fields.importer || '演示账号')
  } catch (e) {
    if (e instanceof ImportRejected) throw createError({ statusCode: 400, statusMessage: e.message })
    throw e
  }
})
