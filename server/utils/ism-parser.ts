// ISM 分册 docx 解析器：OOXML（Office 开放 XML）表格规则的确定性解析。
// 规则与 Python spike 基准（tools/spike_parse_org.py）一致，金样本对拍见 test/golden-org.test.ts。
import JSZip from 'jszip'

/** 成熟度判据（spec「解析目标」） */
export interface MaturityTier { level: string; items: { seq: string; text: string }[] }
export interface Maturity { desired: string | null; suitability: string | null; tiers: MaturityTier[] }

export interface Residual { where: string; line: string }

/** 审计项九字段结构 */
export interface Provision {
  discipline: string
  subsection: string | null
  code: string
  text: string | null
  nature: 'S' | 'RP' | null
  markers: string[]
  actions: string[]
  guidance: string | null
  maturity: Maturity | null
  residuals: Residual[]
}

export interface ParseStats {
  tablesTotal: number
  tablesMain: number
  tablesMaturity: number
  tablesOther: number
  provisionCount: number
  fillRate: number
  residualCount: number
  annexCount: number
  withMa: number
}

export interface ParseResult { provisions: Provision[]; stats: ParseStats }

// ---- OOXML 文本层正则（与 spike 同构） ----
const RE_BLOCK = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p(?:[ >][\s\S]*?)?>[\s\S]*?<\/w:p>/g
const RE_TR = /<w:tr[ >][\s\S]*?<\/w:tr>/g
const RE_TC = /<w:tc>[\s\S]*?<\/w:tc>/g
const RE_P = /<w:p(?:[ >][\s\S]*?)?>[\s\S]*?<\/w:p>|<w:p\/>/g
const RE_WT = /<w:t[^>]*>([^<]*)<\/w:t>/g
const RE_CODE = /^([A-Z]{3}) (\d+\.\d+\.\d+[A-Z]?)$/
const RE_SUBSECTION = /^(\d+\.\d+)\s+(\S.*)$/

const MARKERS = ['[MA]', '(GM)', '►', '[SMS]', '<AC>', '[PCO]']
const CHECKBOX = '\u2610'
const PUA = /^[\ue000-\uf8ff]+\s*/

/** 片段内每个 <w:p> 的非空文本行 */
export function paraLines(fragment: string): string[] {
  const out: string[] = []
  for (const m of fragment.matchAll(RE_P)) {
    let line = ''
    for (const t of m[0].matchAll(RE_WT)) line += t[1]
    line = line.trim()
    if (line) out.push(line)
  }
  return out
}

/** 整格文本（段落以空格连接） */
function cellText(cell: string): string {
  return paraLines(cell).join(' ')
}

/** 平账账本：任何一行必须被消费（入库/点名跳过）或计入残余 */
class Account {
  stored = 0
  skipped = 0
  residual = 0
  settle(where: string) {
    if (this.stored + this.skipped + this.residual <= 0) return
    throw new Error(`平账失败 @${where}`)
  }
}

/** 主表 → 条款字段（锚点行规则，spike 结构规则 2） */
function parseMainTable(frag: string, prov: Provision): boolean {
  const rows = [...frag.matchAll(RE_TR)].map((r) => r[0])
  if (!rows.length) return false
  const first = paraLines(rows[0])
  const m = (first[0] ?? '').match(RE_CODE)
  if (!m) return false
  const acc = new Account()
  let bodyDone = false

  for (let ri = 2; ri <= rows.length; ri++) {
    const row = rows[ri - 1]
    const cells = [...row.matchAll(RE_TC)].map((c) => c[0])
    if (cells.length >= 2) {
      // 两格判据头部行（Assessment Tool 头部嵌套小表，spike 结构规则 3）
      const c1 = cellText(cells[0])
      const c2 = cellText(cells[1])
      if (c1.includes('Assessment Tool') || c1.includes('Desired Outcome')) {
        prov.maturity = prov.maturity ?? { desired: null, suitability: null, tiers: [] }
        prov.maturity.desired = c2
        acc.stored += 1
        continue
      }
      if (c1.startsWith('Suitability')) {
        prov.maturity = prov.maturity ?? { desired: null, suitability: null, tiers: [] }
        prov.maturity.suitability = c2
        acc.stored += 1
        continue
      }
      for (const x of paraLines(row)) {
        prov.residuals.push({ where: `主表行${ri}(多格)`, line: x.slice(0, 120) })
        acc.residual += 1
      }
      continue
    }

    const paras = paraLines(row)
    if (!paras.length) continue
    const head = paras[0]
    if (head.startsWith(CHECKBOX) && paras.every((x) => x.startsWith(CHECKBOX))) {
      // 五选一：点名跳过，必须恰好 5 段
      if (paras.length === 5) acc.skipped += 5
      else
        for (const x of paras) {
          prov.residuals.push({ where: `主表行${ri}(五选一异常${paras.length}段)`, line: x.slice(0, 120) })
          acc.residual += 1
        }
      bodyDone = true
    } else if (head.startsWith('Auditor Comments')) {
      acc.skipped += 1
      for (const x of paras.slice(1)) {
        if (x.startsWith('Click or tap')) acc.skipped += 1
        else {
          prov.residuals.push({ where: `主表行${ri}(Comments)`, line: x.slice(0, 120) })
          acc.residual += 1
        }
      }
      bodyDone = true
    } else if (head.startsWith('Auditor Actions')) {
      acc.skipped += 1
      for (const x of paras.slice(1)) {
        const xc = x.replace(PUA, '') // 剥离行首私有区符号后再判定（spike 结构规则 4）
        if (xc.startsWith(CHECKBOX)) {
          const body = xc.slice(CHECKBOX.length).trim()
          if (body.startsWith('Other Actions')) acc.skipped += 1
          else {
            prov.actions.push(body)
            acc.stored += 1
          }
        } else {
          prov.residuals.push({ where: `主表行${ri}(Actions)`, line: x.slice(0, 120) })
          acc.residual += 1
        }
      }
      bodyDone = true
    } else if (head.startsWith('Guidance')) {
      acc.skipped += 1
      prov.guidance = paras.slice(1).join('\n')
      acc.stored += paras.length - 1
      bodyDone = true
    } else if (ri === 2 || !bodyDone) {
      // 正文区（条款号行之后、五选一之前），可能多段（含 (i)(ii) 子项）
      prov.text = prov.text ? `${prov.text} ${paras.join(' ')}` : paras.join(' ')
      acc.stored += paras.length
      bodyDone = true
    } else {
      for (const x of paras) {
        prov.residuals.push({ where: `主表行${ri}(未识别)`, line: x.slice(0, 120) })
        acc.residual += 1
      }
    }
  }

  // 正文后处理：剥离标记集 + shall/should 判性质
  if (prov.text) {
    let joined = prov.text
    for (const mk of MARKERS) {
      if (joined.includes(mk)) {
        prov.markers.push(mk)
        joined = joined.split(mk).join(' ')
      }
    }
    prov.text = joined.replace(/\s+/g, ' ').trim()
    if (/\bshall\b/.test(prov.text)) prov.nature = 'S'
    else if (/\bshould\b/.test(prov.text)) prov.nature = 'RP'
  }
  return true
}

/** 判据表 → 三档判据，挂到给定条款（档名垂直合并、空格继承，spike 结构规则 3） */
function parseMaturityTable(frag: string, prov: Provision): boolean {
  const rows = [...frag.matchAll(RE_TR)].map((r) => r[0])
  if (!rows.length) return false
  const firstCells = [...rows[0].matchAll(RE_TC)].map((c) => c[0])
  if (!firstCells.length || !cellText(firstCells[0]).includes('Established')) return false
  prov.maturity = prov.maturity ?? { desired: null, suitability: null, tiers: [] }
  let currentLevel: string | null = null
  for (let ri = 1; ri <= rows.length; ri++) {
    const cells = [...rows[ri - 1].matchAll(RE_TC)].map((c) => c[0])
    if (cells.length < 3) {
      for (const x of paraLines(rows[ri - 1])) {
        prov.residuals.push({ where: `判据表行${ri}(格数异常)`, line: x.slice(0, 120) })
      }
      continue
    }
    const level = cellText(cells[0]).trim()
    const seq = cellText(cells[1]).trim()
    const text = cellText(cells[2]).trim()
    if (level) {
      currentLevel = level
      prov.maturity.tiers.push({ level, items: [] })
    }
    if (!seq) {
      for (const x of paraLines(rows[ri - 1])) {
        prov.residuals.push({ where: `判据表行${ri}(无序号)`, line: x.slice(0, 120) })
      }
      continue
    }
    if (!prov.maturity.tiers.length)
      prov.maturity.tiers.push({ level: currentLevel ?? '?', items: [] })
    prov.maturity.tiers[prov.maturity.tiers.length - 1].items.push({ seq, text })
  }
  return true
}

/** 解析 docx 字节 → { 条款数组, 统计 }（导入服务边界的纯函数） */
export async function parseIsmDocx(data: Buffer | Uint8Array): Promise<ParseResult> {
  const zip = await JSZip.loadAsync(data)
  const xml = await zip.file('word/document.xml')!.async('string')

  const provisions: Provision[] = []
  let pending: Provision | null = null
  let subsection: string | null = null
  const stats: ParseStats = {
    tablesTotal: 0, tablesMain: 0, tablesMaturity: 0, tablesOther: 0,
    provisionCount: 0, fillRate: 0, residualCount: 0, annexCount: 0, withMa: 0,
  }

  // 文档顺序遍历（表外段落维护子部分状态，spike 结构规则 1/2）
  for (const mo of xml.matchAll(RE_BLOCK)) {
    const frag = mo[0]
    if (!frag.startsWith('<w:tbl>')) {
      for (const line of paraLines(frag)) {
        const ms = line.match(RE_SUBSECTION)
        if (ms && line.length < 120) subsection = `${ms[1]} ${ms[2].trim()}`
      }
      continue
    }
    stats.tablesTotal += 1
    // 附件判定：只认 drawing（绘图）/imagedata（图片数据）节点（spike 结构规则 5）
    if (frag.includes('<w:drawing') || frag.includes('<v:imagedata')) stats.annexCount += 1
    const rows = [...frag.matchAll(RE_TR)].map((r) => r[0])
    const first = paraLines(rows[0] ?? '')
    const head0 = first[0] ?? ''
    if (RE_CODE.test(head0)) {
      const m = head0.match(RE_CODE)!
      const prov: Provision = {
        discipline: m[1], subsection, code: m[2], text: null, nature: null,
        markers: [], actions: [], guidance: null, maturity: null, residuals: [],
      }
      if (parseMainTable(frag, prov)) {
        provisions.push(prov)
        pending = prov
        stats.tablesMain += 1
      }
    } else if (head0.slice(0, 30).includes('Established')) {
      if (pending && parseMaturityTable(frag, pending)) stats.tablesMaturity += 1
      else stats.tablesOther += 1
    } else {
      stats.tablesOther += 1
    }
  }

  stats.provisionCount = provisions.length
  stats.residualCount = provisions.reduce((s, p) => s + p.residuals.length, 0)
  stats.withMa = provisions.filter((p) => p.markers.includes('[MA]')).length
  const required: (keyof Provision)[] = ['code', 'subsection', 'text', 'nature']
  const missing = provisions.reduce((s, p) => s + required.filter((f) => !p[f]).length, 0)
  stats.fillRate = provisions.length ? 1 - missing / (provisions.length * required.length) : 0
  return { provisions, stats }
}
