// 离线导出（工单 08，OFFLINE-01—OFFLINE-03、EXPORT-06）：GET /api/executions/[id]/offline/export。
// 返回 JSON（JavaScript 对象表示法）附件（文件名 <任务编号>-<检查单编号>-offline.json，中文与空格按批次原件
// 下载的同一做法用编码形式附带）；每次导出一行新 offline_transfer 记录并把文件副本入存档（留痕）。
// 权限：offline.transfer（requirePermission——未登录 401、无权限码 403 并记 permission.denied）；
// 任务成员与范围校验在服务层（负责人整单、成员本人分工项——D15）。成功记操作日志 offline.export。
import { useDb } from '../../../../db'
import { exportOfflinePackage } from '../../../../utils/offline-service'
import { executionResult, requireExecutionActor, requireExecutionId } from '../../../../utils/execution-http'
import { recordOperation } from '../../../../utils/operation-log-service'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler((event) => executionResult(() => {
  const id = requireExecutionId(event)
  const user = requirePermission(event, 'offline.transfer')
  const actor = requireExecutionActor(event)
  const outcome = exportOfflinePackage(useDb(), actor, id, new Date().toISOString())
  // 发送文件之前记导出日志（照批次原件下载的写法）：能走到这里说明权限与成员校验都过了
  recordOperation(useDb(), {
    actorId: user.id,
    actor: { account: user.account, displayName: user.displayName },
    action: 'offline.export',
    objectType: 'offline_transfer',
    objectId: outcome.transferId,
    result: 'success',
    details: { executionId: id, fileName: outcome.fileName, scope: outcome.pkg.scope, itemCount: outcome.pkg.items.length },
  })
  setHeader(event, 'Content-Type', 'application/json')
  // 通用文件名用 ASCII（美国信息交换标准代码），原文件名用编码形式附带，避免中文名在下载时乱码
  const asciiSafe = /^[\x21-\x7e]+$/.test(outcome.fileName) ? outcome.fileName : `offline-${id}.json`
  setHeader(event, 'Content-Disposition',
    `attachment; filename="${asciiSafe}"; filename*=UTF-8''${encodeURIComponent(outcome.fileName)}`)
  return outcome.packageJson
}))
