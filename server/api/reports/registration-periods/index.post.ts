// 新建注册期（CR-01）：编码唯一、名称、起止日期、目标标准版本（限已发布）、专业范围（默认全部适用专业）、
// 公司信息；期间重叠校验在服务层（与既有各期含 historical〔历史〕不重叠，撞期给可读原因）。
// 按人授权：需 report.template.manage——权限闸在取 body 之前（未登录 401 登录门先拦，无权 403）。
// 创建记业务事件（对象类型 registration_period）。报错映射走共用函数 domainResult。
import { useDb } from '../../../db'
import { requireReportActor } from '../../../utils/report-http'
import { createRegistrationPeriod, PeriodNotFound, PeriodRejected } from '../../../utils/registration-period-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.template.manage')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => createRegistrationPeriod(
    useDb(),
    actor,
    body,
    new Date().toISOString(),
  ), {
    rejected: PeriodRejected,
    missing: PeriodNotFound,
    missingMessage: '目标标准版本不存在',
  })
})
