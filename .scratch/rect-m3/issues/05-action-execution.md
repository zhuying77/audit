# 05: 措施与执行——批准根因下制定措施、执行状态流转与证据、提交验证前提校验

**What to build:** 根因批准后进入措施（`action_planning` 阶段）：在**已批准**的根因下制定纠正/预防措施（每项只属一个根因；责任部门与完成日期继承问题——措施不设独立部门与期限列），执行状态 planned→in_progress→completed 不可跳级，执行说明与证据随执行维护，首条措施转执行中时问题联动转 `rectifying`。本票还落地**提交验证材料的前提校验函数**（D9：全部措施完成、每条有说明有证据、确认单已生效；缺项逐条报出）——工单 06 复用（义务③⑦）。

**Blocked by:** 04（根因批准是挂措施的前提——`action_planning` 阶段与 `rectify_workflow` 审批由它建立）。

**风险级别：** 低风险（措施与执行是常规办理与证据维护，无数据冻结或权限扩展风险点；process-001 分级评审按低风险一轮收口）。

Spec: `.scratch/rect-m3/spec.md`（「措施与执行（工单 05）」节、「办理状态映射」表、「权限与菜单」、必列义务③⑥⑦⑩、待用户裁定 D9；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 制定（ACTION-01、domain-002 第 2、3、5 条、义务③）：措施只能挂在已批准的根因下（`corrective_action.root_cause_id` 外键＋服务层校验根因 `root_approval_status=approved`）；每项措施只属一个根因；`action_type` 限 corrective（纠正）/preventive（预防）（`ck_action_type` 兜底）；责任部门与完成日期继承问题——不设独立部门与期限列（「字段撑不住」清单第 4 条），页面展示问题的当前期限（证据：服务层测试——未批准根因挂措施被拒、类型枚举外被拒）
- [ ] 执行流转（ACTION-03）：`execution_status` planned→in_progress→completed 不可跳级（跳级被拒，`ck_action_execution_status` 限枚举）；`completed_at` 记实际完成事实；执行说明 `execution_note` 与证据（`file_link` 对象类型 `corrective_action`、用途 evidence（证据）——义务⑩使用侧）随执行维护；每次流转记业务事件（证据：服务层测试——跳级被拒、正向全路径、事件齐全）
- [ ] 状态联动：首条措施转 in_progress（执行中）时 `issue.status` 联动转 `rectifying`（办理状态以规格「办理状态映射」表为准——唯一全列处，票面不复述）（证据：服务层测试）
- [ ] 提交验证前提（D9、ACTION-03、确认记录第 2 节第 21 项）：校验函数本票落地、工单 06 复用——全部措施 completed（已完成）、每条有执行说明、每条至少一条证据附件，且确认单已生效；缺项逐条报出（返回缺项清单的纯校验，不写库；页面可调预检）（证据：服务层测试——每类缺项一个用例＋全齐通过）
- [ ] 边界：措施在问题关闭前可增改（记事件）；问题关闭后只读；根因批准不锁措施（锁定只及根因与分析说明——domain-002 第 4 条字面）（证据：服务层测试——关闭后增改被拒、批准后仍可增改措施）
- [ ] 证据下载（义务⑦）：下载与预览需 `evidence.download` 并记操作日志（动作沿用 `evidence.download`，对象类型 `corrective_action`——登记后连同 M2（里程碑 2，计划与执行）两类共五类业务对象）（证据：服务层测试＋操作日志断言）
- [ ] 权限与形态：制定/执行＝`rectify.execute`（无权 403、未登录 401、状态不符 400）——端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] 页面：整改办理页的「措施与执行」区块点亮——按根因分组列措施、执行动作、证据上传与下载、前提校验的缺项提示（证据：冒烟清单）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m3-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「措施与执行（工单 05）」节、「办理状态映射」表、「权限与菜单」、「操作日志」、必列义务③⑥⑦⑩、待用户裁定 D9、「字段撑不住、本切片不加列的九处」第 4 条、「每张票的共同约定」（Further Notes）。
- 用户确认记录第 2 节第 21 项（措施记录＋验证单承接，不另设单据——规格「用户裁定」行有摘录）。
- `.scratch/plan-m2/spec.md` 的「评估证据附件（工单 06）」节（`file_link` 证据与 `evidence.download` 下载先例）。
- `docs/agents/decision-log.md` 的 domain-002 第 2、3、5 条（一根因、单部门、统一完成日期、措施不设独立期限与延期）。
- `server/db/schema.ts` 的 `corrective_action`（`ck_action_type`、`ck_action_execution_status` 全列）、`issue`（`status` 联动列）、`root_cause`（批准态校验取数）；工单 01—04 的产物（含工单 04 的批准锁定口径）。

### 做法

1. 措施服务 `server/utils/action-service.ts`（新建）：`createAction`（根因批准校验）、`updateAction`（关闭前可改）、`transition`（流转校验＋首条执行中的状态联动＋事件）、`validateReadyForVerification`（纯校验返回缺项清单——工单 06 复用，单独导出）。
2. 接口：`POST /api/issues/[id]/actions`、`PUT /api/actions/[id]`、`POST /api/actions/[id]/transition`、`GET /api/issues/[id]/verify-readiness`（预检）；证据附件端点沿 M2（里程碑 2，计划与执行）先例（对象类型 `corrective_action`、用途 evidence（证据））。写接口开头 `requirePermission`；报错走共用映射。
3. 页面：整改办理页「措施与执行」区块（工单 03 建的页面扩展；含缺项清单提示——演示剧本第 6 步「缺证据时被拒、缺项逐条定位」在此）。
4. 测试：`test/action-service.test.ts`（新建，服务层，专属库 `data/test-m3-action.db`：从根因已批准的问题起步——数据准备照工单 04 测试的写法）。

### 影响面

一个新服务、四个新接口加证据端点复用、整改办理页一个区块。`validateReadyForVerification` 是工单 06 材料提交的共用前提，签名稳定后不回改。

### 对真实开发库意味着什么

本票不改开发库。措施与执行情况由用户（整改责任人）在页面上办理，证据经 `file_link` 挂接、存档文件落 `data/uploads` 由既有上传链路管理。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 验证单与验证记录（工单 06——本票只提供前提校验函数）。
- CAP（整改措施计划）确认节点（ACTION-02 与 2.3 节 CAP（整改措施计划）行——不设；domain-002 第 7 条系评估更正限制、与此无关，R01 存疑②更正）；措施独立部门、期限与延期（「字段撑不住」清单第 4 条——展示问题的当前期限）。
- 多部门承担与按措施分别验证（domain-002 第 3、8 条的简化边界）。

## Comments
