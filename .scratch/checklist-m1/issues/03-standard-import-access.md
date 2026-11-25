# 03: 标准导入写接口的权限校验与操作人留痕

**What to build:** 标准导入的上传、校核、发布、交叉校验，现在任何能登录的人都能做；留痕里写的又是固定的「演示账号」（需求 ITEM-07 要求记录导入人员）。本票用权限码 `standard.import.write` 在接口层拦住七个写接口（没权限 403、没登录 401），只读接口维持只要登录；新的上传与校核把当前用户记进身份列、姓名列写他的姓名，存量不回填；页面上的上传、校核、发布按钮按权限显示，标准导入菜单本身不隐藏。标准导入链的业务规则（解析、查重、校核规则、发布事务）不改；变的只有接口层多一道权限校验，以及写入时取操作人的取值。

**Blocked by:** 02（角色权限数据与权限判定服务）。

Spec: `.scratch/checklist-m1/spec.md`（「按人授权」一节的标准导入接口清单、「菜单访问」一节、待用户裁定 D2、D8、D21、D24）

Category: enhancement
Status: ready-for-agent

- [ ] 七个写接口在接口层校验 `standard.import.write`：没有这个权限的审计员调用每一个都得 403 并带可读原因，未登录 401；演示管理员照常（证据：端到端用例，七个接口各一条）
- [ ] 只读接口只要登录：批次详情、逐条解析结果、差异报告、发布预览、校核台的两个读取接口、条款库查询与派生视图——审计员与演示管理员都能读（证据：端到端用例）
- [ ] 标准导入链的规则分支不改：解析、查重、校核规则、发布事务的代码没有改动，服务层只多了「写入时取传入的操作人」（证据：读差异）
- [ ] 新上传的批次：`importer_user_id` 是当前用户的标识，`importer` 是他的姓名（证据：端到端用例，查库核对两列）
- [ ] 新的校核写入（保存修正、处置残余、确认一条、批量确认）：被改到的条款行 `reviewer_user_id` 是当前用户的标识，`reviewer` 是他的姓名；批量确认只改它确认的那些行（证据：端到端用例，查库核对）
- [ ] 客户端伪造的导入人照旧被忽略（证据：既有端到端用例照过）
- [ ] 直接调用服务函数、不传操作人时，留痕仍是「演示账号」、身份列为空（证据：既有的服务层与端到端用例照过，另补一条断言钉住这一点）
- [ ] 存量不回填：没有任何回填逻辑，既有批次与条款行的导入人、校核人不变（证据：读代码）
- [ ] 页面显示：导入页与校核台的「导入人」「校核人」对新数据显示真实姓名，存量数据仍显示「演示账号」；显示逻辑本身没有改（证据：冒烟清单）
- [ ] 没有 `standard.import.write` 的人进标准导入页与校核台：看不到上传、保存修正、处置残余、确认、批量确认、发布、交叉校验的按钮，页面顶部有一句说明；只读内容照常可看；有权限的人与现在一样（证据：冒烟清单）
- [ ] 侧栏「标准导入」菜单不按权限隐藏；服务端校验不依赖按钮是否显示（证据：冒烟清单与端到端 403 用例）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「按人授权」一节（标准导入接口分两类的那一段）、「菜单访问」一节、待用户裁定 D2、D8、D21、D24、「每张票的共同约定」。
- 窗口 2026-11-25 放宽后的约束：标准导入链的业务逻辑不动；允许且要求的是接口层接权限、新的写入点记当前用户、页面上与现状不符的说法改掉；不新增表、不改表结构。
- `server/utils/permission-service.ts`（工单 02 的产物）；`server/utils/import-service.ts` 的 `importDocx`、`server/utils/review-service.ts` 的 `recordReview` 及调用它的四个函数；`server/db/schema.ts` 里 `import_batch.importer_user_id`、`import_item_result.reviewer_user_id` 两列。
- 页面：`app/pages/items/import.vue`、`app/pages/items/import-review.vue`。
- 测试：`test/e2e-standard-import.test.ts`（断言导入人、校核人的几处）、`test/import-archive-recovery.test.ts`（直接调 `importDocx` 的服务层测试）。

### 做法

1. 接权限。七个写接口文件的开头各加一行 `const user = requirePermission(event, 'standard.import.write')`：
   - 上传：`server/api/import/upload.post.ts`
   - 保存修正：`server/api/import/batches/[id]/review/[itemId].patch.ts`
   - 处置残余：`server/api/import/batches/[id]/review/[itemId]/residuals.post.ts`
   - 确认一条：`server/api/import/batches/[id]/review/[itemId]/confirm.post.ts`
   - 批量确认：`server/api/import/batches/[id]/review/confirm-batch.post.ts`
   - 发布：`server/api/import/batches/[id]/publish.post.ts`
   - 交叉校验：`server/api/standard/pdf-check.post.ts`——它不落库、不落盘，但属于导入作业且要向服务器上传文件，一并拦截。

   这份清单已对照 `server/api/import/` 与 `server/api/standard/` 下的全部文件核过。开工时再核一遍：凡是会改变库或存档的接口都要接入；只读的（批次详情、逐条解析结果、差异报告、发布预览、校核台的两个读取接口、条款库查询与派生视图）不接；批次原件下载已由工单 02 接入另一个权限码，不重复加。
2. 记操作人。只改写入时取什么值，不改流程：
   - `importDocx` 的 `options` 增加 `importerUserId`，插入批次时写进 `importerUserId`；`options.importer`（姓名）本来就有。上传接口把当前用户的标识与姓名传进去。不传时保持现状（姓名「演示账号」、身份列为空）——只有直接调用服务函数的测试会走到这里，上传接口一律传入当前用户。
   - `review-service.ts`：`recordReview` 写入的校核人不再取常量，改取传入的操作人，并把 `reviewerUserId` 一并写上；`saveRevision`、`disposeResidual`、`confirmItem`、`confirmMany` 各增加一个可选的操作人参数（姓名与标识），一路传到 `recordReview`；处置残余时写进处置记录的「经手人」同样取它。四个校核接口把 `requirePermission` 返回的当前用户转成操作人传进去。不传时保持现状。
   - 存量不回填。发布与覆盖发布的操作人在批次表里没有身份列可记，工单 05 把它记入操作日志。
3. 页面：
   - 两个页面的受控按钮按 `auth.can('standard.import.write')` 显示；没有权限时在页面顶部显示「标准导入的上传、校核与发布需质量审计管理人员权限」。
   - 「导入人」「校核人」的显示逻辑不改——它们显示的就是姓名列，新数据自然是真实姓名。
   - 侧栏不动：规格的菜单访问表里标准导入登录即可（理由见待用户裁定 D24）。
4. 测试（写进 `test/e2e-standard-import.test.ts`，不新增端到端文件）：
   - 既有断言里的「演示账号」（导入人、校核人，共约五处）改成登录账号的姓名「演示管理员」。
   - 换成审计员会话：七个写接口各一条 403；只读接口各一条 200。
   - 查库核对身份列与姓名列：上传后看批次行，四类校核写入后看条款行；批量确认只动被确认的行。
   - `test/e2e-demo-login.test.ts`：演示管理员的权限清单含 `standard.import.write`，审计员的不含。

### 影响面

七个接口文件、两个服务文件里写入时的取值、两个页面的按钮显隐与一句说明文字；既有端到端测试里约五处断言。解析、查重、校核规则、发布事务不改。

### 对真实开发库意味着什么

本票不改开发库。合并后：存量批次的导入人、校核人仍是「演示账号」；新上传、新校核的数据显示真实姓名。开发库没重跑种子时没有人持有 `standard.import.write`，标准导入的上传、校核、发布、交叉校验一律 403 并提示重跑种子——登录、查看批次、查看条款不受影响。

### 不做

不回填存量；不加发布人身份列（表里没有列；记入操作日志在工单 05）；不改标准导入的业务规则与只读接口；不隐藏标准导入菜单。

## Comments
