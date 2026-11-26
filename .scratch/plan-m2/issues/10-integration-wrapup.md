# 10: 收尾——条款详情「关联检查单」点亮、全链端到端串联与登记核对

**What to build:** 三件事收尾。其一，点亮条款详情的「关联检查单」（需求 ITEM-04）：在事项清单的条款详情抽屉加只读区块，数据来自 M1（里程碑 1，检查单）落点 `GET /api/checklists?standardItemId=<条款标识>`（D20 的所选做法），不新增接口。其二，用一条端到端用例把整个切片串起来（规格「演示剧本」的主链），并对 M1（里程碑 1，检查单）五个落点接口的消费做一次汇总核对（`selectable=true`、`published=true`、`instantiate`、`versions`、`standardItemId=`——义务⑥）。其三，登记核对与遗留清理：配置九类、权限码十二个、操作日志动作十个、业务事件对象类型十一个、检查项键 T: 前缀——与代码逐一对上；切片内各票留下的登记项补齐。

**Blocked by:** 06（证据附件）、08（离线往返）、09（跟踪）。

Spec: `.scratch/plan-m2/spec.md`（「M1（里程碑 1，检查单）落点消费核对」在必列义务⑥、待用户裁定 D20、「登记的新增与补登记」；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

- [ ] 条款详情「关联检查单」：事项清单页（`app/pages/items/index.vue`）的条款详情抽屉加只读区块，列出引用该条款的检查单（编号、名称、种类、状态、当前生效版本）——数据来自既有落点接口；无引用时显示「暂无关联检查单」；只要登录可看（ITEM-04、D20）（证据：端到端用例＋冒烟清单）
- [ ] 全链串联用例通过：发布真实分册 → 生成标准检查单 → 建年度批次并预挂（标准检查单＋模板）→ 提交 → 审批 → 发布 → 月度排期与成员与负责人（授权校验命中）→ 模板转单并审批生效 → 下发 → 审计员填写（五态、成熟度、证据上传、临时项）→ 不符合草稿问题 → 提交（问题入账得编号）→ 组长退回 → 补充重提 → 通过 → 跟踪页完成率变化 → 离线导出 → 编辑回传 → 采用 → 调减一张未实施单看分母变化（证据：端到端用例，写入 `test/e2e-m2-plan-execution.test.ts`）
- [ ] 五个落点的消费核对汇总：`selectable=true`（预挂取数）、`published=true`（预挂取数）、`instantiate`（转单）、`versions`（换版与版本展示）、`standardItemId=`（条款详情）——各一条断言钉住「M1（里程碑 1，检查单）规格承诺的行为」与 M2（里程碑 2，计划与执行）的实际消费一致（义务⑥）（证据：端到端用例）
- [ ] 完成率一致性：同一测试场景下跟踪页接口返回的完成率、推导函数直算值、手工重算值三者一致（EXEC-21 在计划、实施、统计中一致应用）（证据：端到端用例断言）
- [ ] 登记核对：配置编码九类（`plan_workflow` 在列）、权限码十二个、操作日志动作十个（`offline.export`、`offline.return`、`evidence.download` 在列）、业务事件对象类型十一个（本切片八个在列）、`file_link` 对象类型含 `assessment`、检查项键 T: 前缀有单一出处——逐项与代码对上，不符处修代码不修登记（证据：读代码＋测试输出）
- [ ] 侧栏与路由核对：「审计计划管理」（年度审计计划、月度执行计划、计划执行跟踪）与「审计检查实施」（待实施检查单、已实施检查单）两个一级菜单五项齐、路由可达（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的必列义务⑥、待用户裁定 D20、「登记的新增与补登记」、「每张票的共同约定」。
- `.scratch/checklist-m1/spec.md` 的「M2（里程碑 2，计划与执行）的落点」一节——五个接口的承诺原文，核对以它为准。
- 工单 01—09 的产物与各自测试文件（全链用例复用它们的数据准备写法）。
- `app/pages/items/index.vue`（条款详情抽屉的现有结构）。

### 做法

1. 条款详情区块：在抽屉里加「关联检查单」只读列表（调 `GET /api/checklists?standardItemId=<条款标识>`）；不新增后端接口、不改 M1（里程碑 1，检查单）的读模型。
2. 全链用例：一个 `test` 块跑完主链，中间逐步断言（问题编号形状、完成率分子分母、快照不可变、调减后的分母变化）；数据准备复用 `test/e2e-m2-plan-execution.test.ts` 里既有步骤，不重写。
3. 登记核对：按规格「登记的新增与补登记」逐项列清单核对；发现规格登记与代码不一致时，以代码事实修正登记所在处（页面文案或注释），并在工单 Comments 记录差异。
4. 冒烟：五个新路由逐一打开断言（登录态、空态提示、菜单项）。

### 影响面

事项清单页增一个只读区块；端到端文件增补；可能的零星文案修正。

### 对真实开发库意味着什么

本票不改开发库。

### 不做

不做条款适用范围管理（ITEM-05）与标准换版映射（ITEM-08、ITEM-09——`standard_item_mapping` 属标准导入后续切片）；不做门户与看板（M4（里程碑 4，报告））。

## Comments
- 2026-11-26 14:4x **实施交付（窗口接手记录）**：与工单 08 同一实施＋评审单元（实施子代理在浏览器冒烟阶段因用量上限中断，详见工单 08 的接手记录）。实现：条款详情「关联检查单」只读区块（`app/pages/items/index.vue`——调落点接口 `GET /api/checklists?standardItemId=`）、五落点消费核对与登记核对（端到端增补 301 行含全链串联用例）。**窗口独立验证**：579 项全过、真实数据未动；关联检查单页块与登记逐项核对由评审 R19 核（浏览器冒烟未完成、攒人工走查）。
- 2026-11-26 19:0x **关票**：与工单 08 同一实施＋评审单元（完整记录见 R19、R20 报告与两票 Comments）。登记核对证据链由 R19 处置补齐（端到端用例：配置九类整表相等＋日志动作反向核对＋四代表动作正向）；条款详情「关联检查单」区块代码在、页面走查攒人工。**M2（里程碑 2，计划与执行）十一票至此全部关票**。
- 2026-11-26 **里程碑末专项清理记录（清理子代理单元，不提交——窗口复核后随清理单元提交）**：照 M1（里程碑 1，检查单）收口先例收拢 R09—R20 各轮记入「里程碑末专项清理」的判断题，纯重构＋文案、不改接口形态/状态机/校验顺序。做了（编号对清理任务书）：
  1. 状态词表单一源：新建零依赖 `server/utils/execution-labels.ts`（executionStatusLabel/taskStatusLabel），execution-service、task-dispatch-service（两份）、tracking-service（两份）与 submission-service 复核拒绝原因的内联第四份（R13 记录、顺带收拢）改为导入；monthly.vue/tracking.vue 页面文字词表改从服务端导入（配色映射留页面）；annual.vue 调减状态列改用服务端已带的 statusLabel（R17 判断题 4 顺带）。
  2. offline-service 四项复用：结论五态/三态域、显示编号（CUS（自定义）-/TMP（临时）-）、三个宽松解析（parseSourceSnapshot/parseMaturity/safeStringArray——由 execution-service 导出）、状态闸（editableStatusOf 导出复用）；空成熟度归一为 null 的口径保留在本地薄包装，导出文件字节不变。
  3. 小修：tasks/index.get.ts 删月份预检（400 交服务层 TaskRejected 映射）；daysBetween 收进 plan-derivation（dueHint 与跟踪页共用）；tracking.vue frequencyText 删不可达 ok 分支（R15）；flattenOrgs 抽 `app/utils/org-tree.ts`（annual/tracking 共用）；[id].patch.ts 四份异常映射提一个对象；task-dispatch 四个 scope 解析小函数合一（带键参数；保真变体 scopeDisciplinesOfJsonSafe 不并入、注明理由）；plan-service guardReductionRows 行快照只在拒绝时取一次、两条原因复用；evidence-service 上传事务取回 return fileId（撤销与读回按文件标识定位，消除按 storagePath 回查两隐患；R17 处置的同内容二传守卫与扩展名白名单原样保留）；offline-service 导出归位失败的两行撤销包进事务（对齐 evidence-service 既有模式——任务书把此项标为 evidence-service，实查未包事务的是 offline-service，evidence 侧本就包了，据实改在 offline 侧）；chinaDateOf 下沉 shared/utils/china-date.ts（numbering 年/年月提取、plan-derivation 与五个服务的导入共用一份；测试文件两个导入路径同步）。
  4. 缩写清扫：照 M1「77 处清扫」先例扫 M2（里程碑 2，计划与执行）触碰过的代码文件，注释与文案字符串里的裸缩写补括注 47 处（M2/M1/ORG/CK 系/PB/PE/AP/TP/FA/SA/SP/MNT/FLT/FO——S:ORG 条款键形状与代码标识符照惯例豁免）。
  **不做清单（留档）**：大文件拆分（task-dispatch-service、offline-service、monthly.vue）；businessEvent 插入跨服务合并为单一 helper（每服务一份惯例保留）；`TaskPreparation` 更名；同内容二传的并发竞态（唯一索引兜底已够）；九字段泥团、usersWithPermission 下沉、PATCH「前段生效」边界语义（行为语义不动）；R13 记录的待办办结内联两份（submission-service 内部结构去重，非词表、本单元不动）；R17 判断题 5（annual.vue 解析 beforeSnapshot 内部键与对象类型词表——修法需加接口字段、违反本单元不改接口形态约束）。
  **自测**：typecheck（类型检查）退出码 0（改前改后各跑一次，改后无新增告警）；`npm run test` 27 个文件 580 项全过（与 R20 关票基线相同，重构不增不减计数）；测试只走 data/test-* 专属库，真实库一族与真实存档未触碰。改动过的测试均为注释/标题括注（词表断言无一改动）。
