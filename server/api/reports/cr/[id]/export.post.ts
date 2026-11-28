// CR（符合性报告）文件导出（M4（里程碑 4，报告）工单 06，PDF-07、SYS-04/EXPORT-04）：
// POST /api/reports/cr/:id/export，body＝{ format: 'word' | 'pdf' }。生成 Word（微软文字处理格式）/
// PDF（便携文档格式）文件并入存档（stored_file〔存档文件〕＋file_link〔文件关联〕对象类型 audit_report、
// 用途 attachment〔材料附件〕），返回 { fileId, fileName }——下载走 /api/reports/files/:fileId 受控下载。
// 权限闸 report.export 在读 body 之前（票面约定：无权者不给读参数机会）；生成记操作日志 report.export
//（人、时间、对象、结果——服务层落）。文件名含状态词（草稿/正式/历史修订 R<n>）。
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
