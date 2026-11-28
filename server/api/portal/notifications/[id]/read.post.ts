// 逐条已读写接口（M4（里程碑 4，报告）工单 07，PORTAL-07）：POST /api/portal/notifications/:id/read。
// 只写本人在读这行的 read_at（已读的再点不重写）；通知不存在或不属于本人 404（不区分两者——不探测
// 他人通知）；坏标识 400。已读只影响通知本身——业务行不变。登录即可、限本人通知。
import { getRouterParam } from 'h3'
import { useDb } from '../../../../db'
import { requireLogin } from '../../../../utils/permission-service'
import { badRequest, domainResult } from '../../../../utils/http-errors'
import { PortalNotFound, markRead } from '../../../../utils/portal-service'

export default defineEventHandler((event) => {
  const user = requireLogin(event)
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('通知标识必须是正整数')
  return domainResult(() => markRead(useDb(), user.id, id, new Date().toISOString()), {
    missing: PortalNotFound,
    missingMessage: '通知不存在或不属于本人',
  })
})
