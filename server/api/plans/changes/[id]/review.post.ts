// 调减审批（工单 03）：POST /api/plans/changes/[id]/review。通过即在同一事务应用（行转 reduced、
// 未填写实例退出实施队列、条目全部调减时转 reduced、写 appliedAt）；退回意见必填。
// 审批权限以变更单上的流程快照为准（requirePlanReviewer——照工单 02 的审批接口做法）；
// 未登录 401、无权 403、不在权限表里的快照码拒绝。
import { eq } from 'drizzle-orm'
import { readBody } from 'h3'
import { useDb } from '../../../../db'
import { planChange } from '../../../../db/schema'
import { PlanNotFound, PlanRejected, reviewReduction } from '../../../../utils/plan-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePlanId, requirePlanReviewer } from '../../../../utils/plan-http'

export default defineEventHandler(async (event) => {
  const id = requirePlanId(event, '变更单')
  const db = useDb()
  const [change] = db.select({ workflowSnapshotJson: planChange.workflowSnapshotJson })
    .from(planChange).where(eq(planChange.id, id)).limit(1).all()
  const actor = requirePlanReviewer(event, db, change?.workflowSnapshotJson ?? null, { objectType: 'plan_change', objectId: id })
  const body = await readBody<{ decision?: unknown; comment?: unknown }>(event).catch(() => null) ?? {}
  return domainResult(() => reviewReduction(db, actor, id, {
    decision: body.decision as 'approve' | 'return',
    comment: typeof body.comment === 'string' ? body.comment : null,
  }, new Date().toISOString()), {
    rejected: PlanRejected,
    missing: PlanNotFound,
    missingMessage: `计划变更单 ${id} 不存在`,
  })
})
