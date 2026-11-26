// 执行实例与审计任务状态的中文标签（schema 的状态词表）——单一来源。
// 原先服务端三处（execution-service / task-dispatch-service / tracking-service，另 submission-service 的
// 复核拒绝原因里还有一份内联）与页面两处（monthly.vue / tracking.vue）各抄一份，收在这里一份
// （R11（第 11 轮）/R13（第 13 轮）/R15（第 15 轮） 判断题，里程碑末专项清理；先例 app/utils/checklist-labels.ts）。
// 本文件保持零依赖（不引 schema 与其他服务），服务端与页面都可安全导入（同 disciplines.ts 的口径）。

/** 执行实例（checklist_execution.status）的中文标签：服务端视图的 statusLabel、拒绝原因与页面展示共用 */
export const executionStatusLabel = (status: string): string =>
  ({ not_started: '未开始', filling: '填写中', submitted: '已提交', returned: '退回补充', approved: '已复核', withdrawn: '已撤回' })[status] ?? status

/** 审计任务（audit_task.status）的中文标签：任务详情视图的 statusLabel 与页面展示共用 */
export const taskStatusLabel = (status: string): string =>
  ({ preparing: '排期准备', dispatched: '已下发', in_progress: '进行中', completed: '已完成', withdrawn: '已撤回' })[status] ?? status
