// 刷新取数·差异预览（只读，CR-11 第一步）：按报告的取数参数快照重跑引擎，现算变更影响清单
// （条款行数、结论变化、新增缺口、关联问题状态变化）返回——不写任何行。登录即可（读接口）；
// 确认应用（refresh.post）才需要 report.write。
import { useDb } from '../../../../db'
import { requireReportId } from '../../../../utils/report-http'
import { domainResult, withMissingTableReason } from '../../../../utils/http-errors'
import { CrReportNotFound, CrReportRejected, refreshCrDiffPreview } from '../../../../utils/cr-report-service'

export default defineEventHandler((event) => withMissingTableReason(() =>
  domainResult(() => refreshCrDiffPreview(useDb(), requireReportId(event, '报告'), new Date().toISOString()), {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '报告不存在',
  }),
))
