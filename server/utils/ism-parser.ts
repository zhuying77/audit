// ISM（IOSA 标准手册）分册 docx（Word 文档格式）解析器：OOXML（Office 开放 XML）表格规则的确定性解析。
// 按 XML（可扩展标记语言）树遍历：JSZip 解压 + fast-xml-parser 解析，正文 → 表 → 行 → 格 → 段落或嵌套表。
// 结构事实与规则见设计文档第 2、8 节；金样本对拍见 test/golden-org.test.ts（基准：tools/spike_parse_org.py）。
import JSZip from 'jszip'
import { XMLParser } from 'fast-xml-parser'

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
  /** 正文顶层的表格总数 */
  tablesTotal: number
  /** 条款主表数（首行是条款号的表） */
  tablesMain: number
  /** 其中带三档判据的主表数 */
  tablesMaturity: number
  /** 非条款的表（如 Applicability），不入库 */
  tablesOther: number
  provisionCount: number
  fillRate: number
  residualCount: number
  annexCount: number
  withMa: number
}

export interface ParseResult { provisions: Provision[]; stats: ParseStats }

// ---- 文本层规则（与基准同构） ----
const RE_CODE = /^([A-Z]{3}) (\d+\.\d+\.\d+[A-Z]?)$/
const RE_SUBSECTION = /^(\d+\.\d+)\s+(\S.*)$/
const RE_SEQ = /^C\d+/

const MARKERS = ['[MA]', '(GM)', '►', '[SMS]', '<AC>', '[PCO]']
const CHECKBOX = '\u2610'
const PUA = /^[\ue000-\uf8ff]+\s*/

/** 残余的类别前缀：结构性异常（版式不合预期）/ 未识别（认不出的内容） */
const KIND_STRUCTURAL = '结构异常'
const KIND_UNKNOWN = '未识别'

// ---- XML 树层 ----
/** fast-xml-parser 的保序节点：{ '标签名': 子节点[] } 或 { '#text': '文本' } */
type XNode = Record<string, unknown>
const ATTRS = ':@'
const TEXT = '#text'

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: true,
  processEntities: true, // 解码 XML 实体（&amp; → &）
  trimValues: false,
  parseTagValue: false,
})

function tagOf(node: XNode): string {
  for (const k in node) if (k !== ATTRS) return k
  return ''
}
function kidsOf(node: XNode | undefined): XNode[] {
  const value = node?.[tagOf(node ?? {})]
  return Array.isArray(value) ? (value as XNode[]) : []
}
function byTag(node: XNode | undefined, tag: string): XNode[] {
  return kidsOf(node).filter((k) => tagOf(k) === tag)
}
/** 节点范围内全部 w:t 的文本，按文档顺序拼接 */
function textOf(node: XNode): string {
  const tag = tagOf(node)
  if (tag === 'w:t')
    return kidsOf(node).map((k) => (tagOf(k) === TEXT ? String(k[TEXT]) : '')).join('')
  if (tag === TEXT) return ''
  return kidsOf(node).map(textOf).join('')
}
/**
 * 节点范围内的非空段落文本行（按文档顺序）。
 * intoTables=false 时不进入嵌套表，用于取「格内直接段落」。
 */
export function paraLines(scope: XNode, intoTables = true, out: string[] = []): string[] {
  const tag = tagOf(scope)
  if (tag === 'w:p') {
    const line = textOf(scope).trim()
    if (line) out.push(line)
    return out
  }
  if (tag === 'w:tbl' && !intoTables) return out
  for (const k of kidsOf(scope)) paraLines(k, intoTables, out)
  return out
}
function hasDescendantTag(node: XNode, tags: string[]): boolean {
  const tag = tagOf(node)
  if (tags.includes(tag)) return true
  return kidsOf(node).some((k) => hasDescendantTag(k, tags))
}

const rowsOf = (tbl: XNode) => byTag(tbl, 'w:tr')
const cellsOf = (row: XNode) => byTag(row, 'w:tc')
/** 格内直接段落的文本（段落以空格连接） */
const cellText = (cell: XNode) => paraLines(cell, false).join(' ')

/** 成熟度判据懒初始化（[MA] 条款才有 Assessment Tool 段） */
function ensureMaturity(prov: Provision): Maturity {
  prov.maturity = prov.maturity ?? { desired: null, suitability: null, tiers: [] }
  return prov.maturity
}

/**
 * 平账账本（spec 铁律 2）：扫过的每一非空行必须记为入库/点名跳过/残余之一；
 * 条款完成时 settle 校验三类计数之和 === 扫过行数，差一即抛错（不静默丢失的技术兑现）。
 * 账本覆盖主表内全部段落，包括嵌套表里的。
 */
class Ledger {
  private scanned = 0
  private stored = 0
  private skipped = 0
  private residual = 0
  count(n: number) {
    this.scanned += n
  }
  store(n = 1) {
    this.stored += n
  }
  skip(n = 1) {
    this.skipped += n
  }
  resid(n = 1) {
    this.residual += n
  }
  settle(where: string) {
    if (this.stored + this.skipped + this.residual !== this.scanned)
      throw new Error(
        `平账失败 @${where}: 扫过 ${this.scanned} 行，入库 ${this.stored} + 跳过 ${this.skipped} + 残余 ${this.residual} ≠ ${this.scanned}，存在未记录行`,
      )
  }
}

/** 主表 → 条款字段。真实版式：每行 1 格；带成熟度评估的条款第 7 行的格内嵌两张小表 */
function parseMainTable(tbl: XNode, prov: Provision): void {
  const ledger = new Ledger()
  const resid = (kind: string, where: string, line: string) => {
    prov.residuals.push({ where: `${kind} · ${where}`, line: line.slice(0, 120) })
    ledger.resid()
  }
  const rows = rowsOf(tbl)

  const first = paraLines(rows[0], true)
  ledger.count(first.length)
  ledger.store() // 条款号（单段为正常形态）
  for (const extra of first.slice(1)) resid(KIND_STRUCTURAL, '主表行1（条款号多段）', extra)

  let bodyDone = false
  for (let ri = 2; ri <= rows.length; ri++) {
    const row = rows[ri - 1]
    const all = paraLines(row, true)
    if (!all.length) continue
    ledger.count(all.length)
    const cells = cellsOf(row)
    const where = `主表行${ri}`
    if (cells.length !== 1) {
      for (const x of all) resid(KIND_STRUCTURAL, `${where}（${cells.length} 格行）`, x)
      bodyDone = true
      continue
    }
    const cell = cells[0]
    const own = paraLines(cell, false)
    const head = own[0]
    if (own.length) {
      if (head.startsWith(CHECKBOX) && own.every((x) => x.startsWith(CHECKBOX))) {
        // 五选一：点名跳过，必须恰好 5 段
        if (own.length === 5) ledger.skip(5)
        else for (const x of own) resid(KIND_STRUCTURAL, `${where}（五选一${own.length}段）`, x)
        bodyDone = true
      } else if (head.startsWith('Auditor Comments')) {
        ledger.skip() // 标题
        for (const x of own.slice(1)) {
          if (x.startsWith('Click or tap')) ledger.skip()
          else resid(KIND_UNKNOWN, `${where}（Comments 栏多余内容）`, x)
        }
        bodyDone = true
      } else if (head.startsWith('Auditor Actions')) {
        ledger.skip() // 标题
        for (const x of own.slice(1)) {
          const xc = x.replace(PUA, '') // 剥离行首私有区符号后再判定
          if (xc.startsWith(CHECKBOX)) {
            const body = xc.slice(CHECKBOX.length).trim()
            if (body.startsWith('Other Actions')) ledger.skip()
            else {
              prov.actions.push(body)
              ledger.store()
            }
          } else {
            resid(KIND_UNKNOWN, `${where}（Actions 栏非勾选行）`, x)
          }
        }
        bodyDone = true
      } else if (head.startsWith('Guidance')) {
        ledger.skip() // 标题
        prov.guidance = own.slice(1).join('\n')
        ledger.store(own.length - 1)
        bodyDone = true
      } else if (head.startsWith('Assessment Tool')) {
        ledger.skip() // 标题；成熟度内容在紧随的嵌套小表里
        for (const x of own.slice(1)) resid(KIND_UNKNOWN, `${where}（Assessment Tool 栏多余内容）`, x)
        bodyDone = true
      } else if (ri === 2 || !bodyDone) {
        // 正文区（条款号行之后、五选一之前），可能多段（含 (i)(ii) 子项）
        prov.text = prov.text ? `${prov.text} ${own.join(' ')}` : own.join(' ')
        ledger.store(own.length)
        bodyDone = true
      } else {
        for (const x of own) resid(KIND_UNKNOWN, where, x)
      }
    }
    for (const nested of byTag(cell, 'w:tbl')) parseNestedTable(nested, prov, ledger, where, resid)
  }

  // 正文后处理：剥离标记集（与基准一致：全文剥离）+ shall/should 判性质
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
  ledger.settle(`主表@${prov.discipline} ${prov.code}`)
}

/**
 * 主表格内嵌套的小表：判据头部（标签 | 文本）与三档判据（档名 | C 序号 | 文本，档名垂直合并、空格继承）。
 * 段落数已由外层记入账本，这里只记处置结果。
 */
function parseNestedTable(
  tbl: XNode,
  prov: Provision,
  ledger: Ledger,
  owner: string,
  resid: (kind: string, where: string, line: string) => void,
): void {
  for (const [j, row] of rowsOf(tbl).entries()) {
    const paras = paraLines(row, true)
    if (!paras.length) continue
    const cells = cellsOf(row)
    const texts = cells.map((c) => paraLines(c, false))
    const where = `${owner} 嵌套表行${j + 1}`
    const isHeader = cells.length === 2 && (texts[0][0]?.includes('Desired Outcome') || texts[0][0]?.startsWith('Suitability'))
    const isCriterion = cells.length === 3 && RE_SEQ.test((texts[1][0] ?? '').trim())
    if (isHeader) {
      ledger.skip(texts[0].length)
      ledger.store(texts[1].length)
      if (texts[0][0]!.includes('Desired Outcome')) ensureMaturity(prov).desired = texts[1].join(' ')
      else ensureMaturity(prov).suitability = texts[1].join(' ')
    } else if (isCriterion) {
      ledger.skip(texts[0].length + texts[1].length)
      ledger.store(texts[2].length)
      const m = ensureMaturity(prov)
      const level = cellText(cells[0]).trim()
      if (level) m.tiers.push({ level, items: [] })
      if (!m.tiers.length) m.tiers.push({ level: '?', items: [] })
      m.tiers[m.tiers.length - 1].items.push({ seq: texts[1][0]!.trim(), text: cellText(cells[2]).trim() })
    } else {
      for (const x of paras) resid(KIND_STRUCTURAL, `${where}（${cells.length} 格）`, x)
    }
  }
}

/** 解析 docx 字节 → { 条款数组, 统计 }（导入服务边界的纯函数） */
export async function parseIsmDocx(data: Buffer | Uint8Array): Promise<ParseResult> {
  const zip = await JSZip.loadAsync(data)
  const xml = await zip.file('word/document.xml')!.async('string')
  const doc = parser.parse(xml) as XNode[]
  const body = byTag(doc.find((n) => tagOf(n) === 'w:document'), 'w:body')[0]
  if (!body) throw new Error('不是有效的 Word 文档：缺少正文节点')

  const provisions: Provision[] = []
  let subsection: string | null = null
  const stats: ParseStats = {
    tablesTotal: 0, tablesMain: 0, tablesMaturity: 0, tablesOther: 0,
    provisionCount: 0, fillRate: 0, residualCount: 0, annexCount: 0, withMa: 0,
  }

  // 文档顺序遍历正文的直接子节点：段落维护「子部分」状态，表格按首行分类
  for (const node of kidsOf(body)) {
    const tag = tagOf(node)
    if (tag === 'w:p') {
      for (const line of paraLines(node)) {
        const ms = line.match(RE_SUBSECTION)
        if (ms && line.length < 120) subsection = `${ms[1]} ${ms[2].trim()}`
      }
      continue
    }
    if (tag !== 'w:tbl') continue

    stats.tablesTotal += 1
    const firstCell = cellsOf(rowsOf(node)[0] ?? {})[0]
    const head0 = paraLines(firstCell, false)[0] ?? ''
    const m = head0.match(RE_CODE)
    if (!m) {
      stats.tablesOther += 1 // 章节级表（如 Applicability）：不是条款，不入库
      continue
    }
    const prov: Provision = {
      discipline: m[1], subsection, code: m[2], text: null, nature: null,
      markers: [], actions: [], guidance: null, maturity: null, residuals: [],
    }
    parseMainTable(node, prov)
    provisions.push(prov)
    stats.tablesMain += 1
    if (prov.maturity?.tiers.length) stats.tablesMaturity += 1
    // 附件判定：只认 drawing（绘图）/imagedata（图片数据）节点；嵌套表不算附件
    if (hasDescendantTag(node, ['w:drawing', 'v:imagedata'])) stats.annexCount += 1
  }

  stats.provisionCount = provisions.length
  stats.residualCount = provisions.reduce((s, p) => s + p.residuals.length, 0)
  stats.withMa = provisions.filter((p) => p.markers.includes('[MA]')).length
  const required: (keyof Provision)[] = ['code', 'subsection', 'text', 'nature']
  const missing = provisions.reduce((s, p) => s + required.filter((f) => !p[f]).length, 0)
  stats.fillRate = provisions.length ? 1 - missing / (provisions.length * required.length) : 0
  return { provisions, stats }
}
