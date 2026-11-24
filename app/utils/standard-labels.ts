// 条款的显示用标签与括注，供导入预览页与校核工作台共用。
// 类型直接复用服务端的定义（前端只取类型，不打包服务端代码），避免前后端各声明一套、口径走样。
export type { Confidence } from '~~/server/utils/import-service'
export type { ReviewStatus } from '~~/server/utils/review-service'
import type { Confidence } from '~~/server/utils/import-service'
import type { ReviewStatus } from '~~/server/utils/review-service'

/**
 * 条款标记代码的中文括注。出处是 ISM（IOSA 标准手册）说明分册的「Notes and Symbols」一节（2026-11-23 核实）：
 * [MA]（成熟度评估）、(GM)（指导材料）、[SMS]（安全管理体系）、[PCO]（并行符合性选项）；
 * ► 取自分册原文（「在其他专业重复出现的条款」）。
 * 另有一个 <AC>（含义未查明的标记代码）：只在 Ed17 的组织分册里出现过，Ed18 Rev1 的 11 个分册里一次都没有出现，也找不到定义，
 * 所以不在界面展示，解析器也不再识别。
 */
export const MARKER_ZH: Record<string, string> = {
  '[MA]': '成熟度评估',
  '(GM)': '指导材料',
  '[SMS]': '安全管理体系',
  '►': '跨专业重复',
  '[PCO]': '并行符合性选项',
}
/** 可勾选的标记（与解析器识别的标记代码一致） */
export const MARKER_OPTIONS = ['[MA]', '(GM)', '►', '[SMS]', '[PCO]']

export const markerLabel = (m: string) => (MARKER_ZH[m] ? `${m}（${MARKER_ZH[m]}）` : m)

export function confidenceTag(c: string): { type: 'success' | 'warning' | 'danger' | 'info'; label: string } {
  if (c === 'ok') return { type: 'success', label: '正常' }
  if (c === 'residual') return { type: 'warning', label: '有残余' }
  if (c === 'structural') return { type: 'danger', label: '结构异常' }
  if (c === 'incomplete') return { type: 'danger', label: '必填缺失' }
  return { type: 'info', label: c || '未知' }
}

export function reviewStatusTag(s: string): { type: 'info' | 'success' | 'warning'; label: string } {
  if (s === 'confirmed') return { type: 'success', label: '已确认' }
  if (s === 'corrected') return { type: 'warning', label: '已修正' }
  return { type: 'info', label: '待校核' }
}

export const natureLabel = (n: string | null) =>
  n === 'S' ? '强制（shall）' : n === 'RP' ? '建议（should）' : '未判定'

/** 性质的标签样式（颜色 + 短文案），供表格列等需要区分强制的紧凑场景；长文案用 natureLabel */
export function natureTag(n: string | null | undefined): { type: 'danger' | 'info'; label: string } {
  if (n === 'S') return { type: 'danger', label: '强制' }
  if (n === 'RP') return { type: 'info', label: '建议' }
  return { type: 'info', label: '未判定' }
}

export const fmtTime = (t: string | null | undefined) => (t ? t.slice(0, 19).replace('T', ' ') : '')

/**
 * 五选一勾选模板（条款库只读展示）：ISM（IOSA 标准手册）检查单的评估选项，审计执行时五选一勾选。
 * 对原件实测（2026-11-24）：77 条条款里 76 条该行五个选项文本与此模板完全一致；ORG（组织）1.6.1 源件
 * 把三个 Finding（发现项）印成 Observation（观察项），属源文件自身不一致（设计文档 §7.1 D8 已记载，
 * 用户裁定性质以正文措辞为准）——页面按本模板统一展示，不随源件偏差切换。
 * 解析器只校验该行段数（恰好 5 段）不逐字入库，所以界面察觉不了个别条款的文本差异（已知局限）。
 */
export const FIVE_CHOICES = [
  'Documented and Implemented (Conformity)',
  'Documented not Implemented (Finding)',
  'Implemented not Documented (Finding)',
  'Not Documented not Implemented (Finding)',
  'N/A',
]

/** 翻译状态（D3：演示版只入库英文原文，中文为空 + 「待翻译」；不引入演示翻译） */
export function translationLabel(status: string | null | undefined): string {
  return status === 'pending' || !status ? '待翻译' : status
}
