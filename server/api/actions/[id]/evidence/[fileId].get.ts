// 措施执行证据的受控预览与下载（M3（里程碑 3，整改闭环）工单 05，义务⑦）：
// GET /api/actions/[id]/evidence/[fileId]?disposition=inline|attachment（缺省附件下载；图片预览用
// inline——浏览器原生预览）。受控三层（照确认单附件下载端点的既有写法，不做任务成员范围校验——那是
// 评估证据的口径）：①按人授权：先过 requirePermission(event, 'evidence.download')——未登录 401、无权限码
// 403 并自动记 permission.denied（此时还没有对象标识，拒绝日志不带对象）；②资源层：只接受文件标识、
// 不接受任何路径；存档路径限定在存档根目录之内、文件缺失拒绝（404）；③路径归属：文件必须属于路径中的
// 措施标识——不属于 404（R14（第 14 轮）规格轴存疑①）。成功记 evidence.download 操作日志（对象类型
// corrective_action、对象为措施标识——记录在服务层 openActionEvidence 里，发送前已落；登记后连同
// M2（里程碑 2，计划与执行）两类共五类业务对象）。
import { createReadStream } from 'node:fs'
import { getQuery, getRouterParam } from 'h3'
import { useDb } from '../../../../db'
import { ActionNotFound, ActionRejected, openActionEvidence } from '../../../../utils/action-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  // ①权限码闸：在取文件之前——无权者不能借 404 探测文件的存在
  const user = requirePermission(event, 'evidence.download')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const rawActionId = Number(getRouterParam(event, 'id'))
  const rawFileId = Number(getRouterParam(event, 'fileId'))
  const query = getQuery(event)
  const disposition = query.disposition === 'inline' ? 'inline' : 'attachment'

  const opened = domainResult(() => openActionEvidence(useDb(), actor, rawActionId, rawFileId, disposition), {
    rejected: ActionRejected,
    missing: ActionNotFound,
    missingMessage: `证据文件 ${getRouterParam(event, 'fileId') ?? rawFileId} 不存在`,
  })

  setHeader(event, 'Content-Type', opened.mediaType)
  // 通用文件名用 ASCII（美国信息交换标准代码），原文件名用编码形式附带，避免中文名在下载时乱码
  setHeader(
    event,
    'Content-Disposition',
    `${disposition}; filename="action-evidence-${rawFileId}"; filename*=UTF-8''${encodeURIComponent(opened.fileName)}`,
  )
  return sendStream(event, createReadStream(opened.absolutePath))
})
