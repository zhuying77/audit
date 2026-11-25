// 新建模板（工单 10）：四种来源——空白 / 从自制检查单另存 / 复制另一张模板 / 基于来源模板新建下一修订
// （asNewRevision，即「编辑已发布模板」＝新建草稿修订）。服务端生成编号 TP（模板）-三位序号与修订号。
// 按人授权：需 checklist.template.manage——未登录 401（登录门先拦），无权 403；
// 操作人与发生时间由服务端取当前用户与当前时刻。报错映射走共用函数 domainResult。
import { useDb } from '../../db'
import { requireTemplateActor } from '../../utils/template-http'
import { createTemplate, TemplateNotFound, TemplateRejected } from '../../utils/checklist-template-service'
import { domainResult } from '../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const actor = requireTemplateActor(event, 'checklist.template.manage')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => createTemplate(
    useDb(),
    actor,
    body,
    new Date().toISOString(),
  ), {
    rejected: TemplateRejected,
    missing: TemplateNotFound,
    missingMessage: '来源对象不存在',
  })
})
