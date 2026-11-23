# 评审报告 R01：foundation-m0 工单 01（code-review 技能）

- 评审范围：git diff c80ce44...HEAD（ff1312b 实现、643e211 工单记录）
- 双轴：Standards（规范）轴与 Spec（规格）轴并行子代理，聚合落盘

## Standards 轴（规范）

- 逐条发现（文件:行号 + 条目 + 建议）：
  1. 【重·硬违规】`server/db/schema.ts` 状态域约束缺口：参考库 115 处 CHECK、迁移库仅 52 处，缺口 63 处（约 43 处状态/枚举域、is_workday 等 0/1 域 5 处、content_revision>0 等 2 处）。实测参考库拒绝 `organization.status='bogus_state'` 而迁移库接受。违反 `docs/design/database-design.md` §10「数据库直接约束外键、唯一性、合法状态……」；`test/schema-parity.test.ts` 自述不比 check，分叉零拦截。
  2. 【轻·硬违规】AGENTS.md 写作规范缩写未附中文：schema.ts 头注释「ISO 串」「ADR-0001」、测试名「非 FA/SA/SP/AO/AI 拒绝」。
  - 基线坏味道（判断题）：状态域清单三处手写（schema 注释/参考脚本/字典）→ 单一枚举源；Primitive Obsession（状态裸 text）→ 共享常量；businessEvent.state 与 status 同义异名；'live'/'missing' 等预留值属可接受。
  - 符合项：§5 存储约定落实扎实（布尔 0/1、空值不冒充事实、外键默认限制、publish_time 对齐）。

## Spec 轴（规格）

- 缺失：
  1. 「检查约束」维度未对拍（规格用户故事 2 原句「自动化对拍验证……（表清单、列、类型、非空、唯一约束、检查约束、外键）」）——schema.ts 52 个 check 中 44 条在迁移侧无验证，只做了一半。
  2. `ix_import_result_batch`（参考脚本 169 行 `import_item_result(batch_id,review_status)` 索引）未落地；对拍跳过非唯一索引故未拦截（迁移 17 个普通索引 vs 参考 18）。
- 越界：未发现（publish_residual_ack 补齐、重建顺序调整、NULL 透传均有规格或工单依据）。
- 存疑：开发库副本演练「关键字段无损」仅工单人工记录，比对范围无留存证据（勉强合规，建议补记比对范围定义）。

## 结论

- [ ] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [x] 需返工

必改项（处置责任：开发方）：①schema.ts 补齐全部状态/枚举域约束并生成迁移；②补 ix_import_result_batch 索引；③对拍测试纳入非唯一索引与检查约束计数维度、补状态域行为抽查；④注释与测试名缩写补中文括注；⑤工单补记演练比对范围定义。
