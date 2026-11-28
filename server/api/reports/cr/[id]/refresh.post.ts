// 刷新取数·确认应用（CR-11 第二步）：重跑引擎→更新采用行——正文与逐条补充说明按条目键保留
// （不提示不覆盖人工编辑）；轨迹、覆盖快照、源指纹与问题状态取数时间随刷新更新。
// 按人授权：需 report.write——权限闸在取 body 之前（无 body 也不改变 403 形态）。
// 刷新记业务事件（对象类型 audit_report）。只对该期当前草稿开放（服务层校验）。
import { useDb } from '../../../../db'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { domainResult } from '../../../../utils/http-errors'
import { applyCrRefresh, CrReportNotFound, CrReportRejected } from '../../../../utils/cr-report-service'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.write')
  const reportId = requireReportId(event, '报告')
  await readBody(event).catch(() => null) // 本接口无必填字段；读一下 body 以保持与其它写接口一致的形态
  return domainResult(() => applyCrRefresh(useDb(), actor, reportId, new Date().toISOString()), {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '报告不存在',
  })
})
