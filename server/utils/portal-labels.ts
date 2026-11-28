// 门户的环节与动作词表（M4（里程碑 4，报告）工单 07）：待办的环节编码／显示名与已办动作的显示名。
// 单独成文件（照 issue-labels.ts 先例）——portal-service.ts 引用这一份，页面（app/pages/portal/）也直接
// 导入其中的常量做筛选选项；词表零依赖（不 import 数据库层），客户端打包安全——portal-service 本体
// 引 better-sqlite3（嵌入式单文件数据库驱动）等服务端模块，页面不能从它导入运行时值。

/** 待办的环节编码（筛选值；「其他」兜住映射表之外的未来事件——如实展示不丢弃） */
export type TodoStage =
  | 'plan_review' | 'checklist_review' | 'execution_dispatch' | 'submission_review'
  | 'confirmation_check' | 'root_approval' | 'extension_approval' | 'report_review' | 'other'

/** 环节编码 → 显示名（PORTAL-01 八类的系统侧对应：计划审批、检查单审批、检查实施、评估复核、问题确认、根因、整改〔延期〕、报告办理） */
export const TODO_STAGE_LABELS: Record<TodoStage, string> = {
  plan_review: '计划审批',
  checklist_review: '检查单审批',
  execution_dispatch: '检查实施（下发）',
  submission_review: '评估复核',
  confirmation_check: '确认单核对',
  root_approval: '根因审批',
  extension_approval: '延期审批',
  report_review: '报告审核',
  other: '其他环节',
}

/** 对象类型＋动作 → 环节（不在表内的组合归「其他」——展示不丢行） */
export function stageOf(objectType: string, action: string): TodoStage {
  if (objectType === 'audit_plan_batch' || objectType === 'audit_plan_entry' || objectType === 'plan_change') {
    return action === 'submitted' ? 'plan_review' : 'other'
  }
  if (objectType === 'checklist') return action === 'submitted' ? 'checklist_review' : 'other'
  if (objectType === 'checklist_execution') return action === 'dispatched' ? 'execution_dispatch' : 'other'
  if (objectType === 'execution_submission') return action === 'submitted' || action === 'review_returned' ? 'submission_review' : 'other'
  if (objectType === 'problem_confirmation') return action === 'submitted' || action === 'checked_returned' ? 'confirmation_check' : 'other'
  if (objectType === 'issue') return action === 'root_submitted' || action === 'root_returned' ? 'root_approval' : 'other'
  if (objectType === 'extension_request') return action === 'requested' ? 'extension_approval' : 'other'
  if (objectType === 'audit_report') return action === 'submitted' || action === 'returned' ? 'report_review' : 'other'
  return 'other'
}

/** 已办动作 → 显示名（本人办理动作的「结果」列；未登记的动作照原样显示编码） */
const ACTION_LABELS: Record<string, string> = {
  submitted: '提交',
  dispatched: '下发',
  withdrawn: '撤回',
  approved: '审批通过',
  review_approved: '复核通过',
  review_returned: '复核退回',
  checked_approved: '核对通过',
  checked_returned: '核对退回',
  signed: '签认生效',
  root_submitted: '提交根因',
  root_returned: '根因退回',
  root_approved: '根因审批通过',
  requested: '申请延期',
  extension_approved: '延期批准',
  extension_rejected: '延期驳回',
  returned: '审核退回',
  finalized: '办结（签署留痕）',
  created: '创建',
  reminded: '催办',
  overdue_detected: '逾期识别',
  overdue_escalated: '逾期升级',
  rescheduled: '调整排期',
  members_updated: '调整成员',
  owner_assigned: '分派负责人',
  published: '发布',
  synced: '更新标准检查单',
}

/** 业务事件动作的显示名 */
export function actionLabelOf(action: string): string {
  return ACTION_LABELS[action] ?? action
}
