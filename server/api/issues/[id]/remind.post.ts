// 整改催办（M3（里程碑 3，整改闭环）工单 07，ARCH-01、D7）：POST /api/issues/[id]/remind。
// 持 ledger.manage 者对临期/逾期问题单项催办——给整改责任人写一行站内通知（eventKey 按问题＋日期去重——
// uq_notification_event 兜底：同日重复催办不重复建通知行）＋一条催办业务事件（对象类型 issue）。
// 无权 403、未登录 401（权限闸在取 body 之前——本接口不读请求体）；对象非临期/逾期（期限未算、已关闭、
// 已撤销、不在预警窗）给可读拒绝 400；问题不存在 404（报错走共用映射，原因放响应体 message）。
// 接口形态的端到端断言在工单 09 统一落。
import { useDb } from '../../../db'
import { AlertNotFound, AlertRejected, remindIssue } from '../../../utils/alert-derivation'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  const user = requirePermission(event, 'ledger.manage')
  return domainResult(() => remindIssue(useDb(), { id: user.id, account: user.account, displayName: user.displayName }, id, new Date().toISOString()), {
    rejected: AlertRejected,
    missing: AlertNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
