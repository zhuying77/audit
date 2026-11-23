# 评审报告 R04：standard-import（code-review 技能）

- 评审范围：`git diff ab17fef...HEAD`（执行时 HEAD：`3ff2049`，含 R03 返工、T4 实现与协作文档）；按请求排除 package-lock.json 与 server/db/migrations/meta。
- 执行：协作协议 v0.3 第 7 节——code-review 技能（matt-pocock-skills）双轴并行子代理，ZCode 聚合落盘。
- 上一轮报告：reviews/R03-codex.md（结论=需返工，3 项）。

## Standards 轴（规范）

- **无硬违规**：写作规范（缩写括注）、ADR-0002（架构决策记录第 2 号）修订 1–3（XML 树解析、pdfjs 交叉校验、下载入口如实标注延期）、D2/D4/D5/D8 演示边界与 GLOSSARY 术语均在 diff 中落实。以下为基线坏味道（均为判断题）：
- `server/utils/import-service.ts:17,20`｜判断题｜重复代码＋基本类型偏执｜残余类别「结构异常」常量与 ism-parser.ts:68 重复，且靠 where 显示串前缀反解类别｜Residual 增加 kind 结构化字段，单一出处
- `server/utils/publish-service.ts:176-186`｜判断题｜重复代码｜残余未处置/补录/忽略统计与 review-service.ts:78（toView）重复实现｜提取共享统计函数
- `test/e2e-standard-import.test.ts:35-76`｜判断题｜重复代码｜removeTestPath/snapshot/fileStamp 与 publish-diff-pdf.test.ts:41-62、import-archive-recovery.test.ts:22-46 三处近同｜提取进已有的 test/helpers
- `app/utils/standard-labels.ts:23`｜判断题｜重复代码｜MARKER_OPTIONS 复制 ism-parser.ts:63（工单已记录接受跨边界不共享）｜建 shared/ 收拢常量
- `app/pages/items/import.vue:419`｜判断题｜重复代码｜内联性质三元，同文件已导入 natureLabel 却未用｜复用标签函数
- `app/pages/items/import-review.vue:246`｜判断题｜神秘命名（陈旧注释）｜nextPendingId 上残留孤儿注释「跳到当前条款之后…」与实现不符｜删除该行
- `server/utils/pdf-check-service.ts:23`｜判断题｜重复代码｜八专业码枚举与 publish-service.ts:22 各写一份｜共享一份专业码常量
- `app/pages/items/import.vue`（522 行）｜判断题｜发散式变化｜T2、T4 两轮叠加同一页，发布+差异+PDF 校验约 300 行内联｜按步骤拆组件
- `server/utils/ism-parser.ts:363`｜判断题｜数据泥团｜必填字段口径三处定义且不一致（fillRate 含 code；import-service.ts:22、review-service.ts:39 不含）｜统一一份必填清单

## Spec 轴（规格）

- **R03 三项已核对，均已在当前代码解决**：①下载入口 3 处均标注「按人授权未完成：延期至权限体系实施时补做」（import.vue:400、import-review.vue:327/402，附件气泡含「延期，未完成」）；②共享布尔 `switchingInSubmit` 已删除，`selectItem` 由 `busy.value` 全窗口拦截、内部跳转改 `nextPendingId()` 锁内直载（import-review.vue:106、133-135）；③两处 `rmSync` 各自独立捕获、清理失败不拦撤销且如实留残留（import-service.ts:128-132、146-150）。
- **硬要求核验均落实**：.doc 拒绝（import-service.ts:73-74）；中文空+待翻译（schema.ts:45 + import.vue:482）；不勾已知悉禁发布（publish-service.ts:252-253 服务端强制 + 页面按钮 disabled）；绝不静默覆盖（哈希重复指向原批次；发布碰撞→差异报告→显式覆盖，事务内抢注中止整体回滚，publish-service.ts:262、316-318）；平账含嵌套表（ism-parser.ts:157-165 settle）。
- **发现**：
- 存疑｜`server/db/schema.ts:83`（importBatch）｜spec 故事 15「每次导入留痕：文件、哈希、版本、导入人、时间、解析结果统计、错误明细（ITEM-07）」、设计文档 §6「import_batch（批次：…统计、错误明细）」｜import_batch 无错误明细字段，statsJson 仅存计数；逐条错误（置信标记/残余/处置）散在 import_item_result，信息未丢但非规格原文的批次级「错误明细」形态，请人工裁断是否算满足。
- 无越界发现（协作文档属任务声明的评审范围；T5 相关故事 16-19 系另一未开工工单，已如实记录，不算缺失）。

## 结论

- [x] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [ ] 需返工

归纳判据（协作协议 v0.3 第 7 节）：结论由 ZCode 按技能发现归纳——规范轴 9 条全部是判断题（无硬违规），规格轴仅 1 条存疑（信息未丢、属形态口径），无缺失、无越界、无行为缺陷，均不构成「重大发现」，故判「通过」。发现项的处置见下方 Comments，R05 复核。

## Comments（ZCode 处置记录，2026-11-23）

逐条核实后处置（核实属实才动手；#4 属「工单已记录的授权解释」按成文标准覆盖基线原则不修）：

| # | 发现 | 处置 |
|---|---|---|
| 1 | 残余类别常量重复+前缀反解 | **已修**：`KIND_STRUCTURAL` 由 ism-parser 导出（单一出处），import-service 改导入。结构化 `kind` 字段不动——改 Residual 形状会破坏对拍基准（spec Further Notes 明确基准不得修改），如实留档 |
| 2 | 残余统计两服务重复 | **留档**：两处形状不同（批次聚合 vs 逐条视图），T5 重构窗口统一 |
| 3 | 测试隔离辅助三处近同 | **已修**：提取 `test/helpers/test-isolation.ts`（工厂按前缀传白名单），三个测试文件改用；收拢时曾误删 e2e 的 `listFiles` 与单测的 `rmSync` 导入，测试运行抓出后已修 |
| 4 | MARKER_OPTIONS 跨边界复制 | **不修（成文标准覆盖基线）**：工单 03 Comments 已记录「前端只取类型不打包服务端代码」的边界决策，baseline 被授权解释覆盖 |
| 5 | import.vue 内联性质三元 | **已修**：standard-labels 新增 `natureTag`（短文案+颜色，同 confidenceTag 样式），表格列改用 |
| 6 | nextPendingId 孤儿注释 | **已修**：删除（R03 返工遗留的旧注释） |
| 7 | 专业码枚举两处 | **已修**：新建 `server/utils/disciplines.ts`（DISCIPLINE_CODES + DISCIPLINE_NAMES），发布与 PDF 校验共用，正则由清单拼接 |
| 8 | import.vue 发散式变化 | **留档**：按步骤拆组件是结构性重构，T5 窗口处理 |
| 9 | 必填口径三处不一致 | **已修**：ism-parser 导出 `REQUIRED_FIELDS`（code+subsection+text+nature），fillRate、置信判定、确认拦截三处共用；对 ORG 金样本数值无影响（fillRate 仍 100%） |
| Spec 存疑 | 批次级「错误明细」形态 | **留档待用户复核**：错误明细由逐条 `import_item_result`（残余行/处置/置信）承载、批次级 statsJson 聚合计数，信息未丢；是否需批次级明细字段交用户在确认合并时裁断 |

修复后验证：类型检查 0 错误；全量 6 文件 **56 项通过**（收拢过程的两次误删由测试运行抓出并修复）。

## Comments（续，2026-11-23 用户裁定）

- **Spec 存疑项（批次级「错误明细」形态）：用户裁定接受现状**——错误明细由逐条 `import_item_result`（残余行/处置/置信）承载、批次级 `statsJson` 聚合计数，不另设批次级明细字段。记录于工单 04「用户裁定」节。该项关闭。
- **用户确认合并**：R04/R05 连续两轮通过达成后，用户确认合并到 main（fast-forward）。
