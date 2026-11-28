// 未读数读接口（M4（里程碑 4，报告）工单 07，PORTAL-07）：GET /api/portal/notifications/unread-count。
// 铃铛徽标用：本人未读通知行数。登录即可、按本人过滤；只读不记操作日志。
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { unreadCount } from '../../../utils/portal-service'

export default defineEventHandler((event) => {
  const user = requireLogin(event)
  return { unread: unreadCount(useDb(), user.id) }
})
