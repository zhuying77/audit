// 金样本测试：真实 ORG（组织）分册，期望值来自独立真值源（Python spike（原型验证）基准 .scratch/spike-org-result.json）
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { parseIsmDocx, MARKER_CODES } from '../server/utils/ism-parser'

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

describe('循环2：首条 ORG（组织）1.1.1 九字段（期望值 = spike（原型验证）基准 JSON（JavaScript 对象表示法）独立真值）', () => {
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

  it('[MA]（成熟度适用）↔ 判据逐条联动：有 [MA]（成熟度适用）必有三档判据，有判据必有 [MA]（成熟度适用）', async () => {
    const { provisions } = await parseGolden()
    const bad = provisions.filter((p) => {
      const hasMa = p.markers.includes('[MA]')
      const hasTiers = !!p.maturity?.tiers?.length
      return hasMa !== hasTiers
    })
    expect(bad).toEqual([])
  })
})

// ---- 源文行：供校核台「左源文右解析值」对照 ----

/** 独立于被测代码的最小 XML（可扩展标记语言）实体解码（测试辅助） */
const decodeEntities = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/** 独立于被测代码的全文段落抽取：纯正则，不涉及表格切分 */
async function extractAllParagraphs() {
  const xml = await (await JSZip.loadAsync(readFileSync(GOLDEN_DOCX))).file('word/document.xml')!.async('string')
  return [...xml.matchAll(/<w:p(?:[ >][^>]*)?>[\s\S]*?<\/w:p>/g)]
    .map((m) => decodeEntities([...m[0].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join('')).trim())
    .filter(Boolean)
}

describe('源文行（校核台对照用）', () => {
  it('77 条都有源文行，键为显示编号（专业码 + 条款号）', async () => {
    const { provisions, sources } = await parseGolden()
    expect(Object.keys(sources)).toHaveLength(77)
    expect(Object.keys(sources)).toEqual(provisions.map((p) => `${p.discipline} ${p.code}`))
  })

  it('ORG（组织）1.1.1 的源文行共 48 行，含模板行与嵌套小表里的内容（期望值来自首次读文件的独立段落抽取）', async () => {
    const { sources } = await parseGolden()
    const lines = sources['ORG 1.1.1']
    expect(lines).toHaveLength(48)
    expect(lines[0]).toBe('ORG 1.1.1')
    // 标记之间原文用的是不换行空格（U+00A0）与空格混排，源文行原样保留
    expect(lines[1]).toMatch(/^The Operator shall have a management system.*\s\[MA\]\s\(GM\)\s►$/)
    // 5 行五选一 + 3 行审计行动 + 1 行「其他行动」模板
    expect(lines.filter((l) => l.startsWith('☐'))).toHaveLength(9)
    expect(lines[2]).toBe('☐ Documented and Implemented (Conformity)')
    expect(lines).toContain('Click or tap here to enter text.')
    expect(lines).toContain('Assessment Tool')
    expect(lines).toContain('Desired Outcome')
    expect(lines).toContain('Suitability Considerations')
    // 三档判据：档名、序号、文本各占一行。末档「Leading」的 C7–C9 原文（首次读文件时打印过）
    expect(lines.slice(-7)).toEqual([
      'Leading',
      'C7', expect.stringContaining('effective integration of all applicable management systems'),
      'C8', expect.stringContaining('process-based approach'),
      'C9', expect.stringContaining('Compliance/Quality Management System'),
    ])
  })

  it('源文行就是原文里的段落：每条的源文行按顺序、连续地出现在独立抽取的全文段落序列中', async () => {
    const allParas = await extractAllParagraphs()
    // 整篇非空段落数：与首次读文件时 Python 脚本独立抽取的行数一致
    expect(allParas).toHaveLength(2956)
    const { provisions, sources } = await parseGolden()
    let cursor = 0
    for (const p of provisions) {
      const lines = sources[`${p.discipline} ${p.code}`]
      const start = allParas.indexOf(lines[0], cursor)
      expect(start, `条款 ${p.code} 的首行应出现在前一条之后`).toBeGreaterThanOrEqual(cursor)
      expect(allParas.slice(start, start + lines.length)).toEqual(lines)
      cursor = start + lines.length
    }
  })

  it('解析结果的形状不受影响：条款数组仍与基准逐条一致', async () => {
    const { provisions } = await parseGolden()
    expect(provisions).toEqual(SPIKE_JSON)
  })

  it('组织分册没有带附件的条款（与此前实测的附件数 0 一致）', async () => {
    const { annexes, stats } = await parseGolden()
    expect(annexes).toEqual([])
    expect(stats.annexCount).toBe(0)
  })

  it('每条条款的解析值都能在它的原文行里找到：左源文与右解析值确实对应（全册 77 条逐字段）', async () => {
    const { provisions, sources } = await parseGolden()
    // 去掉私有区符号（源文件的修订标记，不是内容——解析器写入字段时同样去掉，2026-11-30）、行首的勾选框、
    // 标记代码，各种空白（含不换行空格）归一成一个空格
    const norm = (s: string) => MARKER_CODES.reduce((t, mk) => t.split(mk).join(' '), s.replace(/[\ue000-\uf8ff]/g, ''))
      .replace(/^\s*☐\s*/, '').replace(/\s+/g, ' ').trim()
    const problems: string[] = []
    for (const p of provisions) {
      const rawLines = sources[`${p.discipline} ${p.code}`]
      const src = rawLines.map(norm)
      const joinedSource = src.join(' ')
      // 先按「原文里的某一行」找；值由多行拼成时退而按拼接后的原文找
      const mustFind = (label: string, text: string | null | undefined) => {
        const t = norm(text ?? '')
        if (t && !src.some((line) => line.includes(t)) && !joinedSource.includes(t))
          problems.push(`${p.code} ${label}：在原文行里找不到「${t.slice(0, 50)}…」`)
      }
      const mustBeLine = (label: string, word: string) => {
        if (!src.includes(word)) problems.push(`${p.code} ${label}：原文行里没有独立的「${word}」`)
      }
      // 正文 = 条款号行之后、第一个勾选框行之前的原文行，去掉标记后拼接（位置按原始行定位，不能用归一化后的行）
      const firstBox = rawLines.findIndex((line) => line.replace(/^[\ue000-\uf8ff\s]+/, '').startsWith('☐'))
      if (firstBox < 2) problems.push(`${p.code} 正文：原文行里找不到其后的勾选框行`)
      else if (norm(rawLines.slice(1, firstBox).join(' ')) !== norm(p.text ?? '')) problems.push(`${p.code} 正文：与原文行拼接结果不一致`)
      p.actions.forEach((a, i) => mustFind(`审计行动第 ${i + 1} 项`, a))
      ;(p.guidance ?? '').split('\n').forEach((g, i) => mustFind(`指导材料第 ${i + 1} 段`, g))
      for (const t of p.maturity?.tiers ?? []) {
        mustBeLine('判据档名', t.level)
        for (const item of t.items) {
          mustBeLine('判据序号', item.seq)
          mustFind(`判据 ${item.seq}`, item.text)
        }
      }
      if (p.maturity) {
        mustFind('期望结果', p.maturity.desired)
        mustFind('适用性考虑', p.maturity.suitability)
      }
    }
    expect(problems).toEqual([])
  })
})
