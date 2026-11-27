// 整改批量催办（M3（里程碑 3，整改闭环）工单 07，ARCH-01、D7）：POST /api/issues/remind-batch。
// body：{ issueIds: number[] }——持 ledger.manage 者对一批临期/逾期问题催办：先逐项校验（任一对象非临期/逾期
// 整批拒绝并点名缺项——全有或全无），再统一落库给各整改责任人写站内通知行（eventKey 按问题＋日期去重——
// uq_notification_event 兜底）＋每问题一条催办业务事件（对象类型 issue）。
// 无权 403、未登录 401（权限闸在取 body 之前）；清单缺失/非正整数数组/存在非预警对象给可读拒绝 400；
// 问题不存在 404（报错走共用映射，原因放响应体 message）。接口形态的端到端断言在工单 09 统一落。
import { useDb } from '../../db'
import { AlertNotFound, AlertRejected, remindIssues } from '../../utils/alert-derivation'
import { domainResult } from '../../utils/http-errors'
import { requirePermission } from '../../utils/permission-service'

export default defineEventHandler(async (event) => {
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'ledger.manage')
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const issueIds = body !== null && typeof body === 'object' ? body.issueIds : undefined
  return domainResult(() => remindIssues(useDb(), { id: user.id, account: user.account, displayName: user.displayName }, issueIds, new Date().toISOString()), {
    rejected: AlertRejected,
    missing: AlertNotFound,
    missingMessage: '催办的问题不存在',
  })
})
