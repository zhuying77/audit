// SMS（安全管理体系）推送集成行读取（M3（里程碑 3，整改闭环）工单 08）：GET /api/issues/[id]/sms-record。
// 读接口登录即可（台账详情对全体登录用户开放——4.1 节管理层/查询人员行）；还没有推送记录时返回
// { record: null }（正常空态——页面显示推送入口，不是错误）；问题不存在 404（报错走共用映射，原因放响应体 message）。
import { useDb } from '../../../db'
import { SmsIntegrationNotFound, getSmsRecord } from '../../../utils/sms-integration-service'
import { domainResult } from '../../../utils/http-errors'
import { requireLogin } from '../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = Number(getRouterParam(event, 'id'))
  return domainResult(() => ({ record: getSmsRecord(useDb(), id) }), {
    missing: SmsIntegrationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
