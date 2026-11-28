// AR（审计报告）文件导出（M4（里程碑 4，报告）工单 06，PDF-07、SYS-04/EXPORT-04）：
// POST /api/reports/ar/:id/export，body＝{ format: 'word' | 'pdf' }。与 CR（符合性报告）导出同一服务入口
//（generateReportFile 按报告类型分派 Word〔微软文字处理格式〕排版）；审核中/已退回的修订不可导出
//（服务层可读拒绝——待办结或修改重提）。权限闸 report.export 在读 body 之前；生成记操作日志 report.export。
// 异步报错映射走 domainResultAsync（同步版拦不住异步拒绝——会逃逸成 500，冒烟实测踩中后收拢）。
import { useDb } from '../../../../db'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { domainResultAsync, withMissingTableReason } from '../../../../utils/http-errors'
import {
  ReportOutputDenied, ReportOutputNotFound, ReportOutputRejected, generateReportFile,
} from '../../../../utils/report-output-service'

export default defineEventHandler((event) => withMissingTableReason(async () => {
  const id = requireReportId(event, '报告')
  const actor = requireReportActor(event, 'report.export') // 权限闸在读 body 之前
  const raw = await readBody(event).catch(() => ({})) // 坏 body 按空对象处理（format 校验在服务层）
  return domainResultAsync(() => generateReportFile(useDb(), actor, id, (raw as { format?: unknown }).format, new Date().toISOString()), {
    rejected: ReportOutputRejected,
    missing: ReportOutputNotFound,
    missingMessage: '报告不存在',
    forbidden: ReportOutputDenied,
  })
}))
