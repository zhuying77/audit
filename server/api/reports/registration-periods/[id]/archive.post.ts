// 注册期转历史（状态流转 active→historical）：新期接续时旧期归档；内容编辑之外的独立动作，
// 引用与否不限（被替代的旧期往往已有报告引用——只读的是内容，不是状态）。已在历史态再转给可读原因。
// 按人授权：需 report.template.manage——权限闸在取 body 之前。变更记业务事件（对象类型 registration_period）。
import { useDb } from '../../../../db'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { archiveRegistrationPeriod, PeriodNotFound, PeriodRejected } from '../../../../utils/registration-period-service'
import { domainResult } from '../../../../utils/http-errors'

export default defineEventHandler((event) => {
  const id = requireReportId(event, '注册期')
  const actor = requireReportActor(event, 'report.template.manage')
  return domainResult(() => archiveRegistrationPeriod(useDb(), actor, id, new Date().toISOString()), {
    rejected: PeriodRejected,
    missing: PeriodNotFound,
    missingMessage: `注册期 ${id} 不存在`,
  })
})
