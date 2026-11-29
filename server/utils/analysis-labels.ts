// 数据分析看板的词表与常量（M4（里程碑 4，报告）工单 08）——零依赖单文件（不引 schema 与其他服务），
// 服务端统计服务（analysis-service.ts）与页面（app/pages/portal/analysis.vue）共用同一份；
// 先例 server/utils/issue-labels.ts（页面经 ~~/server/utils 直导——页面不能从引数据库层的服务导
// 运行时值，否则 better-sqlite3 会进客户端打包）。

/** 审计类型（计划条目 audit_type）的显示文案——每次出现都带中文括注（写作规范） */
export const AUDIT_TYPE_LABELS: Record<string, string> = {
  FA: 'FA（全面审计）',
  SA: 'SA（系统审计）',
  SP: 'SP（专项审计）',
  AO: 'AO（航站外委审计）',
  AI: 'AI（驻站机构审计）',
}

/** 检查项来源（assessment.source_type）的显示文案——口径与台账页一致（标准项/内部项/临时项） */
export const SOURCE_TYPE_LABELS: Record<string, string> = {
  standard: '标准项',
  internal: '内部项',
  temporary: '临时项',
}

/** 覆盖归类的显示文案（沿用 CR（符合性报告）取数引擎 CrCoverageItem.category 的三态） */
export const COVERAGE_CATEGORY_LABELS: Record<string, string> = {
  audited_applicable: '已审适用',
  valid_not_applicable: '有效不适用',
  uncovered: '未覆盖',
}

/** TOP10（前十）面板的固定标注（确认记录第 17 项——结果恒带，页面与导出口径头同用这一份） */
export const REPEAT_CANDIDATE_NOTICE = '重复候选——不据此推断事实或根因相同'

/** 关闭率分母为零时的显示标记（ANALYSIS-06——不显示 0% 或 100%） */
export const NO_CLOSING_SAMPLE_LABEL = '—（无问题样本）'
