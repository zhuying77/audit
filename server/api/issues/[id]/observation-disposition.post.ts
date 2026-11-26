// 观察项处置（M3（里程碑 3，整改闭环）工单 04，10.5 节、OBS-01、OBS-02、义务⑤、D4）：
// POST /api/issues/[id]/observation-disposition。决定人＝持 ledger.manage 者（质量审计管理人员——权限闸在取
// body 之前）。body：{ decision, reason }——decision 限 no_action（不整改关闭：理由必填，同一事务复用关闭
// 归档服务直接关闭归档）/voluntary_action（自愿整改：记录决定后转入措施执行，不关单）/upgrade（升级为
// 发现项：category 翻 finding、original_category 保持观察项来源、编号与问题身份不变、升级理由必填——OBS-02）。
// 处置决定人/理由/时间写 disposition_by/reason/at 并记 observation_disposed 业务事件；决定记录后不提供反改
// （重开属 ARCH-04 后续受控流程）。仅 category=observation 且根因已批准的问题可处置（其余各 400 可读原因）；
// 问题不存在 404。
import { useDb } from '../../../db'
import { ClosureNotFound, ClosureRejected, disposeObservation } from '../../../utils/closure-service'
import { domainResult } from '../../../utils/http-errors'
import { requirePermission } from '../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'ledger.manage')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = body !== null && typeof body === 'object'
    ? { decision: body.decision, reason: body.reason }
    : {}
  return domainResult(() => disposeObservation(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: ClosureRejected,
    missing: ClosureNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
