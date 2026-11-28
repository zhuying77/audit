# 07: 我的工作台与通知中心——待办/已办/消息三类、数量与筛选、直达入口与返回、铃铛弹层、已读维护

**What to build:** 门户的办理面（义务①⑤）：我的工作台（PORTAL-01—08）——待办（未完成且 `assigned_to`＝本人的业务事件＋**角色待办**〔`assigned_to` 为空且本人持节点权限码——如 AR（审计报告）审核〕，D7）、已办（本人办理事件，明确标识非完整个人操作历史）、消息通知（`notification` 行：未读/已读/全部已读、进入来源）；数量与逾期临期标记（消费 `notification_thresholds` 两键）、按环节/期限/关键词筛选与分页；待办直达业务对象并带 `returnUrl`（返回工作台参数）返回，**工作台不提供「标为完成」**；铃铛弹层（顶栏铃铛＋未读数＋未读/全部＋逐条/全部已读＋直达）与「通知中心」完整页；近期安排与实施进度（复用 M2〔里程碑 2，计划与执行〕完成率推导——进度不因整改未关闭扣减，RULE-04）。**M2（里程碑 2，计划与执行）D19「只写数据不做页面」的兑现位。**

**Blocked by:** 01（菜单与权限登记；AR〔审计报告〕的待办事件与通知行来自工单 05——联调顺序上 05 先行，票面不另设阻塞）。

**风险级别：** 低风险（读聚合＋通知已读写，无冻结或权限扩展风险点；process-001 分级评审按低风险一轮收口）。

Spec: `.scratch/report-m4/spec.md`（「我的工作台与通知中心（工单 07）」节、义务①⑤、待用户裁定 D7；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

- [ ] 待办（PORTAL-01/02/03，D7）：个人待办＝`state='pending'` 且 `assigned_to`＝本人；角色待办＝`assigned_to` 为空且本人持节点权限码的 pending（待办）事件（权限码从事件的流程快照取——AR〔审计报告〕审核等）；覆盖计划审批、检查实施、评估复核、问题确认、根因、整改、验证、报告办理八类环节（M1〔里程碑 1，检查单〕—M3〔里程碑 3，整改闭环〕既有落点＋工单 05）；展示任务名称、来源编号、环节、责任单位、期限（按对象类型取 `due_on`/`scheduled_date`）、状态与办理入口；数量（待办/逾期/临期——临期消费 `taskDueRemindDays`、`rectificationDueRemindDays`）；筛选与分页（证据：服务层测试——构造八类环节各一条待办逐类断言；角色待办对持码者可见、无码者不可见）
- [ ] 直达与返回（PORTAL-04）：入口带 `returnUrl`（返回工作台参数）；业务页识别并显示「返回工作台」；**无「标为完成」类旁路动作**（证据：冒烟清单——点待办进业务、办完回来待办消失）
- [ ] 同步（PORTAL-05）：待办读未完成事件——业务办理、撤回、退回、重派后事件置完成/取消（既有行为），待办自然消失、不重复生成（同一办理动作不产生两行待办）（证据：服务层测试——办结后待办消失；重复打开不重复）
- [ ] 已办（PORTAL-08）：本人办理动作（业务事件 `actor_id`＝本人）＋时间、结果、来源；页面**明确标识「当前归属业务的状态视图，非完整个人操作历史」**（证据：冒烟清单——标识文案在页；服务层测试——只含本人动作）
- [ ] 消息通知（PORTAL-07）：未读/已读/全部已读（写 `read_at`）；进入来源（按对象类型路由到对应页面——`audit_task`/`checklist_execution`/`issue`/`audit_report` 四类）；**已读不改变业务状态**（断言业务行不变）（证据：服务层测试——已读只动 `read_at`；uq_notification_event〔通知事件唯一键〕既有幂等不破坏）
- [ ] 铃铛与通知中心：顶栏铃铛＋未读数＋弹层（未读/全部两档、逐条/全部已读、直达来源）；「通知中心」完整页（分类筛选——分派/待办/临期/逾期、分页）（证据：冒烟清单——弹层与完整页两形态、全部已读后未读数归零）
- [ ] 近期安排与进度（PORTAL-06）：本人相关近期任务（任务成员或实例负责人、`scheduled_date` 未来 `taskDueRemindDays` 天内）、常用入口、实施进度（复用 M2〔里程碑 2，计划与执行〕完成率推导；**进度不因整改未关闭扣减**——RULE-04 断言）（证据：服务层测试——进度与 M2（里程碑 2，计划与执行）推导函数直连一致）
- [ ] 权限与形态：工作台与通知中心登录即可、按本人过滤（他人数据不可见——断言）；无写接口（已读维护除外，本人通知限定）（证据：服务层测试——A 的待办不含 B 的）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m4-*` 前缀）（证据：真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「我的工作台与通知中心（工单 07）」节、义务①⑤、待用户裁定 D7、「每张票的共同约定」。
- `.scratch/plan-m2/spec.md` 的 D19（通知只写数据的先例——本票兑现）与「数据约定」（事件 assignedTo〔待办人〕落点）；`.scratch/rect-m3/spec.md` 的「整改预警与催办」（通知行与预警先例）、「现场问题确认单」（pending〔待办〕事件先例）。
- `server/db/schema.ts` 的 `business_event`（`ix_business_event_todo` 取数索引、`state`/`assigned_to`/`workflow_snapshot_json`）、`notification`（`ix_notification_inbox`、`read_at`）、`audit_task`/`task_member`/`checklist_execution`（近期安排与进度）；`plan-derivation` 模块（完成率复用）。

### 做法

1. 工作台聚合服务 `server/utils/portal-service.ts`（新建，只读＋已读维护）：listTodos（个人＋角色两类合并、期限与标记、筛选分页）、listDone、listNotifications、markRead/markAllRead、listUpcoming（近期安排与进度）。
2. 接口：工作台汇总/待办/已办、通知列表/已读/全部已读、未读数；全部登录即可、按本人过滤。
3. 页面：`app/pages/portal/workbench.vue`（工作台——待办/已办/消息三区块）、`app/pages/portal/notifications.vue`（通知中心）；顶栏组件加铃铛与未读数（弹层）。
4. 测试：`test/portal-service.test.ts`（新建，服务层，专属库 `data/test-m4-portal.db`；数据准备照 M2/M3〔里程碑 2/3〕测试的下发与确认单写法构造各环节待办）。

### 影响面

一个新聚合服务、约六个接口、两个新页面、顶栏组件加铃铛。不建工作台/看板专属表（「字段撑不住」清单第 6 条）。

### 对真实开发库意味着什么

本票不改开发库业务数据；已读状态由用户操作产生（`notification.read_at`）。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖。
- 实时推送与后台调度（打开/轮询刷新——ADR-0001〔架构决策记录第 1 号〕无调度器）；邮件渠道。
- 待办的人工改派与批量办理（只能逐条进业务对象办理）；跨人待办视图（管理者看全部待办不做——按本人过滤）。

## Comments

### 实施记录（2026-11-28，实施子代理）

**改动清单**：新建 `server/utils/portal-service.ts`（聚合服务：listTodos/listDone/listNotifications/markRead/markAllRead/unreadCount/listUpcoming/workbenchSummary——只读＋已读维护）、`server/utils/portal-labels.ts`（环节与动作词表，零依赖、页面共用——照 issue-labels.ts 先例）；接口八个：`server/api/portal/summary.get.ts`、`todos.get.ts`、`done.get.ts`、`upcoming.get.ts`、`notifications/index.get.ts`、`notifications/unread-count.get.ts`、`notifications/read-all.post.ts`、`notifications/[id]/read.post.ts`（登录即可、按本人过滤；已读维护限本人通知——R19（第 19 轮）判断题2 更正：实列八个端点）；页面：`app/pages/portal/workbench.vue`（待办/已办/消息三区块＋数量卡片＋近期安排与进度）、`app/pages/portal/notifications.vue`（档位/分类筛选＋分页＋逐条与全部已读＋进入来源）、顶栏铃铛 `app/components/portal-bell.vue`（未读徽标＋弹层；铃铛为内联 SVG（可缩放矢量图形）——零新增依赖）、回程条 `app/components/portal-return-bar.vue`（业务页识别 returnUrl（返回工作台参数）后显示「返回工作台/返回通知中心」）；侧栏「质量审计门户」一级菜单（我的工作台/通知中心——工单 01 留的落位）；五个业务页（items/custom-checklists、plans/annual、execution/assessment、issues/rectify、reports/ar）顶部加条件渲染的回程条（无 returnUrl 时零版面变化）。测试 `test/portal-service.test.ts`（29 项，专属库 data/test-m4-portal.db）。零新增依赖、零新增表、零改表结构。

**自测**：`npm run typecheck` 退出码 0；`npm run test` 43 个文件 944 项全过（基线 42 文件 915 项，＋1 文件＋29 项，只增不减）；真实数据守卫（data/audit.db 一族三文件与 data/uploads 前后状态比对）随测试通过；冒烟服务按 PID（进程标识符）13460 终止、探针产物已清。

**冒烟断言清单**（隔离库 data/test-m4-portal-smoke.db、独立端口 3927、双环境变量；探针后库与存档目录已删）：
1. 侧栏出现「质量审计门户」一级菜单（我的工作台/通知中心两项；看板项未加——归工单 08）；
2. 工作台三区块渲染：待办表 6 行（个人/角色标签、环节、来源编号、责任单位、期限、状态、办理按钮）、已办列表（59 条，含「当前归属业务的状态视图」标识文案）、消息区（未读前 5 条＋全部已读＋进入通知中心）；数量卡片（6/0/0/3/0——冒烟「今天」＝2026-11-28，测试数据的 2027-03 期限不落窗，如实）；
3. 铃铛弹层：徽标 3 → 点开弹层（未读（3）/全部两档、三行通知、进入来源、查看全部）→ 点「全部已读」→ 徽标归零、弹层显示「没有未读通知」、按钮转禁用；
4. 待办直达与返回：点「门户用例自制单（检查单审批·角色）」的办理 → 落 /items/custom-checklists?returnUrl=%2Fportal%2Fworkbench，业务页顶部出现「返回工作台」条（带说明文案）→ 点击回到 /portal/workbench，待办表仍 6 条；
5. 通知中心页：全部/未读单选、分类下拉、分页、8 行通知（状态/分类/来源对象/时间/已读时间/进入来源）；
6. 未登录形态（curl 探针）：/portal/workbench 302 回登录页、/api/portal/summary 401。

**替用户先做的取舍**（按票面约定逐条记录，供窗口汇总延后账本）：
1. **验证办理环节无待办落点（如实口径）**：PORTAL-01 八类环节中「验证」在现有代码里没有 pending（待办）业务事件——M3（里程碑 3，整改闭环）的验证材料提交只记 completed（已完成）事件（verification-service 的 recordVerificationEvent 固定 state='completed'），待验证状态由 problem_verification.status 承载。本票按「未完成事件」口径读不出验证待办，规格「各流程已写」的说法对验证环节不成立；不替 M3 补写事件（不在本票范围）。如需补，属 M3 追加票（submitMaterials 改记 pending＋conclude 置完成）。
2. **检查单审批事件的快照回退**：M1（里程碑 1，检查单）自制检查单 submitted 事件的 workflow_snapshot_json 为空（快照写在 checklist_version 行上——审批权限判定 approvePermissionOf 的同源）。若按「事件无快照不计角色待办」的字面执行，检查单审批待办对任何人不可见（环节空转）。取舍：角色待办判定对 objectType='checklist' 回退读事件所指修订（content_revision）的版本快照，无配置回退（保持「快照是权限码唯一来源」的原则，比 approvePermissionOf 更严格——它还有当前配置兜底）。测试覆盖此形态。
3. **环节分类的枚举**：按实际事件落点把八类定为 计划审批/检查单审批/检查实施（下发）/评估复核/确认单核对/根因审批/延期审批/报告审核（PORTAL-01 的「整改」环节对应延期审批——唯一有 pending 事件的整改侧落点）；映射表外的 pending 事件归「其他环节」如实展示不丢弃。
4. **期限取值**：实例侧取 checklist_execution.scheduled_date（任务窗 taskDueRemindDays 最外档）；整改侧——根因审批取 issue.due_on、延期审批取 requested_due_on（审批对象是新期限）、确认单退回重提取 issue.due_on（首提核对无期限不标）。批次/条目/报告审批无期限列，如实「—」。
5. **测试数据直改两处**（照工单 05 测试先例）：任务状态直改 completed（AR〔审计报告〕起草门槛——M2 无生产写路径）；问题 due_on 直改 2027-03-10 钉逾期标记（期限三列经服务一经落值不改写——没有改写入口）。
6. **通知分类筛选**：下拉候选给规格列的四个值（分派/待办/临期/逾期）；库里出现其他分类值时仍在「全部」档如实显示，不隐藏。
7. **工作台消息区与铃铛不做后台轮询**（Out of Scope 明确）：未读数在挂载/路由切换/弹层打开/手动操作后刷新。
8. **页面运行时值导入约束**：环节词表（TODO_STAGE_LABELS）单独立在 portal-labels.ts——页面从 portal-service 导运行时值会把 better-sqlite3（嵌入式单文件数据库驱动）等拉进客户端打包（冒烟实测 500「promisify is not a function」），照 issue-labels.ts 先例拆零依赖词表后修复。
9. **冒烟库准备方式**：复制 portal 测试库后直插 3 行未读通知给演示管理员（铃铛徽标与全部已读归零断言用）——探针后连同存档目录删除。

**未尽事项**：无（票面验收项全部落地；人工页面走查攒人工抽查——沿既有口径）。

### 窗口核对与探针记录（2026-11-28）

- 窗口核对：两类待办查询对上 D7（个人＝pending 且 assigned_to＝本人；角色＝assigned_to 空且持事件快照节点权限码——M1〔里程碑 1，检查单〕检查单审批的快照回退读版本行）；完成率复用确认（completionRate/completionRateByEntry 直连——RULE-04 注释在位）；已读维护只动 read_at（服务层断言）；词表单独立文件的运行时值导入约束（取舍 8——实施者实测抓到客户端打包拉入 better-sqlite3 致 500 并修复）。
- 窗口独立验证：typecheck（类型检查）退出码 0（警告 0）、**43 个文件 944 项全过**（基线 915，＋29）、真实库一族 md5（信息摘要）前后一致（`a7c21e01…`）；隔离库独立端口 3925 探针七项全过——汇总形状（待办两类计数＋逾期/临期＋未读数）、未读数 3→单条已读 2→全部已读 0、**他人通知不可读**（审计员自己未读 0＋越权通知标识 404「不存在或不属于本人」）、通知列表计数、双页面 200、未登录 401。探针服务按 PID（进程标识符）终止、探针库已清。

### 关票记录（2026-11-28）

- **R21（第 21 轮）微确认两轴通过**（规范轴「三处到位＋无新发现」、规格轴「到位＋一致」），链条 R19（第 19 轮）有条件通过＋处置（8861fb4：M3〔里程碑 3，整改闭环〕待办落点欠账立项——延后账本第 137/138 条、PID〔进程标识符〕括注、七个→八个、回程条注释如实）→ R20（第 20 轮）有条件通过＋处置（a09abe7：R19 处置引入的第二处 returnUrl〔返回工作台参数〕漏括注＋顺提两处收口）→ R21 通过——按 v0.4（第 4 版）分级计数达成低风险一轮；票面置 done。
- 留档不阻塞：验证/整改两环节的待办落点欠账（延后账本第 137/138 条——M3 追加票）、期限双口径攒裁定、检查单审批快照回退从严、通知直达不带 returnUrl（PORTAL-04〔门户需求第 4 条〕仅要求待办）、装载器重复入里程碑末清理。
- 取舍九条（实施者）＋处置七条（窗口）登账待汇总；测试基线 43 个文件 944 项（915→944，＋29）。
