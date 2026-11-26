// 模板导出（工单 11，需求 ITEM-17、EXPORT-04）：返回 JSON（JavaScript 对象表示法）附件，带格式标记
// audit-checklist-template、结构版本号 1 与模板种类；标准项按「条款编号＋标准版本」写，不带库内标识（EXPORT-06）。
// 按人授权：需 checklist.template.manage——未登录 401（登录门先拦），无权 403（权限闸在取模板之前，
// 模板不存在时无权者也得到 403）；成功在发送之前记操作日志 template.export（对象为模板修订，SYS-04/EXPORT-04）。
// 文件名 <编码>-template.json（编码 TP（模板）-数字 本就是 ASCII（美国信息交换标准代码），编码形式照批次原件下载接口的写法）。
import { eq } from 'drizzle-orm'
import { useDb } from '../../../db'
import { checklistTemplate } from '../../../db/schema'
import { recordOperation } from '../../../utils/operation-log-service'
import { requireTemplateActor, requireTemplateId } from '../../../utils/template-http'
import { buildTemplateExport, TemplateNotFound, TemplateRejected } from '../../../utils/checklist-template-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = requireTemplateId(event)
  const actor = requireTemplateActor(event, 'checklist.template.manage')
  const db = useDb()
  const now = new Date().toISOString()
  const file = domainResult(() => buildTemplateExport(db, id, actor.displayName ?? actor.account, now), {
    rejected: TemplateRejected,
    missing: TemplateNotFound,
    missingMessage: `模板修订 ${id} 不存在`,
  })
  // 文件名用的模板编码与修订号：修订行在（上面已校验存在），这里只取这两列
  const [row] = db.select({ code: checklistTemplate.code, revisionNo: checklistTemplate.revisionNo })
    .from(checklistTemplate).where(eq(checklistTemplate.id, id)).limit(1).all()
  const code = row?.code ?? String(id)
  // 发送之前记导出日志（工单 05 登记的动作，工单 11 接入）：能走到这里说明权限与模板都过了
  recordOperation(db, {
    actorId: actor.id,
    actor: { account: actor.account, displayName: actor.displayName },
    action: 'template.export',
    objectType: 'checklist_template',
    objectId: id,
    result: 'success',
    details: { code, revisionNo: row?.revisionNo ?? null },
  })
  setHeader(event, 'Content-Type', 'application/json')
  setHeader(
    event,
    'Content-Disposition',
    `attachment; filename="${code}-template.json"`,
  )
  return file
})
