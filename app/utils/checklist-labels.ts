// 检查单界面的显示用标签，供标准检查单页（checklists.vue）与自制检查单列表页（custom-checklists.vue）、
// 详情页（custom-checklist-detail.vue）共用——原先三页各有一份同样的映射，收在这里一份
// （R18 规范轴建议 2＋R19 兜底评审建议 3，里程碑末专项清理；先例 standard-labels.ts）。

/** 版本状态的中文标签（schema 的状态词表）：列表页的状态筛选与「最新版本及状态」列、
 *  详情页的版本下拉与版本历史表共用 */
export const revisionStatusLabel: Record<string, string> = {
  effective: '生效', historical: '历史', draft: '草稿',
  under_review: '审批中', returned: '已退回', inactive: '已停用',
}

/** 检查单（整单）状态的中文标签（schema 的状态词表）：列表页的「状态」列与详情页头部共用 */
export const checklistStatusLabel: Record<string, string> = { active: '在用', inactive: '已停用', archived: '已归档' }
