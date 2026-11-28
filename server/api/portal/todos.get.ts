// 待办清单读接口（M4（里程碑 4，报告）工单 07，PORTAL-01/02/03/05，D7）：GET /api/portal/todos。
// 查询串：stage（环节）、due（overdue〔逾期〕/due_soon〔临期〕）、keyword（关键词）、page、pageSize。
// 个人＋角色两类合并返回（行上带 kind 区分）；counts 是筛选前的全量计数（卡片与列表同一份）。
// 登录即可、按本人过滤（他人待办不可见）；只读不记操作日志（沿「不记一般查询」口径）。
import { getQuery } from 'h3'
import { useDb } from '../../db'
import { requireLogin } from '../../utils/permission-service'
import { domainResult } from '../../utils/http-errors'
import { PortalNotFound, PortalRejected, listTodos, normalizeTodoFilter } from '../../utils/portal-service'

export default defineEventHandler((event) => {
  const user = requireLogin(event)
  const query = getQuery(event)
  const single = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value)
  return domainResult(() => listTodos(useDb(), user.id, new Date().toISOString(), normalizeTodoFilter({
    stage: single(query.stage),
    due: single(query.due),
    keyword: single(query.keyword),
    page: single(query.page),
    pageSize: single(query.pageSize),
  })), {
    rejected: PortalRejected,
    missing: PortalNotFound,
    missingMessage: '待办查询失败',
  })
})
