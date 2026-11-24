# 评审请求 R06：standard-import T5（条款库查询 + 标准检查单页）

- 评审范围：`git diff fa0092c...HEAD`（当前 HEAD：`4d892b5`，分支 `feat/standard-import-t5`）——基点 fa0092c 为 T5 开工前的 docs 提交，diff 即 T5 全部实施（14 个文件、+1416 行）。
- 规格来源：`.scratch/standard-import/spec.md`（User Stories、Implementation Decisions 的 D1/D3/D7、ITEM-03/ITEM-04）；本票工单与实施记录在 `issues/05-item-library.md`（末尾 Comments = T5 实施记录，2026-11-24）。
- 规范来源：`docs/adr/`（0001、0002 含修订 1–3——注意 ADR-0002（架构决策记录第 2 号）边界：条款检索用 SQLite（嵌入式单文件数据库）LIKE（模糊查询）、FTS（全文检索）列正式版；附件下载按人授权已裁定延期、页面不得宣称已做权限控制）、`GLOSSARY.md`（如存在）、`docs/design/standard-import-parsing-solution.md` §6/§7（组单口径与验收标准）、AGENTS.md 写作规范（全大写缩写每次括注中文）。
- 上一轮报告：无（本票首审；R01–R05 为此前工单 T0–T4 的评审历史，本次评审对象仅为上述 diff）。
- 输出：按协议第 5 节格式落盘 `.scratch/standard-import/reviews/R06-review.md`，每轴 400 字以内（评审执行者 = code-review 技能，协议 v0.3 第 7 节）。

## 变更明细（实施者自述，供核对）

**新增 8 个文件**：`server/utils/item-library-service.ts`（只读查询服务：多维筛选、详情、组单派生视图）、`server/api/standard/items.get.ts`、`server/api/standard/items/[id].get.ts`、`server/api/standard/checklists.get.ts`、`server/api/standard/checklists/content.get.ts`、`server/api/standard/versions.get.ts`（五个只读端点）、`app/pages/items/checklists.vue`（标准检查单页）、`test/item-library-query.test.ts`（端到端 18 项）。

**修改 6 个文件**：`app/pages/items/index.vue`（T0 占位替换为条款库查询页 + 详情抽屉）、`app/layouts/default.vue`（侧栏挂「标准检查单」入口）、`app/utils/standard-labels.ts`（`FIVE_CHOICES` 与 `translationLabel`）、`app/pages/items/import.vue`（发布摘要占位文案指向新页）、`server/utils/publish-service.ts`（+2 行）、`issues/05-item-library.md`（实施记录）。

## 请评审者特别留意（编排窗口标注，供核实，不要求认同）

1. **跨票小修（唯一触碰已评审代码之处）**：`server/utils/publish-service.ts` 发布入库补写 `sourceResultId: item.id`（2 行）——该列是 M0（里程碑 0）给 `audit_item` 的补强列，T4 实现早于它从未回填；T5 条款详情的附件引用（D7）依赖此列，不补则附件恒显示「无」。开发库存量 77 行沿用「存量不回填」口径仍为 NULL（ORG（组织）分册无附件条款，实际无影响）。覆盖发布会更新该列指向最新批次——属 T4 语义微调，请评估是否可接受。
2. 检索实现：LIKE 字面转义（`%` 与 `_` 转义、`escape '\\'`），Drizzle（对象关系映射）参数化片段，无裸 SQL（结构化查询语言）字符串拼接。
3. 条款只读控制（ITEM-04）：两页无编辑入口，尾注/脚注明示变更走标准版本维护流程。
4. 五选一为固定模板展示（解析器不逐字入库）——实施记录列为已知局限。
5. 验证（编排窗口独立复跑，非自述）：`npm run typecheck` 退出码 0；`npm run test` 13 个文件 254 项全过（基线 236 +18）、退出码 0；真实库一族文件与 `data/uploads` 未触碰。页面走查由实施者在隔离库上做过 22/22（系统 Chrome 无头 + CDP（Chrome 开发工具协议），视口 1680×1000）——**若本轮触发返工，返工后走查须重做**。
