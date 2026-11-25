# 07: 提交复核与完成口径——草稿问题、提交校验与快照、正式入账、复核退回、完成率

**What to build:** 填好的检查单提交不了、复核不了、完成率算不出，问题也入不了账。本票做闭环的执行侧收口：保存不符合结论时自动派生唯一草稿问题（事实、严重度×可能性自动算风险等级、类别自动判定——标准项按性质、内部与临时项按风险矩阵映射、责任部门与责任人逐步补齐——EXEC-15、EXEC-16）；提交前校验（全部在范围检查项有结论、逐项有实际评估日期、不符合项资料齐全，缺项逐条定位——EXEC-09、EXEC-19）并冻结提交快照；首次有效提交时问题**正式入账**（编号按 `numbering` 配置生成——domain-002 第 6 条的 M2（里程碑 2，计划与执行）侧到此为止，确认单从 M3（里程碑 3，整改闭环）起）；任务组长复核（通过＝评估锁定、退回＝意见必填可补充重提——EXEC-20、EXEC-21）；完成率推导（提交即计完成、退回保留、重提不重复——PLAN-22、RULE-04）。已实施队列页的提交历史与对比（EXEC-14）一并点亮。

**Blocked by:** 05（实例执行基础——评估与锁版由它建立）。

Spec: `.scratch/plan-m2/spec.md`（「提交复核与完成口径」一节、「M2（里程碑 2，计划与执行）/M3（里程碑 3，整改闭环）/M4（里程碑 4，报告）的边界」一节、必列义务②③⑦⑧、待用户裁定 D10—D12、D21；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 草稿问题派生：保存不符合结论时自动建草稿问题（`issue`，`ledger_status=draft`、`assessment_id` 唯一）——派生即分配编号（`issue.number` 非空唯一）并写入发现人与来源快照（`discovered_by`、`source_snapshot_json` 非空）；派生要求该次保存已含实际评估日期（`discovered_on` 非空），未填时不派生、补齐后的下一次保存派生；重复保存不重复建账；类别自动判定——标准项按条款性质（S（强制标准）＝发现项、RP（建议措施）＝观察项），内部与临时项按 `risk_matrix` 配置映射（一级＝观察项、二级及以上＝发现项），低风险不降级强制标准发现项（EXEC-15、EXEC-16、RULE-05）（证据：服务层测试，四种来源各一个用例）
- [ ] 风险计算：严重度×可能性（各 1—5）→乘积→自动等级＋矩阵快照（`risk_matrix` 配置当时生效版）；三值由服务层同写、不同步的中间态不落库（`ck_issue_risk_product` 只拦「非空但乘积不符」，NULL 时按引擎语义放行；入账侧缺值由 `ck_issue_registered_complete` 兜底）；草稿期风险与责任可逐步补齐（证据：服务层测试）
- [ ] 结论翻转的草稿处理：结论改为非不符合且草稿未入账时删除草稿并记业务事件；已入账的不受影响（退回补充阶段的翻转按 D21 保留入账身份，差异在快照里）（证据：服务层测试）
- [ ] 提交校验：全部在范围检查项（含临时项）有结论（D10）、逐项有实际评估日期、不适用有理由、每个不符合项草稿的资料齐全（事实、严重度、可能性、责任部门、责任人——对齐 `ck_issue_registered_complete`）；缺项逐条列出并可定位到检查项（EXEC-09）（证据：服务层测试，每类缺项一个用例）
- [ ] 提交与快照：通过校验则建提交记录（`submission_no` 递增、`content_snapshot_json`＝采用范围、各条评估修订、人员与内容全文）、实例转 `submitted`、首次提交写 `first_submitted_at`；对已提交待复核或已审批的实例重复提交被状态条件挡住（证据：服务层测试）
- [ ] 正式入账：提交事务内把本次不符合项的问题转 `registered`（`registered_at`、沿用派生时分配的编号、`discovered_on`＝该检查项实际评估日期、`discovered_by`＝分工人、来源快照与 `original_category` 定格）；退回补充后重提不重复入账、不新建问题（沿用身份）（证据：服务层测试＋查库核对编号与字段）
- [ ] 复核：任务组长（`audit_task.leader_id` 等于当前用户或其任务成员角色为 `leader`）办理；通过＝该次提交 `approved`、实例 `approved`、评估与问题来源只读（domain-002 第 7 条：复核通过不许更正）；退回＝意见必填、实例 `returned`、可补充后重提（新提交记录、`first_submitted_at` 不变）；非组长复核得 403（EXEC-20）（证据：服务层测试）
- [ ] 完成口径：口径定义以规格「提交复核与完成口径」节为准（唯一全列处，票面不复述分子分母）；推导函数与工单 01 的 `completionRate` 同一份（PLAN-22、EXEC-21）（证据：服务层测试：提交→退回→重提→通过全链的分子分母手工重算比对）
- [ ] 提交历史与对比：已实施页的实例可看历次提交快照与当前记录对比，标明来源与日期（EXEC-14）；同一实例仅一份 `pending`、一份 `approved` 提交（库约束）（证据：服务层测试＋冒烟清单）
- [ ] 业务事件：提交（`assignedTo`＝组长，待办落点）、复核办结（退回时 `assignedTo`＝负责人）、问题入账各记一条（对象类型 `execution_submission` 或 `issue`）（证据：服务层测试）
- [ ] 权限与形态：提交＝该实例负责人，其他成员（含分工成员）得 403；复核＝组长；无权 403、未登录 401、状态不符 400（证据：端到端用例）
- [ ] 页面：评估页激活「提交」（校验失败弹出缺项清单并可跳转）；已实施页与评估页的「提交历史」与对比视图；组长视角的复核动作（通过/退回对话框）（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「提交复核与完成口径」一节与「M2（里程碑 2，计划与执行）/M3（里程碑 3，整改闭环）/M4（里程碑 4，报告）的边界」一节、必列义务②③⑦⑧、待用户裁定 D10—D12、D21、「每张票的共同约定」；`docs/agents/decision-log.md` 的 domain-001 第 1 条（派生唯一问题）、domain-002 第 6、7 条、domain-003。
- 用户确认记录第 2 节第 1、2、3、14 项（完成口径、类别映射、有效评估）；需求说明书 9.4—9.5 节、2.5 节、7.5 节 PLAN-22；设计交接 4.2 节（风险矩阵与类别边界）。
- `docs/design/database-design.md` 6.2、6.3 节、第 10 节（提交入账的事务边界）。
- `server/db/schema.ts` 的 `issue`（`ck_issue_registered_complete` 等约束）、`execution_submission`、`assessment`；工单 01、05 的产物；种子 `risk_matrix` 配置的取值结构。

### 做法

1. 提交复核服务 `server/utils/submission-service.ts`（新建）：
   - `ensureDraftIssue(db, actor, execution, assessmentRow, conclusion, now)`：供工单 05 的保存路径与本票共用——不符合时派生/更新草稿；翻转时清理未入账草稿。类别与风险计算读 `risk_matrix` 配置（M1（里程碑 1，检查单）的配置读取服务），矩阵快照存当时生效版。
   - `validateSubmission(db, executionId)`：返回缺项清单（不写库的纯校验，页面「提交」前可调预检接口）。
   - `submit(db, actor, executionId, now)`：校验→事务：建提交记录（快照＝在范围检查项的评估全文＋草稿问题内容＋人员与修订号）→实例状态与 `first_submitted_at`→问题入账（沿用派生时分配的编号——`nextIssueNumber` 在草稿派生时已调用；SITE＝条目被审计单位编码、TYPE＝条目审计类型在派生时已定）→事件。
   - `review(db, actor, executionId, { decision, comment }, now)`：组长校验→按旧状态条件更新提交记录与实例→退回时评估回到可编辑（工单 05 的保存路径按状态放行）→事件。
   - `listSubmissions(db, executionId)`、`getSubmissionSnapshot(db, submissionId)`。
2. 工单 05 的 `saveAssessment` 接入 `ensureDraftIssue`：保存的结论为不符合时自动派生；这是对工单 05 服务的一处小改（它已预留调用位），不另抄一份。
3. 接口：`GET /api/executions/[id]/submit-check`（预检，返回缺项清单）、`POST /api/executions/[id]/submit`、`POST /api/executions/[id]/review`（请求体 `{ decision: 'approve' | 'return', comment? }`，`return` 必填）、`GET /api/executions/[id]/submissions`、`GET /api/executions/[id]/submissions/[no]`。
4. 页面：评估页「提交」按钮与缺项清单对话框（点击缺项跳到对应检查项）；提交历史抽屉（快照与当前对比，差异标记）；已实施页行内「复核」入口（组长视角）。
5. 测试：`test/submission-service.test.ts`（新建，服务层，专属库 `data/test-m2-submit.db`：构造下发＋填写的全链）；端到端增补（草稿→提交→入账→退回→重提→通过全链、完成率数字、403/401/400 形态）。

### 影响面

一个新服务、五个新接口、评估页与已实施页增补；工单 05 的保存路径接入草稿问题派生（一处预留位）。`issue` 表首次有数据（只有 `draft`/`registered` 两种台账状态与 `awaiting_confirmation` 起的办理状态初值，M3（里程碑 3，整改闭环）接着办）。

### 对真实开发库意味着什么

本票不改开发库。合并后问题编号从 `numbering` 配置的模式生成（演示值）；正式入账的问题在 M3（里程碑 3，整改闭环）合并前没有办理页面。

### 不做

不做确认单、根因、措施、验证、延期、整改预警、归档、观察项处置与升级、问题台账页面、问题撤销（全部 M3（里程碑 3，整改闭环）——见规格「M2/M3/M4 边界」）；不做多人会签提交（提交人为实例负责人，最简）；不做提交撤回；`due_on` 等期限字段一律留空（期限计算属 M3（里程碑 3，整改闭环），`deadline_rule` 与 `calendar` 本切片不消费）。

## Comments
