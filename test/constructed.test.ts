// 构造样本测试：按真实版式现场拼最小 OOXML（Office 开放 XML（可扩展标记语言）格式），覆盖规则分支。
// 真实版式（设计文档第 2 节）：条款主表前 6 行各 1 格；带成熟度评估的条款有第 7 行，仍只有 1 格，
// 格内依次是标题段「Assessment Tool」、嵌套小表（期望结果/适用性，2 行×2 格）、嵌套小表（三档判据，n 行×3 格）。
import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { parseIsmDocx } from '../server/utils/ism-parser'
import { FIVE, buildDocx, drawing, headRows, main, maturityRow, p, tc, tbl, tr } from './helpers/docx-fixture'

const parse = async (body: string) => parseIsmDocx(await buildDocx(body))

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

  it('XML（可扩展标记语言）实体被解码：正文与判据里的 &amp; 输出为 &', async () => {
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

  it('条款主表里含图片或嵌入对象 → 标记为含附件，并进残余清单提示人工核对；九字段照常解析', async () => {
    const rows = headRows('ORG 9.9.10', 'The Operator shall test.')
    rows[5] = tr([tc(p('Guidance') + p('Refer to the IRM.') + drawing())])
    const { provisions, annexes, stats } = await parse(main(rows))
    expect(annexes).toEqual(['ORG 9.9.10'])
    expect(stats.annexCount).toBe(1)
    expect(provisions[0]).toMatchObject({
      text: 'The Operator shall test.', nature: 'S', guidance: 'Refer to the IRM.',
      residuals: [{ where: '附件 · 条款主表（含图片或嵌入对象）', line: expect.stringContaining('含附件') }],
    })
  })

  it('残余行保留全文，不截断（人工补录时要把这一行原样填进字段）', async () => {
    const long = `Trailing note. ${'This sentence is part of the same residual line. '.repeat(6)}`.trim()
    expect(long.length).toBeGreaterThan(150)
    const header = tbl([tr([tc(p('Desired Outcome')), tc(p('Outcome text.'))]), tr([tc(p('Suitability Considerations')), tc(p('Suitability text.'))])])
    const tiers = tbl([tr([tc(p('Established')), tc(p('C1')), tc(p('Criterion one.'))])])
    const { provisions } = await parse(main([
      ...headRows('ORG 9.9.11', 'The Operator shall test. [MA]'),
      tr([tc(p('Assessment Tool') + header + tiers + p(long))]),
    ]))
    expect(provisions[0].residuals.map((r) => r.line)).toEqual([long])
  })

  // ---- 2026-11-30 核对 Ed18 Rev1 八册后补的三条规则 ----

  it('条款号格行首带私有区符号（源文件修订标记）→ 仍识别为条款，不当成章节级表丢掉', async () => {
    const rows = headRows('ORG 9.9.20', 'The Operator shall test.')
    rows[0] = tr([tc(p('\ue003 \ue003ORG 9.9.20'))])
    const { provisions, stats } = await parse(main(rows))
    expect(provisions.map((x) => x.code)).toEqual(['9.9.20'])
    expect(stats.tablesOther).toBe(0)
    expect(provisions[0].residuals).toHaveLength(0)
  })

  it('正文格内嵌的适用性表 → 按行列写在正文之后，不报残余；性质与标记只看正文段落', async () => {
    const ca = tbl([
      tr([tc(p('Conformance Applicability'))]),
      tr([tc(p('Specific to Aircraft Type')), tc(p('Included in Recurrent Training'))]),
      tr([tc(p('Yes*')), tc(p('Yes (every 24 months)'))]),
      tr([tc(p('* Footnote that should apply.'))]),
    ])
    const rows = headRows('CAB 9.9.21', 'The Operator shall train cabin crew. (GM)')
    rows[1] = tr([tc(p('The Operator shall train cabin crew. (GM)') + ca)])
    const { provisions, stats } = await parse(main(rows))
    const prov = provisions[0]
    expect(prov.residuals).toEqual([])
    expect(prov.nature).toBe('S')
    expect(prov.markers).toEqual(['(GM)'])
    expect(prov.text).toBe([
      'The Operator shall train cabin crew.',
      'Conformance Applicability',
      '| Specific to Aircraft Type | Included in Recurrent Training |',
      '| Yes* | Yes (every 24 months) |',
      '* Footnote that should apply.',
    ].join('\n'))
    expect(stats.embeddedTables).toBe(1)
  })

  it('指导材料格内嵌的说明表 → 与前后段落按原文顺序写入指导材料；段首的私有区符号去掉', async () => {
    const table = tbl([
      tr([tc(p('System')), tc(p('Location')), tc(p('Description'))]),
      tr([tc(p('Shared')), tc(p('(i)')), tc(p('Shared between PIC and FOO.'))]),
    ])
    const rows = headRows('DSP 9.9.22', 'The Operator shall delegate.')
    rows[5] = tr([tc(p('Guidance') + p('Before the table.') + table + p('\ue003 After the table.'))])
    const { provisions } = await parse(main(rows))
    expect(provisions[0].residuals).toEqual([])
    expect(provisions[0].guidance).toBe([
      'Before the table.',
      '| System | Location | Description |',
      '| Shared | (i) | Shared between PIC and FOO. |',
      'After the table.',
    ].join('\n'))
  })

  it('不是 Word 文档（没有正文节点）→ 明确报错，而不是返回空结果', async () => {
    const zip = new JSZip()
    zip.file('word/document.xml', '<?xml version="1.0"?><other/>')
    await expect(parseIsmDocx(await zip.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/缺少正文节点/)
  })
})
