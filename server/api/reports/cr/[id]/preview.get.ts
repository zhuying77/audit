// CR（符合性报告）章节预览（只读，CR-09）：八章节照模板快照装配——封面、符合性声明、审计员名册
// （有效授权者）、运行概况与机队、参考文件（汇聚去重）、逐条 ISARP（IOSA 标准与建议措施）表、
// 问题与整改状态、覆盖校验。登录即可（只读）。
import { useDb } from '../../../../db'
import { requireReportId } from '../../../../utils/report-http'
import { domainResult, withMissingTableReason } from '../../../../utils/http-errors'
import { CrReportNotFound, CrReportRejected, getCrPreview } from '../../../../utils/cr-report-service'

export default defineEventHandler((event) => withMissingTableReason(() =>
  domainResult(() => getCrPreview(useDb(), requireReportId(event, '报告')), {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '报告不存在',
  }),
))
