// 构造样本测试：覆盖规则分支（五选一异常/无判据条款/判据表格数异常/私有区符号行）
// 样本用 JSZip 现场拼最小 OOXML（Office 开放 XML），独立于真实文件
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { parseIsmDocx } from '../server/utils/ism-parser'

const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
const tr = (cells: string[]) => `<w:tr>${cells.map((c) => `<w:tc>${c}</w:tc>`).join('')}</w:tr>`
const tbl = (rows: string[]) => `<w:tbl>${rows.join('')}</w:tbl>`
const FIVE = ['☐ Documented and Implemented (Conformity)', '☐ Documented not Implemented (Finding)',
  '☐ Implemented not Documented (Finding)', '☐ Not Documented not Implemented (Finding)', '☐ N/A']

async function buildDocx(body: string) {
  const zip = new JSZip()
  zip.file('word/document.xml',
    `<?xml version="1.0"?><w:document><w:body>${body}</w:body></w:document>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

const mainRows = (code: string, bodyText: string) => [
  tr([p(code)]),
  tr([p(bodyText)]),
  tr([FIVE.map(p).join('')]), // 真实结构：五选一 5 段同处一格
  tr([p('Auditor Comments') + p('Click or tap here to enter text.')]),
  tr([p('Auditor Actions') + p('☐ Do the audit thing.')]),
  tr([p('Guidance') + p('Refer to the IRM.')]),
]

describe('构造样本：规则分支', () => {
  it('五选一只有 4 段 → 整块进残余，不静默丢失', async () => {
    const rows = mainRows('ORG 9.9.1', 'The Operator shall test.')
    rows[2] = tr([FIVE.slice(0, 4).map(p).join('')]) // 破坏：删一段
    const { provisions, stats } = await parseIsmDocx(await buildDocx(tbl(rows)))
    expect(provisions).toHaveLength(1)
    expect(provisions[0].residuals).toHaveLength(4)
    expect(provisions[0].residuals[0].where).toContain('五选一异常4段')
    expect(stats.residualCount).toBe(4)
  })

  it('无判据条款 → maturity 为空、RP（建议措施）性质、行动正常入库', async () => {
    const { provisions } = await parseIsmDocx(
      await buildDocx(tbl(mainRows('ORG 9.9.2', 'The Operator should test.'))))
    const prov = provisions[0]
    expect(prov.maturity).toBeNull()
    expect(prov.nature).toBe('RP')
    expect(prov.actions).toEqual(['Do the audit thing.'])
    expect(prov.residuals).toHaveLength(0)
  })

  it('主表出现非判据头部的多格行 → 整行进残余（多格）', async () => {
    const rows = mainRows('ORG 9.9.5', 'The Operator shall test.')
    rows.splice(4, 0, tr([p('Strange'), p('Two cells not a header.')])) // 非判据头部的两格行
    const { provisions } = await parseIsmDocx(await buildDocx(tbl(rows)))
    expect(provisions[0].residuals.some((r) => r.where.includes('多格'))).toBe(true)
  })

  it('判据表出现 1 格行 → 该行进残余（格数异常）', async () => {
    const rows = [...mainRows('ORG 9.9.3', 'The Operator shall test. [MA]'),
      tr([p('Assessment ToolDesired Outcome'), p('Outcome text.')]),
      tr([p('Suitability Considerations'), p('Suitability text.')])]
    const judy = tbl([
      tr([p('Established'), p('C1'), p('Criterion one.')]),
      tr([p('只有一格的异常行')]),
      tr([p(''), p('C2'), p('Criterion two.')]),
    ])
    const { provisions } = await parseIsmDocx(await buildDocx(tbl(rows) + judy))
    const prov = provisions[0]
    expect(prov.maturity!.desired).toBe('Outcome text.')
    expect(prov.maturity!.tiers[0].items.map((i) => i.seq)).toEqual(['C1', 'C2'])
    expect(prov.residuals.some((r) => r.where.includes('格数异常'))).toBe(true)
  })

  it('行动行首带私有区符号 → 剥离后正常入行动清单', async () => {
    const rows = mainRows('ORG 9.9.4', 'The Operator shall test.')
    rows[4] = tr([p('Auditor Actions') + p('\ue003 ☐ Special action with private glyph.')])
    const { provisions } = await parseIsmDocx(await buildDocx(tbl(rows)))
    expect(provisions[0].actions).toEqual(['Special action with private glyph.'])
    expect(provisions[0].residuals).toHaveLength(0)
  })
})
