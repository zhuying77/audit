# 02: 现场问题确认单——一对一编制、核对与签认生效、退回重提、签认快照、依据附件

**What to build:** 问题入账后的第一张单据：现场问题确认单（一问题一份——domain-001 第 3 条）。编制人（持 `confirmation.write`，默认带出原发现审计员）从 issue 现值组装初始内容，受控补充事实与责任信息、签认前调整风险（D3），提交接口人核对（通过/退回写意见）、单位领导签认生效（D2：持 `confirmation.sign` 且与责任单位同树）；退回重提沿用同一单并递增内容版本，历次内容留业务事件快照；签认绑定签认人身份与所签内容版本，生效后确认单内容与问题的事实/风险冻结。流程形态配置驱动（`confirmation_workflow`，义务⑪）；依据附件走 `file_link`（义务⑦⑩）。生效事务预留期限计算调用位（工单 03 接入）。

**Blocked by:** 01（台账地基——权限种子、对象类型登记、编号扩展、详情抽屉容器）。

**风险级别：** 高风险（签认数据冻结——生效后的确认单内容与问题事实/风险不可改写是签认证据的合规底线，冻结口径错了会污染已签认单据；process-001 分级评审按高风险两轮连续通过收口）。

Spec: `.scratch/rect-m3/spec.md`（「现场问题确认单（工单 02）」节、「办理状态映射」表、「权限与菜单」、「操作日志」、「数据约定（跨工单）」、必列义务②⑥⑦⑨⑩⑪、待用户裁定 D2、D3；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

## 关票记录（2026-11-27）

实施 606b5f5（实施子代理；窗口四步前三步记录见工单 Comments 与 state.md 日志 2026-11-27 02:0x）→ R07 有条件通过（四条必改——取舍①失实陈述更正、六处缩写补注、EXT_OF_MEDIA_TYPE 复抄改调单一来源反查、非同树拒绝抽共用辅助；报告 `reviews/R07-review.md`）→ 处置 499d5ea → R08 有条件通过（规范轴唯一遗留：工单 82 行裸 CF（现场问题确认单）同段漏网；报告 `reviews/R08-review.md`）→ 处置 0711392（按「点到一处全量扫同类」教训两处一起改净）→ R09 两轴通过（微确认轮，报告 `reviews/R09-review.md`）——按 process-001（v0.4 分级计数）达成高风险两轮，关票。关票口径：typecheck（类型检查）退出码 0、29 个文件 643 项全过（基线 603→643）、真实库一族文件与真实存档全程未触碰。留档（不阻塞后续票）：快照鉴权在配置体系演进时须跟随快照节点权限（延后账本提示）；重提不递增内容版本、内容修订才递增（追认，合设计 7.2 本意）；signing 态从严冻结（取舍①按更正后口径登记延后账本）；上传结构与 parseSourceSnapshot（来源快照解析）收拢排里程碑末专项清理。

- [ ] 一对一与编号（义务②⑨）：`problem_confirmation.issue_id` 唯一，每问题一份（domain-001 第 3 条）；重复建单被唯一索引兜底、服务层给可读原因；编号在创建时按 CF（现场问题确认单）种类码分配——规则以规格「数据约定（跨工单）」编号条为准（唯一全列处，票面不复述）（证据：服务层测试——重复建单被拒且原因可读）
- [ ] 流程与状态（CONFIRM-02、确认记录第 2 节第 5 项）：编制（`draft`）→ 提交核对（`checking`）→ 接口人核对：通过转 `signing`、退回转 `returned`（意见必填）→ 单位领导签认：生效 `effective`（`signed_by`/`signed_at`/`effective_at`/`signer_snapshot_json` 齐写，`ck_confirmation_effective_complete` 兜底）；`returned` 后修改重提沿用同一单（状态回 `checking`），不另加审计组长审批节点（证据：服务层测试——含退回重提的全路径，每个非法流转一个被拒用例）
- [ ] 配置驱动（义务⑪）：按 `confirmation_workflow`（节点 check（核对）与 sign（签认），权限均 `confirmation.sign`）办理；首次提交把配置标识、修订号、节点写进 `workflow_snapshot_json`，此后按快照办理（依据 ADR-0001（架构决策记录第 1 号）裁剪 2 与 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）流程快照先例）（证据：服务层测试——提交后改配置，旧单仍按快照办理）
- [ ] 内容组装与受控补充（CONFIRM-01、设计 7.1）：`content_snapshot_json` 由服务端从 issue 现值组装（事实、依据＝来源快照引用、类别、风险三值、责任部门与责任人）；编制人可受控补充事实与责任信息（每次记业务事件带 `content_revision`）；类别与来源性质不可改（RULE-05、RISK-04）（证据：服务层测试——改类别被拒）
- [ ] 风险调整仅签认前（D3、RISK-02）：改严重度/可能性则乘积与自动等级按当时矩阵重算并更新矩阵快照（旧值留业务事件快照），或设人工调整等级（理由/人员/时间三列同写，`ck_issue_risk_adjust_triple` 兜底）——复用 M2（里程碑 2，计划与执行）派生所用矩阵函数（domain-003：本切片只提供入口不新增列）；签认后不提供调整入口；新矩阵不重算历史（RISK-03 同理）（证据：服务层测试——两条调整路径各一组＋签认后被拒）
- [ ] 同步来源（ISSUE-04「未确认内容可受控同步」的落点——R01 缺失项补位）：源评估变化时，未生效确认单（`draft`/`checking`/`returned`）可由编制人执行「同步来源」——按 issue 现值重新组装 `content_snapshot_json`（`content_revision` 递增、旧内容留事件快照）；`signing`（已进入签认）与 `effective`（已生效）不可同步、走台账差异标记（工单 01）（证据：服务层测试——两态被拒各一用例、同步后内容与 issue 现值一致、版本递增与旧内容留痕）
- [ ] 退回重提内容版本（设计 7.2）：每次退回重提 `content_revision` 加一，历次内容在业务事件快照（「退回重提沿用单据并保留内容版本」）（证据：服务层测试——两轮退回后三个版本可回溯）
- [ ] 签认绑定与冻结（CONFIRM-03、COMMON-02）：`signer_snapshot_json` 存签认时姓名、单位、持码角色与所签内容版本；签认后确认单内容与问题的事实/风险冻结——源问题后续变化不改写已签认内容，差异走台账标记（工单 01）；核对人与签认人可同一人也可不同人，均须持 `confirmation.sign` 且与问题责任单位同树（D2）；不设回避（M1（里程碑 1，检查单）D6 先例）（证据：服务层测试——签认后改 issue 事实/风险被拒、确认单快照不变；非同树办理被拒）
- [ ] 待办与事件：提交核对记 pending（待办）业务事件（`assignedTo` 留待办落点），办结或问题撤销时置完成/取消（沿 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）先例）；核对、签认、每次内容修订各记业务事件（对象类型 `problem_confirmation`，快照带 `content_revision` 与意见——「字段撑不住」清单第 1 条：核对/签认意见记事件不落列）（证据：服务层测试）
- [ ] 依据附件（义务⑦⑩）：编制与重提时可上传——`file_link` 对象类型 `problem_confirmation`、用途 attachment（附件）、`content_revision` 绑确认单内容版本；下载与预览需 `evidence.download` 并记操作日志（动作沿用 `evidence.download`）（证据：服务层测试＋操作日志断言）
- [ ] 生效事务（设计 10 节事务边界「确认生效及期限计算」）：签认、`effective_at`、期限计算（工单 03 接入——本票预留调用位并传「今天」）与 `issue.status` 转 `root_analysis` 在同一事务（办理状态以规格「办理状态映射」表为准——唯一全列处，票面不复述）；工单 03 未合入前调用位为空实现、期限三列保持空（证据：服务层测试——事务内各步同成同败、生效后状态与四列齐写）
- [ ] 权限与形态：编制/补充/提交＝`confirmation.write`，核对/签认＝`confirmation.sign`＋同树校验（无权 403、未登录 401、状态不符或意见缺失 400）——端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] 页面：台账详情抽屉的「确认单」区块点亮——编制/补充/风险调整、核对与签认动作、附件上传与下载、状态与内容版本历史（按钮按权限码显示）（证据：冒烟清单）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m3-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「现场问题确认单（工单 02）」节、「办理状态映射」表、「权限与菜单」、「操作日志」、「数据约定（跨工单）」、必列义务②⑥⑦⑨⑩⑪、待用户裁定 D2、D3、「每张票的共同约定」（Further Notes）。
- `.scratch/plan-m2/spec.md` 的「提交复核与完成口径（工单 07）」节（风险三值与矩阵快照的落点与矩阵函数先例）、「评估证据附件（工单 06）」节（`file_link` 附件与 `evidence.download` 先例）、D19（通知/待办事件先例）。
- `.scratch/checklist-m1/spec.md` 的「按人授权（工单 02、03）」节、「操作日志（工单 05）」节、「数据约定（跨工单）」——横切件契约方。
- `docs/agents/decision-log.md` 的 domain-001 第 3 条（一对一确认单）、domain-003（风险人工调整的三列同写约束已在表结构——本切片只提供入口不新增列）。
- `server/db/schema.ts` 的 `problem_confirmation`（`ck_confirmation_effective_complete` 等约束全列）、`issue`（风险三值与 `ck_issue_risk_adjust_triple`）、`organization`（同树校验取数）；工单 01 的产物（权限清单、登记清单、编号扩展、详情抽屉容器）。

### 做法

1. 确认单服务 `server/utils/confirmation-service.ts`（新建）：`createConfirmation`（组装初始内容、分配 CF（现场问题确认单）编号）、`updateContent`（受控补充与风险调整——矩阵重算复用 M2（里程碑 2，计划与执行）的函数；含「同步来源」——未生效态按 issue 现值重新组装，ISSUE-04 落点）、`submit`（写流程快照、转 `checking`、pending（待办）事件）、`check`（通过/退回，意见必填）、`sign`（生效事务：签认四列＋`issue.status` 翻转＋期限调用位）、附件挂接沿 M2（里程碑 2，计划与执行）`file_link` 先例。
2. 接口：`POST /api/issues/[id]/confirmation`（创建/更新内容）、`POST /api/issues/[id]/confirmation/submit`、`POST /api/issues/[id]/confirmation/check`、`POST /api/issues/[id]/confirmation/sign`；附件端点沿 M2（里程碑 2，计划与执行）评估证据的通用端点风格（对象类型换 `problem_confirmation`、用途 attachment（附件））。写接口开头 `requirePermission`；报错走共用映射。
3. 页面：台账详情抽屉「确认单」区块（编制表单、核对/签认动作、版本历史、附件）。
4. 测试：`test/confirmation-service.test.ts`（新建，服务层，专属库 `data/test-m3-confirmation.db`：跑完整迁移链再装种子，从已入账问题起步——数据准备照工单 01 测试的写法；覆盖点＝签认冻结、状态全路径、一对一兜底、内容版本回溯、风险调整两路径、附件操作日志）。

### 影响面

一个新服务、四个新接口加附件端点复用、台账详情抽屉一个区块点亮。工单 01 的产物只在联调时被消费；本票给 `issue` 的风险与事实列新增「签认前受控补充」写路径（冻结口径见验收项）。

### 对真实开发库意味着什么

本票不改开发库。确认单由用户在页面上编制与办理（前提照规格 Further Notes「合并后对真实开发库意味着什么」：已重跑种子、M2（里程碑 2，计划与执行）链已走通问题入账）。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 期限计算与落值（工单 03——本票只留生效事务调用位）。
- 多问题组单页（CONFIRM-01「汇总适用问题、分批生成」已被 domain-001 第 3 条一对一替代——规格「读材料时看到的六处口径差异」第 ① 条）；审计组长审批节点（规格明确不加）。
- 确认单的 Word（微软文字处理格式）版生成与 Excel（表格软件格式）/PDF（便携文档格式）输出（ADR-0002（架构决策记录第 2 号）「出」行未标演示必做）。
- 按单位的签认人授权配置界面（D2 的正式落法，Out of Scope）。

## Comments

### 实施记录（2026-11-27，实施子代理）

**交付物**：

1. 服务 `server/utils/confirmation-service.ts`（新建）：`createConfirmation`（一对一先查先拒＋唯一索引兜底、初始 `content_snapshot_json` 由服务端从 issue 现值组装、CF（现场问题确认单）编号经 `nextDocumentNumber` 分配——TYPE（条目审计类型）/SITE（被审计单位编码）同源取数复用 `issueNumberSeedOf`，该函数与 `riskTripleOf` 自本票起从 submission-service 导出）、`updateContent`（受控补充事实/责任写回 issue 行——签认前受控写路径，快照按 issue 现值重组、`content_revision` 递增、旧内容留事件快照）、`syncFromSource`（ISSUE-04 落点：draft/checking/returned 可同步、不写 issue 行）、`adjustRisk`（路径一改严重度/可能性复用 M2（里程碑 2，计划与执行）的 `riskTripleOf` 按当时矩阵重算并更新矩阵快照、旧值留事件；路径二人工调整等级三列同写、显式 null 三列同清）、`submitConfirmation`（首次提交写 `workflow_snapshot_json` 此后按快照办理、pending（待办）事件 assignedTo＝check（核对）节点权限＋同树（D2）筛出的第一个在用用户）、`checkConfirmation`（通过转 signing／退回转 returned 意见必填记事件不落列；退回给编制人留 pending、重提办结）、`signConfirmation`（生效事务：签认四列＋`signer_snapshot_json`（姓名/单位/持码角色/所签内容版本）＋`issue.status` 转 root_analysis（根因分析，旧状态＋乐观守卫）＋期限计算调用位 `ConfirmationDeadlineCalculator`（可注入、传生效时刻、默认空实现——工单 03 接入）；核对与签认的同树校验在服务层（ConfirmationDenied→403））；附件 `uploadConfirmationAttachment`（draft/returned 可传、`confirmations/<确认单标识>/<年-月-日>/` 存档、file_link（文件关联）对象类型 problem_confirmation／用途 attachment（附件）／绑定内容版本、类型白名单与 20MB（兆字节）上限复用 evidence-service 的同一份——`effectiveMediaType` 自本票起导出）与 `openConfirmationAttachment`（标识定位、存档根内、成功记操作日志 evidence.download——记录在服务层，发送在接口层）。
2. 接口五个：`POST /api/issues/[id]/confirmation`（创建/受控补充/同步（action=sync）/风险调整（body.risk）分流）、`…/confirmation/submit`、`…/confirmation/check`、`…/confirmation/sign`、`…/confirmation/attachment`（上传）＋ `GET …/confirmation/attachment/[fileId]`（下载/预览，权限 evidence.download、不做任务成员范围校验——评估证据才是那个口径）。写接口一律 `requirePermission` 在取 body 之前（编制系 confirmation.write、核对签认系 confirmation.sign）；报错走 `domainResult` 共用映射；check/sign 的非同树拒绝记 permission.denied（对象带确认单标识）再抛 403。
3. 页面 `app/pages/issues/index.vue`：详情抽屉「确认单」区块点亮（状态标签、编号与内容版本、内容展示（事实/依据引用/类别/风险/责任）、受控补充表单、风险调整表单（含清除人工调整）、同步来源按钮（按态显隐）、核对通过/退回/签认生效动作（退回与签认走意见弹窗）、附件上传（隐藏 file input＋按钮，照 M2（里程碑 2，计划与执行）评估页写法）与预览/下载链接、版本历史时间线（含意见与待办状态）；按钮按 confirmation.write／confirmation.sign／evidence.download 显隐；根因/措施/验证三占位保留。台账详情服务侧 `getIssueDetail` 的 `confirmation` 字段从恒 null 点亮为确认单视图（`withdrawIssue` 另在撤销事务里把该问题确认单的 pending（待办）事件置 cancelled——「办结或问题撤销时置完成/取消」）。
4. 测试 `test/confirmation-service.test.ts`（专属库 data/test-m3-confirmation.db＋data/test-m3-confirmation-uploads，跑完整迁移链再装种子，从已入账问题起步——四条问题＋一棵外单位树构造非同树办理人）：40 项全过；真实数据守卫（audit.db 一族与 data/uploads 前后比对）通过。
5. 冒烟：`tools/smoke-m3-prep.ts` 加 `--with-confirmation` 参数（产出第三条已入账问题并把确认单走到签认生效——编制→补充→上传附件→提交→退回→重提→通过→签认，问题转 root_analysis（根因分析）、期限三列保持空）；无头冒烟见下。

**验收对照**（票面顺序）：一对一与编号✓（重复建单可读拒绝＋编号分组 001—004）；流程与状态✓（全状态路径含两轮退回重提、每个非法流转一个被拒用例——checking 重复提交/draft 直接核对/signing 补充同步提交/effective 全拒）；配置驱动✓（提交后改 check 节点权限配置，退回重提的旧单 workflow_snapshot_json 不变；无生效配置提交给可读原因）；内容组装与受控补充✓（服务端组装、写回 issue、类别不可改——服务无类别键、只递类别被「没有要补充的内容」拒且类别不变）；风险调整仅签认前✓（两路径＋旧值留事件＋签认中与生效后被拒）；同步来源✓（三态可——draft/checking/returned 各一用例、两态拒——signing/effective；同步后内容与 issue 现值一致、版本递增、旧内容留痕、不写 issue 行）；退回重提内容版本✓（两轮退回后 v1—v7 单调递增、历次事实在事件快照可回溯）；签认绑定与冻结✓（signer_snapshot_json 四要素、生效后七类写路径全拒、确认单快照与问题事实/风险逐列不变；非同树核对/签认均 403 形态拒绝）；待办与事件✓（提交 pending＋assignedTo、核对办结、退回留编制人待办、重提办结、问题撤销置 cancelled；每次修订事件带 content_revision 与旧内容）；依据附件✓（file_link 三字段＋绑定版本、下载操作日志断言、checking 拒传、同内容二传可读拒绝）；生效事务✓（期限计算位抛错整单回滚——状态/签认列/事件都没写；成功路径四列齐写＋root_analysis＋期限三列空＋调用位在事务内看到已生效行）；权限与形态（服务层＋工单 09 对号——冒烟里已核 401/403/400 形态）；页面✓（冒烟清单）；typecheck（类型检查）退出码 0✓；npm run test 全过只增不减✓（28 文件 603 项 → 29 文件 643 项，＋40）；测试与冒烟未触碰真实库一族与 data/uploads✓（守卫断言＋隔离库双环境变量）。

**无头冒烟清单**（2026-11-27，隔离库 data/test-m3-smoke.db＋data/test-m3-smoke-uploads，服务 127.0.0.1:3312，探针 curl＋浏览器，冒烟后按 PID（进程标识符）21200 终止服务、测试库与上传目录已清、真实库一族与真实存档未触碰）：

- 前置：`DATABASE_URL=data/test-m3-smoke.db UPLOAD_DIR=data/test-m3-smoke-uploads npx tsx tools/smoke-m3-prep.ts --with-confirmation` 产出三条入账问题（差异标记用／受控撤销用／确认单生效用 202611-SA-FO-NJFGS-003＋确认单 202611-SA-CF（现场问题确认单）-NJFGS-001）。
- 接口探针：未登录 GET/POST 401×2；演示管理员登录后台账三条（差异标记／待确认／根因分析各一）；问题 3 详情确认单 effective（已生效）、事件九条（created→content_updated→attachment_uploaded→submitted→checked_returned→content_updated→submitted→checked_approved→signed）、期限 dueOn/originalDueOn/basis 全空、签认快照姓名/公司根/unit_signer/所签版本 v3；问题 1 走 API（应用程序接口）全链（编制 CF（现场问题确认单）-002→风险调整 2×3→3×3＝9 二级→受控补充→同步→上传附件→提交→审计员何佳核对 403（无 confirmation.sign，permission.denied 留痕）→退回缺意见 400→退回带意见→重提→核对通过→签认生效）；签认后改内容 400（冻结文案）、撤销 400（已进入根因分析——阶段窗经状态翻转生效）；附件上传（Windows 路径经 cygpath）、下载 200（content-type/disposition/filename* 正确、字节数吻合）、未登录下载 401；操作日志 evidence.download（对象 problem_confirmation）与 permission.denied 各一条。
- 页面（浏览器）：台账三条渲染；问题 3 抽屉确认单区块完整（状态标签已生效、CF（现场问题确认单）编号、v3、内容四段、附件表（预览/下载链接）、签认人段落、九条版本历史含退回与签认意见）；「当前期限：—（确认单生效后由期限计算写入）」如期展示（期限空值展示）；张志明（审计员——有 confirmation.write 无 confirmation.sign）对 draft 确认单见编制表单/风险调整/上传/提交核对/同步来源、不见核对与签认按钮，提交后见「等待责任单位接口人核对」提示；演示管理员见核对通过/核对退回；页面链核对退回（意见弹窗必填）→受控补充→提交核对→核对通过→签认生效（意见弹窗）→状态翻转为已生效＋问题转根因分析＋冻结提示出现。
- 冒烟中修掉一个页面 bug：责任人下拉取名册字段误写 userId（名册返回 id）导致显示原始标识——已改为 id 并复测显示「史国向」。

**替用户先做的取舍**（请窗口汇总到延后账本）：

1. **风险调整与受控补充的阶段窗从严**：D3 字面「仅签认前」未细分 signing（已核对通过待签认）态；本票从严取「进入签认即冻结」——adjustRisk/updateContent/上传附件在 signing 一律拒（可读原因指向退回重提），与「同步来源」的阶段窗（规格明文排除 signing）对齐；checking（待核对）态仅 adjustRisk（风险调整）仍可办（D3 字面「仅签认前」）；updateContent（受控补充）与附件上传的状态闸实为 draft/returned（编制与重提——附件合票面「编制与重提时可上传」字面；受控补充窗口规格未细分、从严同附件）。**R07 规格轴存疑①更正（2026-11-27）：本条原记述「checking 态三者仍可办」失实——实施即 draft/returned 闸，测试「checking 态拒传」自证；延后账本请按本更正后的口径登记。**理由：签认绑定所签内容版本，核对通过后再改内容会让签认版本绕过核对。放宽只动两处状态闸。
2. **确认单附件不做移除入口**：票面与规格只提「编制与重提时可上传」与下载，未提移除（M2（里程碑 2，计划与执行）证据有移除）；按票面不做，重传走新版本。要补只加一个端点。
3. **编制侧不做「仅编制人可办」的身份校验**：受控补充/同步/上传按权限码（confirmation.write）放行，不比对 prepared_by（与 M3（里程碑 3，整改闭环）其余动作的粗粒度权限口径一致——核对/签认也只有权限码＋同树）；演示里多账号兼演不受影响。要收紧＝一行比较。
4. **附件下载的操作日志记在服务层**（openConfirmationAttachment 内）：M2（里程碑 2，计划与执行）证据下载记在接口层；为满足票面「服务层测试＋操作日志断言」移进服务层，行为不变（发送仍在接口层）。
5. **页面责任人候选取审计员名册**（/api/roster/auditors）：没有全量用户清单接口，演示责任人（审计员）覆盖；服务端接受任意在册用户标识。要全量候选须另立名册口径。

**留给窗口核实的点**：

- `server/utils/submission-service.ts`（导出 `riskTripleOf`/`issueNumberSeedOf`）、`server/utils/evidence-service.ts`（导出 `effectiveMediaType`）、`server/utils/issue-labels.ts`（加确认单状态词表）、`server/utils/issue-ledger-service.ts`（详情确认单视图点亮＋撤销取消确认单待办）四个既有文件的改动都在票面「复用别另写一份／点亮占位区块」范围内，无行为变更（既有 603 项全过为证）。
- 端到端接口形态断言（401/403/400 的完整矩阵）按票面留工单 09 的 `test/e2e-m3-rectification.test.ts` 统一落；冒烟已先行核过一轮形态。
- 页面人工走查攒到人工抽查（规格 Testing Decisions 口径）。


### R07 处置记录（2026-11-27，实施子代理——必改 3、4）

- **必改 3（删 EXT_OF_MEDIA_TYPE 复抄）**：`server/utils/evidence-service.ts` 在自家 `EXT_MEDIA_TYPES`（扩展名↔媒体类型映射，单一来源）之后新增模块加载时现算的反查表 `MEDIA_TYPE_EXT` 并导出 `mediaTypeExtension(mediaType): string | undefined`（同一媒体类型多扩展名时取映射表最后一个——如 image/jpeg 取 jpeg，与被删的复抄版取值一致）；`server/utils/confirmation-service.ts` 删掉整表复抄的 `EXT_OF_MEDIA_TYPE`，`uploadConfirmationAttachment` 的存档扩展段改调共用件。evidence-service 既有行为与其既有测试不动。
- **必改 4（抽非同树拒绝共用辅助）**：`server/utils/confirmation-service.ts` 新增导出 `withConfirmationDeniedLog<T>(db, actor, run)`——跑一段办理，抛 `ConfirmationDenied`（非同树——D2）时先记 permission.denied（权限拒绝）操作日志（对象带确认单标识、detail 形态照旧）再原样抛回，其余异常透传；`check.post.ts` 与 `sign.post.ts` 删各自的同款 try/catch 改调共用件，两接口的 recordOperation 导入随之移除。行为与日志形态不变（domainResult 的 forbidden→403 映射、日志字段逐字保留）。
- **验证**：`npm run typecheck`（类型检查）退出码 0；`npm run test` 29 个文件 643 项全过（只增不减口径内的持平——两项处置均为行为中性的收拢）；真实库一族与真实存档未触碰（data/audit.db 指纹与修改时间不变，测试守卫通过）。
