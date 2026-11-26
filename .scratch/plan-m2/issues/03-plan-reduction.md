# 03: 计划变更·调减——受控申请、审批、应用与完成率分母排除

**What to build:** 已发布计划只能整体保留，无法把确定不做的范围退出去，完成率分母的「排除已批准调减的未实施范围」（PLAN-22、确认记录第 2 节第 2 项）落不了地。本票做调减这一种变更（`change_type=reduce`）：对已激活条目的一张或多张 `plan_checklist` 发起变更申请（全选即整条调减），保存原因与前后快照，走 `plan_workflow` 审批，通过即在同一事务应用——计划行转 `reduced`、未填写的实例退出实施队列、条目全部调减时转 `reduced`；已填写的实例被库约束挡住并给可读原因。调整类与增范围变更不做（D7）。

**Blocked by:** 02（计划审批与发布——调减对象须为已激活条目）。

Spec: `.scratch/plan-m2/spec.md`（「计划变更·调减」一节、待用户裁定 D7；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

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

### 2026-11-26 实施（03＋06 支撑组票实施子代理，交窗口验证）

**实现摘要**：调减在 `server/utils/plan-service.ts` 扩展（createReduction／updateReduction／deleteReduction／submitReduction／reviewReduction〔通过即同事务 applyReduction〕／listChanges／entryChangeHistory 时间线）；六个路由（`server/api/plans/entries/[id]/changes/index.post.ts`＋`index.get.ts`、`server/api/plans/changes/[id]/submit.post.ts`＋`review.post.ts`＋`[id].patch.ts`＋`[id].delete.ts`）；`app/pages/plans/annual.vue` 加「发起调减」向导与「变更记录」对话框（申请清单＋变更历史时间线，条目表与专项表两个入口）；测试：`test/plan-service.test.ts` ＋10 项（R17（第 17 轮）更正：实为 10 个 it）（构造走工单 04 真实下发链路）、端到端 ＋2 项。

**替用户先做的取舍**（请窗口汇总到延后账本）：
1. 前后快照在票面形状（`planChecklists`＋`entryStatus`）之外另存 `reducedPlanChecklistIds`——应用时按它定位要调减的行（变更单表没有行清单列，「字段撑不住」清单同一思路，不加列）。
2. `plan_change.status` 词表里的 `rejected` 本切片不用：D1 单节点审批只有通过／退回，退回转 `returned`（可改重提，与批次退回重提同口径）。
3. 「草稿可改」放宽为「草稿与已退回可改」（退回后改了重提，同批次体验）；草稿删除仍限 draft。
4. 删除草稿时事件随对象一并移除、不留孤儿事件（照 deleteBatch／deleteEntry 先例）；「不物理删除」的保护对象是已调减的行与条目，不是草稿申请。
5. 提交与审批（通过）时对已填写实例再过一次行级守卫（草稿保存后实例可能已被填写）；守卫拒绝时整个审批事务回滚（含状态与事件），`ck_execution_reduce_guard` 在并发竞态兜底（有直测）。
6. 变更历史时间线聚合四类对象的全部业务事件（`audit_plan_entry`／`plan_change`／`audit_task`／`checklist_execution`），动作中文标签与事件摘要在服务端拼好（`HISTORY_ACTION_LABELS`＋`historySummary`，一处定义），页面只展示不复制词表。
7. 变更记录读接口只要登录（时间线对全体登录用户可见——模块①演示得分点）；申请／提交需 `plan.write`、审批需 `plan.approve`（审批权限以变更单流程快照为准，照工单 02 做法）。
8. 测试完成率断言用「南京切片前后差值＋按条目聚合」两套独立真值手工重算；行级守卫、整条调减、队列退出（listQueue 过滤）均有直测。
9. 撤回场景的调减保护未单列票面验收：撤回后（withdrawn、first_filled_at 空）的实例同样可被调减（守卫只看 first_filled_at）——服务层测试已覆盖「未填写实例转 reduced 退出队列」，撤回实例包含在内。

**页面无头冒烟清单**（隔离库 dev 服务器＋真实浏览器，2026-11-26 执行完毕）：dev 服务器 `127.0.0.1:3217`（PID（进程标识）2260 进程树，用后按 PID 终止、端口已释放）；`DATABASE_URL`／`UPLOAD_DIR` 显式指向专属库 `data/test-m2-smoke0306.db` 与 `data/test-m2-smoke0306-uploads/`（临时预置脚本＋临时 tsconfig（TypeScript 配置）用后删除；隔离库与存档目录一并删除）。

| # | 场景 | 结果 |
| --- | --- | --- |
| 1 | 以演示管理员打开「年度审计计划」→ 编制工作区：生效条目行显示「发起调减」「变更记录」两个入口（草稿/审批中条目不显示调减入口——按状态显示） | 通过 |
| 2 | 发起调减向导：三条预挂行带编号/名称/版本勾选项、「已填写过内容的检查单不能调减…」警示条、原因必填（1000 字上限）、保存草稿／提交审批／取消三出口 | 通过 |
| 3 | 勾选 ORG（组织）1.1＋1.3、填原因、提交审批 → 变更记录对话框：申请行「审批中 2 张：ORG 1.1、ORG 1.3」、原因、申请人/时间齐全，持 plan.approve 者见「通过 / 退回」 | 通过 |
| 4 | **变更历史时间线（模块①得分点）**：同一对话框按序聚合——条目（创建/保存）、任务（创建、成员调整〔成员 史国向、张志明〕、排期与组长调整〔组长 史国向 · 3 张计划行执行日〕、负责人分配〔计划行 1 → 史国向 …〕）、实例（下发〔创建实例 · 负责人 … · 计划执行日 2027-03-10〕）、变更单（创建〔调减 2 张计划行〕、提交审批〔待审批〕）；时间＋操作人逐条可见 | 通过 |
| 5 | 审批：通过（带意见）→ 申请行转「已批准」、审批人/应用时间落位；时间线追加「审批通过（意见）」「变更应用（调减 2 张计划行、2 张未填写实例退出实施队列）」；toast（提示消息）确认 | 通过 |
| 6 | 队列联动：切张志明进「待实施检查单」——只列 ORG（组织）1.2（被调减的 ORG 1.1/1.3 实例已退出实施队列） | 通过 |
| 7 | 用后清理：页签关闭、dev 服务器按 PID 结束、隔离库/存档/临时脚本删除；真实库与 `data/uploads` 全程未动（见本票文末自纠记录） | 通过 |

**自纠记录（如实）**：冒烟预置脚本首版只校验了 `DATABASE_URL`，未显式设 `UPLOAD_DIR`，导致 `importDocx` 把黄金分册原件按默认路径写进了真实存档（`data/uploads/standard-import/2026-11-26/<哈希>.docx`，内容与既有 2026-11-22 目录下同一哈希文件完全相同，开发库 `data/audit.db` 无任何行引用它——批次行写在隔离库里）。已当场删除该目录与文件恢复原状（`data/uploads` 恢复为 1 个文件、`data/audit.db` 大小与修改时间前后一致）。教训已吸收：预置类脚本必须同时对 `DATABASE_URL` 与 `UPLOAD_DIR` 做专属前缀校验（既有 `tools/smoke-m2-prep.ts` 也有同样的校验缺口，提请窗口处置）。
- 2026-11-26 12:3x **关票**：R17 有条件通过（必改三条＋四条口径登账本第 83 条）→ R18 两轴通过（无必改；残余并发竞态由唯一索引兜底、随专项清理看）。关票前独立验证：typecheck（类型检查）退出码 0、26 个文件 558 项全过、真实库一族与真实存档未触碰；窗口隔离库探针另证已锁版实例调减整单拒绝与变更历史时间线（entry/task 事件带 actionLabel）。
