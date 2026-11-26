// 条目的变更记录与变更历史时间线（工单 03）：GET /api/plans/entries/[id]/changes。
// 返回 { changes: 调减申请清单, history: 聚合时间线（条目＋变更单＋任务＋实例的全部变更业务事件） }。
// 读接口只要登录（时间线对全体登录用户可见——演示得分点「变更历史追溯」）。
import { useDb } from '../../../../../db'
import { PlanNotFound, entryChangeHistory, listChanges } from '../../../../../utils/plan-service'
import { domainResult } from '../../../../../utils/http-errors'
import { requireLogin } from '../../../../../utils/permission-service'
import { requirePlanId } from '../../../../../utils/plan-http'

export default defineEventHandler((event) => {
  // 闸序与其余计划读接口统一：先登录后取 id（R21（第 21 轮）兜底——此前 id 在前，未登录＋非法 id 会得 400 而非 401）
  requireLogin(event)
  const id = requirePlanId(event, '条目')
  const db = useDb()
  return domainResult(() => ({
    changes: listChanges(db, id),
    history: entryChangeHistory(db, id),
  }), {
    missing: PlanNotFound,
    missingMessage: `计划条目 ${id} 不存在`,
  })
})
