// SMS（安全管理体系）推送重试（M3（里程碑 3，整改闭环）工单 08，INT-04、D8）：POST /api/issues/[id]/sms-retry。
// 持 ledger.manage 者对推送失败的问题重试——沿用同一集成行与同一幂等键（retry_count 递增、不新建行）；
// 成功后重试给可读拒绝、没有推送记录也给可读拒绝。演示失败开关不经接口入参（演练走服务层参数或
// 环境变量 SMS_SIMULATE_FAIL——不做界面）。权限闸在取 body 之前（本接口不读请求体）；未登录 401、
// 无权 403（permission.denied 留痕）、前提不满足 400（可读原因）、问题不存在 404
//（报错走共用映射，原因放响应体 message）。接口形态的端到端断言在工单 09 统一落。
import { useDb } from '../../../db'
import { SmsIntegrationNotFound, SmsIntegrationRejected, retrySms } from '../../../utils/sms-integration-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  const user = requirePermission(event, 'ledger.manage')
  return domainResult(() => retrySms(useDb(), { id: user.id, account: user.account, displayName: user.displayName }, id, new Date().toISOString()), {
    rejected: SmsIntegrationRejected,
    missing: SmsIntegrationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
