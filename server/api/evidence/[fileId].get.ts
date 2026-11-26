// 证据附件的受控预览与下载（工单 06）：GET /api/evidence/[fileId]?disposition=inline|attachment（缺省附件下载；
// 图片预览用 inline——浏览器原生预览）。
// 受控有三层（照批次原件下载接口的既有写法）：
// ①按人授权（D16）：先过 requirePermission(event, 'evidence.download')——未登录 401、无权限码 403 并自动记
//   permission.denied（M1（里程碑 1，检查单）工单 05 的机制；此时还没有对象标识，拒绝日志不带对象）；
// ②数据范围：该任务的成员或持 plan.write（服务层 openEvidence）——拒绝记 permission.denied（对象带评估行标识）
//   再抛 403；
// ③资源层：只接受文件标识、不接受任何路径；存档路径限定在存档根目录之内、文件缺失拒绝（404）。
// 发送前记 evidence.download 操作日志（对象类型 assessment、对象为评估行标识）。
import { createReadStream } from 'node:fs'
import { getQuery, getRouterParam } from 'h3'
import { useDb } from '../../db'
import { EvidenceDenied, EvidenceNotFound, EvidenceRejected, openEvidence } from '../../utils/evidence-service'
import { domainResult } from '../../utils/http-errors'
import { recordOperation } from '../../utils/operation-log-service'
import { requirePermission } from '../../utils/permission-service'
import type { PlanActor } from '../../utils/plan-service'

export default defineEventHandler((event) => {
  const db = useDb()
  // ①权限码闸（D16）：在取文件之前——无权者不能借 404 探测文件的存在
  const user = requirePermission(event, 'evidence.download')
  const actor: PlanActor = { id: user.id, account: user.account, displayName: user.displayName }
  const rawFileId = Number(getRouterParam(event, 'fileId'))
  const query = getQuery(event)
  const disposition = query.disposition === 'inline' ? 'inline' : 'attachment'

  const opened = domainResult(() => {
    try {
      return openEvidence(db, actor, rawFileId)
    } catch (e) {
      // ②数据范围拒绝：记 permission.denied（对象为评估行标识——EvidenceDenied 上带着）再抛 403
      if (e instanceof EvidenceDenied) {
        recordOperation(db, {
          actorId: actor.id,
          actor: { account: actor.account, displayName: actor.displayName },
          action: 'permission.denied',
          objectType: e.assessmentId !== undefined ? 'assessment' : undefined,
          objectId: e.assessmentId,
          result: 'failure',
          details: { permission: 'evidence.download', scope: 'task_member_or_plan_write' },
        })
      }
      throw e
    }
  }, {
    rejected: EvidenceRejected,
    missing: EvidenceNotFound,
    missingMessage: `证据文件 ${rawFileId} 不存在`,
    forbidden: EvidenceDenied,
  })

  // 发送文件之前记下载日志（工单 06）：能走到这里说明权限码、数据范围与存档都过了；预览与下载同记（SYS-04）
  recordOperation(db, {
    actorId: actor.id,
    actor: { account: actor.account, displayName: actor.displayName },
    action: 'evidence.download',
    objectType: 'assessment',
    objectId: opened.assessmentId,
    result: 'success',
    details: { fileName: opened.fileName, disposition, itemKey: opened.itemKey, executionId: opened.executionId },
  })
  setHeader(event, 'Content-Type', opened.mediaType)
  // 通用文件名用 ASCII（美国信息交换标准代码），原文件名用编码形式附带，避免中文名在下载时乱码
  setHeader(
    event,
    'Content-Disposition',
    `${disposition}; filename="evidence-${rawFileId}"; filename*=UTF-8''${encodeURIComponent(opened.fileName)}`,
  )
  return sendStream(event, createReadStream(opened.absolutePath))
})
