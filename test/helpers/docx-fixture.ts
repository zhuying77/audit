// 测试辅助：按真实版式现场拼最小 OOXML（Office 开放 XML（可扩展标记语言）格式）文档。
// 真实版式（设计文档第 2 节）：条款主表前 6 行各 1 格；带成熟度评估的条款有第 7 行，仍只有 1 格，
// 格内依次是标题段「Assessment Tool」、嵌套小表（期望结果/适用性，2 行×2 格）、嵌套小表（三档判据，n 行×3 格）。
import JSZip from 'jszip'

export const FIVE = ['☐ Documented and Implemented (Conformity)', '☐ Documented not Implemented (Finding)',
  '☐ Implemented not Documented (Finding)', '☐ Not Documented not Implemented (Finding)', '☐ N/A']

export const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
export const tc = (inner: string) => `<w:tc><w:tcPr/>${inner}</w:tc>`
export const tr = (cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`
export const tbl = (rows: string[]) => `<w:tbl><w:tblPr/><w:tblGrid/>${rows.join('')}</w:tbl>`

/** 前 6 行：条款号 / 正文 / 五选一 / Comments（占位符包在内容控件里，与真实版式一致）/ Actions / Guidance */
export function headRows(code: string, bodyText: string) {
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
export function maturityRow(desired: string, suitability: string, criteria: [string, string, string][] = [['Established', 'C1', 'Criterion one.']]) {
  const header = tbl([
    tr([tc(p('Desired Outcome')), tc(p(desired))]),
    tr([tc(p('Suitability Considerations')), tc(p(suitability))]),
  ])
  const tiers = tbl(criteria.map(([level, seq, text]) => tr([tc(level ? p(level) : ''), tc(p(seq)), tc(p(text))])))
  return tr([tc(p('Assessment Tool') + header + tiers + p(''))])
}

/** 一张条款主表（6 行或 7 行） */
export const main = (rows: string[]) => tbl([...rows])

/** 子部分标题段落：真实分册在每组条款前有一行标题，解析器据此给条款挂子部分 */
export const subsectionHeading = (code: string, title: string) => p(`${code} ${title}`)

/** 一个不含文字的图片节点（附件）：放在条款主表的某一格里 */
export const drawing = () => '<w:p><w:r><w:drawing/></w:r></w:p>'

/** 把正文内容包成 docx 字节 */
export async function buildDocx(body: string) {
  const zip = new JSZip()
  zip.file('word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document><w:body>${body}<w:sectPr/></w:body></w:document>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}
