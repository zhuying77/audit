# 04: 根因分析与观察项处置——填报与整体审批、批准后锁定、观察项三路径、关闭归档服务

**What to build:** 确认生效后问题进入根因分析（`root_analysis` 阶段）：整改责任人持 `rectify.execute` 填报分析方法（5Why（五问法）/鱼骨图/自由分析——辅助方式与指引，不做画板）与过程、多条根因条目，提交单位领导整体审批（D1：持 `rectify.approve`；流程快照按 `rectify_workflow`——义务⑪）；退回可补充重提，批准后分析内容与条目锁定（domain-002 第 4 条）。观察项在根因批准后由持 `ledger.manage` 者三选一处置（D4）：no_action（不整改关闭）/voluntary_action（自愿整改）/upgrade（升级为发现项——编号与历史保留）。本票还建**关闭归档服务**（同一事务写关闭归档四列、全程快照、存档文件保留期取最晚只延不缩）——工单 06 验证通过时复用（义务③⑤）。

**Blocked by:** 02、03（确认单已生效、期限已落值——根因分析是生效后的第一个办理阶段）。

**风险级别：** 高风险（批准锁定与关闭归档——批准后根因不可增删改、关闭归档写保留期与全程快照，都是不可逆的数据冻结动作；process-001 分级评审按高风险两轮连续通过收口）。

Spec: `.scratch/rect-m3/spec.md`（「根因分析与观察项处置（工单 04）」节、「办理状态映射」表、「权限与菜单」、必列义务③⑤⑥⑩⑪、待用户裁定 D1、D4；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

## 关票记录（2026-11-27）

实施 a8dfc79（两代子代理接力——前任 03:34 撞用量上限中断〔两服务草稿＋半途接线〕、续做者逐段核对仅修一处类型错误并补齐六接口/两页区块/测试 27 项/冒烟；窗口四步前三步记录见工单 Comments 与 state.md 日志 2026-11-27 05:0x）→ R12 有条件通过（两轴零缺失零实质越界；规范轴一条界面显隐硬违规＋五判断题、规格轴三存疑；报告 `reviews/R12-review.md`）→ 处置 c2a2d95（显隐双闸、装载上提、词表收拢、缀名消警〔typecheck（类型检查）警告清零〕、快照常量与文案业务语、事件顺序对调〔快照并集自然含处置事件〕、root_% 改显式清单）→ R13 两轴通过（报告 `reviews/R13-review.md`；三处文书缩写随关票补注）——按 process-001（v0.4 分级计数）达成高风险两轮，关票。关票口径：typecheck（类型检查）退出码 0（警告 0）、31 个文件 696 项全过（基线 669→696）、真实库一族文件与真实存档全程未触碰。留档（不阻塞后续票）：取舍六条登延后账本待汇总；事件并集不含 corrective_action——已写进工单 05 任务书对齐；台账页确认单区块旧条目号（工单 02 遗留）进里程碑末清扫清单。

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

### 2026-11-27（续做实施子代理）前任产出核对＋续做交付（未提交——提交由窗口做）

**背景**：前任实施子代理 2026-11-27 03:5x—03:34 撞 5 小时用量上限中断，产出未经自测（typecheck 退出码 2——接线半途）。本段为续做代理按票面逐段核对后的如实记录：不替前任编取舍，前任的取舍判断只记事实与我的核对结论。

**前任产出（工作树现状，未提交）与逐项核对结论**：

- `server/utils/root-cause-service.ts`（589 行：saveAnalysis/submit/approve/returnAnalysis/getRootCauseView 六导出）与 `server/utils/closure-service.ts`（335 行：disposeObservation/closeAndArchive/closeAndArchiveTx 三导出）：**逐段对照票面核对通过**——阶段闸（assertEditable：仅 root_analysis 阶段且 draft/returned 可编辑，submitted/approved 各拒）、条目清单同步（带 id 更新/不带 id 新增/清单外删除，sortOrder 服务端按清单顺序落）、提交锁定（乐观守卫带 root_approval_status＋updated_revision）、退回（意见必填入 root_approval_comment、给提交人留 pending 待办）、批准（批准列＋issue.status 转 action_planning＋守卫含 status=root_analysis）、批准后锁定（全部写路径经 assertEditable）、三路径处置（类别/批准/已处置闸在前、决定词表与理由在后；upgrade 翻 finding＋original_category 保持＋编号不变；no_action 同事务调 closeAndArchiveTx）、关闭归档（四列同事务＋addCalendarYears 保留期＋快照八区块＋file_link 链文件只延不缩＋closed_archived 事件带归因）。**发现并修的唯一问题**：closure-service.ts 处置乐观守卫 `eq(issue.observationDisposition, row.observationDisposition)` 在值必为 null 时把 `string | null` 传给 eq——TS2769 编译错误（这就是中断时 typecheck 退出码 2 的全部错误，共一处）；改为 `isNull(issue.observationDisposition)`（语义等价：进入该行时处置列必为空，期间被他人处置 updated_revision 也会变，双重拦）并补 isNull 导入。
- `shared/utils/china-date.ts` 新增 `addCalendarYears`：核对通过——按日历年加年、闰年 2 月 29 日目标年不存在取 3 月 1 日（ isValidCalendarDate 往返校验兜底），年数须正整数；手工核算 2024-02-29＋3＝2027-03-01、＋4＝2028-02-29（闰年保持）、2026-11-26＋3＝2029-11-26 全对。
- `server/utils/issue-labels.ts` 新词表（root_approval_status/root_analysis_json 方法/observation_disposition 三组标签＋配色）：核对通过——收拢模式与既有词表一致，词表外照原样显示不猜。
- `server/utils/confirmation-service.ts`：仅两处可见性改动（sameTree/orgOfUser 由私有改导出，注释说明根因提交待办落点沿用确认单先例共用一份树判定）——票面范围内（「待办落点＝流程权限＋责任单位树第一人」需要这两件），无行为变更。
- `server/utils/issue-ledger-service.ts`：台账详情 rootCauseAnalysis 区块点亮到一半（RootCauseSummary 接口＋getIssueDetail 接线）——核对通过，本次续做补完页面侧（见下）。

**续做清单（本代理新增/修改）**：

1. 六个接口文件：`server/api/issues/[id]/root-analysis/`（index.get.ts 读视图〔requireLogin〕、index.put.ts 保存〔rectify.execute〕、submit.post.ts 提交〔rectify.execute〕、approve.post.ts 通过〔rectify.approve〕、return.post.ts 退回〔rectify.approve〕）＋`observation-disposition.post.ts` 处置〔ledger.manage〕——权限闸全部在取 body 之前，报错走 domainResult（异常对模式照工单 02/03），问题不存在 404（missingMessage）。GET/PUT 落在 root-analysis/ 目录内用 index.get/put（照 confirmation/ 目录先例，不混文件＋目录形态）。submit/approve 以别名导入（submit as submitRootCause）——Nitro 自动导入对同名导出有告警（见「留给窗口核实」④）。
2. `app/pages/issues/rectify.vue`：根因区块点亮——分析方法下拉＋三方法指引文本（5Why（五问法）/鱼骨图/自由分析，不做画板）、分析过程/人员/证据依据说明字段、条目列表（增删＋上移下移排序）、保存/提交（rectify.execute 显隐）、通过/退回（rectify.approve 显隐，ElMessageBox 意见输入、退回必填校验）、锁定后只读展示（分析方法/过程/条目表）、根因事件轨迹时间线；观察项处置——未处置且 can.disposeObservation 给入口（决定人 ledger.manage 才显按钮否则提示）、三路径对话框（decision 三选一＋理由必填前端校验），已处置展示决定事实（标签/理由/决定人/时间＋「不提供反改」）。openPanel/reloadPanel 改为三块（期限/延期/根因）共装载。
3. `app/pages/issues/index.vue`：台账详情根因区块点亮（只读摘要——审批状态标签、提交/批准事实、分析方法与过程、条目表、最近退回意见、处置事实；尚未进入根因分析阶段显示占位文案）；办理时间线 ACTION_LABELS 补六个新动作中文（root_analysis_saved/root_submitted/root_approved/root_returned/observation_disposed/closed_archived——词表外仍照原样显示）。
4. `test/root-cause-service.test.ts`（新建，27 项）：专属库 data/test-m3-root.db，数据准备照工单 03 写法（真实 ORG（组织）分册→22 张标准检查单→批次→两条计划条目：ORG（组织）1.1 四个 S（强制标准）项全入账为发现项、ORG（组织）2.2/2.3/2.4 的五个 RP（建议措施）项入账为观察项）——覆盖：待确认阶段保存被拒、保存落列/条目/排序/旧内容留事件、再次保存同步（更新/删除/重排）、入参校验六形态、空内容提交被拒、提交（流程快照记 pending 事件＋assignedTo 同树第一人＋义务⑪）、提交后编辑被拒、退回（意见必填/落列/停阶/给提交人留待办/退回态审批被拒）、补充重提（历次事件全留）、批准（批准列/action_planning/待办置完成）、重复审批被拒、批准后锁定（增/改/删各一拒＋行逐字节不变＋can 全 false）、非观察项被拒、根因未批准被拒、决定词表外与理由空白被拒、voluntary_action（落列/不关单/四列不落/事件）、已处置反改被拒、upgrade（category 翻/original_category 保持/编号与 assessmentId 不变/事件快照）、no_action 闰年用例（归档 2024-02-29→retention 2027-03-01 手工核算＋四列齐写）、快照完整性（八区块＋内容对上）、存档文件只延不缩（空→2027-03-01；2030-01-01 不动）、no_action 平年（2026-11-26→2029-11-26 手工算年＋归因）、重复关闭被拒、closeAndArchive 直接调用（verification_pass 归因——工单 06 复用先例）、addCalendarYears 纯函数（闰年/平年/非法输入）。真实数据守卫照既有写法（afterAll 比对 data/audit.db 指纹与 data/uploads 快照）。
5. `tools/smoke-m3-prep.ts` 加 `--with-root-cause`（隐含 --with-confirmation）：计划条目追加 ORG（组织）2.2；第三条（发现项）走完根因批准；两条观察项（RP（建议措施）项入账）确认单生效——第四条根因留草稿（全链留给探针经接口打）、第五条根因走批到 approved（no_action 探针直接用）。未带参数时行为与工单 03 版本完全一致（回归兼容）。
6. 无头冒烟（隔离库 data/test-m3-smoke.db＋data/test-m3-smoke-uploads 双环境变量，PORT=3211 起服务，探针后按 PID（进程标识符）停服务、产物已清）——断言清单：①探针数据准备 5 条问题（3 发现＋2 观察）、003 根因已批准（GET root-analysis：approved＋action_planning＋can 全 false）；②004 全链经接口：PUT 保存（draft＋2 条目）→submit（submitted）→再 PUT 400「提交后至审批办结前不可编辑」→return（returned＋意见落列）→退回态 PUT 200（编辑窗重开＋3 条目）→重提（submitted）→approve（approved＋action_planning）→重复 approve 400「不能重复审批」→批准后 PUT 400「批准后锁定」；③两路处置：004 voluntary_action 200（issueStatus=action_planning＋archive=null）→再处置 400「已处置过…不提供反改」；005 no_action 200（closed＋archivedOn=2026-11-27＋retentionUntil=2029-11-27 手工算年＋快照区块）；003 发现项处置 400「只有观察项」；④权限与形态：未登录处置 401、审计员（无 ledger.manage）403（可读原因）、审计员 PUT 根因 403、未登录 GET 401、不存在问题 404（可读 message）；⑤页面区块（无头浏览器走查）：整改办理页列表五条、004 抽屉根因区块完整渲染（整体审批：已批准标签、提交/批准事实、观察项处置决定事实块、只读分析方法与条目表、事件轨迹六条、措施占位）；台账详情抽屉 005 根因区块（审批事实、分析概要、条目表、处置行「不整改关闭」）＋时间线中文标签。**已知探针侧假象**：探针 curl 内联中文经 Git Bash GBK（汉字内码扩展规范）控制台发出产生乱码（快照里 ð… 形态）——是探针编码问题不是应用缺陷：prep 脚本（UTF-8（八位元统一字符编码）源文件）写的同名数据在页面上显示正确，接口层 400 消息（服务端中文常量）显示正确；冒烟库已删除不留档。

**替用户先做的取舍（延续前任已做＋本代理补记）**：

1. 业务事件对象类型统一记 `issue`（票面「对象类型 root_cause 或 issue」二选一）——保存/提交/审批/处置都是问题级动作，台账时间线与根因区块共用一份；工单 05 的措施级事件再按对象各归各类型。
2. 处置闸核对顺序＝类别→根因批准→已处置→决定词表→理由（服务层拒绝文案的先后即此序）；理由必填对三路径统一（no_action＝不整改理由、upgrade＝升级理由、voluntary_action＝处置理由——票面只对 no_action/upgrade 明写必填，voluntary 按任务书「三路径对话框理由必填」从紧）。
3. 快照在义务⑪要求的区块外多收 extensionRequests（延期单）——ARCH-02「全程快照」取宽不取窄，工单 06 复用时不用改形状。
4. rectify_workflow 装载缺失/缺 approve 节点时提交给可读拒绝（沿工单 03 延期申请同款）；根因审批不做同树校验（D2 的树校验规格明文只落在确认单核对/签认，工单 03 已有同款取舍）——待办落点仍按「权限＋责任单位同树第一人」筛。
5. 台账详情根因区块做成只读摘要（不含事件清单——全量事件在整改办理页根因区块与时间线），RootCauseSummary 由 getRootCauseView 摘取；台账时间线 ACTION_LABELS 补六个新动作中文（页面可读性，词表外仍原样显示）。
6. 观察项处置探针用 voluntary_action＋no_action 两路（no_action 顺带验关闭归档与保留期）；upgrade 路径的页面对话框与接口形态同构、服务层测试已覆盖（升级后编号与 original_category 不变断言）——三路径中 upgrade 不再单独起服务冒烟。

**留给窗口核实的点**：

1. 本代理未提交任何 commit；工作树含前任＋续做全部改动（git status 见上文清单），提交与评审送审（R12 起，高风险两轮）由窗口做。
2. `npm run typecheck` 退出码 0（本机复跑两次）；`npm run test` 31 个文件 696 项全过（基线 30 文件 669 项，＋1 文件＋27 项，只增不减）；真实开发库 data/audit.db（mtime 2026-11-26 22:54 未变）与 data/uploads（1 项未变）前后未触碰；冒烟/探针产物（data/test-m3-smoke.* 与 uploads、/tmp 探针文件）已清理，服务按 PID（进程标识符）终止。
3. Nitro 自动导入对 submit/approve 同名导出有两条 WARN（警告）（root-cause-service vs submission-service/extension-service）——所有调用点均显式导入、无运行时影响；要不要消告警（如别名导出）留评审裁。
4. 页面走查只做到无头浏览器断言（区块渲染、状态与只读锁定），视觉细节（间距/折叠/滚动）留人工抽查批次。
5. 前任未留下的取舍由本代理按「票面＋任务书」从紧补齐（见上六条）；若用户对 voluntary_action 理由必填或快照超集有异议，改动面各为一处校验/一个快照键。


### 2026-11-27（续做实施子代理）R12 处置——六项必改全部落实（未提交——提交由窗口做）

R12 结论「有条件通过」（报告 `reviews/R12-review.md`）；必改 2（缩写两处）窗口已直改，其余六项本代理处置如下（全部为小改，逐项对应 R12 结论编号）：

1. **必改 1（规范轴硬违规①——唯一行为性必改）**：`app/pages/issues/rectify.vue` 填报表单 `v-if="rootCause.can.edit"` 改 `rootCause.can.edit && canExecute`——can（动作口径）与权限码双闸，无 rectify.execute（整改办理权限）者落只读分支（照同页延期表单 `canExecute && canRequest` 先例）；通过/退回动作（`can.approve && canApprove`）与观察项处置入口（`canDispose`）此前已双闸，未动。
2. **必改 3（判断题②）**：`loadActiveRectifyWorkflow` 上提 `server/utils/setting-service.ts` 一份共用导出（purpose（用途短语）参数化——根因审批传「提交根因审批」、延期申请传「申请延期」，其余口径两副本原本逐字一致）；`root-cause-service.ts` 与 `extension-service.ts` 各删自己的副本改调共用件（各自的 WorkflowNodesSnapshot 别名类型保留），工单 03 的 R10 收拢注释随迁。
3. **必改 4（判断题③）**：root_ 动作六条中文收进 `issue-labels.ts`（ROOT_CAUSE_ACTION_LABELS＋rootCauseActionLabel——含 observation_disposed/closed_archived 两条）；整改办理页删本地 ROOT_ACTION_LABELS 改引函数、台账页 ACTION_LABELS 用展开并入六条（台账页自己的 registered/withdrawn/draft_discarded 三条留在本地），两页删副本同引一份。
4. **必改 5（判断题④）**：根因服务泛名导出改缀名——submit→submitRootCause、approve→approveRootCause、returnAnalysis→returnRootCause（照 confirmation-service 的 submitConfirmation 先例）；调用点同步：三个写接口（submit/approve/return.post.ts，别名导入随之取消）、测试（16 处调用）、冒烟 prep（3 处）； Nitro（服务端框架）同名导出两条 WARN（警告）消失（typecheck（类型检查）输出零 WARN（警告））。
5. **必改 6（判断题⑤＋界面文案）**：closure-service 的 snapshotSections 两写字面量提 ARCHIVE_SNAPSHOT_SECTIONS 常量（事件快照与返回值共用）；用户可见文案里的条目号换业务语——整改办理页「重开属后续受控流程——ARCH-04」→「重开属后续受控流程，当前不提供」、「一个问题多条——domain-001 第 4 条」→「一个问题可有多条根因」（条目号移入 HTML（超文本标记语言）注释），台账详情处置行同款去 ARCH-04；台账页确认单区块的 domain-001（工单 02 已合入、R07—R09 未标）不在本票范围未动。
6. **必改 7（规格轴存疑②③）**：disposeObservation 事件顺序对调——observation_disposed 先落、closeAndArchiveTx 后执行（时间线因果；no_action 的关闭归档事实由决定本身推出，不依赖归档执行结果；对调后关闭归档快照的事件并集自然包含处置事件，全程快照更完整）；getRootCauseView 的 `like 'root_%'` 改显式动作清单 ROOT_CAUSE_EVENT_ACTIONS＋inArray 取数（不用 LIKE（模糊查询）转义——清单更直白，`_` 通配误伤的口子彻底关掉；注释注明与 ROOT_CAUSE_ACTION_LABELS 同步补）；测试补顺序断言（处置先于关闭归档——钉住对调后的因果顺序）。

**验证数字**：`npm run typecheck` 退出码 0（错误 0＋WARN（警告）0——两条同名导出告警消失）；`npm run test` 31 个文件 696 项全过（与 R12 基线持平，只增不减达成）；`test/root-cause-service.test.ts`＋`test/deadline-extension-service.test.ts` 两文件 53 项先行复跑全过（工单 03 消费 loadActiveRectifyWorkflow 的回归随跑确认）；真实开发库 data/audit.db（mtime 2026-11-26 22:54 未变）与 data/uploads（1 项未变）前后未触碰；tools/smoke-m3-prep.ts 不在 typecheck/test 覆盖范围，另以隔离库双环境变量实跑 `--with-root-cause` 一轮确认改名后可用（5 条问题、观察项 004 草稿/005 已批准形态正确），产物已清。

**拿不准/留给窗口的点**：①事件顺序对调后 closed_archived 快照的 events 并集含 observation_disposed（对调前不含）——判更贴合 ARCH-02（全程快照）口径，若评审认为快照应严格取处置前时点，改回只需把 recordClosureEvent 挪回 closeAndArchiveTx 之后（顺序断言随之反向）；②ROOT_CAUSE_EVENT_ACTIONS 与 ROOT_CAUSE_ACTION_LABELS 的四条 root_ 动作是两处清单（一处在服务取数、一处在页面标签）——保持显式双清单不强行合并（服务端 import 页面词表的 keys 会把 observation_disposed/closed_archived 也带进时间线取数，口径不同），新增动作时两处各补一条已在注释注明；③台账页确认单区块的 domain-001 条目号留档未改（工单 02 范围）——如里程碑末全量清扫时一并处理即可。
