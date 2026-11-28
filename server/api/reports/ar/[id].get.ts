// AR（审计报告）详情（只读）：报告元信息＋预填（任务与条目信息、已实施范围、检查统计、未实施范围、
// 关联问题）＋模板快照＋四章正文＋逐条采用行（entry_key＝评估标识）＋审批历史（业务事件时间线——
// 正文与审批历史保留的展示源）。任何状态可读；final（已办结）/historical（历史）只读展示（源比对提示
// 现算）。登录即可（只读）。
import { useDb } from '../../../db'
import { requireReportId } from '../../../utils/report-http'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { ArReportNotFound, ArReportRejected, getArReportDetail } from '../../../utils/ar-report-service'

export default defineEventHandler((event) => withMissingTableReason(() =>
  domainResult(() => getArReportDetail(useDb(), requireReportId(event, '报告')), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
  })))
