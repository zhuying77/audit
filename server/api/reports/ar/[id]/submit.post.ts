// 提交审核（AR-02）：draft（草稿）/returned（已退回）的当前修订可提交——状态转 under_review（审核中）；
// 首次提交把 report_workflow 配置标识、修订号、节点写进 workflow_snapshot_json（此后按快照办理）；记
// pending（待办）业务事件（assigned_to 空——角色待办，工单 07 按「持节点权限码」消费）并给持审核权限
//（按快照节点权限）的用户写站内通知行（对象类型 audit_report）。
// 按人授权（D6）：该任务的审计组长（任务角色）先放行，其余需 report.write——闸在取 body 之前。
import { useDb } from '../../../../db'
import { requireArWriteActor, requireReportId } from '../../../../utils/report-http'
import { domainResult } from '../../../../utils/http-errors'
import { arTaskIdOf, ArReportNotFound, ArReportRejected, submitArReview } from '../../../../utils/ar-report-service'

export default defineEventHandler(async (event) => {
  const reportId = requireReportId(event, '报告')
  // 权限闸在取 body 之前（先经报告取任务判组长，再查权限码——D6）
  const actor = domainResult(() => requireArWriteActor(event, arTaskIdOf(useDb(), reportId)), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
  })
  return domainResult(() => submitArReview(useDb(), actor, reportId, new Date().toISOString()), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
  })
})
