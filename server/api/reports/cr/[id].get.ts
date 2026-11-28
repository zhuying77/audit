// CR（符合性报告）详情（只读，编辑页的数据源）：报告元信息＋取数参数快照＋模板快照＋正文＋逐条采用行
// （含补充说明与源快照）＋覆盖快照＋模板适用版本提示。登录即可（只读）；保存正文需 report.write。
import { useDb } from '../../../db'
import { requireReportId } from '../../../utils/report-http'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { CrReportNotFound, CrReportRejected, getCrReportDetail } from '../../../utils/cr-report-service'

export default defineEventHandler((event) => withMissingTableReason(() =>
  domainResult(() => getCrReportDetail(useDb(), requireReportId(event, '报告')), {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '报告不存在',
  }),
))
