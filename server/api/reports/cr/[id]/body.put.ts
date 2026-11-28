// 保存 CR（符合性报告）正文（CR-10）：声明、运行概况正文、公司资料快照、机队列表、逐条补充说明、
// 输出参数（applyCurrentOutput〔套用当前输出参数〕为真时取 report_output 当前值重新快照）；
// 带 updated_revision（修订版本）乐观校验——冲突给可读原因（400）。评估源字段无编辑入口
// （输入形状里没有这些键，多传的未知键忽略——确需修正回来源办理）。
// 按人授权：需 report.write——权限闸在取 body 之前（未登录 401 登录门先拦，无权 403）。
import { useDb } from '../../../../db'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { domainResult } from '../../../../utils/http-errors'
import { CrReportNotFound, CrReportRejected, updateCrBody } from '../../../../utils/cr-report-service'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.write')
  const reportId = requireReportId(event, '报告')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => updateCrBody(useDb(), actor, reportId, body, new Date().toISOString()), {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '报告不存在',
  })
})
