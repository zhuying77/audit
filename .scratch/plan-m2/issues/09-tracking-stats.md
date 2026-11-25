# 09: 计划执行跟踪——明细与进度、完成率展示、临期逾期推导、频次到期预警、催办

**What to build:** 计划发布、任务下发、评估提交都有了，但看不到全局进度。本票做「计划执行跟踪」页（PLAN-21、PLAN-22、PLAN-23）：按年度、月份、单位、类型、组长筛选任务明细（条目—任务—实例三层，含各实例状态与进度）；完成率按已确认口径展示（推导函数与工单 01/07 同一份）；任务临期与逾期标记（`notification_thresholds.taskDueRemindDays` 分级＋逾期天数）；「频次到期预警」区按单位×专业展示下次到期日与临期/逾期（`audit_frequency` 的长风格键——义务③，推导不回写）；催办动作（给组长与未完成实例负责人写站内通知行＋业务事件——PLAN-23 的最简落实，D19）。

**Blocked by:** 03（调减——分母排除）、04（下发——实例事实）、07（提交复核——完成口径）。

Spec: `.scratch/plan-m2/spec.md`（「计划执行跟踪」一节、必列义务③⑦、待用户裁定 D13、D19；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 跟踪查询：按年度、月份、单位、审计类型、组长筛选；行＝任务（关联条目与批次信息），展开＝实例清单（检查单、版本、负责人、计划执行日、状态、首次提交时间）；筛选值不合法 400（证据：端到端用例）
- [ ] 完成率：总体与按条目两个口径都展示（分子/分母/百分比；分母为零显示「—」；口径定义见规格「提交复核与完成口径」节，唯一全列处）；数字与 `completionRate` 推导函数一致（同一份函数，页面不另算）（证据：服务层测试——构造含已提交、退回重提、调减、专项的混合场景，手工重算比对）
- [ ] 任务临期与逾期：按任务 `end_date` 与今天（可传参）推导——临期分两级（`taskDueRemindDays` 的两档，如 7 日内、3 日内）、逾期显示逾期天数；无 `end_date` 的任务不参与标记（证据：服务层测试，固定日期）
- [ ] 频次到期预警：按单位×专业列出上次审计日期、下次到期日（档位映射 D13）、临期（`auditDueRemindDays`）与逾期（含 `auditOverdueEscalationDays` 的升级档）；与工单 01 预演共用同一个推导模块（义务③：推导不回写，跑前后库无变化）（证据：服务层测试）
- [ ] 催办：对临期/逾期任务催办——给组长与未完成实例的负责人各写一行站内通知（`notification`，`event_key` 按任务＋日期去重）＋一条业务事件（对象类型 `audit_task`）；重复催办同日不重复建通知（`uq_notification_event` 兜底）；需 `plan.write`，无权 403（证据：服务层测试＋端到端用例）
- [ ] 只读与推导：跟踪页全部数据现算，不写任何业务表（催办的通知与事件除外）；通知已读不影响业务状态（证据：服务层测试断言无业务表写入）
- [ ] 页面 `/plans/tracking`（侧栏「审计计划管理 → 计划执行跟踪」）：筛选条、汇总条（完成率）、任务表格（可展开实例）、预警区（任务临期/逾期＋频次到期两个块）、催办按钮（按权限显示）（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「计划执行跟踪」一节、必列义务③⑦、待用户裁定 D13、D19、「每张票的共同约定」；`docs/design/database-design.md` 8.3、8.4 节（统计从统一事实现算、预警推导）。
- 需求说明书 7.5 节（PLAN-21—PLAN-23）、2.5 节；用户确认记录第 2 节第 1、2 项。
- 工单 01 的 `plan-derivation.ts`（`completionRate`、频次推导——本票消费不另写）、工单 03、04、07 的产物；`server/db/schema.ts` 的 `notification`、`business_event`。

### 做法

1. 跟踪服务（在 `server/utils/plan-derivation.ts` 里扩展或新建薄查询层）：`listTracking(db, filter, today)`（任务与实例明细＋进度）、`taskDeadlineMarks(db, today)`（临期/逾期标记）、`frequencyDueBoard(db, today)`（频次到期预警区数据）、`remind(db, actor, taskId, now)`（催办：通知行＋事件；收件人＝组长＋未完成实例负责人，`event_key`＝`task.remind.<任务标识>.<年-月-日>`）。
2. 接口：`GET /api/plans/tracking`（筛选参数）、`POST /api/tasks/[id]/remind`（`requirePermission(event, 'plan.write')`）。
3. 页面 `app/pages/plans/tracking.vue`（新建）：结构与交互照验收；时间按中国时区显示；预警用标记而非纯颜色（UI-05）。
4. 测试：`test/tracking-service.test.ts`（新建，服务层，专属库 `data/test-m2-tracking.db`：构造混合场景——含调减、专项、退回重提）；端到端增补（筛选、完成率展示、催办与 403）。

### 影响面

推导模块扩展、两个新接口、一个新页面。不改既有业务路径。

### 对真实开发库意味着什么

本票不改开发库（催办动作除外——用户点催办才写通知与事件行）。

### 不做

不做日历式年度排期视图与图表（属门户/看板，M4（里程碑 4，报告）侧）；不做邮件与通知中心页面（D19）；不做预警的后台定时任务（打开页面现算）。

## Comments
