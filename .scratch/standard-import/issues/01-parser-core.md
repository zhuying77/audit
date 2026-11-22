# T1：解析器核心（Node 端，含测试）

Status: ready-for-human
Blocked by: 00
Spec: `.scratch/standard-import/spec.md`

## 范围

- 纯函数解析器：输入 docx 文件字节 → 输出 `{ provisions: 九字段记录[], stats, residuals }`（形状见 spec「解析目标」）
- 实现全部结构规则（spec「结构规则」六条：表格分类/配对、锚点行、嵌套判据头部、档名垂直继承、私有区符号剥离、附件判定、标记剥离、shall/should）
- 平账机制：每条记录入库行+跳过行+残余行 = 输入行，差一即报错
- Drizzle schema：audit_item、maturity_criteria、standard_subsection、standard_discipline、standard_version 五表（import_* 两表在 T4）

## 验收标准

1. 金样本：真实 ORG 分册解析结果与 `.scratch/spike-org-result.json` 全量对拍一致（77 条、四数字：77/100%/0/0）
2. 抽查条款字段值与 spike 一致：ORG 1.1.1（全字段）、1.1.2（无判据变体）、2.1.1（十四条判据档位分布）、3.3.1（私有区符号行动行）
3. 构造样本：五选一行数异常→整块报残余；判据表格数异常→报残余；无判据条款→maturity 为空不报错

## 测试要求

- 测试文件与解析器同层；只断言输出结构与数字，不断言内部实现
- 金样本文件路径用 materials/ 下真实文件，不复制副本
- 对拍基准（`tools/spike_parse_org.py` 与 spike JSON）在本票期间不得修改

## Comments

- 2026-11-22 ZCode：tdd（测试驱动开发）四循环完成。验收记录：金样本 77 条与 `.scratch/spike-org-result.json` **逐条 deep equal（深度相等）**（含四数字 77/100%/0/0、[MA]（成熟度适用）↔判据 20 联动）；构造样本 4 分支全过（五选一异常 4 段→残余、无判据条款→RP（建议措施）性质、判据表 1 格行→格数异常残余、私有区符号行→剥离入库）。五表 schema 落地（迁移 0001）。实施中发现：构造样本误拼「一格一段」被「多格行进残余」防御规则拦下——防御行为符合设计。
- 2026-11-22 ZCode（补充核对，T2 走查收尾时做）：**性质字段的独立交叉核对。** 把解析器按正文措辞判出的性质，与分册五选一所印标注逐条比对：77 条中 57 条（判强制、印发现项）、19 条（判建议、印观察项）一致；**1 条不一致：ORG（组织专业）1.6.1**——解析器判为强制（正文含 shall），分册五选一却印「观察项」。
  - 查证：intro 分册原文「Standards always contain the word "shall"」「Recommended Practices always contain the italicized word "should"」，即规范级别以措辞为准；该条在 Ed17 全册第 64 页与 Ed18 分册的正文措辞都是 shall。**结论：解析器的判定符合规范定义；这是源文件（IATA（国际航协）检查单）自身不一致，不改规则与基准。**
  - 局限：本次核对只在 ORG 分册上做，其他专业分册是否也有此类不一致尚未检查。
  - 建议（未实施）：解析器增加交叉校验——措辞判定与五选一标注不一致时，把置信标记置为需人工确认，供 T3 校核台提示。是否采纳待裁定。
  - 为什么对拍没发现：Python 基准与 Node 实现共用同一条措辞规则，对拍只能证明两者一致，不能证明规则本身正确；性质字段的正确性要靠与独立来源（分册标注、intro 定义）比对。
