// PDF（便携文档格式）交叉校验（T4，发布后的漏条款验证）：multipart 上传一或多个 PDF（便携文档格式），
// 抽取全文条款号并集，与库内该版本已发布条款比对出双向差异。版本差异属正常，报告如实呈现
// 按人授权（M1（里程碑 1）工单 03）：它不落库、不落盘，但属导入作业且要向服务器上传文件，与写接口同用 standard.import.write
import { requirePermission } from '../../utils/permission-service'
import { PdfExtractFailed, checkPdfsAgainstLibrary } from '../../utils/pdf-check-service'

export default defineEventHandler(async (event) => {
  requirePermission(event, 'standard.import.write')
  const query = getQuery(event)
  const versionCode = typeof query.version === 'string' && query.version ? query.version : 'Ed18R1'
  const form = await readMultipartFormData(event)
  const files = (form ?? []).filter((f) => f.name === 'files' && f.filename)
  if (!files.length) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: '缺少 PDF（便携文档格式）文件' })
  try {
    return await checkPdfsAgainstLibrary(
      files.map((f) => ({ fileName: f.filename!, data: new Uint8Array(f.data) })),
      versionCode,
    )
  } catch (e) {
    if (e instanceof PdfExtractFailed) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })
    throw e
  }
})
