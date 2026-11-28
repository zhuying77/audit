// 报告导出文件的受控下载（M4（里程碑 4，报告）工单 06——照证据附件 evidence/[fileId] 的三层受控先例）：
// GET /api/reports/files/:fileId。①按人授权：report.export 权限码闸在取文件之前（无权者不能借 404 探测
// 文件存在）；②对象归属：file_link（文件关联）按对象类型 audit_report＋用途 attachment（材料附件）定位，
// 关联的报告行必须存在（孤儿附件 404——服务层 openReportExportFile）；③资源层：只接受文件标识、不接受
// 任何路径，存档路径限定在存档根目录之内、文件缺失 404。发送前记 report.export 操作日志（本次为下载流）。
import { createReadStream } from 'node:fs'
import { getRouterParam } from 'h3'
import { useDb } from '../../../db'
import { domainResult, withMissingTableReason } from '../../../utils/http-errors'
import { recordOperation } from '../../../utils/operation-log-service'
import { requireReportActor } from '../../../utils/report-http'
import {
  ReportOutputDenied, ReportOutputNotFound, ReportOutputRejected, openReportExportFile,
} from '../../../utils/report-output-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const actor = requireReportActor(event, 'report.export') // ①权限码闸在取文件之前
  const rawFileId = Number(getRouterParam(event, 'fileId'))
  const opened = domainResult(() => openReportExportFile(useDb(), actor, rawFileId, new Date().toISOString()), {
    rejected: ReportOutputRejected,
    missing: ReportOutputNotFound,
    missingMessage: `报告文件 ${rawFileId} 不存在`,
    forbidden: ReportOutputDenied,
  })
  // 发送文件之前记下载日志（report.export——人、时间、对象、结果；details 记 via＝download）
  recordOperation(useDb(), {
    actorId: actor.id,
    actor: { account: actor.account, displayName: actor.displayName ?? undefined },
    action: 'report.export',
    objectType: 'audit_report',
    objectId: opened.reportId,
    result: 'success',
    details: { fileId: opened.file.id, fileName: opened.fileName, via: 'download', byteSize: opened.file.byteSize },
  })
  setHeader(event, 'Content-Type', opened.file.mediaType)
  // 通用文件名用 ASCII（美国信息交换标准代码），原文件名用编码形式附带，避免中文名在下载时乱码
  setHeader(
    event,
    'Content-Disposition',
    `attachment; filename="report-${opened.file.id}"; filename*=UTF-8''${encodeURIComponent(opened.fileName)}`,
  )
  return sendStream(event, createReadStream(opened.absolutePath))
}))
