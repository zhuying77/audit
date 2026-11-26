// 确认单依据附件的受控预览与下载（M3（里程碑 3，整改闭环）工单 02，义务⑦⑩）：
// GET /api/issues/[id]/confirmation/attachment/[fileId]?disposition=inline|attachment（缺省附件下载；图片预览用
// inline——浏览器原生预览）。受控两层（照 M2（里程碑 2，计划与执行）证据下载端点的既有写法，但不做任务成员
// 范围校验——那是评估证据的口径）：①按人授权：先过 requirePermission(event, 'evidence.download')——未登录 401、
// 无权限码 403 并自动记 permission.denied（此时还没有对象标识，拒绝日志不带对象）；②资源层：只接受文件标识、
// 不接受任何路径；存档路径限定在存档根目录之内、文件缺失拒绝（404）。成功记 evidence.download 操作日志
//（对象类型 problem_confirmation、对象为确认单标识——记录在服务层 openConfirmationAttachment 里，发送前已落）。
import { createReadStream } from 'node:fs'
import { getQuery, getRouterParam } from 'h3'
import { useDb } from '../../../../../db'
import { ConfirmationNotFound, ConfirmationRejected, openConfirmationAttachment } from '../../../../../utils/confirmation-service'
import { domainResult } from '../../../../../utils/http-errors'
import { requirePermission } from '../../../../../utils/permission-service'

export default defineEventHandler((event) => {
  // ①权限码闸：在取文件之前——无权者不能借 404 探测文件的存在
  const user = requirePermission(event, 'evidence.download')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const rawFileId = Number(getRouterParam(event, 'fileId'))
  const query = getQuery(event)
  const disposition = query.disposition === 'inline' ? 'inline' : 'attachment'

  const opened = domainResult(() => openConfirmationAttachment(useDb(), actor, rawFileId, disposition), {
    rejected: ConfirmationRejected,
    missing: ConfirmationNotFound,
    missingMessage: `附件文件 ${getRouterParam(event, 'fileId') ?? rawFileId} 不存在`,
  })

  setHeader(event, 'Content-Type', opened.mediaType)
  // 通用文件名用 ASCII（美国信息交换标准代码），原文件名用编码形式附带，避免中文名在下载时乱码
  setHeader(
    event,
    'Content-Disposition',
    `${disposition}; filename="confirmation-attachment-${rawFileId}"; filename*=UTF-8''${encodeURIComponent(opened.fileName)}`,
  )
  return sendStream(event, createReadStream(opened.absolutePath))
})
