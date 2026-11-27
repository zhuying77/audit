// SMS（安全管理体系）模拟推送（M3（里程碑 3，整改闭环）工单 08，D8）：POST /api/issues/[id]/sms-push。
// 持 ledger.manage 者对「已入账＋确认单已生效」的问题手动逐问题推送（不自动推送、不做批量推送——D8）；
// 演示失败开关不经接口入参（演练重试走服务层参数或环境变量 SMS_SIMULATE_FAIL——不做界面）。
// 权限闸在取 body 之前（本接口不读请求体）；未登录 401、无权 403（permission.denied 留痕）、
// 前提不满足 400（未入账/确认单未生效/已有推送记录——可读原因）、问题不存在 404
//（报错走共用映射，原因放响应体 message）。接口形态的端到端断言在工单 09 统一落。
import { useDb } from '../../../db'
import { SmsIntegrationNotFound, SmsIntegrationRejected, pushSms } from '../../../utils/sms-integration-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  const user = requirePermission(event, 'ledger.manage')
  return domainResult(() => pushSms(useDb(), { id: user.id, account: user.account, displayName: user.displayName }, id, new Date().toISOString()), {
    rejected: SmsIntegrationRejected,
    missing: SmsIntegrationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
