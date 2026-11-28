// 通知清单读接口（M4（里程碑 4，报告）工单 07，PORTAL-07——M2（里程碑 2，计划与执行）D19 兑现位）：
// GET /api/portal/notifications?box=unread|all&category=&page=&pageSize=。本人通知行按时间倒序，
// 档位（未读/全部）与分类（分派/待办/临期/逾期等库内值）筛选、分页；unread 是本人口箱未读总数。
// 登录即可、按本人过滤；只读不记操作日志。
import { getQuery } from 'h3'
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { domainResult } from '../../../utils/http-errors'
import { PortalNotFound, PortalRejected, listNotifications, normalizeNotificationFilter } from '../../../utils/portal-service'

export default defineEventHandler((event) => {
  const user = requireLogin(event)
  const query = getQuery(event)
  const single = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
  return domainResult(() =>
    listNotifications(useDb(), user.id, normalizeNotificationFilter({
      box: single(query.box),
      category: single(query.category),
      page: single(query.page),
      pageSize: single(query.pageSize),
    })), {
    rejected: PortalRejected,
    missing: PortalNotFound,
    missingMessage: '通知查询失败',
  })
})
