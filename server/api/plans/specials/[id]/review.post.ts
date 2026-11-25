// 专项条目审批（工单 02）：独立审批——通过即写 approvedAt、状态 active；退回意见必填、可改后重提。
// 审批权限以条目上的流程快照为准；未登录 401、无权 403、不在权限表里的快照码拒绝。
import { eq } from 'drizzle-orm'
import { useDb } from '../../../../db'
import { auditPlanEntry } from '../../../../db/schema'
import { PlanNotFound, PlanRejected, reviewSpecialEntry } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanId, requirePlanReviewer } from '../../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '条目')
  const db = useDb()
  const [entry] = db.select({ workflowSnapshotJson: auditPlanEntry.workflowSnapshotJson })
    .from(auditPlanEntry).where(eq(auditPlanEntry.id, id)).limit(1).all()
  const actor = requirePlanReviewer(event, db, entry?.workflowSnapshotJson ?? null, { objectType: 'audit_plan_entry', objectId: id })
  const body = await readBody<{ decision?: unknown; comment?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => reviewSpecialEntry(db, actor, id, {
    decision: body.decision as 'approve' | 'return',
    comment: typeof body.comment === 'string' ? body.comment : null,
  }, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划条目 ${id} 不存在`,
  })
})
