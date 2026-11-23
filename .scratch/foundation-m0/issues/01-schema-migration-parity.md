# 01: 全量表定义与一次迁移落地（48 表+结构对拍）

**What to build:** 开发者在一个全新隔离库上执行迁移后，48 张目标表全部建成，且用自动化对拍工具验证与已评审的建表参考脚本逐表一致（表清单、列、类型、非空、唯一约束、检查约束、外键）；开发库副本迁移演练证明标准导入的存量数据（批次、已发布条款）不丢不重。这是后续所有模块的公共地基——完成后任何模块不再各自建表（用户裁定 domain-004：一次建全）。

**Blocked by:** None（可立即开工；开工时若工作区仍有其他窗口未提交改动，先协调归属）。

**Status:** ready-for-human

- [x] 以 docs/design/database-schema.sql 为权威，在对象关系映射定义中落地 48 张表（40 新增+8 张沿用补强），新分支基于 main
- [x] 生成一次增量迁移（编号接现有迁移链），隔离库执行成功
- [x] 结构对拍工具：迁移产物与建表参考脚本在内存库逐表比对，48 表全部一致；对拍纳入自动化验证命令
- [x] 8 表补强列落实：追溯列与校核人身份列按设计新增且可空、存量不回填；发布时间以已落地的 publish_time 列为准，不新增重复语义列
- [x] 开发库副本迁移演练：迁移前后批次与已发布条款行数一致、关键字段无损；全程不触碰 data/audit.db 与 data/uploads
- [x] npm run typecheck 0 错误；npm run test 全过（含既有 56 项）

## Comments

- 2026-11-23（实施完成，分支 feat/foundation-m0）：
  - 全量定义落 `server/db/schema.ts`；迁移 `0006_pink_sir_ram.sql`（40 新建+audit_item/import_item_result/maturity_criteria/standard_subsection 四表重建保数据+import_batch 两列直加）。
  - 生成物两处手工修正（均有依据）：①重建语句 SELECT 里的新增列（source_result_id/reviewer_user_id）改为 NULL 透传——drizzle 生成物缺陷，旧表无该列且存量本就不回填（设计文档 §11）；②standard_subsection 重建块移至 audit_item 之前——复合外键要求父表唯一键先就位；③末条语句保持 0000–0005 惯例不带断点标记（drizzle-orm 库版 migrator 会把空尾块当语句执行，实测报错后恢复惯例形态）。
  - 对拍测试 `test/schema-parity.test.ts` 57 项全过：表清单 1 + 逐表 48（列/唯一索引含部分索引条件/外键）+ 行为抽查 8（审计类型枚举、结论分域、风险调整三件套、已填写不得调减、同任务同检查单唯一、单据一对一、注册期报告唯一 final、配置唯一 active）。语义等价归一化三条：主键隐式非空、类型大小写、排除 `__drizzle_migrations` 账本表。
  - 开发库副本演练（临时目录）：migrate 退出码 0；迁移后 48 业务表；存量 1 批次 + 77 条解析结果行数与抽样字段一致；`pragma foreign_key_check` 通过；原库 `data/audit.db` 只读复制、未写入。（勘误，R03 轮补充：该次成功副本处于账本齐备状态；后续对无账本副本复跑时 CLI 失败，详见下方「已知限制」段与 04 号票。）
  - 全量验证：`npm run test` 113 项通过（56 既有 + 57 新增）；`npm run typecheck` 退出码 0。
  - 建表参考脚本与字典同步：`import_batch` 的 `published_at` 改为 `publish_time` 并补 `publish_residual_ack`（以 T4 已落地列为准，设计文档 §11 已注记）；字典经 `--write-dictionary` 再生成，隔离校验 33 项通过。

- 2026-11-23（R01 返工，处置记录）：
  - Standards 轴①：补齐全部状态/枚举域约束（115 处 check 与参考脚本计数一致，逐表核对）；生成迁移 0007（39 段表重建加约束，数据保全——R03 勘误：原记 38 张系 `__new_*` 段计数笔误）。命名冲突修正一处（ck_assessment_conclusion_values 与分域 check 区分）。
  - Spec 轴②：补 `ix_import_result_batch` 索引；对拍测试**新增三维度**——非唯一索引列集合、每表 check 计数（文本不同形但数量分叉即拦截）、状态域非法值拒绝抽查。对拍 58 项全过、全量 114 项通过、typecheck 退出码 0。
  - 缩写补注：schema 头注释 ISO（国际标准组织）8601、ADR（架构决策记录）第 1 号、测试名五类审计类型编码。
  - 演练比对范围定义（Spec 轴存疑①闭环）：表清单+行数（import_batch/import_item_result/audit_item/standard_version/standard_subsection）+抽样字段（import_item_result 的 code/subsection_code/confidence/review_status 首三行）+外键检查+完整性检查；原库只读复制。
  - **已知限制（记入交付边界）**：开发库 data/audit.db 非经迁移链建立（无 __drizzle_migrations 账本），`drizzle-kit migrate` 在其副本上会从 0000 重放并与既有表冲突（CLI 静默退出 1）。逐句执行 0006+0007 于副本验证通过（48 表、外键与完整性检查通过、存量与抽样无损）。真实开发库升级需先做账本基线化或改用受控脚本执行——作为后续票处理，不阻塞本工单验收（验收要求为隔离库执行成功+副本演练无损，均已证）。
