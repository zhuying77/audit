// 编辑注册期：未被报告引用时可改（名称、起止〔重新过重叠校验〕、目标版本、专业范围、公司信息）；
// 已被引用后只读（纠错另建新期——服务层给可读原因）。编码是身份不可改。
// 按人授权：需 report.template.manage——权限闸在取 body 之前。变更记业务事件（对象类型 registration_period）。
import { useDb } from '../../../db'
import { requireReportActor, requireReportId } from '../../../utils/report-http'
import { PeriodNotFound, PeriodRejected, updateRegistrationPeriod } from '../../../utils/registration-period-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const id = requireReportId(event, '注册期')
  const actor = requireReportActor(event, 'report.template.manage')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => updateRegistrationPeriod(
    useDb(),
    actor,
    id,
    body,
    new Date().toISOString(),
  ), {
    rejected: PeriodRejected,
    missing: PeriodNotFound,
    missingMessage: `注册期 ${id} 不存在`,
  })
})
