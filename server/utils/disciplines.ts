// 八个专业分册的代码与中文名（单一出处，2026-11-23 评审 R04 建议）：发布入库与 PDF（便携文档格式）交叉校验共用；解析器按正文自带的代码工作，不引用本清单。
// CAB（客舱）按 ITEM-05 口径带不适用标记，由发布入库时写入 standard_discipline.not_applicable。
export const DISCIPLINE_CODES = ['ORG', 'FLT', 'DSP', 'CAB', 'MNT', 'GRH', 'CGO', 'SEC'] as const

export type DisciplineCode = (typeof DISCIPLINE_CODES)[number]

/** 适用专业（货运七专业——CAB（客舱）不适用，ITEM-05 口径）：注册期与报告取数等缺省范围的单一出处
 *  （M4（里程碑 4，报告）工单 02 R07（第 7 轮）判断题②收拢——此前 plan-service、registration-period-service、
 *  cr-selection-engine 各有一份私有/导出副本；导出唯一化后无 Nuxt（Vue（渐进式前端框架）官方全栈框架）
 *  自动导入重名冲突） */
export const APPLICABLE_DISCIPLINES = DISCIPLINE_CODES.filter((code) => code !== 'CAB')

/** 键与 DISCIPLINE_CODES 锁定：新增分册时编译器强制补中文名（穷举） */
export const DISCIPLINE_NAMES: Record<DisciplineCode, string> = {
  ORG: '组织与管理', FLT: '飞行', DSP: '签派', CAB: '客舱',
  MNT: '维修', GRH: '地面保障', CGO: '货运', SEC: '安保',
}

/**
 * 专业显示名（T5 评审 R06 建议：查询侧三处回退口径收拢至此）：standard_discipline 字典行优先，
 * 字典没落行时退回分册码表，再不行给原码——不猜、不静默改名。
 */
export function disciplineDisplayName(code: string, fromDictionary: string | null | undefined): string {
  return fromDictionary ?? DISCIPLINE_NAMES[code as DisciplineCode] ?? code
}
