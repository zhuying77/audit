// 重新汇总·确认应用（AR-03 第二步）：重跑预填→删除并重建采用行——body_json（四章正文）不动、逐条
// 补充说明按 entry_key（条目键＝评估标识）保留（不提示不覆盖人工编辑）；预填、统计、源指纹与问题状态
// 取数时间随刷新更新；记 refreshed 业务事件。只对该任务当前修订的 draft（草稿）/returned（已退回）开放。
// 按人授权（D6）：该任务的审计组长（任务角色）先放行，其余需 report.write——闸在取 body 之前。
import { useDb } from '../../../../db'
import { requireArWriteActor, requireReportId } from '../../../../utils/report-http'
import { domainResult } from '../../../../utils/http-errors'
import { applyArRefresh, arTaskIdOf, ArReportNotFound, ArReportRejected } from '../../../../utils/ar-report-service'

export default defineEventHandler(async (event) => {
  const reportId = requireReportId(event, '报告')
  // 权限闸在取 body 之前（先经报告取任务判组长，再查权限码——D6）
  const actor = domainResult(() => requireArWriteActor(event, arTaskIdOf(useDb(), reportId)), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
  })
  return domainResult(() => applyArRefresh(useDb(), actor, reportId, new Date().toISOString()), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
  })
})
