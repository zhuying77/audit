# 评审报告 R06：standard-import T5（条款库查询 + 标准检查单页）（code-review 技能）

- 评审范围：`git diff fa0092c...HEAD`（HEAD=4d892b5，分支 `feat/standard-import-t5`）
- 双轴：Standards（规范）轴与 Spec（规格）轴并行只读子代理，聚合落盘；子代理未运行命令
- 评审请求：`review-request.md`（R06）

## Standards 轴（规范）

**一、硬违规（文档化标准）**

1. 写作规范（AGENTS.md：「所有全大写英文缩写每次出现都必须括号附中文解释」）：
   - `.scratch/standard-import/issues/05-item-library.md` 新增 Comments：「关闭后 DOM 保留」——DOM 未括注（同段 CDP 已注，属漏网）。
   - `server/api/standard/items.get.ts` 注释「（LIKE 包含）」、`server/utils/item-library-service.ts` 头注「检索用 SQLite…LIKE」及 `LibraryQuery.q` 的 JSDoc（JavaScript 文档注释）「（LIKE 包含匹配…）」——LIKE 多处未括注（工单里注过一次，规范要求每次）。同类：「标准IOSA检查单」（`app/pages/items/checklists.vue` 首行注释及工单）IOSA 未括注，系原型专名引用，边缘判断题。

2. 合规确认（无违规）：检索按 ADR-0002（架构决策记录第 2 号）用 SQLite（嵌入式单文件数据库）LIKE、FTS（全文检索）明确列正式版；附件区如实标注「按人授权的下载控制未完成…修订 3」，兑现修订 3「延期不等于满足」；D3 待翻译、D7 引用标记、组单口径与设计文档 §6/§7 及 D1 一致；测试隔离双目录并快照断言，符合 project-context 第 5 节；零新增依赖符合 ADR-0001（架构决策记录第 1 号）。

**二、基线坏味道（均为判断题）**

- Duplicated Code（重复代码）：`str` 参数提取器在 `items.get.ts`、`checklists.get.ts` 重复，`content.get.ts` 又有带 trim 变体；`JSON.parse(markersJson) as string[]` 在服务里三处重复；两页 `buildQuery`/`loadSeq` 守卫/`resetFilters` 形状重复。
- Primitive Obsession（基本类型偏执）：`app/pages/items/index.vue` 空表文案硬编码 `disciplineFilter === 'CAB'`，与专业字典既有 `notApplicable` 标记（D6 口径）双轨。
- Data Clumps（数据泥团）：`{version, discipline, subsection}` 三元组贯穿服务、前端与测试。
- 小不一致：`disciplineName` 回退三处口径不一（详情页有 DISCIPLINE_NAMES 兜底，组单/内容页无）。

## Spec 轴（规格）

**(a) 规格要求但缺失/部分实现**：未发现实质缺失。工单范围四项（查询页/详情/检查单页/只读控制）与规格故事 16–19 逐条对应；测试要求「API（应用程序接口）端到端：多维查询正确性（筛选组合）」已兑现；验收 4 全链走查按分工不归本票。

**(b) 越界**：唯一触碰已评审代码的 `publish-service.ts` +2 行回填 `sourceResultId`，判**合理跨票小修而非范围蔓延（scope creep）**：该列属 M0（里程碑 0）已批 schema（表结构）既有列，设计文档 D7「指向批次存档原文件」与规格 Out of Scope「该入口如实标注『未完成』」均依赖它，不补则 D7 落空；插入/覆盖两路均写入（评审者已核实 `server/utils/publish-service.ts:301-324`），工单已记录。附件引用区块未列入工单范围明细但属 D7 兑现；空库引导为无害增强。

**(c) 看似实现但可能不对**：①设计文档 D8 记载「ORG（组织）1.6.1……该条五选一印成『观察项』属源文件自身不一致」，与实施者「五选一 77 条文本完全一致」实测相抵触——若 D8 所指即该行原文，固定模板会掩盖该差异，须对照原件裁定并记录；②详情空态文案「无 [MA]（成熟度评估）标记」按判据内容而非标记判空，标记在而判据空时误导（演示数据不触发）。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] **有条件通过**（必改项如下）
- [ ] 需返工

必改项：

1. （规范轴）补齐 DOM、LIKE、IOSA 等缩写的中文括注（写作规范硬性）。
2. （规格轴①）核对 ORG 1.6.1 五选一与 D8 记载的矛盾，对照原件/基准裁定后在工单记录结论。

建议项（不阻塞）：规格轴②空态判空口径；规范轴的重复与不一致等坏味道酌情处理或留档。
