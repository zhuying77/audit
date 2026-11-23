// 八个专业分册的代码与中文名（单一出处，2026-11-23 评审 R04 建议）：发布入库与 PDF（便携文档格式）交叉校验共用；解析器按正文自带的代码工作，不引用本清单。
// CAB（客舱）按 ITEM-05 口径带不适用标记，由发布入库时写入 standard_discipline.not_applicable。
export const DISCIPLINE_CODES = ['ORG', 'FLT', 'DSP', 'CAB', 'MNT', 'GRH', 'CGO', 'SEC'] as const

export type DisciplineCode = (typeof DISCIPLINE_CODES)[number]

/** 键与 DISCIPLINE_CODES 锁定：新增分册时编译器强制补中文名（穷举） */
export const DISCIPLINE_NAMES: Record<DisciplineCode, string> = {
  ORG: '组织与管理', FLT: '飞行', DSP: '签派', CAB: '客舱',
  MNT: '维修', GRH: '地面保障', CGO: '货运', SEC: '安保',
}
