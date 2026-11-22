// 金样本测试：真实 ORG（组织）分册，期望值来自独立真值源（Python spike（原型验证）基准 .scratch/spike-org-result.json）
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseIsmDocx } from '../server/utils/ism-parser'

const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'
const SPIKE_JSON = JSON.parse(readFileSync('.scratch/spike-org-result.json', 'utf-8')) as any[]

/** 全文件只解析一次，各用例共用（期望值仍来自独立基准文件） */
let golden: ReturnType<typeof parseIsmDocx> | null = null
const parseGolden = () => (golden ??= parseIsmDocx(readFileSync(GOLDEN_DOCX)))

describe('循环1：表格分类（解析器实测：正文顶层 80 表 = 77 条款主表 + 3 章节级表，其中 20 张主表带三档判据）', () => {
  it('分类计数与真实结构一致', async () => {
    const { stats } = await parseGolden()
    // 期望值依据：以 XML（可扩展标记语言）解析器实测，正文直接子节点含 80 张表；
    // 早期记的「100 表」是正则切分把主表内嵌的小表误计为顶层表所致
    expect(stats.tablesTotal).toBe(80)
    expect(stats.tablesMain).toBe(77)
    expect(stats.tablesMaturity).toBe(20)
    expect(stats.tablesOther).toBe(3)
    expect(stats.provisionCount).toBe(77)
  })
})

describe('循环2：首条 ORG 1.1.1 九字段（期望值 = spike 基准 JSON 独立真值）', () => {
  it('与 spike 基准首条 deep equal（含判据三档 9 条）', async () => {
    const { provisions } = await parseGolden()
    expect(provisions[0]).toEqual(SPIKE_JSON[0])
  })
})

describe('循环3：全量对拍（Node 实现 vs Python spike 基准）', () => {
  it('77 条与 spike 基准逐条 deep equal', async () => {
    const { provisions } = await parseGolden()
    expect(provisions.length).toBe(SPIKE_JSON.length)
    expect(provisions).toEqual(SPIKE_JSON)
  })

  it('四个数字达标（条款 77 / 完整率 100% / 残余 0 / 附件 0）', async () => {
    const { stats } = await parseGolden()
    expect(stats.provisionCount).toBe(77)
    expect(stats.fillRate).toBe(1)
    expect(stats.residualCount).toBe(0)
    expect(stats.annexCount).toBe(0)
    expect(stats.withMa).toBe(20)
  })

  it('[MA]（成熟度适用）↔ 判据逐条联动：有 [MA] 必有三档判据，有判据必有 [MA]', async () => {
    const { provisions } = await parseGolden()
    const bad = provisions.filter((p) => {
      const hasMa = p.markers.includes('[MA]')
      const hasTiers = !!p.maturity?.tiers?.length
      return hasMa !== hasTiers
    })
    expect(bad).toEqual([])
  })
})
