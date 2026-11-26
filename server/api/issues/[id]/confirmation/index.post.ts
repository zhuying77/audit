// 确认单的编制与内容维护（M3（里程碑 3，整改闭环）工单 02，CONFIRM-01）：POST /api/issues/[id]/confirmation。
// 分流：没有确认单 → 创建（初始内容由服务端从 issue 现值组装——CF（现场问题确认单）编号同时分配）；
// 已有 → 按 body 分派：action=sync（同步来源——ISSUE-04「未确认内容可受控同步」）；
// body.risk（风险调整——D3 仅签认前，两条路径：严重度/可能性重算、人工调整等级三列同写）；
// 其余（fact/departmentId/responsiblePersonId——受控补充事实与责任）。
// 需 confirmation.write（无权 403、未登录 401——权限闸在取 body 之前）；状态不符 400、问题或确认单不存在 404
// （报错走共用映射，原因放响应体 message）。端到端断言在工单 09 统一落。
import { useDb } from '../../../../db'
import {
  adjustRisk, createConfirmation, getConfirmationView, syncFromSource, updateContent,
  ConfirmationNotFound, ConfirmationRejected,
  type ConfirmationRiskPatch,
} from '../../../../utils/confirmation-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'confirmation.write')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const db = useDb()
  const now = new Date().toISOString()
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)

  return domainResult(() => {
    const existing = getConfirmationView(db, id)
    if (existing === null) {
      const created = createConfirmation(db, actor, id, now)
      return getConfirmationView(db, id) ?? created
    }
    if (body !== null && typeof body === 'object' && body.action === 'sync') {
      return syncFromSource(db, actor, id, now)
    }
    if (body !== null && typeof body === 'object' && body.risk !== undefined) {
      const risk = body.risk
      if (risk === null || typeof risk !== 'object') throw new ConfirmationRejected('风险调整入参（risk）必须是对象')
      return adjustRisk(db, actor, id, risk as ConfirmationRiskPatch, now)
    }
    return updateContent(db, actor, id, body ?? {}, now)
  }, {
    rejected: ConfirmationRejected,
    missing: ConfirmationNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 或其确认单不存在`,
  })
})
