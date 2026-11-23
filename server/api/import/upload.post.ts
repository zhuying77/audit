// 受控导入：multipart 上传（T2 第①步）
// 导入人与目标版本属审计留痕字段，不读取客户端表单——由服务层给定默认值
// 拒绝理由放 message（响应体，用户可读）；statusMessage 只用标准 HTTP（超文本传输协议）状态短语
import { ArchiveFailed, ImportRejected, importDocx } from '../../utils/import-service'

export default defineEventHandler(async (event) => {
  const form = await readMultipartFormData(event)
  const file = form?.find((f) => f.name === 'file')
  if (!file?.filename) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: '缺少文件或文件名' })
  try {
    return await importDocx(file.filename, Buffer.from(file.data))
  } catch (e) {
    if (e instanceof ImportRejected) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })
    // 原件存档未归位是服务端故障（500）；但原因与下一步要让用户看见——原样抛出会被框架替换成「Server Error」
    if (e instanceof ArchiveFailed) throw createError({ statusCode: 500, statusMessage: 'Internal Server Error', message: e.message })
    throw e
  }
})
