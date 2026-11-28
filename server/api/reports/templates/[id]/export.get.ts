// 报告模板导出（EXPORT-06、REPORT-01）：返回 JSON（JavaScript 对象表示法）附件，带格式标记
// audit-report-template、结构版本号 1；适用标准版本按「版本编码」写，不带库内标识。
// 按人授权：需 report.template.manage——权限闸在取模板之前（模板不存在时无权者也得到 403）；
// 成功在发送之前记操作日志 template.export（动作沿用「模板导出」、对象类型 report_template——SYS-04/EXPORT-04）。
// 文件名 <编码>-report-template.json（编码 RT（报告模板）-数字 本就是 ASCII（美国信息交换标准代码），
// 编码形式照检查单模板导出接口的写法）。
import { eq } from 'drizzle-orm'
import { useDb } from '../../../../db'
import { reportTemplate } from '../../../../db/schema'
import { recordOperation } from '../../../../utils/operation-log-service'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { buildReportTemplateExport, ReportTemplateNotFound, ReportTemplateRejected } from '../../../../utils/report-template-service'
import { domainResult } from '../../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = requireReportId(event, '报告模板修订')
  const actor = requireReportActor(event, 'report.template.manage')
  const db = useDb()
  const now = new Date().toISOString()
  const file = domainResult(() => buildReportTemplateExport(db, id, actor.displayName ?? actor.account, now), {
    rejected: ReportTemplateRejected,
    missing: ReportTemplateNotFound,
    missingMessage: `报告模板修订 ${id} 不存在`,
  })
  // 文件名用的模板编码与修订号：修订行在（上面已校验存在），这里只取这两列
  const [row] = db.select({ code: reportTemplate.code, revisionNo: reportTemplate.revisionNo })
    .from(reportTemplate).where(eq(reportTemplate.id, id)).limit(1).all()
  const code = row?.code ?? String(id)
  // 发送之前记导出日志（动作 template.export——规格「操作日志」节：模板导出沿用既有动作；对象类型 report_template）
  recordOperation(db, {
    actorId: actor.id,
    actor: { account: actor.account, displayName: actor.displayName ?? undefined },
    action: 'template.export',
    objectType: 'report_template',
    objectId: id,
    result: 'success',
    details: { code, revisionNo: row?.revisionNo ?? null },
  })
  setHeader(event, 'Content-Type', 'application/json')
  setHeader(
    event,
    'Content-Disposition',
    `attachment; filename="${code}-report-template.json"`,
  )
  return file
})
