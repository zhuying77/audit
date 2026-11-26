# 04: 根因分析与观察项处置——填报与整体审批、批准后锁定、观察项三路径、关闭归档服务

**What to build:** 确认生效后问题进入根因分析（`root_analysis` 阶段）：整改责任人持 `rectify.execute` 填报分析方法（5Why（五问法）/鱼骨图/自由分析——辅助方式与指引，不做画板）与过程、多条根因条目，提交单位领导整体审批（D1：持 `rectify.approve`；流程快照按 `rectify_workflow`——义务⑪）；退回可补充重提，批准后分析内容与条目锁定（domain-002 第 4 条）。观察项在根因批准后由持 `ledger.manage` 者三选一处置（D4）：no_action（不整改关闭）/voluntary_action（自愿整改）/upgrade（升级为发现项——编号与历史保留）。本票还建**关闭归档服务**（同一事务写关闭归档四列、全程快照、存档文件保留期取最晚只延不缩）——工单 06 验证通过时复用（义务③⑤）。

**Blocked by:** 02、03（确认单已生效、期限已落值——根因分析是生效后的第一个办理阶段）。

**风险级别：** 高风险（批准锁定与关闭归档——批准后根因不可增删改、关闭归档写保留期与全程快照，都是不可逆的数据冻结动作；process-001 分级评审按高风险两轮连续通过收口）。

Spec: `.scratch/rect-m3/spec.md`（「根因分析与观察项处置（工单 04）」节、「办理状态映射」表、「权限与菜单」、必列义务③⑤⑥⑩⑪、待用户裁定 D1、D4；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 分析填报（RCA-01）：`issue.root_analysis_json` 存分析方法（5Why（五问法）/鱼骨图/自由分析）、过程、分析人员、证据依据说明；根因条目入 `root_cause`（描述、依据、排序，一个问题多条——domain-001 第 4 条）（证据：服务层测试）
- [ ] 整体审批（RCA-02、domain-002 第 4 条、确认记录第 8 项）：整改责任人持 `rectify.execute` 提交——`root_approval_status` 转 `submitted`，写 `root_submitted_by/at` 与 `rectify_workflow` 流程快照（单节点 approve（审批）、权限 `rectify.approve`——义务⑪；快照记法落业务事件——`issue` 无快照列，「字段撑不住」清单第 9 条）；**提交后至审批办结前分析内容与条目不可编辑**；单位领导持 `rectify.approve`（D1）通过（`approved`，写 `root_approved_by/at`）或退回（`returned`，意见必填入 `root_approval_comment`）；退回可补充后重提，历次提交与意见留业务事件（证据：服务层测试——提交/通过/退回/重提全路径＋提交后编辑被拒）
- [ ] 批准后锁定：`root_analysis_json` 与 `root_cause` 条目不得增删改（服务层校验——设计 10 节「批准后根因不增删改」）；批准后 `issue.status` 转 `action_planning`（办理状态以规格「办理状态映射」表为准——唯一全列处，票面不复述）（证据：服务层测试——批准后增/改/删各一个被拒用例）
- [ ] 观察项处置（10.5 节、OBS-01、OBS-02、确认记录第 2 节第 7 项、义务⑤）：仅 `category=observation` 且根因已批准的问题可处置，决定人为持 `ledger.manage` 者（D4）；三路径——no_action（记录不整改理由，同一事务复用关闭归档服务直接关闭归档，可没有措施与验证单——domain-001 第 5 条）、voluntary_action（记录决定后转入措施执行，与发现项同流程）、upgrade（升级为发现项：`category` 翻 `finding`、`original_category` 保持观察项来源、编号与问题身份不变、升级理由必填——OBS-02，升级后走完整闭环）；处置决定人/理由/时间写 `disposition_by/reason/at` 并记业务事件；决定记录后不提供反改（重开属后续受控流程——ARCH-04，Out of Scope）（证据：服务层测试——三路径各一组＋升级后编号与 `original_category` 不变断言）
- [ ] 关闭归档服务（本票建、工单 06 复用；设计 10 节事务边界「验证关闭归档」）：同一事务写 `closed_at`、`archived_at`、`retention_until`（归档日加三个日历年——按日历年算，不固定当作一千零九十五天；闰年 2 月 29 日归档取 3 月 1 日）、`archive_snapshot_json`（问题、确认单、根因、措施、验证与历次事件的全程快照——ARCH-02）；问题经 `file_link` 链引用到的存档文件，其 `stored_file.retention_until` 更新为「各引用要求的最晚保留期」（只延不缩——设计 7.3；确认记录第 20 项：档案自关闭归档日起至少 3 年、到期不自动删除）；`ck_issue_archive_complete` 兜底（证据：服务层测试——保留期手工算年比对、闰年 2 月 29 日用例、最晚保留期取值与只延不缩、快照完整性）
- [ ] 事件与权限形态：分析保存、提交、审批、处置各记业务事件（对象类型 `root_cause` 或 `issue`）；填报与提交＝`rectify.execute`、审批＝`rectify.approve`、处置＝`ledger.manage`（无权 403、未登录 401、阶段不符 400——如未生效就提交根因、非观察项处置被拒）——端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] 页面：整改办理页的「根因分析」区块点亮——填报（方法指引与文本字段）、条目列表、提交/审批动作；观察项处置入口（三路径对话框，理由必填）（证据：冒烟清单）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m3-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「根因分析与观察项处置（工单 04）」节、「办理状态映射」表、「权限与菜单」、必列义务③⑤⑥⑩⑪、待用户裁定 D1、D4、「字段撑不住、本切片不加列的九处」第 5、7 条、「每张票的共同约定」（Further Notes）。
- 用户确认记录第 2 节第 7 项（观察项三路径）与第 20 项（档案保留期）——规格「用户裁定」行有摘录。
- `.scratch/plan-m2/spec.md` 的「提交复核与完成口径（工单 07）」节（`original_category` 定格与 `root_*` 空位落点）、「评估证据附件（工单 06）」节（`file_link` 与 `stored_file` 引用先例）。
- `docs/agents/decision-log.md` 的 domain-001 第 4、5 条（一问题多根因、验证记录归属）、domain-002 第 4 条（根因整体审批批准后不修改）。
- `server/db/schema.ts` 的 `root_cause`、`issue`（`root_*`、`observation_disposition`、`ck_issue_root_approval_status`、`ck_issue_observation_disposition`、`ck_issue_archive_complete` 全列）、`stored_file`（`retention_until` 单值——「字段撑不住」清单第 5 条）；工单 01—03 的产物。

### 做法

1. 根因服务 `server/utils/root-cause-service.ts`（新建）：`saveAnalysis`（草稿与退回态可编辑）、`submit`（写提交列与 `rectify_workflow` 流程快照事件、锁定中间态）、`approve`/`return`（通过写批准列、退回意见必填入 `root_approval_comment`）、锁定校验函数（`approved` 后拦增删改）。
2. 观察项处置与关闭归档服务 `server/utils/closure-service.ts`（新建）：`disposeObservation`（阶段与类别校验＋三路径分发＋`disposition_*` 落列＋事件）、`closeAndArchive`（关闭归档事务——写四列、聚合问题/确认单/根因/措施/验证/事件全程快照、更新 `stored_file.retention_until` 取最晚只延不缩；供 no_action 与工单 06 验证通过两处调用）。
3. 接口：`GET/PUT /api/issues/[id]/root-analysis`、`POST /api/issues/[id]/root-analysis/submit`、`POST /api/issues/[id]/root-analysis/approve`、`POST /api/issues/[id]/root-analysis/return`、`POST /api/issues/[id]/observation-disposition`。写接口开头 `requirePermission`；报错走共用映射。
4. 页面：整改办理页根因区块与观察项处置入口（工单 03 建的页面扩展）。
5. 测试：`test/root-cause-service.test.ts`（新建，服务层，专属库 `data/test-m3-root.db`：从已生效确认单起步——数据准备照工单 03 测试的写法；覆盖点＝批准锁定、审批全路径、三路径处置、归档保留期与快照、闰年用例）。

### 影响面

两个新服务、五个新接口、整改办理页两个区块。工单 06 复用 `closeAndArchive` 与锁定口径，不改本票文件语义。

### 对真实开发库意味着什么

本票不改开发库。根因与处置由用户在页面上办理；观察项 no_action 关闭即产生归档事实（`closed_at`/`archived_at`/`retention_until`）——这是 M4（里程碑 4，报告）指标的取数基础，本切片只产事实。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 措施与执行（工单 05——voluntary_action 只转阶段，措施办理在 05）；验证与关闭的另一路径（工单 06——复用本票的关闭归档服务）。
- 根因辅助分析的图形化工具（5Why（五问法）/鱼骨图以方法指引与文本字段承载，不做画板）。
- 观察项处置决定的反改与已关闭问题重开（ARCH-04 属后续受控流程）；批准后评估更正。

## Comments
