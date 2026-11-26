// 组织树的扁平化工具（M2（里程碑 2，计划与执行）里程碑末专项清理）：年度计划页与跟踪页的
// 「被审计单位」筛选候选原先各有一份扁平化（R15 判断题），收在这一份（先例 checklist-labels.ts）。
// 类型复用服务端的 OrgNode（前端只取类型，不打包服务端代码）。
import type { OrgNode } from '~~/server/utils/user-service'

/** 深度优先摊平组织树（保持先序）；不过滤状态——各页按需自己过滤 */
export function flattenOrgs(nodes: OrgNode[], out: OrgNode[] = []): OrgNode[] {
  for (const node of nodes) {
    out.push(node)
    flattenOrgs(node.children, out)
  }
  return out
}
