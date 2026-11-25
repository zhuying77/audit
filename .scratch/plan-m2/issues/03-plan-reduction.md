# 03: 计划变更·调减——受控申请、审批、应用与完成率分母排除

**What to build:** 已发布计划只能整体保留，无法把确定不做的范围退出去，完成率分母的「排除已批准调减的未实施范围」（PLAN-22、确认记录第 2 节第 2 项）落不了地。本票做调减这一种变更（`change_type=reduce`）：对已激活条目的一张或多张 `plan_checklist` 发起变更申请（全选即整条调减），保存原因与前后快照，走 `plan_workflow` 审批，通过即在同一事务应用——计划行转 `reduced`、未填写的实例退出实施队列、条目全部调减时转 `reduced`；已填写的实例被库约束挡住并给可读原因。调整类与增范围变更不做（D7）。

**Blocked by:** 02（计划审批与发布——调减对象须为已激活条目）。

Spec: `.scratch/plan-m2/spec.md`（「计划变更·调减」一节、待用户裁定 D7；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 申请：仅对 `active` 条目发起；申请须指定条目与要调减的计划行清单（至少一张），原因必填；前后快照记入（前＝当前范围与实例状态，后＝调减后范围）；草稿可改可删（证据：服务层测试）
- [ ] 提交与审批：流程快照照工单 02 的机制（`plan_workflow` 单节点）；审批人通过或退回（意见必填）；重复审批被状态条件挡住（证据：服务层测试）
- [ ] 应用：审批通过在同一事务内写 `approvedBy`/`approvedAt`/`appliedAt`，相应 `plan_checklist` 转 `reduced`；条目全部计划行调减时条目转 `reduced`；已有实例且 `first_filled_at` 为空的，实例 `scope_status` 转 `reduced` 并退出实施队列（证据：服务层测试＋查库核对）
- [ ] 已填写实例的保护：对 `first_filled_at` 非空的实例发起调减，服务层先拒绝并给可读原因「该检查单已有填写内容，不能调减」（库约束 `ck_execution_reduce_guard` 兜底）；申请里混有已填写实例的计划行时整单拒绝（证据：服务层测试）
- [ ] 完成率分母排除：调减后 `completionRate` 的分母不再计这些行，分子里已提交的实例仍计（构造：三行计划、一行已提交、一行已填写未提交不可调、一行未实施被调——核对分母与分子）（证据：服务层测试，期望值手工重算比对）
- [ ] 不物理删除：调减行与条目保留原编号与历史，事件可追溯（PLAN-17）（证据：查库核对行仍在）
- [ ] 业务事件：变更的创建、提交（待办落点指向审批人）、审批办结、应用各记一条，对象类型 `plan_change`（证据：服务层测试）
- [ ] 权限：申请、提交需 `plan.write`；审批需 `plan.approve`；无权 403、未登录 401、对象不存在 404（证据：端到端用例）
- [ ] 页面：`/plans/annual` 的条目详情提供「发起调减」向导（选计划行、填原因）与变更记录列表（状态时间线）；入口按状态与权限显示（证据：冒烟清单）
- [ ] 变更历史追溯（演示增补）：条目详情的「变更记录」聚合该条目与所属任务全部变更业务事件的时间线——调减、排期与组长变更、成员与负责人调整、下发与撤回，时间、操作人、事件摘要可见（执行层调整不走审批但留痕可翻）（证据：服务层测试＋冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「计划变更·调减」一节、待用户裁定 D7、「每张票的共同约定」；`docs/design/database-design.md` 第 3.1 节（计划变更状态流转）、6.2 节（完成率分母与调减）。
- 用户确认记录第 2 节第 2 项（分母排除已批准调减的未实施范围）。
- `server/db/schema.ts` 的 `plan_change`、`plan_checklist`、`checklist_execution`（`ck_execution_reduce_guard` 约束）；工单 01、02 的产物。

### 做法

1. 服务（在 `server/utils/plan-service.ts` 里扩展）：`createReduction`（校验目标行属于 `active` 条目、逐行查实例填写状态，混有已填写实例的整单拒绝）、`submitChange`、`reviewChange`（通过即同事务 `applyReduction`：行转 `reduced`、未填写实例 `scope_status` 转 `reduced`、条目按情况转 `reduced`、写 `appliedAt`）、`listChanges(entryId)`。前后快照的形状：`{ planChecklists: [{ id, kind, code, name, versionRevision, executionStatus, firstFilledAt }], entryStatus }`。
2. 接口：`POST /api/plans/entries/[id]/changes`（请求体 `{ planChecklistIds, reason }`）、`POST /api/plans/changes/[id]/submit`、`POST /api/plans/changes/[id]/review`、`GET /api/plans/entries/[id]/changes`。
3. 页面：条目详情抽屉加「发起调减」向导与变更记录区（含全部变更事件时间线——按业务事件的对象聚合，演示增补）。
4. 测试：`test/plan-service.test.ts` 增补（构造已发布批次＋下发过的实例做调减场景——下发能力来自工单 04，若本票先于工单 04 实施，用直接写测试库的方式构造实例行，工单 04 落地后换成真实下发路径并保留断言）；端到端增补调减全链与形态用例。

### 影响面

计划服务扩展、四个新接口、年度计划页增补。完成率推导函数（工单 01 建）被消费，不改口径。

### 对真实开发库意味着什么

本票不改开发库；调减由用户在页面上发起。

### 不做

不做调整类变更（改单位、改出计划月份、换单、追加范围——D7）；不做变更的批量审批与多节点；不做调减的恢复（要恢复走新增条目）。

## Comments
