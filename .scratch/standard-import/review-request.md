# 评审请求 R07：standard-import T5（条款库查询 + 标准检查单页）——复轮

- 评审范围：`git diff fa0092c...HEAD`（当前 HEAD：`0998f41`，分支 `feat/standard-import-t5`）。基点不变；**R06 以来的增量 = `git diff 4d892b5...0998f41` 一个返工提交**（12 个文件、+140/−57）。请重点核对 R06 必改项处置是否落实、返工有没有引入新问题。
- 规格来源：`.scratch/standard-import/spec.md`；本票工单与实施/返工记录在 `issues/05-item-library.md`（末尾两段 Comments = 实施记录 + R06 返工记录）。
- 规范来源：`docs/adr/`（0001、0002 含修订 1–3）、`GLOSSARY.md`、`docs/design/standard-import-parsing-solution.md` §6/§7.1（D8）、AGENTS.md 写作规范。
- 上一轮报告：`.scratch/standard-import/reviews/R06-review.md`（结论=**有条件通过**：规范轴必改=缩写补注，规格轴必改=ORG 1.6.1 五选一与 D8 矛盾的核对裁定；建议项=空态判空口径等）。
- 输出：按协议第 5 节格式落盘 `.scratch/standard-import/reviews/R07-review.md`，每轴 400 字以内（评审执行者 = code-review 技能，协议 v0.3 第 7 节）。

## R06 处置概要（供核对）

1. 缩写补注：LIKE（模糊查询）4 处、端点注释 1 处、工单 DOM（文档对象模型）/IOSA（国际航协运行安全审计）/M0（里程碑 0）补注、`checklists.vue` 页头 IOSA 补注；代码标识符（`type SQL`、`JSON.parse` 等）不作文案处理，工单留档。
2. 五选一：编排窗口与实施者各自对照原件查证一致——ORG 1.6.1 该行三个选项印 `(Observation)`（观察项），其余 76 条印 `(Finding)`（发现项）；`FIVE_CHOICES` 注释改为如实表述（76/77、引 D8、页面统一按 Finding 模板、已知局限=解析器不逐字入库）；工单自述更正并补记偏差。
3. 空态三分支：[MA]（成熟度评估）标记在而判据空 →「标记存在，判据待发布…」；无标记 →「不适用成熟度评估」。
4. 建议项处置：`disciplineDisplayName` 统一回退、`http-query.ts` 收拢三个端点的参数提取器；明确不做三项（CAB（客舱）空表文案、三元组泥团、markers JSON（JavaScript 对象表示法）解析三处）已在工单留档理由。
5. 返工后验证（编排窗口独立复跑）：typecheck（类型检查）退出码 0；测试 13 文件 254 项全过；页面走查重做 27/27（隔离库、系统 Chrome 无头 + CDP（Chrome 开发工具协议）、新增 1.6.1 模板展示与新空态断言）；真实库与 `data/uploads` 未触碰。
