// 模板导入（工单 11，需求 ITEM-17、EXPORT-06）：请求体就是导出文件的 JSON（JavaScript 对象表示法）。
// 校验放进模板服务的一个函数（importTemplate）：格式标记、结构版本号、名称、种类（只认 custom_standard）、
// 条款能否在本库解析、是否同一标准版本、自定义项正文——任何一项不符整体拒绝（400），原因逐条列出
//（message 用「；」连接，清单放响应体 data.errors）。成功生成新草稿模板（新编号、修订号 1）并记业务事件。
// 文件不入存档（D20：页面读取文件后提交，服务端不存源文件）。按人授权：需 checklist.template.manage。
// 路由先后：/api/checklist-templates/import 是静态段，与参数段 /api/checklist-templates/[id] 并存
//（先例：/api/checklists/standard 与 /api/checklists/[id]）。
import { createError } from 'h3'
import { useDb } from '../../db'
import { requireTemplateActor } from '../../utils/template-http'
import { importTemplate, TemplateNotFound, TemplateRejected } from '../../utils/checklist-template-service'
import { domainResult } from '../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const actor = requireTemplateActor(event, 'checklist.template.manage')
  const body = await readBody<unknown>(event).catch(() => null)
  return domainResult(() => {
    try {
      return importTemplate(useDb(), actor, body, new Date().toISOString())
    } catch (error) {
      // 被拒带逐条原因清单：message 汇总（服务层已用「；」连接），清单放响应体 data.errors（工单 11 做法 3）
      if (error instanceof TemplateRejected && error.errors?.length) {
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
    rejected: TemplateRejected,
    missing: TemplateNotFound,
    missingMessage: '导入的模板文件引用了不存在的对象',
  })
})
