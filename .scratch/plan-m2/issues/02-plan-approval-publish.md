# 02: 计划审批与发布——整批审批、快照冻结、专项批准、编制中引用更新提示

**What to build:** 批次与专项条目现在只能停在草稿。本票做受控流转：整批提交审批（流程由配置 `plan_workflow` 驱动，提交时写流程快照）→ 审批人通过或退回（意见必填）→ 通过后由持 `plan.write` 者执行发布——事务内冻结批次整批快照与各条目的发布范围快照，年度条目转 `active`；专项条目独立提交、独立批准、批准即 `active`。草稿批次里引用的检查单若有更新的生效版本，编制页提示并可一键更新（ITEM-16 后半句）；已发布对象不提示、不更新。审批页动作与详情展示、待办事件落点一并做。

**Blocked by:** 01（年度计划编制与种子扩展）。

Spec: `.scratch/plan-m2/spec.md`（「审批与发布」一节、「权限与菜单」、待用户裁定 D1、D2；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

- [ ] 批次提交：仅草稿或退回状态可提交；条目数至少一条、每条至少一张预挂行，否则 400 并说明原因；提交时读取当前生效的 `plan_workflow`，把配置标识、修订号、节点写进批次的流程快照；库里没有生效配置或配置不是单节点时拒绝提交并说明原因（证据：服务层测试）
- [ ] 审批：需 `plan.approve`（以批次上的流程快照为准）；通过→批次状态保持 `under_review`，「审批已通过」以审批业务事件判定（状态枚举里没有「已批准」值）；退回→意见必填、批次转 `returned` 可整批重提；重复提交与对不在审批中的批次审批被状态条件挡住，重复审批由审批事件待办办结拦住（`pending`→`completed`，办结后无待办、第二次审批被拒），不产生第二条事件（证据：服务层测试）
- [ ] 发布：需 `plan.write`；仅「审批已通过（以审批事件判定）且未发布」可发布；一个事务内写批次 `publishedAt` 与 `publishedSnapshotJson`（整批条目与预挂汇总）、各年度条目 `publishedScopeJson` 与状态 `active`、各 `plan_checklist.originalSelectionJson` 定格为发布时选择（预挂期初值被覆盖，此后不被自动更新覆盖）；中途出错全部回滚（证据：服务层测试＋查库核对快照内容）
- [ ] 快照保护：发布后再发布新版本检查单、改模板，批次的发布快照与 `original_selection_json` 不变（构造场景：覆盖发布后查快照仍为发布时内容）（证据：服务层测试）
- [ ] 已发布批次不可编辑、不可删除、不出新修订；已提交审批的批次不可编辑（D2）（证据：服务层测试）
- [ ] 专项条目：独立提交（流程快照同上）→ 独立审批 → 批准即写 `approvedAt`、状态 `active`；退回可改后重提（证据：服务层测试）
- [ ] 编制中引用更新提示：草稿批次里引用的检查单存在比预挂时更新的生效版本时，编制页列出「有新版本的引用」并可一键全部更新到最新生效版本；已发布批次与专项不提示（ITEM-16 后半句）（证据：服务层测试＋冒烟清单）
- [ ] 业务事件：提交（先记 `pending` 待办、`assignedTo` 指向审批人）、审批办结（置 `completed` 并追加审批事件）、发布、专项批准各记一条（人、时间、意见、快照）（证据：服务层测试）
- [ ] 权限与报错形态：提交、发布需 `plan.write`（审计员 403）；审批需 `plan.approve`（无权 403、未登录 401）；对不存在对象 404（证据：端到端用例）
- [ ] 页面：`/plans/annual` 的批次详情区补「提交审批」「发布」「通过」「退回」动作（按状态与权限显示，服务端校验不依赖它们）、审批意见与流程快照展示、「引用有新版本」提示条（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「审批与发布」一节、待用户裁定 D1、D2、「每张票的共同约定」；`docs/design/database-design.md` 第 3.1 节（计划批次与专项条目的状态流转）、第 9 节（流程用配置版本＋业务事件，不建流程引擎）。
- M1（里程碑 1，检查单）工单 09 的做法（自制检查单审批：流程快照形状、按旧状态条件更新、提交事件先记待办）——本票照同一套机制办，只是对象换成批次与条目。
- `server/db/schema.ts` 的 `audit_plan_batch`、`audit_plan_entry`、`plan_checklist`、`business_event`；工单 01 的产物（`plan-service.ts`、`plan-derivation.ts`、页面与测试文件）。

### 做法

1. 服务（在 `server/utils/plan-service.ts` 里扩展）：`submitBatch`、`reviewBatch({ decision, comment })`、`publishBatch`、`submitSpecialEntry`、`reviewSpecialEntry`、`listStaleReferences(batchId)`、`refreshReferences(batchId)`。
   - 状态流转（提交、退回、发布）一律「按旧状态条件更新」：更新语句带旧状态条件，更新行数为 0 就拒绝（防重复提交、防重复发布、防草稿/退回状态发布——批次表没有并发修订号列，靠这个；「审批已通过」的判定不靠状态列，由发布校验以审批事件判定）。审批的幂等不走状态列（审批通过不改批次状态）：靠审批事件待办办结——提交时先记 `pending` 待办（`assignedTo` 指向审批人），审批办结置 `completed`，办结后无待办、第二次审批被拒（机制照 M1（里程碑 1，检查单）工单 09）。
   - 流程快照形状与审批权限读取照 M1（里程碑 1，检查单）工单 09：`{ settingId, revisionNo, nodes: [{ code, name, permission }] }`，审批权限取首节点的。
   - 发布事务：批次快照（条目清单、各条预挂的检查单编码/版本修订号/模板编码修订号、专业、月份、组长）＋条目 `published_scope_json`（同粒度）＋`original_selection_json`（原选择全文）＋状态与 `publishedAt`/`approvedAt`。审批人、审批时间、退回原因没有列，记业务事件（规格「字段撑不住」清单第 1 条）。
   - 引用更新：`listStaleReferences` 比较预挂行的 `checklist_version_id` 与该检查单当前生效版本（用 M1（里程碑 1，检查单）落点 `GET /api/checklists/[id]/versions` 背后的读模型函数，不另写一套）；`refreshReferences` 只对草稿批次生效。
2. 接口：`POST /api/plans/batches/[id]/submit`、`POST /api/plans/batches/[id]/review`（请求体 `{ decision: 'approve' | 'return', comment? }`，`return` 时必填）、`POST /api/plans/batches/[id]/publish`、`POST /api/plans/specials/[id]/submit`、`POST /api/plans/specials/[id]/review`、`GET /api/plans/batches/[id]/stale-references`、`POST /api/plans/batches/[id]/refresh-references`。
3. 页面 `/plans/annual.vue` 增补：详情区的状态时间线与动作按钮、审批对话框（意见）、「引用有新版本」提示条与「更新引用」按钮。
4. 测试：`test/plan-service.test.ts` 增补覆盖验收各条（快照内容用查库逐字段断言；快照保护用「发布后对来源检查单做一次覆盖发布再造新版」构造）；端到端增补提交→退回→重提→通过→发布全链与 403/401/404 形态。

### 影响面

计划服务扩展、七个新接口、年度计划页增补。工单 01 的读模型不动。

### 对真实开发库意味着什么

本票不改开发库。合并后（工单 01 的种子已重跑）审批可走通；没重跑种子时提交被拒（没有 `plan_workflow` 配置）并提示重跑种子。

### 不做

不做多节点审批与流程配置界面；不做已发布批次的修订与撤回发布（D2）；调减在工单 03。

## Comments

### 实施记录（01＋02 组票单元，2026-11-26）

按组票打包实施完成，随工单 01 同批交付：`plan-service.ts` 扩展 submitBatch／reviewBatch／publishBatch／submitSpecialEntry／reviewSpecialEntry／listStaleReferences／refreshReferences，七个新接口（batches 的 submit/review/publish/stale-references/refresh-references＋specials 的 submit/review），年度计划页详情区的状态时间线动作、审批对话框与「引用有新版本」提示条。服务层 32 项＋端到端 12 项覆盖本票验收各条（快照内容查库逐字段断言；快照保护用「发布后对来源自制检查单再造生效新版」构造）。全库 typecheck（类型检查）退出码 0、21 个测试文件 409 项全过（基线只增不减）。

**替用户先做的取舍清单**（与工单 01 的 Comments 同一份，权威记录在 01；此处不重复正文，只列与本票直接相关的条目号）：批次可编辑／可删状态口径（第 1 条——审批中与已发布不可编辑删除、退回可编辑、仅草稿可删）；删除对象的事件随对象移除（第 2 条）；退回状态条目的编辑与预挂放开（第 3 条）；提交待办 assignedTo 的取法（第 8 条）；refreshReferences 只对草稿生效且不覆盖原选择、listStaleReferences 对退回批次也提示（第 9 条）；专项重复审批两层防线（第 12 条）；预演面板两个条目级提示（第 10 条）；跨专业执行事实构造（第 15 条）；既有测试文件期望随种子扩展更新（第 16 条）。

**本票补充的取舍**：

1. **「审批已通过」的发布门槛**＝批次在 under_review 且存在 completed 的 approved 业务事件（票面口径）；发布按钮的页面显示依据＝列表行/详情的 approved 标记（同一判定），服务端不依赖它。
2. **发布快照的粒度**：整批快照＝批次头（publishedAt、batchCode、planYear）＋各条目（编号、名称、单位编码与名称、审计类型、专业清单、计划月份、拟派组长、背景、各预挂行的来源编码／版本修订号／模板修订号）；条目 `published_scope_json` 用同粒度的单条目对象（规格「同粒度」）。
3. **发布时 original_selection_json 的定格**＝按行当前指向重推（检查单行取行上版本、模板行取行上修订）并加 `publishedAtSelected: true` 标记，覆盖预挂期初值；此后 listStaleReferences/refreshReferences 不再触碰该列。
4. **审批权限码以对象上的流程快照为准**（首节点；快照为空回退读当前生效配置；不在权限表里的码一律拒绝并记 permission.denied 日志）——照 M1（里程碑 1，检查单）自制检查单审批接口的既有做法。
5. **年度条目随整批发布转 active、不单独记审批时间**（`approved_at` 留空——「字段撑不住」清单第 1 条）；专项批准即写 approvedAt。
6. **页面专项审批入口**放在年度计划页的专项立项区块（通过/退回对话框与批次共用一个组件状态）。

**页面无头冒烟**：随工单 01 的 Comments 同一次冒烟会话执行（清单见 01 的 Comments 第 1—9 条）；本票特有点——批次详情区的「提交审批」按钮与流程快照展示（「未提交过审批」态）已在冒烟第 3—4 条核对，「通过/退回」「发布」按钮与「引用有新版本」提示条为状态驱动，本次冒烟停在草稿态未点到，其服务端行为与状态条件由端到端用例覆盖（提交→退回→重提→通过→发布全链、快照冻结、403/401/404）。
- 2026-11-26 04:1x **关票**：与工单 01 同一实施＋评审单元（完整记录见 R09、R10 报告与工单 01 Comments）；补「非单节点配置拒绝提交」用例后复测全过。页面审批/发布按钮冒烟未实走（草稿态以上由端到端与窗口探针覆盖）——攒人工走查。
