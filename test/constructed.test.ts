// 构造样本测试：按真实版式现场拼最小 OOXML（Office 开放 XML），覆盖规则分支。
// 真实版式（设计文档第 2 节）：条款主表前 6 行各 1 格；带成熟度评估的条款有第 7 行，仍只有 1 格，
// 格内依次是标题段「Assessment Tool」、嵌套小表（期望结果/适用性，2 行×2 格）、嵌套小表（三档判据，n 行×3 格）。
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { parseIsmDocx } from '../server/utils/ism-parser'

const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
const tc = (inner: string) => `<w:tc><w:tcPr/>${inner}</w:tc>`
const tr = (cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`
const tbl = (rows: string[]) => `<w:tbl><w:tblPr/><w:tblGrid/>${rows.join('')}</w:tbl>`
const FIVE = ['☐ Documented and Implemented (Conformity)', '☐ Documented not Implemented (Finding)',
  '☐ Implemented not Documented (Finding)', '☐ Not Documented not Implemented (Finding)', '☐ N/A']

/** 前 6 行：条款号 / 正文 / 五选一 / Comments（占位符包在内容控件里，与真实版式一致）/ Actions / Guidance */
function headRows(code: string, bodyText: string) {
  return [
    tr([tc(p(code))]),
    tr([tc(p(bodyText))]),
    tr([tc(FIVE.map(p).join(''))]),
    tr([tc(p('Auditor Comments') + '<w:sdt><w:sdtPr/><w:sdtContent>' + p('Click or tap here to enter text.') + '</w:sdtContent></w:sdt>')]),
    tr([tc(p('Auditor Actions') + p('☐ Do the audit thing.'))]),
    tr([tc(p('Guidance') + p('Refer to the IRM.'))]),
  ]
}
/** 第 7 行：标题段 + 嵌套小表（期望结果/适用性）+ 嵌套小表（三档判据） */
function maturityRow(desired: string, suitability: string, criteria: [string, string, string][] = [['Established', 'C1', 'Criterion one.']]) {
  const header = tbl([
    tr([tc(p('Desired Outcome')), tc(p(desired))]),
    tr([tc(p('Suitability Considerations')), tc(p(suitability))]),
  ])
  const tiers = tbl(criteria.map(([level, seq, text]) => tr([tc(level ? p(level) : ''), tc(p(seq)), tc(p(text))])))
  return tr([tc(p('Assessment Tool') + header + tiers + p(''))])
}

async function buildDocx(body: string) {
  const zip = new JSZip()
  zip.file('word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document><w:body>${body}<w:sectPr/></w:body></w:document>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

const parse = async (body: string) => parseIsmDocx(await buildDocx(body))
const main = (rows: string[]) => tbl([...rows])

describe('构造样本：规则分支（按真实版式）', () => {
  it('带成熟度评估的条款：期望结果、适用性、三档判据全部取自第 7 行内的嵌套小表', async () => {
    const { provisions, stats } = await parse(main([
      ...headRows('ORG 9.9.1', 'The Operator shall test. [MA]'),
      maturityRow('Outcome text.', 'Suitability text.', [
        ['Established', 'C1', 'Criterion one.'], ['', 'C2', 'Criterion two.'], ['Mature', 'C3', 'Criterion three.'],
      ]),
    ]))
    const prov = provisions[0]
    expect(prov.maturity).toEqual({
      desired: 'Outcome text.', suitability: 'Suitability text.',
      tiers: [
        { level: 'Established', items: [{ seq: 'C1', text: 'Criterion one.' }, { seq: 'C2', text: 'Criterion two.' }] },
        { level: 'Mature', items: [{ seq: 'C3', text: 'Criterion three.' }] },
      ],
    })
    expect(prov.residuals).toEqual([])
    expect(stats).toMatchObject({ tablesTotal: 1, tablesMain: 1, tablesMaturity: 1, tablesOther: 0 })
  })

  it('五选一只有 4 段 → 整块进残余，不静默丢失', async () => {
    const rows = headRows('ORG 9.9.2', 'The Operator shall test.')
    rows[2] = tr([tc(FIVE.slice(0, 4).map(p).join(''))])
    const { provisions, stats } = await parse(main(rows))
    expect(provisions[0].residuals).toHaveLength(4)
    expect(provisions[0].residuals[0].where).toMatch(/^结构异常 · 主表行3（五选一4段）$/)
    expect(stats.residualCount).toBe(4)
  })

  it('无判据条款（只有 6 行）→ 成熟度为空、RP（建议措施）性质、行动正常入库', async () => {
    const { provisions } = await parse(main(headRows('ORG 9.9.3', 'The Operator should test.')))
    const prov = provisions[0]
    expect(prov.maturity).toBeNull()
    expect(prov.nature).toBe('RP')
    expect(prov.actions).toEqual(['Do the audit thing.'])
    expect(prov.residuals).toHaveLength(0)
  })

  it('嵌套的判据小表里出现 1 格行 → 该行进残余', async () => {
    const header = tbl([
      tr([tc(p('Desired Outcome')), tc(p('Outcome text.'))]),
      tr([tc(p('Suitability Considerations')), tc(p('Suitability text.'))]),
    ])
    const tiers = tbl([
      tr([tc(p('Established')), tc(p('C1')), tc(p('Criterion one.'))]),
      tr([tc(p('只有一格的异常行'))]),
      tr([tc(''), tc(p('C2')), tc(p('Criterion two.'))]),
    ])
    const { provisions } = await parse(main([...headRows('ORG 9.9.4', 'The Operator shall test. [MA]'), tr([tc(p('Assessment Tool') + header + tiers)])]))
    const prov = provisions[0]
    expect(prov.maturity!.desired).toBe('Outcome text.')
    expect(prov.maturity!.tiers[0].items.map((i) => i.seq)).toEqual(['C1', 'C2'])
    expect(prov.residuals.map((r) => r.where)).toEqual(['结构异常 · 主表行7 嵌套表行2（1 格）'])
  })

  it('行动行首带私有区符号 → 剥离后正常入行动清单', async () => {
    const rows = headRows('ORG 9.9.5', 'The Operator shall test.')
    rows[4] = tr([tc(p('Auditor Actions') + p('\ue003 ☐ Special action with private glyph.'))])
    const { provisions } = await parse(main(rows))
    expect(provisions[0].actions).toEqual(['Special action with private glyph.'])
    expect(provisions[0].residuals).toHaveLength(0)
  })

  it('主表出现多格行（真实主表每行只有 1 格）→ 整行进残余', async () => {
    const rows = headRows('ORG 9.9.6', 'The Operator shall test.')
    rows.splice(4, 0, tr([tc(p('Strange')), tc(p('Two cells.'))]))
    const { provisions } = await parse(main(rows))
    expect(provisions[0].residuals.map((r) => r.line)).toEqual(['Strange', 'Two cells.'])
    expect(provisions[0].residuals[0].where).toMatch(/^结构异常 · 主表行5（2 格行）$/)
  })

  it('判据小表之后还有非空段落 → 进残余，不被悄悄丢弃', async () => {
    const header = tbl([tr([tc(p('Desired Outcome')), tc(p('Outcome text.'))]), tr([tc(p('Suitability Considerations')), tc(p('Suitability text.'))])])
    const tiers = tbl([tr([tc(p('Established')), tc(p('C1')), tc(p('Criterion one.'))])])
    const { provisions } = await parse(main([
      ...headRows('ORG 9.9.7', 'The Operator shall test. [MA]'),
      tr([tc(p('Assessment Tool') + header + tiers + p('Trailing note after the nested tables.'))]),
    ]))
    const prov = provisions[0]
    expect(prov.maturity!.tiers[0].items).toHaveLength(1)
    expect(prov.residuals).toEqual([{ where: '未识别 · 主表行7（Assessment Tool 栏多余内容）', line: 'Trailing note after the nested tables.' }])
  })

  it('XML 实体被解码：正文与判据里的 &amp; 输出为 &', async () => {
    const { provisions } = await parse(main([
      ...headRows('ORG 9.9.8', 'The Operator shall keep records &amp; review them. [MA]'),
      maturityRow('Outcome &amp; text.', 'Suitability text.', [['Established', 'C1', 'Criterion &amp; one.']]),
    ]))
    const prov = provisions[0]
    expect(prov.text).toBe('The Operator shall keep records & review them.')
    expect(prov.maturity!.desired).toBe('Outcome & text.')
    expect(prov.maturity!.tiers[0].items[0].text).toBe('Criterion & one.')
  })

  it('首行不是条款号的表（如 Applicability）不计入条款，只计入章节级表', async () => {
    const sectionTable = tbl([tr([tc(p('Applicability') + p('Section 1 addresses the organization.'))]), tr([tc(p('Second row.'))])])
    const { provisions, stats } = await parse(sectionTable + '<w:p>' + '<w:r><w:t>1.1 Management System Overview</w:t></w:r>' + '</w:p>' + main(headRows('ORG 1.1.1', 'The Operator shall test.')))
    expect(provisions).toHaveLength(1)
    expect(provisions[0].subsection).toBe('1.1 Management System Overview')
    expect(stats).toMatchObject({ tablesTotal: 2, tablesMain: 1, tablesOther: 1, residualCount: 0 })
  })

  it('Comments 占位符包在内容控件里 → 仍被识别为占位并跳过', async () => {
    const { provisions } = await parse(main(headRows('ORG 9.9.9', 'The Operator shall test.')))
    expect(provisions[0].residuals).toHaveLength(0)
  })

  it('不是 Word 文档（没有正文节点）→ 明确报错，而不是返回空结果', async () => {
    const zip = new JSZip()
    zip.file('word/document.xml', '<?xml version="1.0"?><other/>')
    await expect(parseIsmDocx(await zip.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/缺少正文节点/)
  })
})
