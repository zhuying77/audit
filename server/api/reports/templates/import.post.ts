// 报告模板导入（EXPORT-06、REPORT-01）：请求体就是导出文件的 JSON（JavaScript 对象表示法）。
// 校验放进模板服务的一个函数（importReportTemplate）：格式标记、结构版本号、未知字段（逐层拒绝）、
// 名称、种类（只认 conformance/task）、章节八项、适用版本能否在本库解析、校核说明长度——任何一项不符
// 整体拒绝（400），原因逐条列出（message 用「；」连接，清单放响应体 data.errors）。成功生成新编码草稿修订
//（修订号 1）并记业务事件。文件不入存档（照检查单模板 D20 先例：页面读取文件后提交）。
// 按人授权：需 report.template.manage——权限闸在取 body 之前。路由先后：import 是静态段，与参数段 [id] 并存。
import { createError } from 'h3'
import { useDb } from '../../../db'
import { requireReportActor } from '../../../utils/report-http'
import { importReportTemplate, ReportTemplateNotFound, ReportTemplateRejected } from '../../../utils/report-template-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.template.manage')
  const body = await readBody<unknown>(event).catch(() => null)
  return domainResult(() => {
    try {
      return importReportTemplate(useDb(), actor, body, new Date().toISOString())
    } catch (error) {
      // 被拒带逐条原因清单：message 汇总（服务层已用「；」连接），清单放响应体 data.errors
      if (error instanceof ReportTemplateRejected && error.errors?.length) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Bad Request',
          message: error.message,
          data: { errors: error.errors },
        })
      }
      throw error
    }
  }, {
    rejected: ReportTemplateRejected,
    missing: ReportTemplateNotFound,
    missingMessage: '导入的模板文件引用了不存在的对象',
  })
})
