# -*- coding: utf-8 -*-
"""Spike：ISM 分册 docx → 九字段审计项结构。

用法：python -I tools/spike_parse_org.py <docx路径> [--first] [--json 输出路径]

定位：**对拍基准**，不是产品代码。本脚本用正则切分表格，只求与正式实现的输出逐条一致；
它的「判据表」切法依赖嵌套顺序（真实结构见设计文档第 2 节：判据表嵌在主表第 7 行内），
不代表真实结构。真实结构以正式实现（XML 树遍历）为准。

规则（ORG 分册实证）：
- 文档顺序遍历段落/表格；表外段落维护「子部分」状态（行如 `1.1 Management System Overview`）
- 主表：首行=条款号；锚点行=五选一/Auditor Comments/Auditor Actions/Guidance/两格判据头部
- 判据表：每行 3 格 = 档名(垂直合并,空格继承) + C序号 + 文本，归属前一个主表
- 文本解码 XML 实体（2026-11-23 与正式实现同步：首版未解码，6 条共 8 处带字面的 &amp;）
- 平账：每格段落必须被消费(入库/点名跳过)或计入残余，不许凭空消失
"""
import sys, re, zipfile, json, html

sys.stdout.reconfigure(encoding='utf-8', errors='replace')

MARKERS = ['[MA]', '(GM)', '►', '[SMS]', '[PCO]']  # 不含 <AC>：Ed18 的 11 个分册均未出现且无定义（2026-11-23 核实）
CHECKBOX = '\u2610'  # ☐
PUA = re.compile(r'^[\ue000-\uf8ff]+\s*')  # 行首私有区字体符号（如 0xE003），判定前剥离
PUA_ANY = re.compile(r'[\ue000-\uf8ff]')


def clean_lines(lines):
    """写入正文与指导材料的段落：去掉私有区字体符号（源文件段首的修订标记），去掉后为空的不写入（2026-11-30，与 Node 实现同规则）"""
    return [y for y in (PUA_ANY.sub('', x).strip() for x in lines) if y]


def para_lines(fragment):
    """片段内每个 <w:p> 的拼接文本（非空行）。"""
    out = []
    for p in re.findall(r'<w:p(?:[ >].*?)?>.*?</w:p>|<w:p/>', fragment, re.S):
        line = html.unescape(''.join(re.findall(r'<w:t[^>]*>([^<]*)</w:t>', p))).strip()
        if line:
            out.append(line)
    return out


def cell_text(cell_xml):
    """整格文本（段落以空格连接，用于判据格）。"""
    return ' '.join(para_lines(cell_xml))


class Provision:
    def __init__(self):
        self.discipline = None
        self.subsection = None
        self.code = None
        self.text = None
        self.nature = None
        self.markers = []
        self.actions = []
        self.guidance = None
        self.maturity = None  # {'desired':..., 'suitability':..., 'tiers':[{level, items:[(seq,text)]}]}
        self.residuals = []   # [{'where':..., 'line':...}]
        self.account = {'stored': 0, 'skipped': 0, 'residual': 0}  # 平账

    def to_dict(self):
        return {
            'discipline': self.discipline, 'subsection': self.subsection,
            'code': self.code, 'text': self.text, 'nature': self.nature,
            'markers': self.markers, 'actions': self.actions,
            'guidance': self.guidance, 'maturity': self.maturity,
            'residuals': self.residuals,
        }


def parse_main_table(tbl_xml, prov, subsection):
    """主表 → 条款字段。返回 True 表示认作主表。"""
    rows = re.findall(r'<w:tr[ >].*?</w:tr>', tbl_xml, re.S)
    if not rows:
        return False
    first = para_lines(rows[0])
    m = re.match(r'^([A-Z]{3}) (\d+\.\d+\.\d+[A-Z]?)$', first[0] if first else '')
    if not m:
        return False
    prov.discipline = m.group(1)
    prov.code = m.group(2)
    prov.subsection = subsection
    prov.account['stored'] += 1

    body_done = False          # 正文区结束（遇到五选一/Comments/Actions 任一锚点）
    expected5 = None           # 五选一行
    for ri, row in enumerate(rows[1:], 2):
        cells = re.findall(r'<w:tc>.*?</w:tc>', row, re.S)
        if len(cells) >= 2:    # 两格判据头部行
            c1, c2 = cell_text(cells[0]), cell_text(cells[1])
            if 'Assessment Tool' in c1 or 'Desired Outcome' in c1:
                prov.maturity = prov.maturity or {'desired': None, 'suitability': None, 'tiers': []}
                prov.maturity['desired'] = c2
                prov.account['stored'] += para_lines(row) and 1 or 0
                continue
            if c1.startswith('Suitability'):
                prov.maturity = prov.maturity or {'desired': None, 'suitability': None, 'tiers': []}
                prov.maturity['suitability'] = c2
                prov.account['stored'] += 1
                continue
            # 其他多格行：整行进残余
            for line in para_lines(row):
                prov.residuals.append({'where': f'主表行{ri}(多格)', 'line': line})
                prov.account['residual'] += 1
            continue

        paras = para_lines(row)
        if not paras:
            continue
        head = paras[0]
        if head.startswith(CHECKBOX) and all(x.startswith(CHECKBOX) for x in paras):
            # 五选一：点名跳过，但必须数对 5 段
            n = len(paras)
            if n == 5:
                prov.account['skipped'] += 5
            else:
                for x in paras:
                    prov.residuals.append({'where': f'主表行{ri}(五选一异常{n}段)', 'line': x})
                    prov.account['residual'] += 1
            body_done = True
        elif head.startswith('Auditor Comments'):
            for x in paras[1:]:
                if x.startswith('Click or tap'):
                    prov.account['skipped'] += 1
                else:
                    prov.residuals.append({'where': f'主表行{ri}(Comments)', 'line': x})
                    prov.account['residual'] += 1
            prov.account['skipped'] += 1  # 标题本身
            body_done = True
        elif head.startswith('Auditor Actions'):
            prov.account['skipped'] += 1  # 标题
            for x in paras[1:]:
                xc = PUA.sub('', x)  # 剥离行首私有区符号后再判定
                if xc.startswith(CHECKBOX):
                    if xc.lstrip(CHECKBOX).strip().startswith('Other Actions'):
                        prov.account['skipped'] += 1
                    else:
                        prov.actions.append(xc.lstrip(CHECKBOX).strip())
                        prov.account['stored'] += 1
                else:
                    prov.residuals.append({'where': f'主表行{ri}(Actions)', 'line': x})
                    prov.account['residual'] += 1
            body_done = True
        elif head.startswith('Guidance'):
            prov.account['skipped'] += 1  # 标题
            prov.guidance = '\n'.join(clean_lines(paras[1:]))
            prov.account['stored'] += len(paras) - 1
            body_done = True
        elif ri == 2 or not body_done:
            # 正文区（条款号行之后、五选一之前），可能多段
            for x in paras:
                for y in clean_lines([x]):
                    prov.text = (prov.text + ' ' + y).strip() if prov.text else y
                prov.account['stored'] += 1
            body_done = True
        else:
            for x in paras:
                prov.residuals.append({'where': f'主表行{ri}(未识别)', 'line': x})
                prov.account['residual'] += 1

    # 正文后处理：性质 + 剥标记
    if prov.text:
        joined = prov.text
        for mk in MARKERS:
            if mk in joined:
                prov.markers.append(mk)
                joined = joined.replace(mk, ' ')
        prov.text = re.sub(r'\s+', ' ', joined).strip()
        if re.search(r'\bshall\b', prov.text):
            prov.nature = 'S'
        elif re.search(r'\bshould\b', prov.text):
            prov.nature = 'RP'
    return True


def parse_maturity_table(tbl_xml, prov):
    """判据表 → 三档判据，挂到给定条款。"""
    rows = re.findall(r'<w:tr[ >].*?</w:tr>', tbl_xml, re.S)
    if not rows:
        return False
    first_cells = re.findall(r'<w:tc>.*?</w:tc>', rows[0], re.S)
    if 'Established' not in cell_text(first_cells[0] if first_cells else ''):
        return False
    prov.maturity = prov.maturity or {'desired': None, 'suitability': None, 'tiers': []}
    current_level = None
    for ri, row in enumerate(rows, 1):
        cells = re.findall(r'<w:tc>.*?</w:tc>', row, re.S)
        if len(cells) < 3:
            for x in para_lines(row):
                prov.residuals.append({'where': f'判据表行{ri}(格数异常)', 'line': x})
                prov.account['residual'] += 1
            continue
        level, seq, text = cell_text(cells[0]).strip(), cell_text(cells[1]).strip(), cell_text(cells[2]).strip()
        if level:
            current_level = level
            prov.maturity['tiers'].append({'level': level, 'items': []})
        if not seq:
            # 无 C 序号的行：进残余
            for x in para_lines(row):
                prov.residuals.append({'where': f'判据表行{ri}(无序号)', 'line': x})
                prov.account['residual'] += 1
            continue
        if not prov.maturity['tiers']:
            prov.maturity['tiers'].append({'level': current_level or '?', 'items': []})
        prov.maturity['tiers'][-1]['items'].append({'seq': seq, 'text': text})
        prov.account['stored'] += 1
    return True


def main(path, show_first=False, json_out=None):
    xml = zipfile.ZipFile(path).read('word/document.xml').decode('utf-8')

    provisions = []
    pending = None            # 最近的主表（判据表归属）
    subsection = None
    stats = {'tables_total': 0, 'tables_main': 0, 'tables_maturity': 0, 'tables_other': 0,
             'annex_tables': 0}

    # 文档顺序遍历：表外段落（更新子部分状态）与表格
    for mo in re.finditer(r'<w:tbl>.*?</w:tbl>|<w:p(?:[ >].*?)?>.*?</w:p>', xml, re.S):
        frag = mo.group(0)
        if not frag.startswith('<w:tbl>'):
            for line in para_lines(frag):
                ms = re.match(r'^(\d+\.\d+)\s+(\S.*)$', line)
                if ms and len(line) < 120:
                    subsection = f'{ms.group(1)} {ms.group(2).strip()}'
            continue
        stats['tables_total'] += 1
        # 附件标记：仅图片（drawing/imagedata）；嵌套表是 Assessment Tool 头部正常排版，不算附件
        if '<w:drawing' in frag or '<v:imagedata' in frag:
            stats['annex_tables'] += 1
            rows0 = re.findall(r'<w:tr[ >].*?</w:tr>', frag, re.S)
            head0d = (para_lines(rows0[0]) or ['?'])[0] if rows0 else '?'
            which = []
            if '<w:drawing' in frag:
                which.append('drawing')
            if '<v:imagedata' in frag:
                which.append('imagedata')
            stats.setdefault('annex_detail', []).append(f'{"+".join(which)}:{head0d[:40]}')
        rows = re.findall(r'<w:tr[ >].*?</w:tr>', frag, re.S)
        first = para_lines(rows[0]) if rows else []
        head0 = first[0] if first else ''
        if re.match(r'^[A-Z]{3} \d+\.\d+\.\d+[A-Z]?$', head0):
            prov = Provision()
            if parse_main_table(frag, prov, subsection):
                provisions.append(prov)
                pending = prov
                stats['tables_main'] += 1
        elif 'Established' in head0[:30]:
            if pending is not None and parse_maturity_table(frag, pending):
                stats['tables_maturity'] += 1
            else:
                stats['tables_other'] += 1
        else:
            stats['tables_other'] += 1

    # ===== 汇总报告 =====
    n = len(provisions)
    codes = [p.code for p in provisions]
    dup = sorted({c for c in codes if codes.count(c) > 1})
    # 必填字段完整率：编号/子部分/正文/性质 × 每条
    required = ['code', 'subsection', 'text', 'nature']
    missing = []
    for p in provisions:
        for f in required:
            if not getattr(p, f):
                missing.append(f'{p.code}.{f}')
    fill_rate = 1 - len(missing) / (n * len(required)) if n else 0
    # 判据联动：有[MA]必须有判据；有判据表必须有[MA]
    link_bad = []
    for p in provisions:
        has_ma = '[MA]' in p.markers
        has_tiers = bool(p.maturity and p.maturity['tiers'])
        if has_ma and not has_tiers:
            link_bad.append(f'{p.code}: 有[MA]无判据')
        if has_tiers and not has_ma:
            link_bad.append(f'{p.code}: 有判据无[MA]')
    total_res = sum(len(p.residuals) for p in provisions)
    annex = [p.code for p in provisions if p.markers and False]  # 附件在 stats.annex_tables

    print('================ SPIKE 报告 ================')
    print(f'条款数: {n}（期望 77） | 主表 {stats["tables_main"]} + 判据表 {stats["tables_maturity"]} + 其他 {stats["tables_other"]} = 总表 {stats["tables_total"]}（本脚本的正则切分口径；真实顶层表数为 80，见文件头说明）')
    print(f'条款号范围: {codes[0] if codes else "-"} → {codes[-1] if codes else "-"} | 重复号: {dup or "无"}')
    print(f'必填字段完整率: {fill_rate:.1%}（编号/子部分/正文/性质）' + (f' | 缺失: {missing[:10]}' if missing else ''))
    print(f'判据联动异常: {link_bad or "无"}（有[MA]无判据 或 反之）')
    print(f'残余行总数: {total_res}（期望个位数）')
    print(f'含嵌套表/图片的表格: {stats["annex_tables"]}（附件线索）')
    for dline in stats.get('annex_detail', [])[:25]:
        print(f'  附件线索: {dline}')
    with_ma = sum(1 for p in provisions if '[MA]' in p.markers)
    print(f'带[MA]条款: {with_ma}（期望与判据表数 {stats["tables_maturity"]} 一致）')

    if total_res:
        print('---- 残余清单（全部） ----')
        shown = 0
        for p in provisions:
            for r in p.residuals:
                print(f'  {p.code} @{r["where"]}: {r["line"]}')
                shown += 1
                if shown >= 40:
                    print('  ……（其余见 JSON）')
                    break
            if shown >= 40:
                break

    if show_first and provisions:
        p = provisions[0]
        print('---- 首条抽取结果 ----')
        d = p.to_dict()
        d['text'] = (d['text'] or '')[:180] + '…'
        d['guidance'] = (d['guidance'] or '')[:120] + '…'
        if d['maturity']:
            d['maturity']['desired'] = (d['maturity']['desired'] or '')[:100] + '…'
            d['maturity']['suitability'] = (d['maturity']['suitability'] or '')[:80] + '…'
            for t in d['maturity']['tiers']:
                t['items'] = [{'seq': i['seq'], 'text': i['text'][:60] + '…'} for i in t['items']]
        print(json.dumps(d, ensure_ascii=False, indent=2))
        print(f'平账: 入库 {p.account["stored"]} / 跳过 {p.account["skipped"]} / 残余 {p.account["residual"]}')

    if json_out:
        with open(json_out, 'w', encoding='utf-8') as f:
            json.dump([p.to_dict() for p in provisions], f, ensure_ascii=False, indent=2)
        print(f'完整 JSON 已写入: {json_out}')


if __name__ == '__main__':
    args = sys.argv[1:]
    path = args[0]
    show_first = '--first' in args
    json_out = None
    if '--json' in args:
        json_out = args[args.index('--json') + 1]
    main(path, show_first, json_out)
