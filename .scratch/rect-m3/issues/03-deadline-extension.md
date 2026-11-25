# 03: 期限计算与延期——工作日推算、生效事务落期限三列与计算依据快照、延期申请与单位领导逐次审批

**What to build:** 确认单生效那一刻起，期限要算得准、延得清（义务④）。本票建工作日推算与期限服务（纯函数＋落值函数），接入工单 02 预留的生效事务调用位——同一事务写 issue 期限三列（`original_due_on`/`due_on`/`deadline_basis_snapshot_json`）与计算依据快照，此后配置变化不静默重算历史（义务⑧：消费 `calendar`＋`calendar_day`＋`deadline_rule`）。再做延期：整改责任人持 `rectify.execute` 申请（旧值快照、只能后延、理由必填、同时仅一项待审批），单位领导持 `rectify.approve` 逐次审批（D1）——批准前不改当前期限、批准时核对旧值未变、历史逾期事实全保留；延期单不编号。建「整改办理」页骨架承载期限与延期区块。

**Blocked by:** 02（确认单生效事务的调用位）。

**风险级别：** 高风险（期限快照与延期审批——期限三列与计算依据快照一经落值不改写、延期审批改的是整改时限，口径错了会静默改历史；process-001 分级评审按高风险两轮连续通过收口）。

Spec: `.scratch/rect-m3/spec.md`（「期限计算与延期（工单 03）」节——计数规则与快照口径的唯一全列处、票面不复述；「办理状态映射」表、「权限与菜单」、必列义务④⑧、待用户裁定 D1；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 工作日推算（义务④⑧）：计数规则（生效日、起算日、届满日、工作日判断、日历未覆盖年份的处理）与计算依据快照的内容以规格「期限计算与延期」节为准（唯一全列处，票面不复述）；推算为纯函数、「今天」可传参固定日期、日期运算按中国时区日历日；消费 `calendar`＋`calendar_day`＋`deadline_rule` 三配置（配置取值键与演示值以规格该节为准）（证据：服务层测试——期望值按 2026 年日历例外日手工重算比对，含跨节假日与调休用例、日历未覆盖年份用例）
- [ ] 生效事务落值：确认单生效的同一事务写 issue 三列——`original_due_on`（初始期限）、`due_on`（当前期限）、`deadline_basis_snapshot_json`（计算依据快照）；接工单 02 预留的调用位（对确认单服务的一处小改，不另抄一份）（证据：服务层测试——生效后三列齐；构造中途失败时事务回滚、三列不落）
- [ ] 配置变化不静默重算历史：已算的期限与快照不改，后续新确认按当时生效配置；服务不提供任何重算入口（确认记录「既有期限保留当时规则和结果」）（证据：服务层测试——改配置后旧问题三列不变、新确认按新配置）
- [ ] 延期申请（ACTION-04、确认记录第 12 项）：整改责任人持 `rectify.execute` 对未关闭问题申请——`old_due_on` 取当前 `due_on`、`requested_due_on` 须晚于旧值（`ck_extension_forward` 兜底）、理由必填；同一时刻仅一项待审批（`uq_extension_pending` 兜底）；已关闭问题申请被拒（证据：服务层测试——每个约束一个被拒用例）
- [ ] 逐次审批（ACTION-05、ACTION-06、确认记录第 13 项、D1：单位领导＝持 `rectify.approve` 的被审计单位授权签认人员）：**批准前不改当前期限**；**批准时核对申请的 `old_due_on` 仍等于当前 `due_on`**（期间被其他批准改动则拒绝并提示重新申请）；批准在同一事务更新 `issue.due_on`＝`requested_due_on`（`updated_revision` 递增），每次旧值与新值保留在延期单行与业务事件里（ACTION-05「延期不删除历史逾期事实」）；驳回须写意见；无次数与时长硬上限（证据：服务层测试——批准/驳回/旧值漂移拒绝/连续两次延期四个用例）
- [ ] 延期单不编号（`extension_request` 表没有编号列——「字段撑不住」清单第 2 条；以延期申请行为准，规则引用规格「数据约定（跨工单）」编号条）（证据：服务层测试＋查库无编号写入）
- [ ] 流程与事件：延期审批的权限沿 `rectify_workflow` 配置的 `rectify.approve`（D1；与根因审批共用同一配置——流程快照义务落位在工单 01、02、04，`extension_request` 无快照列，意见与快照记业务事件）；每次申请、批准、驳回记业务事件（对象类型 `extension_request`）（证据：服务层测试）
- [ ] 页面 `/issues/rectify`（新建平级文件，侧栏加「整改闭环 → 整改办理」）：问题列表＋期限区块（当前期限、初始期限、计算依据快照展示——对照快照里的工作日清单核对届满日）＋延期申请/审批动作与延期历史；根因/措施区块随工单 04、05 点亮（证据：冒烟清单）
- [ ] 权限与形态：申请＝`rectify.execute`、审批＝`rectify.approve`（无权 403、未登录 401、状态不符或日期不合法 400）——端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m3-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「期限计算与延期（工单 03）」节（唯一全列处，逐句对齐）、「办理状态映射」表、「权限与菜单」、必列义务④⑧、待用户裁定 D1、「字段撑不住、本切片不加列的九处」第 2 条、「每张票的共同约定」（Further Notes）。
- 用户确认记录第 2 节第 10—13 项（统一十个工作日、生效次一工作日起算、单位领导逐次延期、暂无硬上限——规格「用户裁定」行有摘录）与第 25 项（简单工作日日历人工维护例外日）。
- `.scratch/plan-m2/spec.md` 的「数据约定（跨工单）」（时间与「今天」口径、零时区时间串入库）、「提交复核与完成口径（工单 07）」节（`due_on` 留空交给本切片的落点）。
- `.scratch/checklist-m1/spec.md` 的「按人授权（工单 02、03）」节、「数据约定（跨工单）」——横切件契约方。
- `server/db/schema.ts` 的 `issue`（期限三列与 `updated_revision`）、`extension_request`（`ck_extension_forward`、`uq_extension_pending`、`ck_extension_decision` 全列）、`app_setting`（`calendar`/`calendar_day`/`deadline_rule` 取值结构——种子摘录的 2026 年国务院安排）；`shared/utils/china-date.ts`（「今天」函数）；工单 01、02 的产物。

### 做法

1. 期限服务 `server/utils/deadline-service.ts`（新建，纯函数＋落值）：`computeDeadline`（按三配置推算，返回起算日、实际采用的工作日清单、届满日与快照结构）、`applyOnEffective`（供工单 02 生效事务调用的落值函数，写 issue 三列）。
2. 接入：确认单服务的生效事务在预留位调 `applyOnEffective`（一处小改，传「今天」）。
3. 延期服务 `server/utils/extension-service.ts`（新建）：`request`（旧值快照与三项校验）、`approve`（旧值核对＋同事务更新＋事件）、`reject`（意见必填）、`listByIssue`。
4. 接口：`GET /api/issues/[id]/deadline`（快照展示）、`GET /api/issues/[id]/extensions`、`POST /api/issues/[id]/extensions`、`POST /api/extensions/[id]/approve`、`POST /api/extensions/[id]/reject`。写接口开头 `requirePermission`；报错走共用映射。
5. 页面 `app/pages/issues/rectify.vue`（新建，平级文件；侧栏加菜单项；预留工单 04、05 的区块位）。
6. 测试：`test/deadline-extension-service.test.ts`（新建，服务层，专属库 `data/test-m3-deadline.db`：从已生效确认单起步——数据准备照工单 02 测试的写法；期望值按 2026 年日历例外日手工重算）。

### 影响面

两个新服务、五个新接口、一个新页面与侧栏菜单项；确认单服务的生效事务接入一处。`issue` 的期限三列首次有值（M2（里程碑 2，计划与执行）留空的落点由本票接住）。

### 对真实开发库意味着什么

本票不改开发库。期限随用户在页面上办理确认单签认生效而落值；已入账但未签认的问题期限保持空（工单 07 的预警推导只取 `due_on` 非空的问题）。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 预警推导与催办（工单 07——本票只保证 `due_on` 有值可推）。
- 期限重算入口与配置变更日志（配置由种子装入，历史不改写）。
- 措施级期限与延期（措施不设独立期限——domain-002 第 5 条、「字段撑不住」清单第 4 条）。

## Comments
