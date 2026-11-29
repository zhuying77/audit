// 看板明细导出（工单 08，ANALYSIS-05/EXPORT-04/EXPORT-05）：GET /api/analysis/export。
// 查询串：panel（trend〔趋势〕/repeat〔TOP10（前十）〕/closing〔关闭天数〕/coverage〔覆盖率〕之一）＋
// 对应面板的同款筛选（问题侧五维＋关闭区间；coverage 面板带 periodId/cutoffOn/disciplines）。
// 权限闸 report.export 在读参数之前（票面约定：无权按钮隐藏且接口 403——SYS-04 不只藏按钮）；
// 数据源经 analysis-service 组装（全部授权明细、不限当前分页＋口径说明头），文件生成与 analysis.export
// 操作日志都在工单 06 的 exportAnalysisExcel 里落（服务层复核权限——第二道闸）。文件不入存档、直接流送
//（工单 06 的既定取舍）。
import { getQuery } from 'h3'
import { useDb } from '../../db'
import { requireReportActor } from '../../utils/report-http'
import { domainResultAsync, withMissingTableReason } from '../../utils/http-errors'
import { querySingleParam } from '../../utils/http-query'
import {
  AnalysisNotFound, AnalysisRejected, buildAnalysisExportSheet, normalizeExportPanel,
} from '../../utils/analysis-service'
import {
  ReportOutputDenied, ReportOutputNotFound, ReportOutputRejected, exportAnalysisExcel,
} from '../../utils/report-output-service'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export default defineEventHandler((event) => withMissingTableReason(async () => {
  const actor = requireReportActor(event, 'report.export') // 权限闸在读参数之前——无权者一律 403
  const query = getQuery(event)
  const now = new Date().toISOString()
  const file = await domainResultAsync(async () => {
    const panel = normalizeExportPanel(querySingleParam(query.panel))
    const sheet = buildAnalysisExportSheet(useDb(), panel, {
      discoveredFrom: querySingleParam(query.discoveredFrom),
      discoveredTo: querySingleParam(query.discoveredTo),
      closedFrom: querySingleParam(query.closedFrom),
      closedTo: querySingleParam(query.closedTo),
      departmentId: querySingleParam(query.departmentId),
      auditType: querySingleParam(query.auditType),
      category: querySingleParam(query.category),
      sourceType: querySingleParam(query.sourceType),
      month: querySingleParam(query.month),
      itemId: querySingleParam(query.itemId),
    }, {
      periodId: querySingleParam(query.periodId),
      cutoffOn: querySingleParam(query.cutoffOn),
      disciplines: querySingleParam(query.disciplines),
    }, now)
    try {
      // 工单 06 服务层自己也会因入参拒绝抛 ReportOutputRejected（400 形态）——本接口的 sheet 由
      // analysis-service 固定组装、正常不会触发；万一触发，转译为本面板的 400 形态，不让它逃成 500
      return await exportAnalysisExcel(useDb(), actor, sheet, now)
    } catch (e) {
      if (e instanceof ReportOutputRejected) throw new AnalysisRejected(e.message)
      if (e instanceof ReportOutputNotFound) throw new AnalysisNotFound(e.message)
      throw e
    }
  }, {
    rejected: AnalysisRejected,
    missing: AnalysisNotFound,
    missingMessage: '看板明细导出失败',
    forbidden: ReportOutputDenied,
  })
  setHeader(event, 'Content-Type', XLSX_MIME)
  setHeader(
    event,
    'Content-Disposition',
    `attachment; filename="analysis-export.xlsx"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
  )
  return file.data
}))
