// 八个专业分册的代码与中文名（单一出处，2026-11-23 评审 R04 建议）：解析器、PDF 交叉校验、发布入库共用。
// CAB（客舱）按 ITEM-05 口径带不适用标记，由发布入库时写入 standard_discipline.not_applicable。
export const DISCIPLINE_CODES = ['ORG', 'FLT', 'DSP', 'CAB', 'MNT', 'GRH', 'CGO', 'SEC'] as const

export const DISCIPLINE_NAMES: Record<string, string> = {
  ORG: '组织与管理', FLT: '飞行', DSP: '签派', CAB: '客舱',
  MNT: '维修', GRH: '地面保障', CGO: '货运', SEC: '安保',
}
