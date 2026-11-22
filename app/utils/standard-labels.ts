// 条款的显示用标签与括注，供导入预览页与校核工作台共用

/**
 * 条款标记代码的中文括注。出处：GM / MA / SMS 取自需求说明书术语表；
 * ► 取自分册原文（「在 ISM 其他专业重复出现的条款」）。没有权威定义的代码原样显示，不作解释。
 */
export const MARKER_ZH: Record<string, string> = {
  '[MA]': '成熟度评估',
  '(GM)': '指导材料',
  '[SMS]': '安全管理体系',
  '►': '跨专业重复',
}
/** 可勾选的标记（解析器识别的全部标记） */
export const MARKER_OPTIONS = ['[MA]', '(GM)', '►', '[SMS]', '<AC>', '[PCO]']

export const markerLabel = (m: string) => (MARKER_ZH[m] ? `${m}（${MARKER_ZH[m]}）` : m)

export type Confidence = 'ok' | 'residual' | 'structural' | 'incomplete'

export function confidenceTag(c: string): { type: 'success' | 'warning' | 'danger' | 'info'; label: string } {
  if (c === 'ok') return { type: 'success', label: '正常' }
  if (c === 'residual') return { type: 'warning', label: '有残余' }
  if (c === 'structural') return { type: 'danger', label: '结构异常' }
  if (c === 'incomplete') return { type: 'danger', label: '必填缺失' }
  return { type: 'info', label: c || '未知' }
}

export type ReviewStatus = 'pending' | 'confirmed' | 'corrected'

export function reviewStatusTag(s: string): { type: 'info' | 'success' | 'warning'; label: string } {
  if (s === 'confirmed') return { type: 'success', label: '已确认' }
  if (s === 'corrected') return { type: 'warning', label: '已修正' }
  return { type: 'info', label: '待校核' }
}

export const natureLabel = (n: string | null) =>
  n === 'S' ? '强制（shall）' : n === 'RP' ? '建议（should）' : '未判定'
export const natureShort = (n: string | null) => (n === 'S' ? '强制' : n === 'RP' ? '建议' : '未判定')

export const fmtTime = (t: string | null | undefined) => (t ? t.slice(0, 19).replace('T', ' ') : '')
