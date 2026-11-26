// 受控撤销（M3（里程碑 3，整改闭环）工单 01，ISSUE-04、ISSUE-05、D6）：仅「确认单不存在或未生效」的
// 已入账问题可撤销——ledger_status 与 status 同转 withdrawn、撤销原因必填、记业务事件；不释放
// assessment_id 唯一键（重复同步不重复建账）。需 ledger.manage（无权 403、未登录 401）；
// 阶段窗外被拒 400、问题不存在 404（报错走 M1（里程碑 1，检查单）共用映射，原因放响应体 message）。
// 接口形态的端到端断言在工单 09 统一落（M3（里程碑 3，整改闭环）只新增一个端到端文件）。
import { useDb } from '../../../db'
import { IssueLedgerNotFound, IssueLedgerRejected, withdrawIssue } from '../../../utils/issue-ledger-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  const user = requirePermission(event, 'ledger.manage')
  const body = await readBody<unknown>(event).catch(() => null)
  const reason = body !== null && typeof body === 'object' && 'reason' in body ? (body as { reason?: unknown }).reason : undefined
  return domainResult(() => withdrawIssue(useDb(), { id: user.id, account: user.account, displayName: user.displayName }, id, reason, new Date().toISOString()), {
    rejected: IssueLedgerRejected,
    missing: IssueLedgerNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
