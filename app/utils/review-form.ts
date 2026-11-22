// 校核工作台的表单模型：与接口的九字段结构互转
import type { ResidualTarget } from '~~/server/utils/review-service'
import type { Provision } from '~~/server/utils/ism-parser'

export interface TierForm { level: string; items: { seq: string; text: string }[] }
export interface MaturityForm { desired: string; suitability: string; tiers: TierForm[] }
export interface ProvisionForm {
  subsection: string
  text: string
  nature: 'S' | 'RP' | ''
  markers: string[]
  actions: string[]
  guidance: string
  maturity: MaturityForm | null
}

/** 接口的条款 → 可编辑表单（空值统一成空串，数组与对象都取副本，避免改到已加载的数据） */
export function toForm(p: Provision): ProvisionForm {
  return {
    subsection: p.subsection ?? '',
    text: p.text ?? '',
    nature: p.nature ?? '',
    markers: [...p.markers],
    actions: [...p.actions],
    guidance: p.guidance ?? '',
    maturity: p.maturity
      ? {
          desired: p.maturity.desired ?? '',
          suitability: p.maturity.suitability ?? '',
          tiers: p.maturity.tiers.map((t) => ({ level: t.level, items: t.items.map((i) => ({ seq: i.seq, text: i.text })) })),
        }
      : null,
  }
}

/** 表单 → 提交给接口的修正值；是否齐全由服务端校验 */
export function toProvision(f: ProvisionForm) {
  return {
    subsection: f.subsection, text: f.text, nature: f.nature || null,
    markers: f.markers, actions: f.actions, guidance: f.guidance, maturity: f.maturity,
  }
}

export const emptyMaturity = (): MaturityForm => ({ desired: '', suitability: '', tiers: [] })

/** 残余可以补录到哪些字段（与服务端的补录目标一一对应） */
export const RESIDUAL_TARGET_OPTIONS: { value: ResidualTarget; label: string }[] = [
  { value: 'text', label: '正文' },
  { value: 'actions', label: '审计行动' },
  { value: 'guidance', label: '指导材料' },
  { value: 'desired', label: '期望结果' },
  { value: 'suitability', label: '适用性考虑' },
  { value: 'criteria', label: '成熟度判据' },
]
