// 新建自制检查单（M1（里程碑 1，检查单）工单 07）：三种来源（空白 / 从标准检查单引用 / 复制自制检查单），
// 服务端生成编号与草稿第 1 版。按人授权：需 checklist.custom.write——未登录 401（登录门先拦），无权 403；
// 操作人与发生时间由服务端取当前用户与当前时刻，不从客户端接收。
// 报错映射走共用函数 domainResult（工单 07 抽出）：被拒 400、找不到 404，原因放响应体 message。
import { useDb } from '../../db'
import { requirePermission } from '../../utils/permission-service'
import { ChecklistNotFound, ChecklistRejected, createChecklist } from '../../utils/custom-checklist-service'
import { domainResult } from '../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const user = requirePermission(event, 'checklist.custom.write')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => createChecklist(
    useDb(),
    { id: user.id, account: user.account, displayName: user.displayName },
    body,
    new Date().toISOString(),
  ), {
    rejected: ChecklistRejected,
    missing: ChecklistNotFound,
    missingMessage: '来源检查单不存在',
  })
})
