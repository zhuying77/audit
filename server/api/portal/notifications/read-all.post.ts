// 全部已读写接口（M4（里程碑 4，报告）工单 07，PORTAL-07）：POST /api/portal/notifications/read-all。
// 本人全部未读通知写 read_at（同一时刻）；已读只影响通知本身——业务行不变（业务待办完成状态与通知
// 已读状态分别维护，PORTAL-07 后半句）。登录即可、限本人通知；本票唯一的写接口族之一（不记操作日志
// ——沿「不记一般查询」口径，已读维护不属敏感操作）。
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult } from '../../../utils/http-errors'
import { PortalNotFound, markAllRead } from '../../../utils/portal-service'

export default defineEventHandler((event) => domainResult(() => {
  const user = requireLogin(event)
  const marked = markAllRead(useDb(), user.id, new Date().toISOString())
  return { marked, unread: 0 }
}, {
  missing: PortalNotFound,
  missingMessage: '通知处理失败',
}))
