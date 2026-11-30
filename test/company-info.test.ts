// 公司资料字段表（shared/utils/company-info.ts）：定稿校验、Word（微软文字处理格式）/PDF（便携文档格式）封面与页面表单共用。
// 2026-11-30 走查发现三处键名不一致（定稿要 companyName、Word 只认 nameZh 等、PDF 封面只读 nameZh/nameEn），统一后补此测试。
import { describe, expect, it } from 'vitest'
import { companyDisplayLines, companyNameOf, hasCompanyName, mergeCompanyForm } from '../shared/utils/company-info'

describe('公司资料字段表', () => {
  it('公司名称必填判定兼容旧键 nameZh；空白不算有值', () => {
    expect(hasCompanyName({ companyName: '中国邮政航空有限责任公司' })).toBe(true)
    expect(hasCompanyName({ nameZh: '中国邮政航空有限责任公司' })).toBe(true)
    expect(hasCompanyName({ companyName: '  ' })).toBe(false)
    expect(hasCompanyName({ certificate: 'AOC' })).toBe(false)
  })

  it('封面公司名：英文报告优先英文名称，中文报告优先公司名称，缺一方时互补', () => {
    const both = { companyName: '中国邮政航空有限责任公司', companyNameEn: 'China Postal Airlines Co., Ltd.' }
    expect(companyNameOf(both, 'en')).toBe('China Postal Airlines Co., Ltd.')
    expect(companyNameOf(both, 'zh')).toBe('中国邮政航空有限责任公司')
    expect(companyNameOf({ companyName: '邮航' }, 'en')).toBe('邮航')
    expect(companyNameOf({ nameEn: 'CPA' }, 'zh')).toBe('CPA')
    expect(companyNameOf({}, 'zh')).toBe('')
  })

  it('展示行：已知字段按固定顺序带中英文标签，其余键原样附后，空值不列', () => {
    const company = { address: '南京', companyName: '邮航', certificate: 'AOC 演示', contact: '' }
    expect(companyDisplayLines(company, 'zh')).toEqual(['公司名称：邮航', '地址：南京', 'certificate：AOC 演示'])
    expect(companyDisplayLines(company, 'en')).toEqual(['Company Name: 邮航', 'Address: 南京', 'certificate: AOC 演示'])
  })

  it('表单并回：空值删键、旧同义键移除、其他键保留', () => {
    const merged = mergeCompanyForm({ nameZh: '旧名', certificate: 'AOC' }, { companyName: '新名', companyNameEn: '', airlineCode: 'CF', address: '', contact: '' })
    expect(merged).toEqual({ companyName: '新名', airlineCode: 'CF', certificate: 'AOC' })
  })
})
