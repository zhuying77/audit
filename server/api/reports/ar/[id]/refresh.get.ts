// 重新汇总·差异预览（AR-03 第一步）：重跑预填现算变更影响清单（统计变化、实例状态变化、采用行增减与
// 结论变化、关联问题增减与状态变化、未实施清单增减、源指纹前后）返回——不写任何行
//（「字段撑不住」清单第 3 条：差异现算展示不入库）。登录即可（读接口）；确认应用（refresh.post）
// 才需 report.write（或任务组长）。
import { useDb } from '../../../../db'
import { requireReportId } from '../../../../utils/report-http'
import { domainResult, withMissingTableReason } from '../../../../utils/http-errors'
import { ArReportNotFound, ArReportRejected, refreshArDiffPreview } from '../../../../utils/ar-report-service'

export default defineEventHandler((event) => withMissingTableReason(() =>
  domainResult(() => refreshArDiffPreview(useDb(), requireReportId(event, '报告'), new Date().toISOString()), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
  })))
