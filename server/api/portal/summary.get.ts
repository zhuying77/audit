// 工作台汇总读接口（M4（里程碑 4，报告）工单 07，PORTAL-03 数量与 PORTAL-07 未读数）：GET /api/portal/summary。
// 返回页头卡片计数（待办/逾期/临期〔个人＋角色两类细分〕、未读通知、近期安排数）——与待办清单、铃铛徽标
// 同一份口径（listTodos 的 counts、unreadCount、listUpcoming 的行数）。登录即可、按本人过滤；
// 只读不记操作日志（沿「不记一般查询」口径）。
import { useDb } from '../../db'
import { requireLogin } from '../../utils/permission-service'
import { workbenchSummary } from '../../utils/portal-service'

export default defineEventHandler((event) => {
  const user = requireLogin(event)
  return workbenchSummary(useDb(), user.id, new Date().toISOString())
})
