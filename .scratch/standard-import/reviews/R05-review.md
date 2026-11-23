# 评审报告 R05：standard-import（code-review 技能）

- 评审范围：`git diff ab17fef...HEAD`（执行时 HEAD：`41a8120`）；按请求排除 package-lock.json 与 server/db/migrations/meta。**重点增量 = `git diff 3ff2049...22ad2c9`（R04 九条判断题的处置提交）**。
- 执行：协作协议 v0.3 第 7 节——code-review 技能（matt-pocock-skills）双轴并行子代理，ZCode 聚合落盘。
- 上一轮报告：reviews/R04-review.md（结论=通过）。

## Standards 轴（规范）

- R04 处置核对：#1/#3/#5/#6/#7/#9 均已落实，#2/#8 留 T5（任务五）、#4 授权解释均合理（工单 03:67 记录跨边界不共享原则，standard-labels 头部亦有互指注释）。**无硬违规**。处置提交引入的新坏味道（均判断题）：
- `test/e2e-standard-import.test.ts:9`｜判断题｜重复代码收拢遗留的死导入｜rmSync/existsSync/statSync 收拢后零使用（收拢前均有使用），类型检查不覆盖 test/ 故未拦｜删至 `{ mkdirSync, readFileSync, readdirSync }`
- `test/publish-diff-pdf.test.ts:7`｜判断题｜同上｜createHash 仅剩导入行本身｜删除该导入
- `server/utils/disciplines.ts:1`｜判断题｜陈旧注释（神秘命名族）｜注释称「解析器…共用」，但 ism-parser 实未导入专业码清单、内部也无该清单｜措辞改为「交叉校验与发布入库共用」，或让解析器真正接入
- `server/utils/disciplines.ts:5`｜判断题｜基本类型偏执｜DISCIPLINE_NAMES 用 `Record<string,string>`，未锁定键与 DISCIPLINE_CODES 一致，新增分册需手工同步两表｜键类型改 `typeof DISCIPLINE_CODES[number]` 以保穷举

## Spec 轴（规格）

**处置增量 `3ff2049...22ad2c9` 的等价性声明逐项核实成立：**

1. **REQUIRED_FIELDS**（ism-parser.ts:72）：fillRate 分母与旧内联清单同序同值（code+subsection+text+nature），数值不变；confidenceOf（import-service.ts:18）新增 code 判空，但解析器在 ism-parser.ts:337-340 由 `RE_CODE` 命中才建条款（`if (!discipline || !provisionNo) continue`），code 恒非空；确认拦截侧 revise 重建时 `code: base.code`（review-service.ts:200），人工修正改不到 code——「code 实际不会缺」两路径均属实，外部行为无变化。
2. **disciplines.ts**：DISCIPLINE_NAMES 与 publish-service 旧本地副本逐项相同；CLAUSE_RE 由 DISCIPLINE_CODES 按原字面量同序拼接（pdf-check-service.ts:24），正则等价。
3. **natureTag**（standard-labels.ts:46-50）：S→danger/强制、RP→info/建议、其余 info/未判定，与被删的内联三元完全等价。
4. 测试隔离工厂：三个文件白名单前缀（test-e2e/test-unit/test-t4）、快照递归与指纹逻辑逐一保留，另加了 `data/test-` 前缀硬校验，无行为变化。

**发现（均为收拢遗漏类，无行为影响）：**
- 存疑｜`server/utils/publish-service.ts:14`｜`import { DISCIPLINE_CODES, DISCIPLINE_NAMES } from './disciplines'`｜DISCIPLINE_CODES 导入后全文件未使用（仅 268 行用 NAMES；旧版亦无码表），属死导入。
- 存疑｜`test/publish-diff-pdf.test.ts:7`｜`import { createHash } from 'node:crypto'`｜snapshot 移入 helper 后本文件 createHash 0 处调用；typecheck 不覆盖 test/ 故未被拦截——即请求「特别留意」第 1 点所指同类遗漏。

**规格回退复查**：增量不触及 User Stories 1–15 与工单 04 验收面（纯常量/测试收拢）；R04 已核的硬要求无回退；Spec 存疑项（批次级错误明细形态）状态未变，仍留档待用户裁断。本轴无缺失、无越界。

## 结论

- [x] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [ ] 需返工

归纳判据（协作协议 v0.3 第 7 节）：结论由 ZCode 按技能发现归纳——规范轴 4 条、规格轴 2 条全部是收拢遗留的卫生级判断题（死导入/注释措辞/键类型），无行为影响、无硬违规、无缺失、无越界，不构成「重大发现」，故判「通过」。发现项已在本轮同步修复（见 Comments），修复后验证通过。

## Comments（ZCode 处置记录，2026-11-23）

| # | 发现 | 处置 |
|---|---|---|
| 1 | e2e 死导入（rmSync/existsSync/statSync） | **已修**：删至 `{ mkdirSync, readFileSync, readdirSync }`（mkdirSync 在并发上传用例仍在用） |
| 2 | publish-diff-pdf 死导入（createHash） | **已修**：删除导入行 |
| 3 | disciplines.ts 注释称「解析器…共用」 | **已修**：措辞改为「发布入库与 PDF 交叉校验共用；解析器按正文自带的代码工作，不引用本清单」 |
| 4 | DISCIPLINE_NAMES 键未锁穷举 | **已修**：新增 `DisciplineCode` 类型，键改为 `Record<DisciplineCode, string>`；publish-service 索引处用断言 + 原有 fallback（运行时码来自解析输出，可能超出预定义清单，保持原行为并注释说明） |
| 5 | publish-service 死导入（DISCIPLINE_CODES） | **已修**：导入改为 `{ DISCIPLINE_NAMES, type DisciplineCode }` |

修复后验证：类型检查 0 错误；全量 6 文件 **56 项通过**。本轮改动为死导入/注释/类型锁，不触及任何页面行为，故未重做页面走查（R04 走查 45 项仍覆盖现状）。
