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
