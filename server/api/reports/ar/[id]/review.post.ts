// 审核办理（AR-02/03）：仅 under_review（审核中）可办——通过即办结（final＋finalized_by/finalized_at＋
// 签署留痕：办结人、时间、所签内容修订记业务事件快照；同一事务先降级该任务原有 final〔有效〕为
// historical〔历史〕——uq_report_task_final 每任务一份有效）；退回（returned＋意见必填 400 可读，意见记
// 业务事件不落列——「字段撑不住」清单第 2 条；退回给起草人留 pending 待办）。
// 按人授权：需 report.review（流程节点权限，归质量审计管理人员——D1）——闸在取 body 之前；服务层再按
// 提交时定格的流程快照复核办理权限（「办理以快照为准」，无权 403）。办结/退回记业务事件。
import { useDb } from '../../../../db'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { domainResult } from '../../../../utils/http-errors'
import { ArReportDenied, ArReportNotFound, ArReportRejected, reviewAr } from '../../../../utils/ar-report-service'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.review')
  const reportId = requireReportId(event, '报告')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => reviewAr(useDb(), actor, reportId, body, new Date().toISOString()), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
    forbidden: ArReportDenied, // 按快照权限办理的服务层校验（403——「办理以快照为准」）
  })
})
