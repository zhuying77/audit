# 03: 期限计算与延期——工作日推算、生效事务落期限三列与计算依据快照、延期申请与单位领导逐次审批

**What to build:** 确认单生效那一刻起，期限要算得准、延得清（义务④）。本票建工作日推算与期限服务（纯函数＋落值函数），接入工单 02 预留的生效事务调用位——同一事务写 issue 期限三列（`original_due_on`/`due_on`/`deadline_basis_snapshot_json`）与计算依据快照，此后配置变化不静默重算历史（义务⑧：消费 `calendar`＋`calendar_day`＋`deadline_rule`）。再做延期：整改责任人持 `rectify.execute` 申请（旧值快照、只能后延、理由必填、同时仅一项待审批），单位领导持 `rectify.approve` 逐次审批（D1）——批准前不改当前期限、批准时核对旧值未变、历史逾期事实全保留；延期单不编号。建「整改办理」页骨架承载期限与延期区块。

**Blocked by:** 02（确认单生效事务的调用位）。

**风险级别：** 高风险（期限快照与延期审批——期限三列与计算依据快照一经落值不改写、延期审批改的是整改时限，口径错了会静默改历史；process-001 分级评审按高风险两轮连续通过收口）。

Spec: `.scratch/rect-m3/spec.md`（「期限计算与延期（工单 03）」节——计数规则与快照口径的唯一全列处、票面不复述；「办理状态映射」表、「权限与菜单」、必列义务④⑧、待用户裁定 D1；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

## 关票记录（2026-11-27）

实施 a222eb1（实施子代理；窗口四步前三步记录见工单 Comments 与 state.md 日志 2026-11-27 03:0x）→ R10 有条件通过（规格轴零缺失零越界、五例期限期望值逐例验算全对；规范轴无硬违规、四条半判断题采纳为必改——配色映射/流程装载/日期三件/报错统一与常量具名；报告 `reviews/R10-review.md`）→ 处置 7726da3（行为中性收拢；随改两处断言属契约等价更新）→ R11 两轴通过（报告 `reviews/R11-review.md`）——按 process-001（v0.4 分级计数）达成高风险两轮，关票。关票口径：typecheck（类型检查）退出码 0、30 个文件 669 项全过（基线 643→669）、真实库一族文件与真实存档全程未触碰。留档（不阻塞后续票）：类别下拉硬编码留里程碑末连同台账页先例；延期审批不做同树校验、`rectify_workflow` 缺失申请被拒、落值不另发事件、快照多存两展示字段、办理页筛选收窄——五条取舍按工单 Comments 登延后账本；审批闸按字面权限码（快照演进提示随工单 02 留档同源）。

- [ ] 工作日推算（义务④⑧）：计数规则（生效日、起算日、届满日、工作日判断、日历未覆盖年份的处理）与计算依据快照的内容以规格「期限计算与延期」节为准（唯一全列处，票面不复述）；推算为纯函数、「今天」可传参固定日期、日期运算按中国时区日历日；消费 `calendar`＋`calendar_day`＋`deadline_rule` 三配置（配置取值键与演示值以规格该节为准）（证据：服务层测试——期望值按 2026 年日历例外日手工重算比对，含跨节假日与调休用例、日历未覆盖年份用例）
- [ ] 生效事务落值：确认单生效的同一事务写 issue 三列——`original_due_on`（初始期限）、`due_on`（当前期限）、`deadline_basis_snapshot_json`（计算依据快照）；接工单 02 预留的调用位（对确认单服务的一处小改，不另抄一份）（证据：服务层测试——生效后三列齐；构造中途失败时事务回滚、三列不落）
- [ ] 配置变化不静默重算历史：已算的期限与快照不改，后续新确认按当时生效配置；服务不提供任何重算入口（确认记录「既有期限保留当时规则和结果」）（证据：服务层测试——改配置后旧问题三列不变、新确认按新配置）
- [ ] 延期申请（ACTION-04、确认记录第 12 项）：整改责任人持 `rectify.execute` 对未关闭问题申请——`old_due_on` 取当前 `due_on`、`requested_due_on` 须晚于旧值（`ck_extension_forward` 兜底）、理由必填；同一时刻仅一项待审批（`uq_extension_pending` 兜底）；已关闭问题申请被拒（证据：服务层测试——每个约束一个被拒用例）
- [ ] 逐次审批（ACTION-05、ACTION-06、确认记录第 13 项、D1：单位领导＝持 `rectify.approve` 的被审计单位授权签认人员）：**批准前不改当前期限**；**批准时核对申请的 `old_due_on` 仍等于当前 `due_on`**（期间被其他批准改动则拒绝并提示重新申请）；批准在同一事务更新 `issue.due_on`＝`requested_due_on`（`updated_revision` 递增），每次旧值与新值保留在延期单行与业务事件里（ACTION-05「延期不删除历史逾期事实」）；驳回须写意见；无次数与时长硬上限（证据：服务层测试——批准/驳回/旧值漂移拒绝/连续两次延期四个用例）
- [ ] 延期单不编号（`extension_request` 表没有编号列——「字段撑不住」清单第 2 条；以延期申请行为准，规则引用规格「数据约定（跨工单）」编号条）（证据：服务层测试＋查库无编号写入）
- [ ] 流程与事件：延期审批的权限沿 `rectify_workflow` 配置的 `rectify.approve`（D1；与根因审批共用同一配置——流程快照义务落位在工单 01、02、04，`extension_request` 无快照列，意见与快照记业务事件）；每次申请、批准、驳回记业务事件（对象类型 `extension_request`）（证据：服务层测试）
- [ ] 页面 `/issues/rectify`（新建平级文件，侧栏加「整改闭环 → 整改办理」）：问题列表＋期限区块（当前期限、初始期限、计算依据快照展示——对照快照里的工作日清单核对届满日）＋延期申请/审批动作与延期历史；根因/措施区块随工单 04、05 点亮（证据：冒烟清单）
- [ ] 权限与形态：申请＝`rectify.execute`、审批＝`rectify.approve`（无权 403、未登录 401、状态不符或日期不合法 400）——端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m3-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「期限计算与延期（工单 03）」节（唯一全列处，逐句对齐）、「办理状态映射」表、「权限与菜单」、必列义务④⑧、待用户裁定 D1、「字段撑不住、本切片不加列的九处」第 2 条、「每张票的共同约定」（Further Notes）。
- 用户确认记录第 2 节第 10—13 项（统一十个工作日、生效次一工作日起算、单位领导逐次延期、暂无硬上限——规格「用户裁定」行有摘录）与第 25 项（简单工作日日历人工维护例外日）。
- `.scratch/plan-m2/spec.md` 的「数据约定（跨工单）」（时间与「今天」口径、零时区时间串入库）、「提交复核与完成口径（工单 07）」节（`due_on` 留空交给本切片的落点）。
- `.scratch/checklist-m1/spec.md` 的「按人授权（工单 02、03）」节、「数据约定（跨工单）」——横切件契约方。
- `server/db/schema.ts` 的 `issue`（期限三列与 `updated_revision`）、`extension_request`（`ck_extension_forward`、`uq_extension_pending`、`ck_extension_decision` 全列）、`app_setting`（`calendar`/`calendar_day`/`deadline_rule` 取值结构——种子摘录的 2026 年国务院安排）；`shared/utils/china-date.ts`（「今天」函数）；工单 01、02 的产物。

### 做法

1. 期限服务 `server/utils/deadline-service.ts`（新建，纯函数＋落值）：`computeDeadline`（按三配置推算，返回起算日、实际采用的工作日清单、届满日与快照结构）、`applyOnEffective`（供工单 02 生效事务调用的落值函数，写 issue 三列）。
2. 接入：确认单服务的生效事务在预留位调 `applyOnEffective`（一处小改，传「今天」）。
3. 延期服务 `server/utils/extension-service.ts`（新建）：`request`（旧值快照与三项校验）、`approve`（旧值核对＋同事务更新＋事件）、`reject`（意见必填）、`listByIssue`。
4. 接口：`GET /api/issues/[id]/deadline`（快照展示）、`GET /api/issues/[id]/extensions`、`POST /api/issues/[id]/extensions`、`POST /api/extensions/[id]/approve`、`POST /api/extensions/[id]/reject`。写接口开头 `requirePermission`；报错走共用映射。
5. 页面 `app/pages/issues/rectify.vue`（新建，平级文件；侧栏加菜单项；预留工单 04、05 的区块位）。
6. 测试：`test/deadline-extension-service.test.ts`（新建，服务层，专属库 `data/test-m3-deadline.db`：从已生效确认单起步——数据准备照工单 02 测试的写法；期望值按 2026 年日历例外日手工重算）。

### 影响面

两个新服务、五个新接口、一个新页面与侧栏菜单项；确认单服务的生效事务接入一处。`issue` 的期限三列首次有值（M2（里程碑 2，计划与执行）留空的落点由本票接住）。

### 对真实开发库意味着什么

本票不改开发库。期限随用户在页面上办理确认单签认生效而落值；已入账但未签认的问题期限保持空（工单 07 的预警推导只取 `due_on` 非空的问题）。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 预警推导与催办（工单 07——本票只保证 `due_on` 有值可推）。
- 期限重算入口与配置变更日志（配置由种子装入，历史不改写）。
- 措施级期限与延期（措施不设独立期限——domain-002 第 5 条、「字段撑不住」清单第 4 条）。

## Comments

### 实施记录（2026-11-27，实施子代理）

**交付物**：

1. 期限服务 `server/utils/deadline-service.ts`（新建，纯函数＋落值）：`computeDeadline`（按 `calendar`＋`calendar_day`＋`deadline_rule` 三配置推算——生效日经 `chinaDateOf` 按中国时区取日历日、起算日＝生效日次一工作日、届满日＝起算日（含）第 defaultWorkdays 个工作日；工作日＝weekendDays 排周末后按例外日修正（放假转休、补班转班）；未覆盖年份按周末规则推算并在快照注明「超出日历覆盖年份」；返回生效日、起算日、实际采用的工作日清单、届满日与快照结构；「生效时刻」由调用方传入＝「今天」可固定日期；配置缺失/取值不合法/数不满工作日抛 DeadlineRejected 给可读原因）、`applyOnEffective`（工单 02 预留调用位 `ConfirmationDeadlineCalculator` 的真实现：同一事务写 issue 期限三列——original_due_on（初始期限）/due_on（当前期限）/deadline_basis_snapshot_json（计算依据快照：生效日、startRule 与 defaultWorkdays 取值、日历配置标识与修订号、工作日清单、届满日）、updated_revision 随写递增；期限三列一经落值拒绝再次落值——**不提供任何重算入口**）、`getDeadlineView`（期限视图，`GET /api/issues/[id]/deadline` 的数据源）。
2. 接入：`server/utils/confirmation-service.ts` 的 `signConfirmation` 生效事务在预留位改调 `(calculateDeadline ?? applyOnEffective)`（一处小改）——默认行为从「空实现、期限三列保持空」变为「落值」；注入的计算位抛 DeadlineRejected 时转 ConfirmationRejected（可读 400 并回滚整个生效事务），其余异常透传（回滚用例照旧）。`ConfirmationDeadlineCalculator` 类型与可注入性不变（工单 02 的替身用例继续有效）。
3. 延期服务 `server/utils/extension-service.ts`（新建）：`request`（整改责任人持 rectify.execute 对未关闭问题申请——old_due_on 取当前 due_on、requested_due_on 须晚于旧值（ck_extension_forward 兜底＋先拒）、理由必填、同一时刻仅一项待审批（uq_extension_pending 兜底＋先拒）、已关闭/已撤销/未入账拒绝、due_on 为空（确认单未生效）拒绝、日期须为真实日历日——JS（JavaScript）引擎会把 2026-11-31 这类串静默滚到 12-01，做了往返校验；记 pending 事件：对象类型 extension_request、assignedTo＝按 `rectify_workflow` 配置的 rectify.approve 权限筛出的第一个在用用户、流程快照（配置标识/修订号/节点）记事件——extension_request 无快照列）、`approve`（批准前不改当前期限；**批准时核对申请的 old_due_on 仍等于当前 due_on**——漂移拒绝并提示重新申请；同一事务更新 issue.due_on＝requested_due_on（旧值等值＋乐观修订号双守卫、updated_revision 递增），旧值与新值留延期单行（approved_by/approved_at/approval_comment）与业务事件；申请待办置完成）、`rejectRequest`（意见必填；不改当前期限；待办置完成；不阻止重新申请——无次数硬上限）、`listByIssue`（待审批项、延期历史（旧值/新值/理由/审批意见）、已批准次数；延期单不编号——视图只带延期申请标识）。延期审批的服务层校验沿权限码（rectify.approve 在接口层判——D1；与根因审批共用 `rectify_workflow` 配置，无同树要求——规格只对确认单核对/签认有 D2）。
4. 接口五个：`GET /api/issues/[id]/deadline`（快照展示——登录即可）、`GET /api/issues/[id]/extensions`（清单——登录即可）、`POST /api/issues/[id]/extensions`（申请——rectify.execute）、`POST /api/extensions/[id]/approve`、`POST /api/extensions/[id]/reject`（审批——rectify.approve）。写接口 `requirePermission` 一律在取 body 之前；报错走 `domainResult` 共用映射（被拒 400/找不到 404，原因放响应体 message）。
5. 页面 `app/pages/issues/rectify.vue`（新建平级文件）＋侧栏「整改闭环 → 整改办理」（`app/layouts/default.vue` 加菜单项）：问题列表（办理状态/类别筛选、当前期限列）＋办理抽屉两块——期限区块（当前期限/初始期限/是否已延期、计算依据快照展示：生效日、起算日与起算规则、工作日数、日历配置标识与修订号、**工作日清单逐日展示且末位标「届满」——对照快照工作日清单核对届满日**、跨出覆盖年份注明）与延期区块（申请表单（只能后延＋理由，按 rectify.execute 显隐）、待审批项与批准/驳回动作（按 rectify.approve 显隐，意见弹窗）、延期历史表（旧值→新值、状态、理由与审批意见））；根因/措施两占位随工单 04、05 点亮。延期状态词表 `EXTENSION_STATUS_LABELS` 收进 `server/utils/issue-labels.ts`（词表收拢模式，服务与页面同引一份）。
6. 测试 `test/deadline-extension-service.test.ts`（新建，专属库 data/test-m3-deadline.db＋data/test-m3-deadline-uploads，跑完整迁移链再装种子，从已入账问题起步——数据准备照工单 02 测试写法，四条问题＋ORG（组织）1.1 全部定为不符合）：26 项全过；真实数据守卫（audit.db 一族与 data/uploads 前后比对）通过。
7. 冒烟：`tools/smoke-m3-prep.ts` 加 `--with-extension`（隐含 --with-confirmation）——第三条问题走到签认生效（生效事务落期限：生效日中国时区 2026-11-26（周四）→ 起算 11-27、届满 2026-12-10，手工重算注释在脚本里）再走一次「申请延期→批准」（当前期限 2026-12-31、初始期限 2026-12-10、延期历史 1 条已批准）；`--with-confirmation` 原有产出里「期限三列保持空」的校验随本票行为变化改为「期限落值 2026-12-10」。无头冒烟见下。

**验收对照**（票面顺序）：工作日推算✓（期望值按 2026 年日历例外日手工重算：跨国庆长假＋10-10 调休补班〔生效 09-30→起算 10-08→届满 10-20，工作日清单逐日断言〕、跨春节＋02-14/02-28 两个补班日〔生效 02-13→起算 02-14（周六补班）→届满 03-05〕、生效日落在周六〔11-28→起算 11-30→届满 12-11〕、日历未覆盖年份整窗口〔2027-01-05→届满 2027-01-19，快照注明〕、窗口跨出覆盖年份〔2026-12-18→届满 2027-01-01，快照注明〕各一例＋配置缺失/取值不合法四个可读拒绝）；生效事务落值✓（默认注入真实现：三列齐、快照与 computeDeadline 逐字段一致、updated_revision＋2〔状态翻转一次＋期限落值一次〕；中途失败〔调用位先落值再抛错〕整单回滚、三列不落；回滚后重新签认照常落值）；配置变化不静默重算历史✓（改 defaultWorkdays=5 后旧问题三列逐字节不变〔整行 toEqual〕、新确认按 5 个工作日算出 2026-10-13、快照 defaultWorkdays=5；服务不提供重算入口——applyOnEffective 对已落值问题拒绝〔用例断言〕）；延期申请✓（每约束一个被拒用例：日期不合法〔含日历上不存在的日子〕/早于旧值/等于旧值/理由必填/同一时刻仅一项/已关闭/due_on 为空〔确认单未生效〕＋找不到 404、标识不合法 400；成功路径 old_due_on 取当前值、批准前 due_on 不变、pending 事件 assignedTo＋流程快照记事件）；逐次审批✓（批准：同事务更新＋双守卫＋updated_revision 递增＋初始期限不动＋旧值新值留行与事件＋待办置完成；漂移拒绝：直改构造漂移后批准被拒、提示重新申请、期限与申请状态不变；驳回：意见必填、不改期限、待办置完成；连续两次延期：第二次按新当前期限申请并批准、approvedCount=2；重复审批被拒）；延期单不编号✓（PRAGMA（SQLite 编译指令）查表结构无 number 列＋服务视图不带编号字段）；流程与事件✓（对象类型 extension_request；申请 pending／批准驳回 completed；流程快照记事件）；页面✓（冒烟清单）；权限与形态（服务层＋工单 09 对号——冒烟已核 401/403/400 形态）；typecheck（类型检查）退出码 0✓；npm run test 全过只增不减✓（29 文件 643 项 → 30 文件 669 项，＋26）；测试与冒烟未触碰真实库一族与 data/uploads✓（守卫断言＋隔离库双环境变量＋冒烟前后指纹比对）。

**既有用例更新清单**（工单 02 测试，只因本票行为变化而改、未放松任何断言）：`test/confirmation-service.test.ts` 三处**纯注释/用例名**更新——文件头「生效事务」条、签认生效用例标题、期限三列保持空断言的行内注释（原表述「工单 03 接入——本票只留调用位」已过时；该用例本就注入替身计算位，断言与行为都不变，更新只为如实说明「替身绕过真实现，真实现的落值断言在工单 03 测试文件」）。工单 02 测试的 40 项断言数值零改动（复测全过）。

**无头冒烟清单**（2026-11-27，隔离库 data/test-m3-smoke.db＋data/test-m3-smoke-uploads，服务 127.0.0.1:3903 真实构建产物 node .output/server/index.mjs，探针 node fetch（带会话 Cookie），冒烟后按 PID（进程标识符）3628 终止服务、测试库/上传目录/日志/探针脚本已清、真实库一族与真实存档指纹前后不变）：

- 前置：`DATABASE_URL=data/test-m3-smoke.db UPLOAD_DIR=data/test-m3-smoke-uploads npx tsx tools/smoke-m3-prep.ts --with-extension` 产出三条入账问题（差异标记用／受控撤销用／期限与延期用 202611-SA-FO-NJFGS-003——确认单已生效、期限 2026-12-10、一次已批准延期至 2026-12-31）。
- 期限展示与快照对照：演示管理员登录后 GET /api/issues 台账列表含目标问题且当前期限 2026-12-31；GET deadline——当前 2026-12-31、初始 2026-12-10；快照生效日 2026-11-26、起算日 2026-11-27、10 个工作日、**工作日清单末位＝届满日 2026-12-10**（对照核对）、日历配置标识>0 且修订 1、覆盖 2026 年、未跨出覆盖年份（注明为空）。
- 延期申请/审批/驳回（API 全链）：申请 400×3（日历上不存在的日期 2027-02-30 被拒〔往返校验〕、早于当前期限、理由必填）→申请成功（submitted、旧值 2026-12-31）→同时再报 400（仅一项待审批）→批准前当前期限不变→批准（approved、意见留档）→当前期限 2027-01-15、初始期限仍 2026-12-10→再申请后驳回 400（意见必填）→驳回成功→当前期限不变（仍 2027-01-15）→延期历史 3 条（2 批准＋1 驳回）、无待审批。
- 形态：未登录读期限视图/申请延期各 401；审计员（guohua，不持 rectify.execute/rectify.approve）申请与批准各 403。
- 页面：GET /issues/rectify 200（应用壳渲染）；构建产物 _nuxt 包含「整改办理」「实际采用的工作日清单」「延期历史」页面文案（SPA（单页应用）客户端渲染，文案入包为证）；未登录访问页面被改道。侧栏菜单项「整改闭环 → 整改办理」在包内。

**替用户先做的取舍**（请窗口汇总到延后账本）：

1. **延期审批不做同树校验**：D1 只把审批权限定为 rectify.approve（单位领导＝被审计单位授权签认人员）；D2 的同树校验规格明文只落在确认单核对/签认。延期审批按权限码放行、不比对组织树（演示里演示管理员兼绑两码不受影响；要收紧＝引入与 confirmation-service 同款的树校验一处）。
2. **rectify_workflow 配置缺失时申请延期被拒**（可读原因提示重跑种子）：与确认单提交核对对齐（配置驱动义务⑪——流程快照要记事件，没有生效配置就没有快照可记）；种子恒有该配置，仅旧库未重跑种子时会遇到。另：审批接口的权限闸用字面 rectify.approve（与确认单各接口对 confirmation.sign 的字面闸同款先例），不按事件里的流程快照动态取码——快照权限与字面闸不一致属配置演进场景，留延后账本提示（工单 02 已有同款留档）。
3. **期限计算不另记业务事件**：票面事件清单只有延期申请/批准/驳回（对象类型 extension_request）；期限落值事实由确认单 signed 事件（带 effectiveAt 与 issueStatusAfter）与 issue 三列本身承载，不为 computeDeadline 另发 issue 事件（避免重复事实源）。要补＝applyOnEffective 里加一条 recordExecutionEvent。
4. **快照里额外存了生效日与计算时刻**（effectiveOn/computedAt）：票面全列五项（起算日、规则取值、日历配置标识与修订号、工作日清单、届满日）之外的两个展示用字段——「计算依据可回溯到生效那一刻」需要它们，页面期限区块直接引用。
5. **办理页筛选收窄到办理状态＋类别两项**：整改办理页以办理为主（台账页已有八项筛选的全量视图）；规格只要求「问题列表＋期限/延期区块」，未点名筛选维度。要扩＝照台账页加筛选条。

**留给窗口核实的点**：

- `server/utils/confirmation-service.ts`（调用位接入＋两处注释）、`server/utils/issue-labels.ts`（延期状态词表）、`app/layouts/default.vue`（侧栏菜单项）、`test/confirmation-service.test.ts`（三处注释）、`tools/smoke-m3-prep.ts`（--with-extension＋期限落值校验更正）五个既有文件的改动都在票面「接入/词表收拢/占位点亮/行为变化随改」范围内；既有 643 项全过为证（本票后 669 项）。
- 端到端接口形态断言（401/403/400 的完整矩阵）按票面留工单 09 的 `test/e2e-m3-rectification.test.ts` 统一落；冒烟已先行核过一轮形态。
- 页面人工走查攒到人工抽查（规格 Testing Decisions 口径）；无头冒烟已覆盖接口全链与页面路由/构建产物文案。

### R10 处置记录（2026-11-27，实施子代理——必改 1—4，均行为中性收拢）

- **必改 1（STATUS_TYPE 配色映射收拢）**：`server/utils/issue-labels.ts` 新增 `ISSUE_STATUS_TYPE` 常量与 `issueStatusType(status)` 取值函数（词表外的编码用 info（信息）不猜——照既有词表收拢模式）；`app/pages/issues/index.vue` 与 `app/pages/issues/rectify.vue` 删各自的逐字副本（含 `statusTag` 局部函数），模板改调 `issueStatusType`。确认单配色（CONFIRMATION_STATUS_TYPE）单页使用，未动。
- **必改 2（流程配置装载抽共用）**：`server/utils/setting-service.ts` 新增 `WorkflowNodesSnapshot` 类型与 `loadActiveWorkflowSetting(db, load)` 共用装载（参数化配置码、报错用中文名、用途短语与期望节点清单；读生效配置→解析 nodes→核对期望节点各带权限码）；`confirmation-service.ts` 的 `loadActiveConfirmationWorkflow` 与 `extension-service.ts` 的 `loadActiveRectifyWorkflow` 改为传参调共用件的薄壳（返回形状与调用侧不变），各自删同构段；两个快照类型改为共用类型的导出别名（`ConfirmationWorkflowSnapshot`/`ExtensionWorkflowSnapshot = WorkflowNodesSnapshot`），工单 04 的根因审批（第三处消费 rectify_workflow）从这里取。报错文案拼接式与原文逐字一致，唯确认单「缺节点」一条统一补上「带权限的」字样（取延期侧更准确的那版；无测试断言该文案）。
- **必改 3（日期三件收进 shared）**：`shared/utils/china-date.ts` 新增导出 `WEEKDAY_NAMES`、`nextDay`、`weekdayNameOf`、`isValidCalendarDate`（往返校验合成一个返回布尔的函数，可读报错文案由调用侧拼——两处调用侧文案逐字保留）；`deadline-service.ts` 删私有副本（`WEEKDAY_NAMES`/`nextDay`/`weekdayNameOf`）与内联往返校验、改引 shared（周末校验同用 shared 的星期名清单）；`extension-service.ts` 的 `requireDate` 改用 `isValidCalendarDate`（顺带删了只剩它用的 `DATE_RE` 局部常量）。
- **必改 4（接口报错统一与常量具名）**：`deadline-service.ts` 新增 `DeadlineNotFound` 异常类，`getDeadlineView` 从「返回 null／标识不合法返回 null」改为「标识不合法抛 DeadlineRejected（400 形态）、问题不存在抛 DeadlineNotFound（404 形态）」——照确认单服务的 Rejected/NotFound 模式；`server/api/issues/[id]/deadline.get.ts` 删手写 badRequest/notFound 分支、改走 `domainResult` 共用映射，与其余四个期限/延期接口一致。游标守卫的魔法数提为具名常量 `WORKDAY_SEARCH_DAYS_PER_WORKDAY`（400）与 `WORKDAY_SEARCH_BASE_DAYS`（800），注释写明取值依据（正常配置窗口不超 30 自然日，守卫只防「一周七天全休」的死循环，不是业务边界）。
- **随改测试**：`test/deadline-extension-service.test.ts` 的 getDeadlineView 用例两处断言随契约从 `toBeNull()` 改为 `toThrow(DeadlineNotFound)`/`toThrow(DeadlineRejected)`（R10 判断题④的合同变化，用例数不变）。
- **验证**：`npm run typecheck`（类型检查）退出码 0；`npm run test` 30 个文件 669 项全过（持平——四项处置均行为中性）；真实库一族与真实存档指纹不变（data/audit.db 哈希/大小/修改时间一致、data/uploads 目录项数一致）。判断题⑤前半（类别下拉硬编码）按 R10 Comments 留里程碑末专项清理，未动。
