# 04: CR（符合性报告）定稿与历史版本——定稿事务（唯一有效、并发兜底）、基础字段完整、提示定格、源指纹、历史只读

**What to build:** CR（符合性报告）的定稿与历史保护（义务③④）：定稿事务（乐观锁→基础字段完整〔名称、公司资料、声明正文〕→缺口与源变化提示定格 `warnings_snapshot_json`→写 `finalized_by/at`→原 final（有效）转 historical（历史）→当前草稿转 final，同一事务；`uq_report_period_final` 部分唯一索引兜底并发——CR-12/15）；源指纹（采用行集合的稳定哈希，已定稿报告打开或新建修订时现算比对、不一致提示「需新修订或重新汇编」——CR-14）；历史版本只读、可导出（CR-13）。

**Blocked by:** 03（草稿与编辑）。

**风险级别：** 高风险（票面涉及数据冻结——final 转历史、快照定格；process-001 分级评审两轮收口）。

Spec: `.scratch/report-m4/spec.md`（「CR（符合性报告）定稿与历史版本（工单 04）」节、义务③④、待用户裁定 D2；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 定稿事务（CR-12/15、设计 8.3、10 节）：持 `report.finalize` 者办理；`updated_revision` 乐观锁（过期 400 可读）；基础字段完整（名称、公司资料、声明正文非空——**缺口与源变化不拦截**，仅定格进 `warnings_snapshot_json`）；`finalized_by`/`finalized_at` 齐写（`ck_report_final_complete` 库层兜底）；原 final（有效）转 historical（历史）与当前草稿转 final（有效）**同一事务**（证据：服务层测试——定稿后快照各列齐、警告快照含缺口清单、事务内两态转换原子）
- [ ] 每期唯一有效（RULE-09、CR-12）：定稿后同注册期仅一份 final（有效）；**并发定稿兜底**——两个连接同时定稿同注册期，后到者被 `uq_report_period_final` 拒绝并收到可读错误（证据：服务层测试——并发场景或约束触发用例）
- [ ] 新修订链路（CR-13）：已有 final（有效）时工单 03 的新建＝修订号递增草稿；新修订定稿后原 final（有效）自动转历史；历史与被替代草稿只读保留（正文、模板、源评估、问题状态、附件引用、输出参数快照全在）（证据：服务层测试——两轮定稿后历史版本两行、内容互不覆盖）
- [ ] 源指纹（CR-14）：`source_fingerprint` 在刷新与定稿时更新；对已定稿报告打开与新建修订时**现算指纹比对**——不一致提示「源数据已变化，需新修订或重新汇编」；**不自动改写已定稿内容**（评估源、正文、快照零变化——断言）（证据：服务层测试——改一条评估结论后打开历史报告出提示且行内容逐字节不变）
- [ ] 历史只读与导出准备：历史版本详情只读、页面带「历史修订 R<修订号>」标识；导出动作本票只留入口与标识（文件生成在工单 06）（证据：冒烟清单）
- [ ] 权限与形态：定稿需 `report.finalize`（无权 403、未登录 401、非草稿态定稿 400 可读、基础字段缺失 400 可读且逐项报出）；读接口登录即可（证据：服务层测试四种形态）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m4-*` 前缀）（证据：真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「CR（符合性报告）定稿与历史版本（工单 04）」节、义务③④、待用户裁定 D2、「每张票的共同约定」。
- `docs/design/database-design.md` 8.3 节与第 10 节（「报告有效修订替换」的事务边界）；`.scratch/rect-m3/spec.md` 的「根因分析与观察项处置」节（关闭归档服务的同事务先例——本票定稿事务照此写法）。
- `server/db/schema.ts` 的 `audit_report`（`uq_report_period_final`/`uq_report_period_revision`/`ck_report_final_complete`/`warnings_snapshot_json`/`source_fingerprint`/`finalized_by`/`finalized_at`/`updated_revision`）；工单 03 的产物（CR〔符合性报告〕服务与页面）。

### 做法

1. 定稿与指纹函数并入 `server/utils/cr-report-service.ts`：finalize（事务）、computeFingerprint（纯函数——对采用行集合做稳定序列化哈希）、compareFingerprint（打开/新建修订时现算比对）。
2. 接口：定稿（POST）、报告列表/详情（含历史版本标识与指纹比对结果）。
3. 页面：工单 03 的 CR（符合性报告）页内点亮定稿按钮、历史版本列表与只读详情、源变化提示条。
4. 测试：`test/cr-finalize.test.ts`（新建，服务层，专属库 `data/test-m4-finalize.db`；并发兜底用例照 M3〔里程碑 3，整改闭环〕唯一索引触发类用例的写法）。

### 影响面

CR（符合性报告）服务扩两函数、两个接口、页面定稿与历史区块。首次写 final（有效）与 historical（历史）状态。

### 对真实开发库意味着什么

本票不改开发库业务数据；定稿由用户在页面办理。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖。
- CR（符合性报告）审批流（RULE-08 不设审批——`ck_report_conformance_no_review` 库层禁止审批态）；历史版本重建与任意历史日状态回溯（Out of Scope）。
- 文档输出（工单 06）。

## Comments

（窗口与评审记录用）
