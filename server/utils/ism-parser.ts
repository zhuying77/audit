// ISM（IOSA 标准手册）分册 docx（Word 文档格式）解析器：OOXML（Office 开放 XML（可扩展标记语言）格式）表格规则的确定性解析。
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
  /** 条款正文或指导材料格内嵌的表格数（适用性表 Conformance Applicability 与说明表），已按原位置写入对应字段 */
  embeddedTables: number
}

/**
 * 每条条款主表内的全部非空段落行（按文档顺序，含模板行与嵌套小表里的内容），
 * 键为显示编号「专业码 条款号」。供校核台「左源文右解析值」对照，不改变条款数组的形状。
 */
export type ProvisionSources = Record<string, string[]>

/** 含附件（图片或嵌入对象）的条款显示编号；附件只做标记，不提取内容（设计决策 D7） */
export type AnnexFlags = string[]

/**
 * 章节级表（正文顶层、首格不是条款号的表，如 Applicability、General Guidance、「Table 2.3–…」）：不是条款、不入条款库，
 * 但属于标准原文——条款正文常写「as specified in Table 2.3」。按原文行列保存（行的写法同格内嵌表），
 * 随批次存入导入统计，供导入页列示、条款详情按「Table x.y」引用展示（需求 ITEM-06：表格不得无提示丢失）
 */
export interface ChapterTable {
  /** 表名：首个非空行（如「Table 2.3–Flight Crew Qualification Requirements」「Applicability」） */
  title: string
  /** 所在子部分（表前最近的子部分标题；分册开头的表为空） */
  subsection: string | null
  lines: string[]
}

export interface ParseResult { provisions: Provision[]; sources: ProvisionSources; annexes: AnnexFlags; chapterTables: ChapterTable[]; stats: ParseStats }

// ---- 文本层规则（与基准同构） ----
const RE_CODE = /^([A-Z]{3}) (\d+\.\d+\.\d+[A-Z]?)$/
const RE_SUBSECTION = /^(\d+\.\d+)\s+(\S.*)$/
const RE_SEQ = /^C\d+/

/**
 * 条款标记代码（出现在正文尾部）；校核服务用它过滤提交上来的标记。
 * 不含 <AC>（含义未查明的标记代码）：它只在 Ed17 的组织分册里出现过，Ed18 Rev1 的 11 个分册里一次都没有出现，也找不到定义（2026-11-23 核实）。
 */
export const MARKER_CODES = ['[MA]', '(GM)', '►', '[SMS]', '[PCO]'] as const
const CHECKBOX = '\u2610'
const PUA = /^[\ue000-\uf8ff]+\s*/
/** 任意位置的私有区字体符号（条款号格用） */
const PUA_ANY = /[\ue000-\uf8ff]/g
/**
 * 写入正文与指导材料的段落：去掉私有区字体符号（源文件段首的修订标记，界面上显示为乱码方框），
 * 去掉后为空的段落不写入。源文行（sources，校核台对照用）保留原样。Python 基准同规则（tools/spike_parse_org.py）
 */
const cleanLines = (lines: string[]) => lines.map((x) => x.replace(PUA_ANY, '').trim()).filter(Boolean)

/** 残余的类别前缀：结构性异常（版式不合预期）/ 未识别（认不出的内容）。KIND_STRUCTURAL 供置信标记判定共用（单一出处） */
export const KIND_STRUCTURAL = '结构异常'
const KIND_UNKNOWN = '未识别'

/** 九字段里的必填集（fillRate 的分母口径，也是「必填缺失」置信与确认拦截的口径——三处共用这一份） */
export const REQUIRED_FIELDS = ['code', 'subsection', 'text', 'nature'] as const satisfies readonly (keyof Provision)[]

// ---- XML（可扩展标记语言）树层 ----
/** fast-xml-parser 的保序节点：{ '标签名': 子节点[] } 或 { '#text': '文本' } */
type XNode = Record<string, unknown>
const ATTRS = ':@'
const TEXT = '#text'

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: true,
  processEntities: true, // 解码 XML（可扩展标记语言）实体（&amp; → &）
  trimValues: false,
  parseTagValue: false,
})

function tagOf(node: XNode | undefined): string {
  for (const k in node) if (k !== ATTRS) return k
  return ''
}
function kidsOf(node: XNode | undefined): XNode[] {
  const value = node?.[tagOf(node)]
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
function paraLines(scope: XNode | undefined, intoTables = true, out: string[] = []): string[] {
  if (!scope) return out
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
const cellsOf = (row: XNode | undefined) => byTag(row, 'w:tc')

/** 成熟度判据懒初始化（[MA]（成熟度评估）条款才有 Assessment Tool 段） */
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

type Resid = (kind: string, where: string, line: string) => void

/**
 * 格内嵌表 → 文本行（2026-11-30 起，UI（用户界面）对齐分支的审计事项核对）：
 * 签派、客舱、飞行三册的条款正文格里有适用性表（Conformance Applicability，CA：是否随机型、是否含在初训/复训及周期、
 * 能否经 AQP（高级资格大纲）等方式符合），指导材料格里有说明表（如签派 1.3.4 的运行控制体系表）。它们是标准原文的一部分，
 * 此前整表报为「结构异常」残余（三册共 540 行、44 条条款），只能逐行人工补录、表格结构丢失。
 * 现按原位置写入所在字段：单格行原样成行（表名、脚注），多格行写成「| 格 | 格 |」一行，保留行列关系。
 * 成熟度评估栏（Assessment Tool）里的嵌套表不走这里，仍按判据规则解析。
 */
function renderEmbeddedTable(tbl: XNode): { lines: string[]; paragraphs: number } {
  const lines: string[] = []
  let paragraphs = 0
  for (const row of rowsOf(tbl)) {
    const cells = cellsOf(row).map((c) => {
      const ps = paraLines(c, true)
      paragraphs += ps.length
      return ps.join(' ').replace(/\s+/g, ' ').trim()
    })
    if (!cells.some(Boolean)) continue
    lines.push(cells.length === 1 ? cells[0]! : `| ${cells.join(' | ')} |`)
  }
  return { lines, paragraphs }
}

/** 按文档顺序取格内的段落与嵌表：段落给一行，嵌表给若干行（见 renderEmbeddedTable） */
function cellFlow(cell: XNode): { lines: string[]; tables: string[][]; tableParagraphs: number } {
  const lines: string[] = []
  const tables: string[][] = []
  let tableParagraphs = 0
  for (const k of kidsOf(cell)) {
    const tag = tagOf(k)
    if (tag === 'w:tbl') {
      const t = renderEmbeddedTable(k)
      tables.push(t.lines)
      lines.push(...t.lines)
      tableParagraphs += t.paragraphs
    } else {
      lines.push(...paraLines(k, false))
    }
  }
  return { lines, tables, tableParagraphs }
}

/** 主表 → 条款字段。真实版式：每行 1 格；带成熟度评估的条款第 7 行的格内嵌两张小表 */
function parseMainTable(tbl: XNode, prov: Provision): number {
  const ledger = new Ledger()
  /** 正文格内嵌表的文本行（每张表一组），后处理时接在正文之后 */
  const textTables: string[][] = []
  /** 本条款写入字段的嵌表（计数用） */
  const embedded: string[] = []
  const resid: Resid = (kind, where, line) => {
    // 残余行保留全文：人工补录时要把这一行的内容原样填进字段，不能是截断的
    prov.residuals.push({ where: `${kind} · ${where}`, line })
    ledger.resid()
  }
  const [firstRow, ...otherRows] = rowsOf(tbl)
  if (!firstRow) return 0

  const first = paraLines(firstRow, true)
  ledger.count(first.length)
  ledger.store() // 条款号（单段为正常形态）
  for (const extra of first.slice(1)) resid(KIND_STRUCTURAL, '主表行1（条款号多段）', extra)

  let bodyDone = false
  for (const [offset, row] of otherRows.entries()) {
    const where = `主表行${offset + 2}`
    const all = paraLines(row, true)
    if (!all.length) continue
    ledger.count(all.length)
    const cells = cellsOf(row)
    const cell = cells[0]
    if (cells.length !== 1 || !cell) {
      for (const x of all) resid(KIND_STRUCTURAL, `${where}（${cells.length} 格行）`, x)
      bodyDone = true
      continue
    }
    let hostTablesHandled = false // 本行的嵌表已作为正文/指导材料的一部分处理过
    const own = paraLines(cell, false)
    const head = own[0] ?? ''
    const [, ...rest] = own
    if (own.length) {
      if (head.startsWith(CHECKBOX) && own.every((x) => x.startsWith(CHECKBOX))) {
        // 五选一：点名跳过，必须恰好 5 段
        if (own.length === 5) ledger.skip(5)
        else for (const x of own) resid(KIND_STRUCTURAL, `${where}（五选一${own.length}段）`, x)
        bodyDone = true
      } else if (head.startsWith('Auditor Comments')) {
        ledger.skip() // 标题
        for (const x of rest) {
          if (x.startsWith('Click or tap')) ledger.skip()
          else resid(KIND_UNKNOWN, `${where}（Comments 栏多余内容）`, x)
        }
        bodyDone = true
      } else if (head.startsWith('Auditor Actions')) {
        ledger.skip() // 标题
        for (const x of rest) {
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
        // 指导材料：段落与格内嵌表按文档顺序写入（嵌表见 renderEmbeddedTable）
        const flow = cellFlow(cell)
        prov.guidance = cleanLines(flow.lines.slice(1)).join('\n')
        ledger.store(rest.length + flow.tableParagraphs)
        embedded.push(...flow.tables.map(() => 'guidance'))
        hostTablesHandled = true
        bodyDone = true
      } else if (head.startsWith('Assessment Tool')) {
        ledger.skip() // 标题；成熟度内容在紧随的嵌套小表里
        for (const x of rest) resid(KIND_UNKNOWN, `${where}（Assessment Tool 栏多余内容）`, x)
        bodyDone = true
      } else if (offset === 0 || !bodyDone) {
        // 正文区（条款号行之后、五选一之前），可能多段（含 (i)(ii) 子项）
        const textLines = cleanLines(own).join(' ')
        if (textLines) prov.text = prov.text ? `${prov.text} ${textLines}` : textLines
        ledger.store(own.length)
        // 正文格内嵌的适用性表：标记与性质只从正文段落判定，表格行在后处理时接在正文之后（见 renderEmbeddedTable）
        for (const nested of byTag(cell, 'w:tbl')) {
          const t = renderEmbeddedTable(nested)
          textTables.push(t.lines)
          ledger.store(t.paragraphs)
          embedded.push('text')
        }
        hostTablesHandled = true
        bodyDone = true
      } else {
        for (const x of own) resid(KIND_UNKNOWN, where, x)
      }
    }
    if (!hostTablesHandled) for (const nested of byTag(cell, 'w:tbl')) parseNestedTable(nested, prov, ledger, where, resid)
  }

  // 正文后处理：剥离标记集（与基准一致：全文剥离）+ shall/should 判性质
  if (prov.text) {
    let joined = prov.text
    for (const mk of MARKER_CODES) {
      if (joined.includes(mk)) {
        prov.markers.push(mk)
        joined = joined.split(mk).join(' ')
      }
    }
    prov.text = joined.replace(/\s+/g, ' ').trim()
    if (/\bshall\b/.test(prov.text)) prov.nature = 'S'
    else if (/\bshould\b/.test(prov.text)) prov.nature = 'RP'
    if (textTables.length) prov.text = [prov.text, ...textTables.flat()].join('\n')
  }
  ledger.settle(`主表@${prov.discipline} ${prov.code}`)
  return embedded.length
}

/**
 * 主表格内嵌套的小表：判据头部（标签 | 文本）与三档判据（档名 | C 序号 | 文本，档名垂直合并、空格继承）。
 * 段落数已由外层记入账本，这里只记处置结果。
 */
function parseNestedTable(tbl: XNode, prov: Provision, ledger: Ledger, owner: string, resid: Resid): void {
  for (const [j, row] of rowsOf(tbl).entries()) {
    const paras = paraLines(row, true)
    if (!paras.length) continue
    const cells = cellsOf(row)
    const [label = [], body = [], third = []] = cells.map((c) => paraLines(c, false))
    const labelText = label[0] ?? ''
    const where = `${owner} 嵌套表行${j + 1}`
    const isHeader = cells.length === 2 && (labelText.includes('Desired Outcome') || labelText.startsWith('Suitability'))
    const isCriterion = cells.length === 3 && RE_SEQ.test((body[0] ?? '').trim())
    if (isHeader) {
      ledger.skip(label.length)
      ledger.store(body.length)
      if (labelText.includes('Desired Outcome')) ensureMaturity(prov).desired = body.join(' ')
      else ensureMaturity(prov).suitability = body.join(' ')
    } else if (isCriterion) {
      ledger.skip(label.length + body.length)
      ledger.store(third.length)
      const m = ensureMaturity(prov)
      const level = label.join(' ').trim()
      if (level) m.tiers.push({ level, items: [] })
      const last: MaturityTier = m.tiers.at(-1) ?? { level: '?', items: [] }
      if (!m.tiers.length) m.tiers.push(last)
      last.items.push({ seq: (body[0] ?? '').trim(), text: third.join(' ').trim() })
    } else {
      for (const x of paras) resid(KIND_STRUCTURAL, `${where}（${cells.length} 格）`, x)
    }
  }
}

/** 解析 docx 字节 → { 条款数组, 源文行, 统计 }（导入服务边界的纯函数） */
export async function parseIsmDocx(data: Buffer | Uint8Array): Promise<ParseResult> {
  const zip = await JSZip.loadAsync(data)
  const xml = await zip.file('word/document.xml')!.async('string')
  const doc = parser.parse(xml) as XNode[]
  const body = byTag(doc.find((n) => tagOf(n) === 'w:document'), 'w:body')[0]
  if (!body) throw new Error('不是有效的 Word 文档：缺少正文节点')

  const provisions: Provision[] = []
  const sources: ProvisionSources = {}
  const annexes: AnnexFlags = []
  const chapterTables: ChapterTable[] = []
  let subsection: string | null = null
  const stats: ParseStats = {
    tablesTotal: 0, tablesMain: 0, tablesMaturity: 0, tablesOther: 0,
    provisionCount: 0, fillRate: 0, residualCount: 0, annexCount: 0, withMa: 0, embeddedTables: 0,
  }

  // 文档顺序遍历正文的直接子节点：段落维护「子部分」状态，表格按首行分类
  for (const node of kidsOf(body)) {
    const tag = tagOf(node)
    if (tag === 'w:p') {
      for (const line of paraLines(node)) {
        const match = RE_SUBSECTION.exec(line)
        const [, code, title] = match ?? []
        if (code && title !== undefined && line.length < 120) subsection = `${code} ${title.trim()}`
      }
      continue
    }
    if (tag !== 'w:tbl') continue

    stats.tablesTotal += 1
    const firstCell = cellsOf(rowsOf(node)[0])[0]
    // 条款号格行首可能带私有区字体符号（源文件的修订标记，如 U+E003），先剥离再判定——
    // 否则这类条款会被当成章节级表静默丢掉（2026-11-30 核对 Ed18 Rev1 八册实测漏了 16 条：
    // 货运 2、地面保障 4、安保 8、签派 1、飞行 1）
    const head0 = (paraLines(firstCell, false)[0] ?? '').replace(PUA_ANY, '').replace(/\s+/g, ' ').trim()
    const matched = RE_CODE.exec(head0)
    const [, discipline, provisionNo] = matched ?? []
    if (!discipline || !provisionNo) {
      stats.tablesOther += 1 // 章节级表（如 Applicability）：不是条款，不入条款库；原文行列随批次保存（见 ChapterTable）
      const { lines } = renderEmbeddedTable(node)
      const clean = cleanLines(lines)
      if (clean.length) chapterTables.push({ title: clean[0]!, subsection, lines: clean })
      continue
    }
    const prov: Provision = {
      discipline, subsection, code: provisionNo, text: null, nature: null,
      markers: [], actions: [], guidance: null, maturity: null, residuals: [],
    }
    stats.embeddedTables += parseMainTable(node, prov)
    provisions.push(prov)
    const display = `${prov.discipline} ${prov.code}`
    sources[display] = paraLines(node)
    stats.tablesMain += 1
    if (prov.maturity?.tiers.length) stats.tablesMaturity += 1
    // 附件判定：只认 drawing（绘图）/imagedata（图片数据）节点；嵌套表不算附件。
    // 带附件的条款同时进残余清单，这样人工校核时一定会被提示到（设计决策 D7：只做引用标记，不提取内容）
    if (hasDescendantTag(node, ['w:drawing', 'v:imagedata'])) {
      annexes.push(display)
      prov.residuals.push({
        where: '附件 · 条款主表（含图片或嵌入对象）',
        line: '该条款含附件（图片或嵌入对象），未提取内容；请对照批次原件存档核对。',
      })
    }
  }

  stats.provisionCount = provisions.length
  stats.annexCount = annexes.length
  stats.residualCount = provisions.reduce((s, p) => s + p.residuals.length, 0)
  stats.withMa = provisions.filter((p) => p.markers.includes('[MA]')).length
  const required = REQUIRED_FIELDS
  const missing = provisions.reduce((s, p) => s + required.filter((f) => !p[f]).length, 0)
  stats.fillRate = provisions.length ? 1 - missing / (provisions.length * required.length) : 0
  return { provisions, sources, annexes, chapterTables, stats }
}

/** 文字里提到的表号（如「Table 2.3」「Table 3.1」），按出现顺序去重 */
export function referencedTableNos(...texts: (string | null | undefined)[]): string[] {
  const out: string[] = []
  for (const t of texts) for (const m of (t ?? '').matchAll(/\bTable (\d+\.\d+)\b/g)) if (!out.includes(m[1]!)) out.push(m[1]!)
  return out
}

/** 章节级表的表号（表名形如「Table 2.3–…」「Table 2.3 —…」）；没有表号的（Applicability 等）为 null */
export function chapterTableNo(title: string): string | null {
  return /^Table (\d+\.\d+)\b/.exec(title)?.[1] ?? null
}
