# 01: 台账地基——种子扩展、对象类型登记、编号扩展、不符合项台账、来源差异与受控撤销

**What to build:** M2（里程碑 2，计划与执行）入账的问题现在没有页面可看、没有权限可判、没有单据编号种类可用。本票先装切片地基：六个权限码进种子角色矩阵、演示管理员追加绑定三个单位侧角色、两个流程配置、`numbering`（编号配置）种类码就地扩 CF（现场问题确认单）/VR（整改验证单）、`evidence.download` 持码角色扩展、五处对象类型取值登记、编号服务扩展（义务⑥⑧⑨⑩）。然后建「不符合项台账」页面：列表＋筛选＋详情抽屉（事实、风险三值与矩阵快照、来源追溯、办理时间线），做来源差异的现算标记（M2（里程碑 2，计划与执行）D21 移交的问题侧）与未签认问题的受控撤销（D6）。issue 行只读消费 M2（里程碑 2，计划与执行）落点，各空位的落位分工以规格义务①为准。

**Blocked by:** 无（切片内）。实施前提：M2（里程碑 2，计划与执行）全部工单关票并合并 main（主分支）后才能实施与联调（规格「分支与合并」）；本票消费的横切件（登录门、权限判定服务、操作日志、业务事件、「今天」函数、共用报错映射、编号服务）以 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）两份规格的条目为准，不假设代码已存在。

**风险级别：** 高风险（权限种子与角色绑定——六个新权限码决定工单 02—08 全部写接口的准入，装错即全线漏权或全线 403；process-001 分级评审按高风险两轮连续通过收口）。

Spec: `.scratch/rect-m3/spec.md`（「问题台账（工单 01）」节、「权限与菜单」、「操作日志」、「数据约定（跨工单）」、必列义务①（本票部分）⑥⑧（本票部分）⑨（服务扩展）⑩（登记）、待用户裁定 D6、「登记的新增与补登记」；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

## 关票记录（2026-11-27）

实施 3f26033（实施子代理；窗口四步流水线前三步记录见工单末条 Comments 与 state.md 日志 2026-11-27 00:4x）→ R04 有条件通过（六条必改——规范轴两代码硬违规＋簿记漏注、规格轴存疑②条款筛选；报告 `reviews/R04-review.md`）→ 处置 fd9b39e（窗口直改三条＋实施子代理三条：http-query（共用查询取参）复用、LIKE（模糊查询）转义＋displayNo（显示编号）前缀锚定＋反向断言回归用例、issue-labels 词表收拢）→ R05 有条件通过（规范轴唯一遗留：冒烟清单同段三处裸 ORG（组织）——R04 处置不彻底，报告 `reviews/R05-review.md`）→ 处置 28f2229（三处补注＋顺带 AP（审计项目））→ R06 两轴通过（微确认轮，报告 `reviews/R06-review.md`）——按 process-001（v0.4 分级计数）达成高风险两轮，关票。关票口径：typecheck（类型检查）退出码 0、28 个文件 603 项全过（基线 580→603）、真实库一族文件与真实存档全程未触碰。遗留（不阻塞后续票）：clauseNo 语义为 displayNo（显示编号）前缀匹配（R05 规格轴确认可接受）；「入账时结论」固定文案（R04 追认）；evidence.download 整改侧附件范围校验随工单 02/05/06 落地（工单 Comments 有衔接提示）。

- [ ] 种子扩展·六个权限码进角色矩阵：`confirmation.write`（质量审计管理人员、审计员）、`confirmation.sign`（被审计单位授权签认人员）、`rectify.execute`（整改责任人）、`rectify.approve`（被审计单位授权签认人员）、`rectify.verify`（审计员、验证人员）、`ledger.manage`（质量审计管理人员）——幂等合并不整组覆盖、不复活已停用角色（义务⑥）（证据：种子测试）
- [ ] 种子扩展·演示绑定：演示管理员追加绑定 `unit_signer`（被审计单位授权签认人员角色）、`rectifier`（整改责任人角色）、`verifier`（验证人员角色）三行——兼演单位领导、整改责任人与验证人员，不替真人指派（M1（里程碑 1，检查单）D4 口径）（证据：种子测试）
- [ ] 种子扩展·两个流程配置：`confirmation_workflow`（确认单流程：节点 check（核对）与 sign（签认），权限均 `confirmation.sign`）与 `rectify_workflow`（根因审批与延期审批：单节点 approve（审批），权限 `rectify.approve`），修订号 1 当前生效，登记后配置共十一类（义务⑪的配置装入侧；依据 ADR-0001（架构决策记录第 1 号）裁剪 2 与 M1（里程碑 1，检查单）`checklist_workflow`、M2（里程碑 2，计划与执行）`plan_workflow` 先例）（证据：种子测试）
- [ ] 种子扩展·编号种类：`numbering` 在修订号 1 取值上就地扩 kinds 两个键——CF（现场问题确认单）与 VR（整改验证单）（M1（里程碑 1，检查单）`audit_frequency` 就地改名先例），序号分组键加种类（义务⑧的本票部分）（证据：种子测试）
- [ ] 种子扩展·`evidence.download` 持码角色扩展：扩为质量审计管理人员、审计员、整改责任人、验证人员、被审计单位授权签认人员（义务⑧的本票部分）（证据：种子测试）
- [ ] 对象类型登记（义务⑩）：业务事件对象类型白名单扩为十七个（新增 `problem_confirmation`、`root_cause`、`corrective_action`、`problem_verification`、`verification_record`、`extension_request` 六个——`issue` 已在 M2（里程碑 2，计划与执行）白名单）；操作日志对象类型新增 `problem_confirmation`、`corrective_action`、`problem_verification` 三个；`file_link` 对象类型新增三个（`problem_confirmation` 用途 attachment（附件）、`corrective_action` 用途 evidence（证据）、`problem_verification` 用途 evidence（证据））；`notification` 对象类型新增 `issue`；`integration_record` 取值登记 systemCode=SMS（安全管理体系）、objectType=issue（工单 02—08 使用）（证据：登记处测试或读代码核对）
- [ ] 编号服务扩展（义务⑨）：取号函数支持种类码 CF（现场问题确认单）与 VR（整改验证单）；规则、分组键与序号宽度以规格「数据约定（跨工单）」编号条为准（唯一全列处，票面不复述）；TYPE（问题所属条目审计类型）与 SITE（被审计单位编码）与问题编号同源取数（评估→实例→任务→条目）；插入撞唯一索引时重试一次（证据：服务层测试——两类种类各取一号、序号按编号条的分组键递增）
- [ ] 台账列表（ISSUE-01）：只展示已入账问题（`ledger_status=registered`；`withdrawn`（已撤销）保留展示——ISSUE-05；`draft` 不入台账，草稿仍由 M2（里程碑 2，计划与执行）评估页管理）；筛选八项——责任单位、任务、条款编号（按来源快照检索）、类别（发现/观察）、风险等级、办理状态、发现日期区间、关闭日期区间；每行展示编号、事实摘要、类别（含升级前后）、风险（自动/调整）、责任部门、当前期限、办理状态；读接口登录即可且全量（4.1 节管理层/查询人员行）（证据：服务层测试＋冒烟清单）
- [ ] 详情抽屉：事实、风险三值与矩阵快照、来源与追溯区块（ISSUE-03、ARCH-03——从问题追溯到来源评估、检查单实例、任务、条目，展示标识与关键事实，能链则链到 M2（里程碑 2，计划与执行）已有页面）、办理时间线（按 issue 读业务事件）；确认单/根因/措施/验证四区块占位、随工单 02—06 逐张点亮（证据：冒烟清单）
- [ ] issue 行只读消费（义务①的本票部分）：编号、来源快照、风险三值与矩阵快照、责任、`discovered_by`、`discovered_on` 已由 M2（里程碑 2，计划与执行）写齐（`ck_issue_registered_complete` 把关），本票只读不重写；`due_on`/`original_due_on`/`deadline_basis_snapshot_json`、`root_*` 与 `observation_disposition`、`closed_at`/`archived_at`/`retention_until`/`archive_snapshot_json` 各空位不在本票写（落位分工照义务①）（证据：服务层测试断言这些列跑前后不变）
- [ ] 来源差异标记（ISSUE-04；M2（里程碑 2，计划与执行）D21 移交的问题侧）：服务端现算「当前评估结论已不在不符合集合」——读 `assessment` 现值与 `source_snapshot_json` 的入账时结论比对、不写库；命中则在台账行与详情标「源评估已变化」并展示两边结论（差异复核最简口径——「字段撑不住」清单第 6 条）（证据：服务层测试——构造结论翻转场景；推导不写库，跑前后库无变化）
- [ ] 受控撤销（ISSUE-04、ISSUE-05、D6）：仅「确认单不存在或未生效」的已入账问题可撤销——`ledger_status` 与 `status` 同转 `withdrawn`、撤销原因必填、记业务事件（ISSUE-05：原因、操作者、时间、受影响单据标识；未生效确认单行保留不动、不再可办理）；已签认或已进入整改的只保持并展示差异、不提供撤销（COMMON-05 从严）；撤销不释放 `assessment_id` 唯一键（ISSUE-02 重复同步不重复建账）（证据：服务层测试——每个拒绝形态一个用例＋撤销后重复同步不建账）
- [ ] 权限与查询口径：受控撤销需 `ledger.manage`（无权 403、未登录 401、已签认撤销 400）；台账查询不记操作日志（沿 M1（里程碑 1，检查单）「不记一般查询」口径）——接口形态的端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] 页面 `/issues`（新建平级文件，侧栏新增「整改闭环」一级菜单与「不符合项台账」菜单项）：列表＋筛选＋详情抽屉；只读对全体登录用户开放，撤销按钮按 `ledger.manage` 显示、页面内其余按钮按各权限码显示（编制动作随工单 02 点亮）（证据：冒烟清单）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库用 `data/test-m3-*` 前缀；连库命令显式设 `DATABASE_URL` 并指向专属库）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「问题台账（工单 01）」节、「权限与菜单」、「操作日志」、「数据约定（跨工单）」、必列义务①⑥⑧⑨⑩、待用户裁定 D6、「登记的新增与补登记」、「合并后对真实开发库意味着什么」、「每张票的共同约定」（均在 Further Notes 一并读）。
- `.scratch/plan-m2/spec.md` 的「提交复核与完成口径（工单 07）」节（issue 正式入账的落点：编号、来源快照、风险三值与矩阵快照、责任、`discovered_by`、`discovered_on`、办理状态初值）、待用户裁定 D17（重跑种子的先例与后果写法）、D19（站内通知行先例）、D21（来源差异移交本切片）、「数据约定（跨工单）」（编号模式与「今天」口径）。
- `.scratch/checklist-m1/spec.md` 的「按人授权（工单 02、03）」节（权限矩阵与判定服务的形状）、「操作日志（工单 05）」节、「数据约定（跨工单）」——横切件契约方。
- `docs/agents/decision-log.md` 的 domain-001（一对一）、domain-003（推导不回写——差异标记同款原则）、process-001（分级评审）。
- `server/db/schema.ts` 的 `issue`（`ck_issue_registered_complete` 等约束全列）、`assessment`、`app_setting`、`notification`、`integration_record`；`server/db/seed.ts` 全文（M2（里程碑 2，计划与执行）合入后的版本：角色权限与流程配置的写法照抄风格）；`shared/utils/china-date.ts`（「今天」函数，服务端传参用法）。

### 做法

1. 种子 `server/db/seed.ts`：按验收清单前五项扩展（幂等合并、修订号 1、就地扩 kinds；风格照 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）种子写法）。
2. 对象类型登记处：在 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）建的对象类型清单（业务事件白名单、操作日志对象类型、`file_link` 校验、`notification` 校验、集成取值）里扩取值；六个权限码与中文名进权限清单。
3. 编号服务扩展（M2（里程碑 2，计划与执行）的 `server/utils/numbering-service.ts`）：加 CF（现场问题确认单）/VR（整改验证单）两类取号（或种类参数化），规则照规格「数据约定（跨工单）」编号条，年月按中国时区取。
4. 台账与撤销服务 `server/utils/issue-ledger-service.ts`（新建）：`listIssues`（筛选、来源快照条款检索、差异标记现算）、`getIssueDetail`（事实/风险/追溯/时间线聚合）、`withdrawIssue`（阶段窗校验＋双状态同转＋事件）。差异现算读 `assessment` 现值，不写库。
5. 接口（新建目录 `server/api/issues/`）：`GET /api/issues`、`GET /api/issues/[id]`、`POST /api/issues/[id]/withdraw`（写开头 `requirePermission(event, 'ledger.manage')`；报错走 M1（里程碑 1，检查单）共用映射：被拒绝 400、找不到 404）。
6. 页面 `app/pages/issues/index.vue`（新建，平级文件）；侧栏 `app/layouts/default.vue` 加「整改闭环」一级菜单与「不符合项台账」项；其余三个菜单项随工单 03、06、07 各自加入。
7. 测试：`test/issue-ledger-service.test.ts`（新建，服务层，专属库 `data/test-m3-ledger.db`：跑完整迁移链再装种子；从 M2（里程碑 2，计划与执行）链构造已入账问题——数据准备照 M2（里程碑 2，计划与执行）端到端文件的步骤写法）；`test/seed-data.test.ts` 增补（权限码、角色矩阵、演示绑定三行、两配置、`numbering` kinds、`evidence.download` 持码角色）。

### 影响面

种子、权限清单、五处登记清单、编号服务一处扩展、一个新服务与三个新接口、一个新页面与侧栏菜单组。M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）的代码只在联调时被消费，本票除编号服务扩展外不改它们。

### 对真实开发库意味着什么

本票不改开发库业务数据。合并后需用户确认并重跑一次种子（幂等；命令与两个环境变量照 M1（里程碑 1，检查单）规格 Further Notes）；不重跑的后果照规格 Further Notes「合并后对真实开发库意味着什么」节（撤销等写操作 403 并提示重跑种子，登录与读照常）。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 确认单及其以后的全部办理（工单 02—08）；期限计算与延期（工单 03）。
- 角色与权限的管理界面（SYS-03，含「按单位授权配置」签认人的配置界面）与流程配置界面（配置由种子装入）；配置变更日志。
- 台账 Excel（表格软件格式）/PDF（便携文档格式）导出与打印版式（EXPORT-01—05 按 M2（里程碑 2，计划与执行）先例裁剪）。
- 已撤销问题的重新激活与已关闭问题重开（ARCH-04 属后续受控流程）；批准后评估更正。
- 内审的整改闭环入口（需求 11 章——沿 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）先例不建内审专属菜单）。

## Comments

### 实施记录（2026-11-27，实施子代理）

对照验收清单逐条交付，全部落地：

1. **种子扩展**（`server/db/seed.ts`）：六权限码按规格矩阵并入角色（`confirmation.write` 质量审计管理人员＋审计员；`confirmation.sign`/`rectify.approve` 被审计单位授权签认人员；`rectify.execute` 整改责任人；`rectify.verify` 审计员＋验证人员；`ledger.manage` 质量审计管理人员）；演示管理员追加绑定 `unit_signer`/`rectifier`/`verifier` 三行（在用绑定合计 25→28）；`confirmation_workflow`（check（核对）＋sign（签认）两节点、权限均 `confirmation.sign`）与 `rectify_workflow`（单节点 approve（审批）、权限 `rectify.approve`）两配置修订号 1 当前生效（配置共十一类）；`numbering` 修订号 1 就地扩 kinds 键 CF（现场问题确认单）/VR（整改验证单）——种子加 6c 步骤照 audit_frequency 就地改名先例（已有键不覆盖、幂等、草稿修订不动）；`evidence.download` 持码角色扩为五类（质量审计管理人员、审计员、整改责任人、验证人员、被审计单位授权签认人员）。
2. **权限清单**（`server/utils/permission-service.ts`）：六码与中文名进 `PERMISSIONS`（十二→十八，`PermissionCode` 随之收紧）。
3. **对象类型登记五处**：操作日志对象类型 `OperationObjectType` ＋3（`problem_confirmation`、`corrective_action`、`problem_verification`，`server/utils/operation-log-service.ts`）；新建登记处模块 `server/utils/rectification-object-types.ts` 收拢其余四处——业务事件白名单 `BUSINESS_EVENT_OBJECT_TYPES` 十七个（M1（里程碑 1，检查单）三＋M2（里程碑 2，计划与执行）八＋本切片六）、`file_link` 新增三对象类型与用途映射（attachment（附件）/evidence（证据））、`notification` 登记值（audit_task＋issue）、`integration_record` 取值（systemCode=SMS（安全管理体系）、objectType=issue）。登记处由测试核对（既有 M1/M2 各服务按自己的联合类型写值，本模块把整册白名单收在一处供工单 02—08 引用）。
4. **编号服务扩展**（`server/utils/numbering-service.ts`）：`nextDocumentNumber(db, {auditType, siteCode, kind: 'CF'|'VR'}, now)`——模式与问题编号同一套、序号按「年月＋类型＋单位＋种类」分组递增（CF（现场问题确认单）扫确认单表、VR（整改验证单）扫验证单表的最大序号）、宽度取配置 sequenceWidth；kinds 未登记时报「请重跑种子」的可读原因（不伪造）。
5. **台账与撤销服务** `server/utils/issue-ledger-service.ts`（新建）：`listIssues`（八项筛选＋来源快照条款检索＋差异标记现算不写库＋可撤销口径现算）、`getIssueDetail`（事实、风险三值与矩阵快照、来源追溯区块〔评估→实例→任务→条目，带 M2（里程碑 2，计划与执行）页面链接〕、按 issue 的业务事件时间线、四个占位区块、已撤销问题的撤销事实从事件读回）、`withdrawIssue`（阶段窗＝registered＋awaiting_confirmation＋确认单未生效〔留好 02 票接入位〕；双状态同转 withdrawn；原因必填；业务事件带原因/操作者/时间/受影响单据标识；未生效确认单行保留不动；不释放 assessment_id）。
6. **接口**（`server/api/issues/`）：`GET /api/issues` 与 `GET /api/issues/[id]` 登录即可全量；`POST /api/issues/[id]/withdraw` 过 `requirePermission(event, 'ledger.manage')`，报错走共用 `domainResult` 映射（被拒绝 400、找不到 404）。
7. **页面** `app/pages/issues/index.vue`（平级文件）＋侧栏「整改闭环」一级菜单与「不符合项台账」项（`app/layouts/default.vue`；其余三项随工单 03/06/07）；列表＋筛选＋详情抽屉；撤销按钮按 `ledger.manage` 显隐、抽屉内同口径。
8. **测试**：`test/issue-ledger-service.test.ts` 新建（21 项——专属库 `data/test-m3-ledger.db` 跑完整迁移链装种子，从 M2（里程碑 2，计划与执行）链构造已入账问题；覆盖列表筛选与 400 形态、详情聚合、差异现算（跑前后 issue 行逐列不变）、撤销六个拒绝形态＋成功路径＋重复同步不建账＋空位列跑前后不变、编号 CF（现场问题确认单）/VR（整改验证单）分组递增与未登记报错、登记处核对）；`test/seed-data.test.ts` 增补（矩阵、五角色持码、三绑定、十一类配置、kinds、就地扩幂等）；既有测试随种子现实更新（`permission-service`、`e2e-demo-login`、`e2e-standard-import`、`e2e-m2` 的登记核对、`migrate-command` 的绑定计数）。
9. **自测**：`npm run typecheck`（类型检查）退出码 0；`npm run test` 全量 **28 个文件 602 项全过**（基线 27 个文件 580 项——新增 1 个文件 22 项，既有测试只改断言不减项）；测试内真实数据守卫通过（`data/audit.db` 一族与 `data/uploads` 前后状态不变，开发库 mtime 未动）。

### 冒烟断言清单（2026-11-27，隔离库 data/test-m3-smoke.db＋data/test-m3-smoke-uploads，双环境变量显式；冒烟后已停服务〔按进程号〕并清理两个目录）

- 菜单项：侧栏出现「整改闭环」一级菜单与「不符合项台账」项（/issues），审计员与演示管理员两身份均可见。
- 台账列表：2 条已入账问题（编号 202611-SA-FO-NJFGS-001/002、事实摘要、发现项、风险二级/四级（自动）、南京分公司、当前期限「—」、待确认）；来源列 001 显示「源评估已变化」标记、002 显示条款 ORG（组织）1.1.2。
- 筛选：类别=观察项 → 共 0 条（空表提示文案正确）；重置 → 恢复 2 条。
- 详情抽屉（001，差异问题）：已入账/待确认标签；「源评估已变化：入账时结论『不符合（入账时）』，当前评估结论『已文件化且已实施』」警示；事实、风险三值（严重度 2×可能性 3＝乘积 6、自动等级二级）、责任、来源追溯（ORG（组织）1.1.1、S:ORG（组织）1.1.1、检查单 ORG（组织）1.1 第 1 版、任务链接 AP（审计项目）-2026-001、评估页链接）、四个占位区块（随工单 02/04/05/06 点亮）、时间线「正式入账·史国向」。
- 撤销按钮按权限显隐：审计员（史国向）0 个撤销按钮（列表与抽屉均无）；演示管理员 2 个。
- 受控撤销（管理员，对 002）：确认弹窗带原因必填校验；成功后提示、行转「已撤销」、该行撤销按钮消失、台账仍 2 条（撤销的保留展示——ISSUE-05）；详情抽屉显示「撤销事实」（人/时间/原因）与时间线「受控撤销·演示管理员」。
- 清理：服务按 PID（进程标识符）停止（端口 3000 已不可达），测试库与测试上传目录已删除，真实库与真实存档未触碰。

### 替用户先做的取舍（供窗口汇总到延后账本）

1. **`package.json` 加了 `imports` 字段**（`"#shared/*": "./shared/*"`）：冒烟前置脚本（tools/smoke-m3-prep.ts，照 tools/smoke-m2-prep.ts 先例）经 tsx 直跑服务函数时，Node 解析不了 Nuxt/Vitest 注册的 `#shared` 别名（M2 的冒烟脚本如今同样跑不起来）；该映射与 Nuxt 别名同指向、不新增依赖。要回退只删这四行（代价是冒烟前置脚本不能直跑）。
2. **新建登记处模块 `server/utils/rectification-object-types.ts`**：M1/M2 的业务事件/file_link/notification/集成取值没有单一登记点（各服务联合类型＋规格文档），工单 01 的「登记」需要可测试的落点；该模块只收拢常量与类型（PERMISSIONS/OPERATION_ACTIONS 同款模式），不做运行时拦截，工单 02—08 从这里取值。若评审认为应另设登记位置，移动文件即可、无行为影响。
3. **冒烟脚本 `tools/smoke-m3-prep.ts` 留在库里**（不进测试基线）：照 M2 先例保留，工单 02—09 的页面冒烟可复用（从已入账问题起步的链条构造）。
4. **登记核对用例（e2e-m2 工单 10）随 M3 现实更新**：配置清单九类→十一类、名称同步（该用例的职责就是登记核对，里程碑扩展时随之更新）。

### 留给窗口核实的点

- 差异标记的「入账时结论」展示为固定文案「不符合（入账时）」——issue 来源快照里没有存当时的结论编码（M2（里程碑 2，计划与执行）的 IssueSourceSnapshot 不含 conclusion），问题由不符合结论派生故语义等价；若希望展示精确编码（documented_only 等），需读首个提交快照或加列（另立票）。
- `listIssues` 无分页（与跟踪页同口径全量返回，演示规模够用）；规格未要求分页。
- 撤销接口的 401/403/400 端到端断言按票面留给工单 09 的统一端到端文件。

### R04（第 4 轮）评审处置记录（2026-11-27，实施子代理——必改 2、4、5 退回本代理处置）

1. **必改 2（复用共用件取参）**：`server/api/issues/index.get.ts` 删内联 `single()`，改用 `http-query.ts` 的 `queryStringParam`（clauseNo 用 `queryStringParamTrimmed`——定位类参数，空白等价于没传）；既有调用处未动、共用件无需扩展。详情接口 `[id].get.ts` 与撤销接口无同类内联（前者走 `getRouterParam`），未改。行为差异按共用约定：数组等非字符串参数从「取首元素」变为「视为没传」。
2. **必改 4（条款编号筛选修复，规格轴存疑②）**：`issue-ledger-service.ts` 的 `listIssues` 里 clauseNo 从「整份快照 JSON（JavaScript 对象表示法）未转义包含匹配」改为——LIKE（模糊查询）通配符 `\ % _` 按字面转义（照 item-library-service 的 likeContains＋`escape '\'` 先例，仓库已有该写法）＋匹配锚定 `"displayNo":"` 字段起点的前缀语义（输 ORG（组织）1.1 命中 ORG（组织）1.1.1——层级编号前缀即子项检索；任务号 `"taskId":N,` 同款锚定）。回归用例新增一条（`test/issue-ledger-service.test.ts`）：正向（精确值命中且每个命中的 displayNo 都以检索词开头——反向断言法）＋反向（itemKey（检查项键）整值、检查单编码加尾字符、任务号均不误中；`%`/`_`/`ORG 1.1_` 按字面匹配返回 0——旧实现 `%` 会全表命中）。
3. **必改 5（页面词表收拢，规范轴判断题①采纳）**：新建零依赖词表模块 `server/utils/issue-labels.ts`（先例 execution-labels.ts），从 issue-ledger-service 收拢 `ISSUE_STATUS_LABELS`/`LEDGER_STATUS_LABELS`/`ISSUE_CATEGORY_LABELS` 三份词表并加 `issueStatusLabel`/`ledgerStatusLabel`/`issueCategoryLabel` 取值函数；服务与页面（`app/pages/issues/index.vue` 经 `~~/server/utils/issue-labels` 直导——照 monthly.vue 写法）同引一份，页面删手抄副本（办理状态下拉、状态/类别显示全部改直导；时间线 ACTION_LABELS 页面独有非副本，保留在页面）。
4. 自测：`npm run typecheck`（类型检查）退出码 0；`npm run test` 全量 **28 个文件 603 项全过**（602＋1 条新回归用例，只增不减）；真实库一族与真实存档未触碰（测试守卫通过）。
5. 留给窗口核实：clauseNo 取「displayNo 前缀匹配」语义（评审原文「锚定字段边界」的最简实现——精确值输入行为不变、部分输入从「任意位置包含」收紧为「字段前缀」）；若希望整值精确匹配，删掉模式串末尾的 `%` 即可。
