# 07: 自制检查单——数据接口与列表、详情

**What to build:** 自制检查单现在没有任何入口。本票把它做成真实对象：可以空白新建、从标准检查单引用创建、复制另一张自制检查单，得到一张草稿第 1 版的检查单；能保存草稿（整版替换检查项、改名称）、删除从未提交过的草稿；有列表页与详情页（本票只读）。检查项的编辑器在工单 08，审批、修订、停用在工单 09，另存为模板在工单 10。本票还把「领域异常到接口响应」的映射抽成一个共用函数——校核接口已有一份同形的写法，检查单、模板不再各抄一份。

**Blocked by:** 06（标准检查单受控化——读模型与接口目录由它建立）。

Spec: `.scratch/checklist-m1/spec.md`（「自制检查单」一节、「数据约定」、待用户裁定 D5、D16、D17）

Category: enhancement
Status: ready-for-agent

- [ ] 新建三种来源都生成种类 `custom_standard` 的新检查单：编号 CK（检查单）-<年>-<三位序号>（年按中国时区取）、草稿第 1 版；引用标准检查单或复制自制检查单时，来源版本的检查项（键、顺序、检查说明）照搬（证据：服务层测试）
- [ ] 编号在同一年内递增、不重复（证据：服务层测试）
- [ ] 保存草稿：整版替换检查项并可改名称；名称必填且不超过 100 字；标准项必须是库里存在的已发布条款；一个版本只引用同一个标准版本；自定义项中文正文必填；同一版本内键不重复（证据：服务层测试，每条规则一个被拒的用例）
- [ ] 自定义项的键 C:<序号> 由服务端分配：键只在这张检查单的任一版本里出现过才沿用，其余——没带键的、带的是别的检查单的键的——一律分配新键；序号在一张检查单内只增不减（证据：服务层测试）
- [ ] 只有草稿、退回状态的版本可保存；其他状态保存得 400 并说明原因；对标准检查单调保存、删除得 400（证据：服务层测试）
- [ ] 删除：只有「仅一个草稿版本且从未提交过」的检查单可删，连同检查项、版本、业务事件一起删；否则 400（证据：服务层测试）
- [ ] 每次新建、保存、删除都记业务事件，挂在检查单上（对象类型 `checklist`；新建事件的快照写来源：空白、引用的标准检查单、被复制的检查单及其版本）（证据：服务层测试）
- [ ] 读接口沿用并扩展工单 06 的四个：列表支持自制检查单（按种类、专业、状态、关键词筛选），详情、版本清单、某版本检查项都能查；检查项能分辨来源——标准项带条款编号、英文原文、性质、标记，自定义项带中英文正文，都带检查说明与显示编号（条款编号，或 CUS（自定义）-<序号>）（证据：端到端用例）
- [ ] 权限：新建、保存、删除需 `checklist.custom.write`（审计员与质量审计管理人员有），无权 403、未登录 401；读只要登录（证据：端到端用例）
- [ ] 列表页 `/items/custom-checklists`（侧栏「审计事项管理」下加「自制检查单」）：编号、名称、标准版本、专业、当前生效版本、最新版本及状态、检查项数、更新时间；筛选条（关键词、专业、状态）；行内「查看」「删除」（只有可删的显示）；顶部「新建检查单」对话框，三种来源（证据：冒烟清单）
- [ ] 详情页 `/items/custom-checklist-detail?id=`：头部（编号、名称、版本、状态、编制人）、页签栏（本票只有「检查项配置」）、版本下拉、只读的检查项表格（序号、检查项编号、来源、检查内容、性质、检查说明）（证据：冒烟清单）
- [ ] 标准检查单的详情抽屉加「引用创建自制检查单」：跳到自制检查单页并预选这张标准检查单为来源（证据：冒烟清单）
- [ ] 领域异常到接口响应的映射收成一个共用函数：检查单接口用它；校核接口 `server/utils/review-http.ts` 原有的同形写法改为调用它，行为不变。发布接口 `publish.post.ts` 与 `publish.get.ts` 里同形的两处本票不动，记为遗留（证据：读代码；既有的校核端到端用例照过）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「自制检查单」一节、「数据约定」（键、事件、报错映射的约定）、待用户裁定 D5、D16、D17、「每张票的共同约定」。
- 工单 06 的产物：`server/utils/checklist-query-service.ts`、`server/api/checklists/`、`test/e2e-checklist.test.ts`。
- `server/db/schema.ts` 的四张检查单表与 `business_event`；`app/utils/standard-labels.ts`（性质与标记的显示）；`app/pages/items/checklists.vue`。
- `server/utils/http-errors.ts` 与 `server/utils/review-http.ts`（现有的两处报错出口）。
- 需求说明书 8.4 节 ITEM-12、ITEM-13。

### 做法

1. 写服务 `server/utils/custom-checklist-service.ts`（新建）：
   - `createChecklist(db, actor, { name, source? }, now)`：来源是另一张检查单的某个版本（不给修订号时取生效版本，没有生效版本取最新版本）；检查项逐条照搬（标准项照搬条款标识，自定义项照搬正文与键）。
   - `saveDraftVersion(db, actor, checklistId, revision, { name, items }, now)`：先校验，再在一个事务里删掉该版本原有检查项、整批写入；名称写回检查单；更新时间刷新。
   - `deleteChecklist(db, actor, checklistId, now)`。
   - 校验失败抛本模块的「被拒绝」异常，不存在抛「找不到」异常，由接口用共用映射函数转成 400 与 404（见第 3 条）。
   - 键规则：标准项的键必须是 S:<条款编号>；自定义项的键只在这张检查单的任一版本里出现过时才沿用，其余一律分配新键，序号取这张检查单全部版本里自定义项键的最大序号加一。
   - 长度上限：自定义项中文正文 2000 字、英文正文 2000 字、检查说明 1000 字。
   - 把「校验一份检查项」抽成独立函数，工单 09（提交前再校验一次）与工单 10（模板）要复用。
2. 接口（`server/api/checklists/` 下新增三个文件）：
   - `POST /api/checklists`，请求体 `{ name, source?: { checklistId, revisionNo? } }`，权限 `checklist.custom.write`。
   - `PUT /api/checklists/[id]/versions/[revision]`，请求体 `{ name, items }`，权限 `checklist.custom.write`。
   - `DELETE /api/checklists/[id]`，权限 `checklist.custom.write`。
   - 检查项的读写形状：`{ itemKey?, sourceType, standardItemId?, requirementText?, requirementTextEn?, checkInstruction? }`；读接口另带显示编号与 `standard`（条款编号、标准版本、专业、英文原文、性质、标记）。
3. 报错映射抽成共用，不另写一份：
   - 在 `server/utils/http-errors.ts` 里加一个通用的映射函数：执行一段操作，抛出「被拒绝」的异常转成 400、抛出「找不到」的异常或返回空值转成 404；两个异常类与「返回空值时的 404 文案」由调用方传入。原因放响应体 `message`，内部用它旁边现成的 `badRequest` 与 `notFound`。
   - 检查单接口用它。`server/utils/review-http.ts` 里的 `reviewResult` 是同形的写法，改为调用这个共用函数（传入校核的两个异常类与「批次不存在」）——只换写法，行为一步不变，由既有的校核端到端用例守着。这是接口层映射的整理，不是标准导入业务逻辑的改动。
4. 读模型扩展：`listChecklists` 支持种类 `custom_standard`，并增加按状态筛选（自制检查单列表页要用）；列表行给出最新版本的状态与生效版本号；专业与标准版本由检查项推出（全是自定义项时为空）。
5. 页面（两个新页面用平级文件名，不要放进 `checklists.vue` 的同名目录）：
   - `app/pages/items/custom-checklists.vue`：筛选条、表格、「新建检查单」对话框（名称＋来源单选：空白／从标准检查单引用（下拉选一张已生成的标准检查单）／复制自制检查单（下拉选一张））。地址带 `createFrom=<检查单标识>` 时自动打开对话框并预选来源。
   - `app/pages/items/custom-checklist-detail.vue`：头部、页签栏、版本下拉、只读检查项表格。
   - `app/layouts/default.vue`：「审计事项管理」下加「自制检查单」。
   - `app/pages/items/checklists.vue`：详情抽屉加「引用创建自制检查单」按钮（有 `checklist.custom.write` 才显示）。
6. 测试：
   - `test/custom-checklist-service.test.ts`（新建，服务层，专属库 `data/test-m1-custom-service.db`，先发布真实分册并生成标准检查单作为来源）。
   - `test/e2e-checklist.test.ts` 增补：新建（三种来源）→ 保存 → 读回 → 删除；403、401、400 的形态。

### 影响面

新增两个页面、三个接口与一个服务文件；标准检查单页多一个入口；侧栏多一项；`server/utils/http-errors.ts` 多一个共用映射函数，`server/utils/review-http.ts` 改为调用它（行为不变）。

### 对真实开发库意味着什么

本票不改开发库；自制检查单由用户在页面上创建。

### 不做

不做编辑器（工单 08）；不做审批、修订、停用（工单 09）；不做另存为模板（工单 10）；不提供检查单「说明」字段（表里没有列，需求未要求）。

## Comments
