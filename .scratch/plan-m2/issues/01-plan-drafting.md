# 01: 年度计划编制——批次与条目、预挂、专项立项、覆盖预演与种子扩展

**What to build:** 计划侧现在什么都不存在：`audit_plan_batch`、`audit_plan_entry`、`plan_checklist` 三张表是空的，没有页面与接口。本票做编制：按年建立批次（草稿），录入与复制条目（被审计单位、审计类型、专业范围、计划月份区间、拟派组长、说明），预挂「在用且有生效版本的检查单」或「已发布模板」（消费 M1（里程碑 1，检查单）的两个落点查询），专项条目独立立项（草稿），编制页带覆盖预演（上次审计日期与下次到期日按事实推导、缺项与组长冲突提示）。随票装入 M2（里程碑 2，计划与执行）的地基：四个权限码进种子角色、新配置 `plan_workflow`、编号服务（批次/条目/任务/问题）。审批与发布在工单 02。

**Blocked by:** 无（切片内）。实施前提：M1（里程碑 1，检查单）合并 main（主分支）后才能联调与实施；本票按 `.scratch/checklist-m1/spec.md` 的契约开发（权限判定服务、`selectable=true` 与 `published=true` 落点、「今天」函数、报错映射），不假设其代码已存在。

Spec: `.scratch/plan-m2/spec.md`（「年度计划编制」一节、「权限与菜单」、「数据约定（跨工单）」、待用户裁定 D1—D3、D12、D13、D17；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 创建年度批次：编号 PB（计划批次）-<年>-<三位序号> 系统生成不可改、同年递增不重复；年份必填；草稿状态（证据：服务层测试）
- [ ] 条目录入与校验：被审计单位须为在用组织、审计类型限五枚举 FA（全面审计）/SA（系统审计）/SP（专项审计）/AO（航站外委审计）/AI（驻站机构审计）、月份区间上不早于下、拟派组长须为在用账号、专业清单非空；FA（全面审计）联动为适用七专业、SA（系统审计）限单专业（PLAN-03），违反得 400 并说明原因（证据：服务层测试，每条规则一个被拒用例）
- [ ] 年度条目挂批次、专项条目不挂批次（`source_type` 互斥由库约束兜底，服务层先给可读原因）；专项条目录入名称、背景、目的、对象、专业与范围、时间与人员（PLAN-19 的字段并入条目字段——目的与对象并入背景列自由文本，见规格「字段撑不住、本切片不加列」清单第 7 条，草稿）（证据：服务层测试）
- [ ] 预挂：从 `GET /api/checklists?selectable=true` 取「在用且有生效版本」的检查单、从 `GET /api/checklist-templates?published=true` 取已发布模板修订；预挂检查单的行记 `checklist_id`＋当前生效 `checklist_version_id`，预挂模板的行记 `template_id`，行插入时把 `original_selection_json` 写为当时的选择（该列非空且无默认，发布时由工单 02 定格）；同一条目同一检查单只挂一次（唯一索引）；界面展示来源、版本、状态与范围，模板行标注「预挂模板不等于可直接下发」（PLAN-04、ITEM-19）（证据：端到端用例＋冒烟清单）
- [ ] 覆盖预演：对批次内条目按单位×专业给出上次审计日期（实例 `first_submitted_at` 事实）、下次到期日（档位映射 FA（全面审计）→24 个月、SA（系统审计）→12 个月、AO（航站外委审计）/AI（驻站机构审计）→36 个月、SP（专项审计）不计，档位与 `auditDueRemindDays` 阈值读 `audit_frequency` 配置）、本批是否已安排、缺项与逾期提示；拟派组长月份冲突提醒；无实施记录显示「无实施记录」，不伪造（证据：服务层测试——用构造的执行事实重算比对；推导不写库，跑前后库无变化）
- [ ] 未发布批次可整批删除（连同条目与预挂行）；已提交审批或已发布的不可删、不可编辑；条目可复制（预挂照搬、新编号）；草稿条目可删（证据：服务层测试）
- [ ] 每次创建、保存、删除记业务事件（对象类型 `audit_plan_batch` 或 `audit_plan_entry`）（证据：服务层测试）
- [ ] 权限：编制类写接口需 `plan.write`（审计员与审批人员调用得 403、未登录 401）；读接口只要登录（证据：端到端用例）
- [ ] 种子扩展：四个权限码按规格矩阵并入角色（质量审计管理人员、计划编制人员、审批人员、审计员）；新配置 `plan_workflow`（单节点 `approve`、权限 `plan.approve`）修订号 1 当前生效，配置编码从此九类；重跑幂等、不复活已停用角色、不动其余数据（证据：种子测试）
- [ ] 编号服务：批次、条目、任务、问题四类编号各一个函数，规则照规格「数据约定（跨工单）」的编号规则（唯一全列处；年按中国时区取），唯一冲突时重试一次；问题编号在草稿派生时调用分配（工单 07 消费——`issue.number` 非空唯一）（证据：服务层测试）
- [ ] 页面 `/plans/annual`（侧栏新增「审计计划管理 → 年度审计计划」）：批次列表（年度、名称、状态、条目数）＋编制工作区（条目表格、预挂抽屉、预演面板）；只读对全体登录用户开放，编制入口按 `plan.write` 显示（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（基线＝M1（里程碑 1，检查单）合并后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「年度计划编制」一节、「权限与菜单」、「数据约定（跨工单）」、待用户裁定 D1—D3、D12、D13、D17、「每张票的共同约定」。
- `.scratch/checklist-m1/spec.md` 的「按人授权」一节（权限矩阵与判定服务的形状）、「M2（里程碑 2，计划与执行）的落点」、「数据约定（跨工单）」——本票消费它的契约。
- `docs/agents/decision-log.md` 的 domain-003（频次事实推导、一安排一任务、审计类型枚举）与 domain-004（并行约束）；`docs/design/database-design.md` 8.4 节（推导规则）。
- `server/db/schema.ts` 的 `audit_plan_batch`、`audit_plan_entry`、`plan_checklist`、`checklist_execution`、`app_setting`；`server/db/seed.ts` 全文（M1（里程碑 1，检查单）合入后的版本：角色权限与 `checklist_workflow` 的写法照抄风格）。
- `server/utils/setting-service.ts`（配置读取）、`shared/utils/china-date.ts`（「今天」，服务端传参用法）。

### 做法

1. 种子 `server/db/seed.ts`：`SEED_ROLES` 四个角色（`qa_manager`、`planner`、`approver`、`auditor`）的 `permissions` 并入四个新码（幂等合并，不整组覆盖已有码）；`SEED_SETTINGS` 加 `plan_workflow`，取值 `{ nodes: [{ code: 'approve', name: '审批', permission: 'plan.approve' }] }`，适用范围说明写进配置名（计划审批：批次/专项/变更）。权限码与中文名在 `server/utils/permission-service.ts` 的清单里各加四行（该文件是 M1（里程碑 1，检查单）产物，联调时补）。
2. 编号服务 `server/utils/numbering-service.ts`（新建）：`nextBatchCode`、`nextEntryCode`、`nextTaskCode`、`nextIssueNumber(db, { auditType, siteCode }, now)`。前三个查本表当年最大序号加一；问题编号读 `numbering` 配置的模式，按「年月＋类型＋单位」分组递增（规则全列在规格「数据约定」，票面不复述）；插入撞唯一索引时重试一次。`nextIssueNumber` 的调用方是工单 07 的草稿问题派生（`issue.number` 非空，派生时分配、入账沿用）。
3. 推导模块 `server/utils/plan-derivation.ts`（新建，纯函数＋只读查询）：`lastAuditFacts(db, now)`——按单位×专业聚合实例 `first_submitted_at`（联任务、条目取单位；专业取实例所属检查单的适用范围，SP（专项审计）条目的实例不计）；`nextDueDate(lastOn, auditType, config)`——档位映射与阈值读 `audit_frequency`（长风格键 `auditDueRemindDays`、`auditOverdueEscalationDays`）；`coveragePreview(db, batchId, now)`——预演面板数据；`completionRate(db, filter, now)`——完成率（本票先建函数与测试，页面消费在工单 09；口径见规格「提交复核与完成口径」节，唯一全列处，票面不复述分子分母定义）。「今天」全部可传参。
4. 计划服务 `server/utils/plan-service.ts`（新建）：`createBatch`、`listBatches`、`getBatchDetail`、`deleteBatch`（仅草稿）、`upsertEntry`、`copyEntry`、`deleteEntry`（仅所属批次草稿）、`setPlanChecklists`（整组替换条目的预挂行）、`listSpecialEntries`。校验失败抛「被拒绝」，找不到抛「找不到」，接口用 M1（里程碑 1，检查单）的共用映射函数转 400/404。
5. 接口（新建目录 `server/api/plans/`）：`GET/POST /api/plans/batches`、`GET /api/plans/batches/[id]`、`DELETE /api/plans/batches/[id]`、`PUT /api/plans/entries/[id]`、`POST /api/plans/batches/[id]/entries`、`POST /api/plans/entries/[id]/copy`、`DELETE /api/plans/entries/[id]`、`POST /api/plans/specials`、`GET /api/plans/specials`、`GET /api/plans/batches/[id]/preview`（预演）。写接口开头 `requirePermission(event, 'plan.write')`；路由注意 `specials` 静态段不被 `[id]` 接走（M1（里程碑 1，检查单）工单 06 的路由注意事项）。
6. 页面 `app/pages/plans/annual.vue`（新建，平级文件）：批次列表与编制工作区（条目表格＋行内编辑抽屉＋预挂抽屉＋预演面板）；侧栏 `app/layouts/default.vue` 加「审计计划管理」一级菜单与「年度审计计划」。预挂抽屉的数据来自两个落点接口，页面原样展示来源与版本。
7. 测试：`test/plan-service.test.ts`（新建，服务层，专属库 `data/test-m2-plan.db`，跑迁移链装种子；发布真实分册并生成标准检查单作为预挂来源——做法照 M1（里程碑 1，检查单）工单 06 的数据准备）；`test/seed-data.test.ts` 增补权限与九类配置；端到端写进 `test/e2e-m2-plan-execution.test.ts`（新建，真实构建、装种子、真实登录）。

### 影响面

种子、权限清单、新目录 `server/api/plans/`、三个新服务文件、一个新页面与侧栏菜单。M1（里程碑 1，检查单）的代码只在联调时被消费，本票不改它。

### 对真实开发库意味着什么

本票不改开发库。合并后需再重跑一次种子（见规格 Further Notes）；不重跑时计划编制写操作 403 并提示重跑种子，读与登录照常。批次与条目由用户在页面上创建。

### 不做

审批与发布（工单 02）；调减（工单 03）；月度与下发（工单 04）；不做已发布批次的编辑（D2）；不做角色管理界面与流程配置界面（配置由种子装入）。

## Comments
