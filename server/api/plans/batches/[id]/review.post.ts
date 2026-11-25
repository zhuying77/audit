// 整批审批（工单 02）：通过（批次状态保持 under_review——「审批已通过」以审批业务事件判定）或退回（意见必填）。
// 审批权限以批次上的流程快照为准（首节点的权限码，planApprovePermissionOf——快照为空退回读当前生效配置）；
// 未登录 401、无权 403、不在权限表里的快照码拒绝（不给兜底放行）。
import { eq } from 'drizzle-orm'
import { useDb } from '../../../../db'
import { auditPlanBatch } from '../../../../db/schema'
import { PlanNotFound, PlanRejected, reviewBatch } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanId, requirePlanReviewer } from '../../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '批次')
  const db = useDb()
  const [batch] = db.select({ workflowSnapshotJson: auditPlanBatch.workflowSnapshotJson })
    .from(auditPlanBatch).where(eq(auditPlanBatch.id, id)).limit(1).all()
  const actor = requirePlanReviewer(event, db, batch?.workflowSnapshotJson ?? null, { objectType: 'audit_plan_batch', objectId: id })
  const body = await readBody<{ decision?: unknown; comment?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => reviewBatch(db, actor, id, {
    decision: body.decision as 'approve' | 'return',
    comment: typeof body.comment === 'string' ? body.comment : null,
  }, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划批次 ${id} 不存在`,
  })
})
