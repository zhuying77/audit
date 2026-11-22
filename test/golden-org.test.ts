// 金样本测试：真实 ORG（组织）分册，期望值来自独立真值源（Python spike（原型验证）基准 .scratch/spike-org-result.json）
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseIsmDocx } from '../server/utils/ism-parser'

const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'
const SPIKE_JSON = JSON.parse(readFileSync('.scratch/spike-org-result.json', 'utf-8')) as any[]

async function parseGolden() {
  return parseIsmDocx(readFileSync(GOLDEN_DOCX))
}

describe('循环1：表格分类（spike 实证：100 表 = 77 主表 + 20 判据表 + 3 章节级表）', () => {
  it('分类计数与 spike 一致', async () => {
    const { stats } = await parseGolden()
    expect(stats.tablesTotal).toBe(100)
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
