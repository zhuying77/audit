# 01: 全量表定义与一次迁移落地（48 表+结构对拍）

**What to build:** 开发者在一个全新隔离库上执行迁移后，48 张目标表全部建成，且用自动化对拍工具验证与已评审的建表参考脚本逐表一致（表清单、列、类型、非空、唯一约束、检查约束、外键）；开发库副本迁移演练证明标准导入的存量数据（批次、已发布条款）不丢不重。这是后续所有模块的公共地基——完成后任何模块不再各自建表（用户裁定 domain-004：一次建全）。

**Blocked by:** None（可立即开工；开工时若工作区仍有其他窗口未提交改动，先协调归属）。

**Status:** done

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
  - **已知限制（记入交付边界）**：开发库 data/audit.db 非经迁移链建立（无 __drizzle_migrations 账本），`drizzle-kit migrate` 在其副本上会从 0000 重放并与既有表冲突（CLI（命令行界面）静默退出 1）。逐句执行 0006+0007 于副本验证通过（48 表、外键与完整性检查通过、存量与抽样无损）。真实开发库升级需先做账本基线化或改用受控脚本执行——作为后续票处理，不阻塞本工单验收（验收要求为隔离库执行成功+副本演练无损，均已证）。

- 2026-11-23（关票，autopilot（自主接力）执行窗口 #1）：
  - 关票依据：R02、R03 连续两轮「通过」（`reviews/R02-review.md`、`reviews/R03-review.md`，提交 75c00dd、5468a30）。**归因说明：R01 返工（9444ac4）与 R02、R03 两轮评审均由在飞旧会话 `sess_0611b90f` 完成；窗口 #1 未并行改动代码，只做了协调（请其停手留痕）、独立复核与关票**（记账见 `.scratch/autopilot/deferred.md`）。
  - 窗口 #1 独立复核（当前提交 5468a30，23:11—23:14）：`npm run typecheck` 退出码 0；`npm run test` 7 个文件 114 项全过、退出码 0；`data/audit.db`、`data/audit.db-wal`、`data/uploads` 修改时间与复核前一致（未被触碰）。
  - 遗留移交：①分支未合并——按 autopilot（自主接力）运行手册，M0（里程碑 0）全部工单关票后置 PAUSED-FOR-USER（暂停待用户），等用户验收合并；②开发库迁移账本基线化由 04 号票承接（needs-triage，待分诊；动真实开发库前须经用户确认）；③缩写补注一处：本票「已知限制」段的 CLI（命令行界面）补括注。

- 2026-11-24（更正，autopilot（自主接力）执行窗口 #1 的实施子代理；依据工单 04、05。只追加，上文原样保留）：
  - **上面「已知限制」一段的判断不对，作废**。开发库 `data/audit.db` **有**账本表 `__drizzle_migrations`：六行，散列与时间戳和迁移器自己生成的逐行相同，它本来就是经迁移链建立的。`drizzle-kit migrate` 在它的副本上**不会**从 0000 重放，也就不存在与既有表冲突。
  - **真实原因是外键**：better-sqlite3 驱动默认开启外键约束；迁移 0007 重建父表 `import_batch` 时先删旧表，子表 `import_item_result` 的行还引用着它，`DROP TABLE import_batch` 报 `FOREIGN KEY constraint failed`，迁移整体回滚。迁移文件里原有的 `PRAGMA foreign_keys=OFF` 与 `PRAGMA foreign_keys=ON` 不起作用——迁移器在一个事务里执行迁移，这个开关在事务内是空操作。「静默退出 1」另有原因：drizzle-kit 的进度渲染器吞掉错误后直接退出。
  - **当时演练为什么没发现**：空库没有行，所以隔离库迁移与结构对拍都过。首次副本演练成功时迁移链到 0006 为止——0006 不删 `import_batch`（实测外键开启时应用到 0006 成功，再加 0007 才失败）；R01 返工加入 0007 之后，迁移器没有再在带数据的副本上跑过，0007 是逐句执行的，不经过迁移器的事务。「迁移器没有再跑过」与「逐句执行不经过迁移器的事务」是依据实验和时间线的推断，没有当时的记录可查。随后把失败归因成了「无账本」。
  - **证据**（2026-11-24，全部在 `data/audit.db` 的文件副本上实测，原库未被触碰；窗口 #1 独立复现属实）：`DATABASE_URL=<副本> npm run db:migrate` 退出码 1、不打印原因；迁移器本体报错在 `DROP TABLE import_batch`，底层错误码 `SQLITE_CONSTRAINT_FOREIGNKEY`；账本六行，结构等于迁移链上 0000—0005 应用完的那一步；事务内执行 `PRAGMA foreign_keys=OFF` 之后取值仍为 1。
  - **处置**：修迁移文件见工单 05；开发库迁移的执行载体与真实开发库的操作步骤见工单 04。
  - **补充更正（窗口 #1，评审 R09 指出）**：①上一条说「没有当时的记录可查」不准确——上文 R01 返工段自己记着「逐句执行 0006+0007 于副本验证通过」，可见 0007 当时是逐句执行、不经过迁移器的事务；「迁移器此后没有再在带数据的副本上跑过」才是依据实验与时间线的推断。②更早的勘误里「后续对无账本副本复跑时 CLI（命令行界面）失败」同样不对：失败的副本并不是没有账本——只复制主文件得到的是停在迁移 0004 的旧快照（账本五行），连预写日志一起复制才是当前状态（账本六行）；失败都是外键造成的（「当时失败的那份副本属于哪一种」没有记录可查，前半句是对现有实验的解读；「失败原因是外键」则是实测）。
