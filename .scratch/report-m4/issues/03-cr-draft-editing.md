# 03: CR（符合性报告）生成与编辑——草稿创建、报告采用行、章节预览、候选下钻、正文独立编辑、刷新不覆盖

**What to build:** CR（符合性报告）的汇编与编辑面（义务③④）：创建草稿（选注册期/模板/语言〔默认 en（英文）——D4〕/统计截止日/名称，`selection_parameters_json` 存当时参数）；引擎结果落 `report_assessment` 采用行（缺口条款可无评估）；章节预览（封面、声明、审计员名册、运行概况与机队、参考文件、逐条评估表、问题与整改状态、覆盖校验——CR-09）；候选与排除原因下钻并可跳转来源（CR-07）；`body_json` 独立编辑（正文、声明、公司资料、机队、逐条补充说明——评估源字段只读，CR-10）；刷新取数先提示变更影响、人工编辑按 entryKey（条目键）保留（CR-11）。

**Blocked by:** 02（取数引擎）。

**风险级别：** 低风险（草稿态写入，定稿冻结在工单 04；process-001 分级评审按低风险一轮收口）。

Spec: `.scratch/report-m4/spec.md`（「CR（符合性报告）生成与编辑（工单 03）」节、义务③④、待用户裁定 D4/D5、「字段撑不住」清单第 3 条；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 创建草稿（CR-01）：注册期限 active（有效）、模板限 conformance（符合性报告）且 published（已发布）、语言 zh/en（中文/英文，默认 en〔英文〕——D4）、截止日默认今天可改；**汇编向导对模板适用版本与注册期目标版本不一致给出提示、不拦截**（REPORT-01「记录来源和适用版本」的提示落点——判定函数在工单 01 的模板服务）；`selection_parameters_json` 快照当时参数；同注册期已有 final（有效）时新建＝修订号递增的新草稿、原草稿保留为已废弃历史不覆盖（`uq_report_period_revision` 与 `ck_report_conformance_no_review` 库层兜底）（证据：服务层测试——重复创建递增、CR〔符合性报告〕提交审批态被库约束拒绝、模板版本不一致时提示出现）
- [ ] 采用行写入：`entry_key`＝目标条款编号、`target_item_id`、`assessment_id`＋`submission_id` 成对或三空（缺口条款——`ck_report_assessment_pair`）、`mapping_id`、`source_snapshot_json`（条款正文、结论、实际日期、审计员、参考文件、成熟度）、`related_issues_snapshot_json`、`supplemental_note`（证据：服务层测试——缺口条款三空行落库、被采用行四键齐）
- [ ] 章节预览（CR-09）：八章节按模板快照渲染；审计员名册取 `app_user` 审计员档案＋`auditor_authorization` 有效授权（专业、等级、有效期——等级仅档案展示，确认记录第 30 项）；机队列表可增删（body_json（正文））；参考文件汇聚去重（证据：服务层测试——名册只含有效授权者、参考文件去重计数）
- [ ] 候选下钻（CR-03/07）：逐条款候选清单（采用/排除原因）、可跳转来源评估与问题页（有权限时）；轨迹取自 `selection_trace_json`（证据：冒烟清单——候选弹窗与跳转可用）
- [ ] 编辑（CR-10）：`body_json` 独立保存（正文、声明、公司资料快照、机队、逐条补充说明、输出参数）；**评估源字段页面只读**（修正回来源办理的提示文案）；保存带 `updated_revision` 乐观校验、冲突 400 可读（证据：服务层测试——乐观锁冲突被拒、源字段无编辑入口）
- [ ] 刷新取数（CR-11）：重跑引擎→变更影响清单（条款行数、结论变化、新增缺口、关联问题状态变化）先提示→确认后更新采用行；`body_json` 与逐条补充说明按 entryKey（条目键）匹配保留——**不提示不覆盖**（证据：服务层测试——改一条评估结论后刷新：变更清单正确、正文与补充说明原样保留）
- [ ] 权限与形态：汇编、编辑、刷新需 `report.write`（无权 403、未登录 401、注册期非 active 400 可读、模板未发布 400 可读）；读接口登录即可（证据：端到端断言在工单 09 统一落，本票服务层先拒）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m4-*` 前缀）（证据：真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「CR（符合性报告）生成与编辑（工单 03）」节、义务③④、待用户裁定 D4/D5、「每张票的共同约定」。
- `.scratch/rect-m3/spec.md`「数据约定（跨工单）」（时间与「今天」口径）；`docs/design/database-design.md` 8.1/8.2 节。
- `server/db/schema.ts` 的 `audit_report`（`selection_parameters_json`/`selection_trace_json`/`company_snapshot_json`/`body_json`/`coverage_snapshot_json`/`output_parameters_json` 各快照列与约束）、`report_assessment`、`auditor_authorization`、`app_user`；工单 01/02 的产物（模板服务、取数引擎）。

### 做法

1. CR（符合性报告）服务 `server/utils/cr-report-service.ts`（新建）：createDraft（建草稿＋跑引擎＋写采用行与轨迹）、refreshSelection（重跑＋差异计算＋确认后更新）、updateBody（乐观锁保存）、getPreview（章节装配）。
2. 接口：草稿创建/列表/详情/预览、正文保存、刷新（预览差异与确认应用两步）、候选下钻读接口；写接口 `report.write`、闸在取 body 前。
3. 页面 `app/pages/reports/cr.vue`（CR（符合性报告）报告管理：注册期区块〔工单 01 已落〕＋报告列表＋汇编向导＋编辑/预览页——平级文件、L3（三级）页签承载章节）。
4. 测试：`test/cr-report-service.test.ts`（新建，服务层，专属库 `data/test-m4-cr.db`；数据准备复用工单 02 测试的建链写法）。

### 影响面

一个新服务、约八个接口、CR（符合性报告）管理页（含注册期区块点亮）。首次写 `audit_report`/`report_assessment` 行。

### 对真实开发库意味着什么

本票不改开发库业务数据；CR（符合性报告）草稿由用户在页面创建（前提：已有已批准评估——M2〔里程碑 2，计划与执行〕链走通）。

### 不做

- 只动票面列出的范围；不新增表、不改表结构；依赖安装仅限规格⑪条（本票不需要）。
- 定稿与历史版本（工单 04）；文档输出（工单 06）；按项目限定取数（D5 不做）。
- 中文条款正文的翻译填充（中文 CR〔符合性报告〕显示「待翻译」——D4）。

## Comments

（窗口与评审记录用）
