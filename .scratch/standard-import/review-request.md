# 评审请求 R05：standard-import（标准库导入：ISM（IOSA 标准手册）Word（微软文字格式）/PDF（便携文档格式）解析入库）

- 评审范围：`git diff ab17fef...HEAD`（当前 HEAD：`22ad2c9`）。基点不变。**R04 以来的增量 = `git diff 3ff2049...22ad2c9` 两个提交**：R04 报告落盘（含双轴发现）+ 建议项处置（`22ad2c9`）。请重点核对 R04 的 9 条判断题处置是否落实、处置过程有没有引入新问题。
- 规格来源：`.scratch/standard-import/spec.md`；分票验收标准与实施记录在 `issues/00`–`04`（工单 04 末尾 = T4 实施记录）。
- 规范来源：`docs/adr/`（0001、0002 含修订 1–3）、`GLOSSARY.md`、`docs/design/standard-import-parsing-solution.md`（§4/§6/§7.1）、AGENTS.md 写作规范。
- 上一轮报告：`.scratch/standard-import/reviews/R04-review.md`（结论=**通过**：规范轴 9 条判断题无硬违规、规格轴 1 条存疑待用户裁断；文末 Comments = ZCode 逐条处置表：#1/3/5/6/7/9 已修、#2/8 留档、#4 授权解释覆盖、Spec 存疑留档待用户复核）。
- 输出：按协议第 5 节格式落盘 `.scratch/standard-import/reviews/R05-review.md`，每轴 400 字以内（评审执行者 = code-review 技能，协议 v0.3 第 7 节）。

## 本轮增量的变更明细（实施者自述，供核对）

- `server/utils/ism-parser.ts`：导出 `KIND_STRUCTURAL` 与 `REQUIRED_FIELDS`（code+subsection+text+nature），fillRate 改用共享清单——对 ORG 金样本数值无影响（fillRate 仍 100%）。
- `server/utils/import-service.ts`：删除本地 `KIND_STRUCTURAL` 副本改导入；`confidenceOf` 的必填判定改用 `REQUIRED_FIELDS`。
- `server/utils/review-service.ts`：`REQUIRED` 改用 `REQUIRED_FIELDS`（FIELD_LABEL 增加 code 条目；code 实际不会缺，口径统一）。
- `server/utils/disciplines.ts`（新增）：`DISCIPLINE_CODES` + `DISCIPLINE_NAMES` 单一出处；`publish-service.ts` 删本地副本改导入；`pdf-check-service.ts` 的条款号正则由 `DISCIPLINE_CODES` 拼接。
- `app/utils/standard-labels.ts`：新增 `natureTag`（短文案+颜色）；`import.vue` 预览表格的「性质」列改用（原内联三元删除）。
- `app/pages/items/import-review.vue`：删除 `nextPendingId` 上方的孤儿注释（R03 返工遗留）。
- `test/helpers/test-isolation.ts`（新增）：`createTestIsolation(prefix)` 收拢 removeTestPath（白名单）/snapshot（递归含子目录）/fileStamp；`e2e-standard-import`、`import-archive-recovery`、`publish-diff-pdf` 三个测试文件改用（前缀各自传入）。
- **未动的处置**：#2（残余统计两服务重复）、#8（import.vue 发散式变化）留 T5 重构窗口；#4（MARKER_OPTIONS 跨边界复制）按工单 03 已记录的边界决策不修；Spec 存疑（批次级错误明细形态）留档待用户复核。

## 请评审者特别留意（实施者自述，供核对，不要求认同）

1. 处置提交 `22ad2c9` 后验证：类型检查 0 错误；全量 6 文件 **56 项通过**。收拢过程曾两次误删（e2e 的 `listFiles`、单测桩里的 `rmSync`），均由测试运行抓出并修复——如你发现同类的收拢遗漏，请指出。
2. 类型检查仍不覆盖 `test/` 目录（历轮相同）。
3. `REQUIRED_FIELDS` 含 `code`：对真实数据无行为影响（条款主表无编号就不构成主表），只为三处口径一致；如你认为确认拦截不应包含 code，请作为判断题提出。
4. 开发库与真实存档未触碰（测试内快照断言通过）。
5. 提交仍在功能分支 `feat/standard-import`；本轮为第五轮（新机制第二轮），连续两轮「通过」且用户确认后合并。

## 验证（本轮最终状态，实施者自述）

- 类型检查 0 错误；全量 6 文件 **56 项通过**；开发库与真实存档在测试前后快照一致。
