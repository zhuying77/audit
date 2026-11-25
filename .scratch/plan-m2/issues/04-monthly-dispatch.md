# 04: 月度排期与下发——任务、成员、负责人与授权校验、模板转单、审前准备、下发与撤回

**What to build:** 已发布的计划没有执行载体。本票做月度执行计划工作区：按月提取计划月份命中的已发布年度条目与全部已批准专项（同源视图，不复制计划主数据——PLAN-09）；对条目首次排期时幂等创建任务（一条安排一个任务——domain-003）；排期（任务起止日期与各检查单计划执行日）、组长确认、任务成员、检查单负责人分配（校验整专业授权与有效期——兑现 M1（里程碑 1，检查单）D7 的延期项）、预挂模板「转为检查单」（调 M1（里程碑 1，检查单）落点 `instantiate`）、审前准备记录；然后单项或批量下发——校验通过后一个事务内创建执行实例与评估行（首次下发快照、分工默认＝负责人），幂等且可撤回（仅限无人填写）。队列页留给工单 05。

**Blocked by:** 02（计划审批与发布——工作区的对象须为已发布/已批准）。

Spec: `.scratch/plan-m2/spec.md`（「月度排期与下发」一节、「权限与菜单」、必列义务③④⑥、待用户裁定 D3—D7、D12；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 月度提取：给定月份，列出计划月份区间命中该月的 `active` 年度条目与全部 `active` 专项条目，带批次、单位、类型、专业、预挂行清单与状态；不复制任何计划主数据（证据：服务层测试）
- [ ] 任务创建幂等：对条目首次排期时创建任务（编号 AP（审计项目）-<年>-<三位序号>、状态 `preparing`、组长默认取拟派组长）；再次操作同一条目返回同一任务；`plan_entry_id` 唯一约束兜底，并发下不建第二个（证据：服务层测试，含并发路径的断言）
- [ ] 排期与组长：任务起止日期、各计划行计划执行日、组长可改（记业务事件）；日期非法（止早于起）得 400（证据：服务层测试）
- [ ] 成员：添加/移除任务成员（`task_member`，`roles_json` 记 `leader`/`member`），重复添加不重复建；成员候选为在用账号（证据：服务层测试）
- [ ] 负责人与授权校验：每张计划行分配检查单负责人（限任务成员）；校验其 `auditor_authorization`——状态 `active` 且当天（可传参固定日期）在有效期内且专业覆盖该检查单所涉专业（整专业粒度）；授权不足拒绝分配并给可读原因（含缺哪个专业、授权到期日）（证据：服务层测试：无授权、已过期、已暂停、专业不覆盖各一个被拒用例）
- [ ] 受影响提示：工作区对「已分配负责人但其授权已失效、已暂停或已到期」的行显示警示标记，打开工作区时现算、不回写（QUAL-05）（证据：服务层测试＋冒烟清单）
- [ ] 模板转单：对模板行「转为检查单」调 `POST /api/checklist-templates/[id]/instantiate`（M1（里程碑 1，检查单）落点）生成草稿第 1 版检查单，`plan_checklist` 行原地转为检查单引用（行 `id` 不变、`original_selection_json` 保留原选择）；转单后行状态显示「草稿——需审批生效后才能下发」；对已转过的行重复转单得 400（证据：服务层测试＋端到端用例核对 `instantiate` 的返回被正确挂接）
- [ ] 审前准备：记入任务 `preparation_json`（通知、资料、文审等条目化记录），纯记录、无必填校验（D6）（证据：服务层测试）
- [ ] 下发校验：每行有生效检查单版本（模板行未转单、或转出检查单未生效，整单拒绝并逐行列出）、负责人已分配且授权当天有效；不带生效版本的行混入时 400（证据：服务层测试）
- [ ] 下发生成：一个事务内逐行创建执行实例（任务、计划行、检查单与**当前生效**版本、负责人、计划执行日、`original_scope_snapshot_json`＝该版本检查项组成与来源快照、状态 `not_started`、`dispatchedAt`）与评估行（按组成项逐条：键、来源类型、条款引用、来源内容快照、顺序、`assigneeId` 默认＝负责人）；中途出错全部回滚（证据：服务层测试＋查库核对行数与快照）
- [ ] 幂等与重复下发：对已下发的行再次下发得 400（唯一索引兜底）；批量下发部分行已下发时整单拒绝并列出行（PLAN-15 重复点击不重复生成）（证据：服务层测试）
- [ ] 撤回：仅限 `first_filled_at` 为空的实例；撤回转 `withdrawn`、同步取消待办事件；已填写的拒绝并给可读原因；撤回后重新下发复活同一行（刷新到当前生效版本、重置状态），不建第二份实例（证据：服务层测试）
- [ ] 业务事件：任务创建、排期与组长变更、成员变动、负责人分配、转单、下发（`assignedTo`＝负责人，待办落点）、撤回（待办取消）各记一条，对象类型 `audit_task` 或 `checklist_execution`（证据：服务层测试）
- [ ] 权限：排期、分配、转单、下发、撤回均需 `plan.write`（审计员 403、未登录 401）；月度工作区读取只要登录（证据：端到端用例）
- [ ] 页面 `/plans/monthly`（侧栏「审计计划管理 → 月度执行计划」）：月份选择、条目卡片（预挂行表格：类型〔检查单/模板〕、来源、版本/状态、计划执行日、负责人、状态）、排期与成员与准备与转单与下发与撤回入口（按权限与状态显示）；模板行与未生效检查单行给「不能下发」的明确提示（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「月度排期与下发」一节、必列义务③④⑥、待用户裁定 D3—D7、D12、「每张票的共同约定」；`docs/agents/decision-log.md` 的 domain-003（一安排一任务、跨月由检查单排期表达）与 domain-001（实例按张独立、换版不建第二份）。
- `.scratch/checklist-m1/spec.md` 的「M2（里程碑 2，计划与执行）的落点」（`instantiate` 的语义：生成草稿第 1 版检查单）；`docs/design/database-design.md` 第 3 节「月度下发」行、6.1 节、第 10 节（事务边界：下发）。
- 用户确认记录第 2 节第 23 项（整专业授权粒度）。
- `server/db/schema.ts` 的 `audit_task`、`task_member`、`plan_checklist`、`checklist_execution`、`assessment`、`auditor_authorization`；工单 01—03 的产物；M1（里程碑 1，检查单）的检查单读模型与模板服务（联调时消费）。

### 做法

1. 下发服务 `server/utils/task-dispatch-service.ts`（新建）：
   - `listMonthlyEntries(db, month)`：提取逻辑（年度条目按 `planned_month_from/until` 命中，专项全列）。
   - `ensureTask(db, actor, planEntryId, now)`：幂等创建（先查后插，撞 `plan_entry_id` 唯一索引时读回既有行）；编号用工单 01 的 `nextTaskCode`。
   - `updateSchedule(db, actor, taskId, { startDate, endDate, leaderId, scheduleByPlanChecklist })`：排期与组长；计划执行日暂存 `preparation_json.schedule`。
   - `setMembers(db, actor, taskId, memberIds)`；`assignOwner(db, actor, taskId, planChecklistId, userId, today)`：授权校验（查 `auditor_authorization` 状态、有效期、专业覆盖——检查单所涉专业取其生效版本适用范围），通过后暂存 `preparation_json.assignments`。
   - `instantiateTemplate(db, actor, planChecklistId, { name }, now)`：调 M1（里程碑 1，检查单）模板服务的 `instantiateTemplate`，把行原地转引用；`original_selection_json` 不动。
   - `savePreparation(db, actor, taskId, notes)`。
   - `dispatch(db, actor, taskId, planChecklistIds, now)`：校验（每行生效版本、负责人、授权当天有效）→ 事务内建实例与评估行。评估行的 `source_snapshot_json` 存该组成项引用条款的编号、性质、专业、子部分、正文（英文，中文有则带）——这是实例的首次下发快照组成部分；实例的 `original_scope_snapshot_json` 存整单组成与版本信息。
   - `withdraw(db, actor, executionId, now)`：校验未填写 → 转 `withdrawn`、取消待办事件；`redispatch` 复用 `dispatch`（复活同一行：更新版本、状态回 `not_started`、重建评估行——未填写所以无内容可失，临时项此时不会有）。
2. 接口（新建目录 `server/api/tasks/`）：`GET /api/tasks?month=`、`GET /api/tasks/[id]`、`PATCH /api/tasks/[id]`（排期/组长/准备/成员/负责人，分段请求体）、`POST /api/tasks/[id]/instantiate`（请求体 `{ planChecklistId, name }`）、`POST /api/tasks/[id]/dispatch`（请求体 `{ planChecklistIds }`）、`POST /api/executions/[id]/withdraw`。写接口 `requirePermission(event, 'plan.write')`。
3. 页面 `app/pages/plans/monthly.vue`（新建）：结构与交互照验收；预挂行的检查单信息经 M1（里程碑 1，检查单）的检查单读模型取。
4. 测试：`test/task-dispatch-service.test.ts`（新建，服务层，专属库 `data/test-m2-dispatch.db`：先发布真实分册→生成标准检查单→建批次发布→下发全链数据准备）；端到端增补（含 `instantiate` 落点核对、重复下发、撤回复活、授权拒绝）。

### 影响面

新目录 `server/api/tasks/` 与 `server/api/executions/`、一个新服务、一个新页面。M1（里程碑 1，检查单）的模板服务与检查单读模型被调用，不修改。

### 对真实开发库意味着什么

本票不改开发库；任务与实例由用户在页面上排期和下发。前提：种子已重跑（`plan.write` 与 `plan_workflow`）。

### 不做

不做实施队列页与评估填写（工单 05）；不做撤回后的待办页面（事件落点已有）；不做调整类变更（D7）；不做下发通知的站内通知行（业务事件待办落点即可——D19）。

## Comments
