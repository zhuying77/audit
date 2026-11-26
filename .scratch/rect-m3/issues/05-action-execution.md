# 05: 措施与执行——批准根因下制定措施、执行状态流转与证据、提交验证前提校验

**What to build:** 根因批准后进入措施（`action_planning` 阶段）：在**已批准**的根因下制定纠正/预防措施（每项只属一个根因；责任部门与完成日期继承问题——措施不设独立部门与期限列），执行状态 planned→in_progress→completed 不可跳级，执行说明与证据随执行维护，首条措施转执行中时问题联动转 `rectifying`。本票还落地**提交验证材料的前提校验函数**（D9：全部措施完成、每条有说明有证据、确认单已生效；缺项逐条报出）——工单 06 复用（义务③⑦）。

**Blocked by:** 04（根因批准是挂措施的前提——`action_planning` 阶段与 `rectify_workflow` 审批由它建立）。

**风险级别：** 低风险（措施与执行是常规办理与证据维护，无数据冻结或权限扩展风险点；process-001 分级评审按低风险一轮收口）。

Spec: `.scratch/rect-m3/spec.md`（「措施与执行（工单 05）」节、「办理状态映射」表、「权限与菜单」、必列义务③⑥⑦⑩、待用户裁定 D9；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

## 关票记录（2026-11-27）

实施 1b79df9（实施子代理；窗口四步前三步记录见工单 Comments 与 state.md 日志 2026-11-27 06:4x）→ R14（第 14 轮）有条件通过（两轴零缺失；越界两处声明判可接受；三硬违规〔SQLite（嵌入式单文件数据库）括注、上传与受控打开段第三处复抄触发 R07（第 7 轮）留档收拢条件、簿记裸 R 轮次号〕＋判断题三条＋规格轴存疑两条；报告 `reviews/R14-review.md`）→ 处置 5907d9b（**抽存档共用件 archive-file-service**——差异点全参数化、三处各删约 90 行复抄、行为不变背书＝evidence 10 项＋confirmation 40 项两测试文件 diff 为零全过；测试代号白话、类型配色收拢、证据下载归属校验 404、流转空串不清空口径对齐；窗口直改括注与轮次号补注）→ R15（第 15 轮）两轴通过（报告 `reviews/R15-review.md`；批量补注误伤的文件名引用随关票补正）——低风险票按 process-001（v0.4）达成，关票。关票口径：typecheck（类型检查）退出码 0（警告 0）、32 个文件 721 项全过（基线 696→721）、真实库一族文件与真实存档全程未触碰。留档（不阻塞后续票）：取舍八条登延后账本待汇总；详情摘要连带现算 readiness 留里程碑末；五检校验段两处各留一份（用词差异、约二十行——后续需要时参数化进共用件）。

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

### 2026-11-27（实施子代理）工单 05 交付（未提交——提交由窗口做）

**交付物（文件级）**：

1. `server/utils/action-service.ts`（新建）：`createAction`（根因批准闸＋条目归属校验＋类型词表＋sortOrder 服务端按根因内递增）、`updateAction`（类型/描述/执行说明选择性修改、旧值留事件快照、问题关闭后只读）、`transitionAction`（planned（待执行）→in_progress（执行中）→completed（已完成）邻接表校验不可跳级、completed_at 记实际完成事实、可顺带执行说明、首条执行中且问题在 action_planning（措施计划）时联动转 rectifying（整改中）——乐观守卫带旧状态）、`validateReadyForVerification`（纯校验单独导出——确认单生效＋全部措施完成＋每条有说明＋每条至少一条证据，缺项逐条报出、不写库；一条措施都没有按缺项报出）、`uploadActionEvidence`/`openActionEvidence`（存档「对象＋日期」子目录 actions/<措施标识>/<年-月-日>/、file_link 对象类型 corrective_action 用途 evidence（证据）、下载记 evidence.download 操作日志）、`getActionView`（按根因分组、带问题当前期限与随带前提校验结果、can.edit 口径）。措施业务事件全部以对象类型 corrective_action 记账（制定/修改/转执行中/转完成＋证据上传）。
2. `server/utils/closure-service.ts`：closeAndArchiveTx 的归档快照事件并集补 corrective_action 条件（R12（第 12 轮）存疑①的定向对齐——根因侧事件记在 issue 名下、已由既有 issue 条件覆盖，注释注明）。**行为变更仅此一处且向后兼容**：无措施的问题快照不含新对象类型、有措施的问题原先漏收的事件现在收齐。
3. 七个接口（权限闸全部在取 body/表单之前、报错走 domainResult）：`GET/POST /api/issues/[id]/actions`（读视图登录即可；制定需 rectify.execute）、`PUT /api/actions/[id]`、`POST /api/actions/[id]/transition`（rectify.execute）、`GET /api/issues/[id]/verify-readiness`（预检，rectify.execute——任务书口径）、`POST /api/actions/[id]/evidence`（multipart 字段 file，rectify.execute）、`GET /api/actions/[id]/evidence/[fileId]?disposition=`（下载/预览，evidence.download——照确认单附件下载端点先例，不做任务成员范围校验）。
4. `server/utils/issue-labels.ts`：措施类型（纠正措施/预防措施）、执行状态（待执行/执行中/已完成＋配色）、措施侧事件动作（制定措施/修改措施/转执行中/转完成/上传执行证据/移除执行证据）三组词表收拢单一来源；`server/utils/issue-ledger-service.ts`：台账详情 actions 占位点亮为按根因分组的只读摘要（ActionSummaryGroup/Row——类型/描述/执行状态/执行说明/完成时刻/证据件数；办理入口在整改办理页）。
5. 页面：`app/pages/issues/rectify.vue` 措施与执行区块点亮——继承期限提示（措施无独立期限，展示问题当前期限）、制定表单（根因下拉＋类型下拉＋描述）、按根因分组列措施（类型/状态标签、执行说明、转执行中/转完成〔完成弹窗可顺带补说明〕/维护执行说明/上传执行证据按钮——rectify.execute＋视图 can 双闸）、证据下载/预览链接（evidence.download 显隐）、「预检提交条件」按钮（GET verify-readiness 现算）＋缺项逐条清单（演示剧本第 6 步落点）；`app/pages/issues/index.vue` 台账详情措施区块点亮（只读表格＋空组提示行——冒烟走查中发现空组渲染空表后改为提示行）。台账页「整改验证：随工单 06 点亮」占位保留。
6. `test/action-service.test.ts`（新建，23 项，专属库 data/test-m3-action.db＋data/test-m3-action-uploads，数据准备照工单 04 测试写法——ORG（组织）1.1 四个 S（强制标准）项入账为发现项，确认单生效＋根因批准起步）。真实数据守卫照既有写法（afterAll 比对 data/audit.db 指纹与 data/uploads 快照）。
7. `tools/smoke-m3-prep.ts` 加 `--with-actions`（隐含 --with-root-cause）：第三条（根因已批准的发现项）挂纠正＋预防措施各一、纠正走到 completed（已完成）带执行说明与一条证据（问题联动转 rectifying（整改中））、预防留 planned（待执行）——缺项提示探针直接用。未带参数时行为与工单 04 版本完全一致（回归兼容）。

**自测**：`npm run typecheck`（类型检查）退出码 0（错误 0、WARN（警告）0——无同名导出告警）；`npm run test` 32 个文件 719 项全过（基线 31 文件 696 项，＋1 文件＋23 项，只增不减；最终树状态复跑一轮确认）；真实开发库 data/audit.db（mtime 2026-11-26 22:54 未变）与 data/uploads 前后未触碰；冒烟/探针产物（data/test-m3-smoke.* 与 uploads、探针脚本）已清理、服务按 PID（进程标识符）终止。

**无头冒烟（隔离库 data/test-m3-smoke.db＋data/test-m3-smoke-uploads 双环境变量，PORT=3211 起服务）断言清单**：

- prep（--with-actions）：5 条问题（3 发现＋2 观察）；003 根因已批准后挂纠正（已完成带说明与证据）＋预防（待执行）各一、问题已转整改中；004 根因草稿；005 根因已批准。
- 接口探针 26 断言全过：①GET actions 视图（两根因分组、纠正已完成/预防待执行、展示问题当前期限 2026-12-10、已完成措施带说明与证据一件、事件轨迹四动作齐、随带缺项 3 条）；②探针创建第三条措施→跳级（直提完成）400「不可跳级」→转执行中 200（不重复联动）→PUT 补执行说明 200→转完成 200（completed_at 落值）→multipart 证据上传 200；③预检缺项逐条报出（探针措施三项＋预防措施三项共 6 条，按措施描述定位）→全齐后只剩预防 3 条；④受控下载 200（Content-Disposition 附件名格式）；⑤权限与形态：未登录读视图/预检/下载各 401、审计员（史国向）读视图 200＋制定 403＋预检 403、不存在问题 404（可读 message）、类型词表外 400、根因未批准（004）制定措施 400「先走根因填报与审批」。探针脚本为 UTF-8（八位元统一字符编码）源文件经 node 运行——工单 04 的 Git Bash GBK（汉字内码扩展规范）控制台内联中文乱码假象不再出现。
- 页面走查（无头浏览器）：整改办理页 003 办理抽屉「措施与执行」区块完整渲染（继承期限提示、制定表单、根因 1 分组三措施〔类型/状态标签/描述/执行说明/完成时刻/证据下载预览链接/事件轨迹〕、根因 2 空组提示、前提校验「还有 3 项缺件」逐条列出）；点「预检提交条件」缺项刷新；页面点「转执行中」端到端生效（预防措施转执行中标签、缺项清单同步、成功提示）；台账详情抽屉措施区块（按根因分组表格——类型/描述/执行状态/执行说明/完成时刻/证据件数、空根因组提示行）＋办理时间线中文标签。

**替用户先做的取舍**：

1. `GET /api/issues/[id]/actions` 读视图（登录即可）不在票面接口清单里——页面区块需要数据源，照 root-analysis GET（工单 04）先例补的一个读接口，属「页面点亮」的必要接线。
2. 「全部措施 completed（已完成）」不按空集放行——一条措施都没有时按缺项报出「还没有制定任何措施」（D9 字面未明说空集；没有措施就没有可验证的整改事实，从严）。
3. 措施事件动作词表六条（action_created/action_updated/action_started/action_completed＋evidence_uploaded/evidence_removed 沿用 evidence-service（评估证据服务）动作名）；evidence_removed 词表已登记、本票不提供移除接口（照确认单附件先例——只有上传与下载）。
4. transitionAction 可顺带 executionNote（完成时页面弹窗补说明）；执行说明也可单独 PUT 维护——两条路同落 execution_note 列。
5. corrective_action 表没有 updated_revision（修订号）列——写路径乐观守卫用 updated_at 兜底（同刻并发由 SQLite（嵌入式单文件数据库）单写者串行化）。
6. 首条执行中的联动只在 issue.status=action_planning（措施计划）时翻——验证失败回整改的问题已在 rectifying（整改中），不重复翻（updated_revision 只递增一次，测试钉住）。
7. file_link.content_revision 对措施证据固定 1（措施无版本列可绑；uq_file_link（唯一索引）需要该列参与唯一键——词表登记处已注明的三类用法一致）。
8. 台账详情根因区块旁的「措施执行：随工单 05 点亮」占位标签移除、改为独立「措施与执行」区块；「整改验证：随工单 06 点亮」占位保留。

**留给窗口核实的点**：

1. 本代理未提交任何 commit；提交与评审送审（低风险票按 process-001（v0.4 分级）一轮收口）由窗口做。
2. evidence.download 的 403（无权限码）形态冒烟未打——种子账号全员持码（五角色都有该码），权限闸代码路径与确认单附件下载端点完全一致（requirePermission('evidence.download')），未登录 401 已打；服务层操作日志断言在测试里覆盖。
3. verify-readiness 按任务书口径收 rectify.execute（预检是整改责任人提交前自检）；只读视图 GET actions 登录即可——若评审认为预检应放开给只读角色，改一行权限码。
4. 页面走查只做到无头浏览器断言（区块渲染、按钮链路端到端、缺项逐条定位），视觉细节（间距/折叠/滚动）留人工抽查批次。
5. 冒烟浏览器（IAB（内置浏览器））对该应用取不到 ARIA（无障碍）树快照——走查用页面文本＋文本限定定位器兜底，断言以页面可见文本为准；这是走查手段差异不是应用缺陷。

### 2026-11-27（实施子代理）R14 处置——退回五项全部落实（未提交——提交由窗口做）

R14 结论「有条件通过」（报告 `reviews/R14-review.md`）；必改 1、2 窗口已直改（SQLite（嵌入式单文件数据库）补注、state.md 裸轮次号补注），其余五项本代理处置如下：

1. **抽存档共用件（必改 3——硬违规②，R07（第 7 轮）留档条件触发）**：新建 `server/utils/archive-file-service.ts`，收拢两段机械件——`saveArchiveFile`（临时文件→同内容二传守卫→事务入库〔stored_file＋file_link＋调用方副作用回调〕→归位→失败撤销）与 `openArchiveFile`（按文件标识定位 file_link〔对象类型＋用途〕→存档根目录限定→存在性校验）。差异点全部参数化：存档子目录对象段与标识、file_link 三要素与内容版本列、各服务的 Rejected/NotFound 异常类（接口层 400/404 形态不变）、守卫与撤销文案的对象称呼（检查项/确认单/措施）与文件称呼（证据/附件）、日志前缀、扩展段（调用方按自己口径算好传入——评估证据认文件名白名单尾段〔R17（第 17 轮）口径保持〕、确认单与措施按媒体类型反查）、事务内副作用回调（评估证据的锁版＋事件、确认单与措施的事件）。三处改调：`evidence-service.ts`（uploadEvidence/openEvidence）、`confirmation-service.ts`（uploadConfirmationAttachment/openConfirmationAttachment）、`action-service.ts`（uploadActionEvidence/openActionEvidence）——三份约 90 行的复抄各删一份，评估证据的「上传后读回视图」与各打开段的归属/范围校验/操作日志留在调用方（语义各不相同）。**行为不变背书达成**：`test/evidence-service.test.ts`（10 项）与 `test/confirmation-service.test.ts`（40 项）一字未动全过；action 测试的既有断言未动（仅受控打开用例按新签名补传路径措施标识一个实参——必改 6 所致）。
2. **测试注释代号改白话（必改 4——判断题④）**：自造代号 F0/F2 三处注释改为白话（「主链问题」「第三条发现项」），不改断言。
3. **措施类型配色收拢（必改 5——判断题⑤）**：`issue-labels.ts` 新增 `ACTION_TYPE_TYPE`＋`actionTypeType()`（corrective→warning、preventive→primary，词表外 info（信息）不猜——与 ACTION_EXECUTION_STATUS_TYPE 同模式）；`rectify.vue` 措施行类型标签改引函数，删内联三元。
4. **证据下载路径归属校验（必改 6——规格轴存疑①）**：`openActionEvidence` 签名加路径措施标识（endpoint 从路由 [id] 透传），定位关联后校验 fileId 所属对象＝路径措施标识，不属于按 ActionNotFound 404 拒（可读原因「下载路径与文件归属不一致，请从措施自己的证据清单打开」）；补跨措施访问被拒用例（借已关闭主链问题的措施标识打开另一问题的证据被拒＋正确归属可打开）。
5. **流转清空口径对齐（必改 7——规格轴存疑②）**：`transitionAction` 顺带执行说明改为「缺省/空串＝不动、非空＝更新、显式 null＝清空」（与 updateAction 对称）；补「空串不清空」用例（转完成传纯空白——已有说明保持原值；顺带钉住 updateAction 显式 null 清空的对称侧）。

**验证数字**：`npm run typecheck`（类型检查）退出码 0（错误 0、WARN（警告）0）；`npm run test` 32 个文件 **721 项全过**（R14 基线 719，＋2 个新用例，只增不减；三个存档相关测试文件先行复跑全过）；真实开发库 data/audit.db（mtime 2026-11-26 22:54 未变）与 data/uploads 全程未触碰。

**拿不准/留给窗口的点**：①评估证据与确认单附件的校验段（内容缺失/文件名/空文件/上限/白名单五检）仍各留一份——两处文案有「证据/附件」用词差且未列入必改范围，共用件只收拢了点名的两段机械件；要继续收拢时把五检也参数化进 saveArchiveFile 即可（约二十行）。②确认单附件「存档路径越界」文案从「附件的」统一为「附件文件的」（共用件按文件称呼组词；无测试断言该全文，评估证据侧逐字不变）。③R14 判断题⑥（台账详情摘要连带现算 readiness）按窗口裁定留里程碑末专项清理，未动。

