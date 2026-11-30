// 报告封面的公司资料（注册期公司信息 → CR（符合性报告）公司资料快照）：字段表只有这一份，
// 定稿完整性校验、Word（微软文字处理格式）/PDF（便携文档格式）输出、页面表单共用。
// 2026-11-30 走查发现三处键名不一致：定稿校验要 companyName，Word 输出只认 nameZh/nameEn/shortName/address/contact，
// PDF 封面只读 nameZh/nameEn——按定稿要求填了公司名，PDF 封面却空着；页面又只能手写 JSON（JavaScript 对象表示法）。
// 现统一为下列键；旧写法 nameZh/nameEn 仍能读（legacy），保存时不改写已有键。

export interface CompanyInfoField {
  key: string
  zh: string
  en: string
  required?: boolean
  /** 早先的同义键（只读兼容） */
  legacy?: string[]
  placeholder?: string
}

export const COMPANY_INFO_FIELDS: CompanyInfoField[] = [
  { key: 'companyName', zh: '公司名称', en: 'Company Name', required: true, legacy: ['nameZh'], placeholder: '如 中国邮政航空有限责任公司' },
  { key: 'companyNameEn', zh: '英文名称', en: 'Company Name (English)', legacy: ['nameEn'], placeholder: '如 China Postal Airlines Co., Ltd.' },
  { key: 'airlineCode', zh: '航空公司代码', en: 'Airline Designator', legacy: ['shortName'], placeholder: '如 CF / CYZ' },
  { key: 'address', zh: '地址', en: 'Address', placeholder: '公司注册或运营地址' },
  { key: 'contact', zh: '联系人与联系方式', en: 'Contact', placeholder: '如 质量审计部 张三 025-xxxxxxxx' },
]

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim())

/** 某字段的取值（先新键、再旧同义键） */
export function companyFieldValue(company: Record<string, unknown>, field: CompanyInfoField): string {
  for (const key of [field.key, ...(field.legacy ?? [])]) {
    const v = text(company[key])
    if (v) return v
  }
  return ''
}

/** 封面用公司名：英文报告优先英文名称，中文报告优先公司名称；都没有为空串 */
export function companyNameOf(company: Record<string, unknown>, language: 'zh' | 'en' = 'zh'): string {
  const name = companyFieldValue(company, COMPANY_INFO_FIELDS[0]!)
  const nameEn = companyFieldValue(company, COMPANY_INFO_FIELDS[1]!)
  return language === 'en' ? nameEn || name : name || nameEn
}

/** 定稿完整性：公司名称（含旧同义键）必须有值 */
export function hasCompanyName(company: Record<string, unknown>): boolean {
  return companyFieldValue(company, COMPANY_INFO_FIELDS[0]!) !== ''
}

/** 展示行：已知字段按固定顺序带标签，其余键（早先手写的）原样附在后面；空值不列 */
export function companyDisplayLines(company: Record<string, unknown>, language: 'zh' | 'en' = 'zh'): string[] {
  const known = new Set(COMPANY_INFO_FIELDS.flatMap((f) => [f.key, ...(f.legacy ?? [])]))
  const lines: string[] = []
  for (const f of COMPANY_INFO_FIELDS) {
    const v = companyFieldValue(company, f)
    if (v) lines.push(`${language === 'en' ? f.en : f.zh}${language === 'en' ? ': ' : '：'}${v}`)
  }
  for (const [k, v] of Object.entries(company)) {
    if (!known.has(k) && text(v)) lines.push(`${k}${language === 'en' ? ': ' : '：'}${text(v)}`)
  }
  return lines
}

/** 表单保存：把表单值并回原对象（空值删键；旧同义键在新键有值时移除，避免两处不一致） */
export function mergeCompanyForm(original: Record<string, unknown>, form: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...original }
  for (const f of COMPANY_INFO_FIELDS) {
    const v = (form[f.key] ?? '').trim()
    for (const legacy of f.legacy ?? []) delete out[legacy]
    if (v) out[f.key] = v
    else delete out[f.key]
  }
  return out
}
