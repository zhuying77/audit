# 05: 检查单实例执行基础——执行前版本更新与锁版、评估填写、临时检查项、实施队列

**What to build:** 下发生成的实例还没有人能填写。本票做执行侧地基：待实施与已实施两个队列页（EXEC-01、EXEC-02）；评估详情页与读写服务——标准来源五态结论、内部与临时项三态、实际评估日期、说明、参考文件、审计行动、成熟度（判据展示、人工确认档位、支撑说明）、不适用理由（EXEC-06—EXEC-10、EXEC-17）；按分工控制编辑（EXEC-03）；页面自动保存与并发修订校验（EXEC-11、EXEC-12）；**执行前版本更新**（domain-001：未锁版实例懒换版到最新生效版本、首次成功保存实质评估内容即锁版、保存时版本乐观校验）；临时检查项追加（EXEC-18、PLAN-12 的现场部分）；历次提交快照的查看与对比入口（EXEC-14，快照数据在工单 07 产生，本票先留查看位）。证据上传在工单 06，问题草稿在工单 07。

**Blocked by:** 04（月度排期与下发——实例由它生成）。

Spec: `.scratch/plan-m2/spec.md`（「检查单实例执行基础」一节、必列义务①②⑧、待用户裁定 D5、D8—D11；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 队列两页：待实施＝已下发且状态 `not_started`/`filling`/`returned`；已实施＝`first_submitted_at` 非空（退回补充的标注「退回补充」并同时出现在两页——D11）；列：任务、单位、检查单、版本、负责人、计划执行日、进度（已评估/总项数）、状态；可见范围＝本人为负责人或分工成员，持 `plan.write` 者全量（EXEC-01、EXEC-02）（证据：端到端用例＋冒烟清单）
- [ ] 评估读取：详情含实例头部（任务、检查单与版本、负责人、状态、计划执行日）与全部在范围检查项（键、显示编号、来源与性质、来源内容快照、检查说明、当前分工）；历史版本的来源内容读实例快照，不读现行条款（证据：服务层测试）
- [ ] 结论分域：标准来源限五态（已文件化且已实施/仅文件化未实施/已实施未文件化/均未落实/不适用），内部与临时项限三态（符合/不符合/不适用）；不适用必填理由；混域得 400（库约束兜底）（证据：服务层测试）
- [ ] 逐项字段：实际评估日期（`年-月-日`）、评估说明、参考文件及章节（清单）、审计行动（清单）、成熟度（判据清单展示、人工档位、支撑说明——EXEC-17，不自动定档）；保存后读回一致（证据：服务层测试＋冒烟清单）
- [ ] 编辑权限：仅该检查项当前分工人可保存；他人（含组长）调保存得 403 并说明；负责人与组长可改派分工（限任务成员且专业授权当天有效——义务④），改派记业务事件（EXEC-03）（证据：服务层测试）
- [ ] 自动保存与并发：保存带 `updated_revision`，与库不符得 400「内容已被他人更新，请重新载入」；页面防抖自动保存并显示保存成功/失败状态，刷新后读回已保存内容（EXEC-11、EXEC-12）（证据：服务层测试＋冒烟清单）
- [ ] 锁版：首次成功保存实质评估内容（结论、说明、参考文件、审计行动、成熟度记录任一非空）写实例 `first_filled_at`；仅打开页面、调整分工、追加临时项不锁版；锁版后实例的 `checklist_version_id` 不再自动变化（D8）（证据：服务层测试，各触发一个用例）
- [ ] 执行前版本更新（义务①）：未锁版实例在加载或（工单 08 的）导出时，所引用检查单存在更新的生效版本 → 事务内换版——`checklist_version_id` 更新、评估行按新版组成项重建（键匹配的保留内容与分工、移除的转 `is_active` 假、新增的建行且分工默认＝负责人、临时项一律保留）、记换版业务事件（快照存前后版本与范围变化）；已锁版实例不换版；换版后保存旧版本号得 400「检查单已换版，请重新载入」（D9）（证据：服务层测试：未填写换版、已填写不换版、同任务两张单各自独立、临时项保留、新增项默认负责人）
- [ ] 版本清单消费：换版判断用 M1（里程碑 1，检查单）落点 `GET /api/checklists/[id]/versions` 背后的读模型函数；页面对未锁版实例显示「当前执行版本」并可查看该检查单的版本清单（证据：端到端用例核对读模型行为＋冒烟清单）
- [ ] 临时检查项：在实例上追加，键 T:<序号>（实例内只增不减）、必填追加理由、追加人自动记录；三态结论；显示编号 TMP（临时）-<序号>；换版重建时保留（EXEC-18）（证据：服务层测试）
- [ ] 历史对比入口：详情页可打开「提交历史」查看位（工单 07 产生快照后可看内容与当前记录对比，标明来源与日期——EXEC-14）；本票对无快照实例显示「尚未提交」（证据：冒烟清单）
- [ ] 权限：队列与详情读取只要登录（范围过滤如上）；保存、改派、追加临时项按分工与任务角色校验；未登录 401（证据：端到端用例）
- [ ] 页面 `/execution/pending`、`/execution/submitted`（侧栏新增「审计检查实施」一级菜单与两项）、`/execution/assessment?id=`（左侧检查项队列、右侧填写区、提交入口在工单 07 激活）（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「检查单实例执行基础」一节、必列义务①②⑧、待用户裁定 D5、D8—D11、「每张票的共同约定」；`docs/agents/decision-log.md` 的 domain-001 全文（逐实例锁版、同任务各单独立）与 domain-002 第 1 条。
- `docs/design/database-design.md` 6.1 节（自动换版五条）、6.3 节、第 10 节（首次填写锁版的事务边界）；`docs/design/key-business-objects.md` 第 3、8 节（检查项定义与执行位置的区分、版本规则）。
- `.scratch/checklist-m1/spec.md` 的「M2（里程碑 2，计划与执行）的落点」（`versions`）与「数据约定（跨工单）」（键规则、报错映射、「今天」）。
- 需求说明书 9.1—9.2 节（EXEC-01—EXEC-10）；设计交接 4.2 节（五态/三态、成熟度人工确认）。
- `server/db/schema.ts` 的 `checklist_execution`、`assessment`；工单 04 的产物；M1（里程碑 1，检查单）的检查单读模型（联调时消费）。

### 做法

1. 执行服务 `server/utils/execution-service.ts`（新建）：
   - `getExecutionDetail(db, executionId, { refreshVersion }, actor, now)`：读模型；`refreshVersion` 为真时先走换版检查（下一条）。
   - `refreshToEffectiveVersion(db, execution, now)`：未锁版且存在更新生效版本 → 事务内换版（验收「执行前版本更新」的全部行为）＋业务事件（对象类型 `checklist_execution`、动作 `version_updated`）。版本比较用 M1（里程碑 1，检查单）读模型函数，不另写一套。
   - `saveAssessment(db, actor, executionId, itemKey, payload, now)`：权限（当前分工人）→ 状态（`submitted`/`approved` 只读）→ 版本与 `updated_revision` 乐观校验 → 字段校验（结论分域、不适用理由、日期格式）→ 写入 → 实质内容判定 → 首次则写实例 `first_filled_at` 与状态 `filling`。
   - `reassignItem(db, actor, executionId, itemKey, userId, today)`：负责人或组长；任务成员＋授权校验；记事件。
   - `appendTemporaryItem(db, actor, executionId, { requirementText, requirementTextEn?, checkInstruction?, appendReason }, now)`：分配 T:<序号>（实例内历史最大序号加一，含 `is_active` 假的行）。
   - `listQueue(db, { view, actor }, now)`：两页队列与范围过滤。
2. 接口（`server/api/executions/` 下新增）：`GET /api/executions?view=pending|done`、`GET /api/executions/[id]`、`PATCH /api/executions/[id]/assessments/[itemKey]`（路径参数含冒号与点，注意编码——客户端 `encodeURIComponent`，服务端框架自动解码）、`POST /api/executions/[id]/assessments`（追加临时项）、`POST /api/executions/[id]/assignments`（改派，请求体 `{ itemKey, userId }`）。
3. 页面三个（平级文件）：队列两页共用一个组件风格；评估页左侧检查项列表（状态点：未评估/已评估/不适用/临时项标记）、右侧表单（按来源类型渲染五态或三态、成熟度面板调 M1（里程碑 1，检查单）版本检查项接口取判据）、顶部实例头部与版本信息、自动保存（防抖 2 秒，失败红条提示）。
4. 测试：`test/execution-service.test.ts`（新建，服务层，专属库 `data/test-m2-exec.db`：用工单 04 的下发链构造实例；换版场景用「对来源检查单走 M1（里程碑 1，检查单）的修订流程生效新版」构造）；端到端增补（队列可见范围、保存与 403/401/400、锁版、换版、临时项、版本清单）。

### 影响面

新目录 `server/api/executions/`、一个新服务、三个新页面与侧栏一级菜单。工单 04 的服务被调用，不修改。

### 对真实开发库意味着什么

本票不改开发库。合并后审计员登录即可看到分给自己的待实施检查单（前提：用户已在月度工作区下发）。

### 不做

不做证据上传（工单 06）与问题草稿、提交复核（工单 07）；不做离线（工单 08）；不做拖拽排序；成熟度只做判据展示与人工档位，不做自动定档（EXEC-17）。

## Comments
