// 已办清单读接口（M4（里程碑 4，报告）工单 07，PORTAL-08）：GET /api/portal/done?page=&pageSize=。
// 本人办理动作（业务事件 actor_id＝本人）＋时间、结果、来源；「当前归属业务的状态视图，非完整个人操作
// 历史」的标识文案在页面展示（完整个人操作历史在操作日志——M1（里程碑 1，检查单）工单 05）。
// 登录即可、按本人过滤；只读不记操作日志。
import { getQuery } from 'h3'
import { useDb } from '../../db'
import { requireLogin } from '../../utils/permission-service'
import { domainResult } from '../../utils/http-errors'
import { PortalNotFound, PortalRejected, listDone, normalizePage } from '../../utils/portal-service'

export default defineEventHandler((event) => {
  const user = requireLogin(event)
  const query = getQuery(event)
  const single = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
  return domainResult(() =>
    listDone(useDb(), user.id, normalizePage({ page: single(query.page), pageSize: single(query.pageSize) })), {
    rejected: PortalRejected,
    missing: PortalNotFound,
    missingMessage: '已办查询失败',
  })
})
