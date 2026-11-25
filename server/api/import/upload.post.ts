// 受控导入：multipart 上传（T2 第①步）
// 导入人与目标版本属审计留痕字段，不读取客户端表单——姓名与身份列由服务端按当前登录用户写入（M1（里程碑 1）工单 03）
// 拒绝理由放 message（响应体，用户可读）；statusMessage 只用标准 HTTP（超文本传输协议）状态短语
// 按人授权（M1（里程碑 1）工单 03）：需 standard.import.write——未登录 401（登录门先拦），无权 403 并带可读原因
import { ArchiveFailed, ImportRejected, importDocx } from '../../utils/import-service'
import { requirePermission } from '../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const user = requirePermission(event, 'standard.import.write')
  const form = await readMultipartFormData(event)
  const file = form?.find((f) => f.name === 'file')
  if (!file?.filename) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: '缺少文件或文件名' })
  try {
    // 操作人取当前登录用户：姓名进 importer、标识进 importer_user_id（存量行不回填）
    return await importDocx(file.filename, Buffer.from(file.data), { importer: user.displayName, importerUserId: user.id })
  } catch (e) {
    if (e instanceof ImportRejected) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })
    // 原件存档未归位是服务端故障（500）；但原因与下一步要让用户看见——原样抛出会被框架替换成「Server Error」
    if (e instanceof ArchiveFailed) throw createError({ statusCode: 500, statusMessage: 'Internal Server Error', message: e.message })
    throw e
  }
})
