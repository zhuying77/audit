# 05: 标准检查单受控化（生成、版本与页面）

**What to build:** 标准检查单页现在是按已发布条款现算的只读视图，没有检查单的身份与版本，M2（里程碑 2，计划与执行）无对象可挂。本票做一个幂等的「生成/更新标准检查单」动作：已发布标准的每个（专业, 子部分）生成一张标准检查单（第 1 版直接生效，检查项为该组全部条款）；标准更新后同一张检查单出新版本、旧版转历史。标准检查单页改读受控检查单（显示版本与状态），有权限的人可以点生成。顺带把检查单的读模型（列表、详情、版本、检查项）建起来，后面几张票共用。

**Blocked by:** 02（角色权限数据）。

Spec: `.scratch/checklist-m1/spec.md`（「标准检查单」一节、「数据约定」、待用户裁定 D12—D14）

Category: enhancement
Status: ready-for-agent

- [ ] 生成：已发布标准的每个（专业, 子部分）各一张标准检查单——种类 `standard`、编号「专业码 子部分码」、名称取子部分标题、分组键「专业码|子部分码」；第 1 版状态 `effective`，检查项为该组全部条款、按编号自然序、键 `S:<条款编号>`、适用范围记标准版本、专业与子部分（证据：服务层测试）
- [ ] 真实组织分册：发布后生成 22 张、检查项合计 77 条，与派生接口 `/api/standard/checklists` 的分组与条数逐组一致（证据：端到端用例；22 与 77 取标准导入工单 05（T5）的已知数字与 Python 基准）
- [ ] 幂等：重复生成不新增检查单、不新增版本、不新增事件（证据：服务层测试）
- [ ] 换版：某子部分的条款组成变了（新增或替换条款）→ 该检查单生成下一修订号并生效，原生效版本转 `historical`，记业务事件；组成没变的检查单不动（证据：服务层测试）
- [ ] 一次生成在一个事务里：中途出错全部回滚，不留半截（证据：服务层测试）
- [ ] 标准检查单只读：没有编辑它的接口；同一检查单始终只有一个生效版本（证据：读代码与测试）
- [ ] 查询接口：检查单列表（按种类、专业、标准版本、关键词筛选；可按某条条款查「引用了它的检查单」）、详情（含版本清单）、某版本的检查项（条款编号、英文原文、性质、标记、检查说明）（证据：端到端用例，含未登录 401、入参不合法 400、不存在 404）
- [ ] 生成接口 `POST /api/checklists/standard/sync` 需 `standard.checklist.sync`：审计员 403、未登录 401（证据：端到端用例）
- [ ] 页面 `/items/checklists`：列表显示版本与状态；顶部显示「已发布标准 N 组 / 已生成 M 张 / 待生成或需更新 K 张」与生成按钮（无权限的人看不到按钮，看到一句说明）；空库时提示尚未生成；详情抽屉显示头部（检查单编号、名称、专业、子部分、标准版本、版本号、生效时间）与检查项，点检查项能看条款详情（审计行动、指导材料等关联要求）（证据：冒烟清单）
- [ ] T5 的两个派生接口与事项清单页不变（证据：`test/item-library-query.test.ts` 照过）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- 规格的「标准检查单」一节、「数据约定」、「M2（里程碑 2，计划与执行）的落点」、待用户裁定 D12—D14。
- `server/utils/item-library-service.ts`（组单派生 `listChecklistGroups`——只读，本票复用、不修改）、`server/api/standard/checklists.get.ts`、`app/pages/items/checklists.vue`。
- `server/db/schema.ts` 的 `checklist`、`checklist_version`、`checklist_item`、`business_event`、`audit_item`。
- `server/utils/permission-service.ts`、`server/utils/http-errors.ts`、`server/utils/review-http.ts`（报错映射的既有写法，照着另写一份，不改它）。
- 测试参照：`test/item-library-query.test.ts`（发布真实分册的数据准备）、`test/publish-diff-pdf.test.ts`（在测试里直接调发布服务）。

### 做法

1. 读模型 `server/utils/checklist-query-service.ts`（新建），后面几张票共用：
   - `listChecklists`：每行带编号、名称、种类、检查单状态、最新修订号与状态、生效修订号、检查项数（生效版本的）、标准版本、专业码清单。筛选：种类、专业、标准版本、关键词、状态、`selectable`（在用且有生效版本——供计划预挂）、`standardItemId`（引用了某条条款的检查单——给条款详情的「关联检查单」留落点，本票只做接口不做页面）。本票只需支持种类 `standard`，但字段形状一次定好。
   - `getChecklistDetail`（含版本清单）、`listChecklistVersions`、`listVersionItems(versionId)`（标准项关联 `audit_item` 取条款编号、英文原文、性质、标记；自定义项取中英文正文；都带检查说明）。
2. 生成服务 `server/utils/standard-checklist-service.ts`（新建）：`syncStandardChecklists(db, actor, now)`，整个函数在一个事务里：
   - 用 `listChecklistGroups` 取已发布条款的分组——与发布摘要、T5 派生视图同一口径。
   - 每个（专业, 子部分）确定当前标准版本：有多个已发布版本时取版本编号自然序最大者。
   - 按分组键找检查单，没有就建（种类 `standard`、状态在用、创建人记操作人）。
   - 目标组成＝该组全部条款（按编号自然序）。与当前生效版本逐项比较（键、顺序、引用的条款标识）：没有版本 → 建第 1 版并生效；相同 → 不动；不同 → 建下一修订号并生效，原生效版本转 `historical`。
   - 每次新建或换版记一条业务事件：对象类型 `checklist`、动作用 `generated` 或 `standard_updated`，快照里写修订号、标准版本、新增与移除的条款编号。
   - 返回新建数、换版数、未变数。
3. 接口（新建目录 `server/api/checklists/`）：
   - `GET /api/checklists`、`GET /api/checklists/[id]`、`GET /api/checklists/[id]/versions/[revision]/items`、`GET /api/checklists/[id]/versions`、`GET /api/checklists/standard/status`（已发布标准的分组数、已生成数、待生成或需更新数）、`POST /api/checklists/standard/sync`。
   - 入参不合法 400、不存在 404，原因放响应体 `message`；映射另建一个本模块的文件（如 `server/utils/checklist-http.ts`）。
   - 路由注意：`/api/checklists/standard/…` 是静态段，`/api/checklists/[id]` 是参数段。实现后用端到端用例确认前者不被后者接走。
4. 页面 `app/pages/items/checklists.vue`：
   - 数据源从派生接口换成 `/api/checklists?kind=standard`；列加「版本」「状态」。
   - 顶部汇总条与「生成/更新标准检查单」按钮：`auth.can('standard.checklist.sync')` 为真才显示；否则显示「生成标准检查单需质量审计管理人员权限」。没有受控检查单时提示「已发布标准 N 组尚未生成」。
   - 详情抽屉改读受控版本的检查项，头部显示检查单编号、名称、专业、子部分、标准版本、版本号、生效时间；检查项行给一个「条款详情」入口，数据取既有接口 `GET /api/standard/items/[id]`（对应需求 ITEM-10 的「关联要求」）；脚注改写（不再是「现算的只读视图」）。
5. 测试：
   - `test/checklist-standard-service.test.ts`（新建，服务层，专属库 `data/test-m1-std-service.db`）：先在测试里发布真实分册（做法参照上面两个测试文件），覆盖验收第 1—6 条。
   - `test/e2e-checklist.test.ts`（新建，端到端，专属库 `data/test-m1-checklist.db`，装种子、真实登录）：发布真实分册 → 生成 → 核对 22 张与 77 条 → 与派生接口逐组比对 → 权限 403 与未登录 401 → 再生成一次结果不变。后面的工单都往这个文件里增补。

### 影响面

标准检查单页（数据源与外观变了）；新增 `server/api/checklists/` 目录与两个服务文件。不碰标准导入链的代码，只调用它的只读派生函数。

### 对真实开发库意味着什么

本票不改开发库。合并后标准检查单页一开始是空的（带提示），由用户以演示管理员登录点一次「生成/更新标准检查单」即可，不需要脚本。

### 不做

不做标准检查单的编辑与停用；不处理某子部分在新标准版本里消失的情形（该检查单保留原版本，留待真实换版场景）；不做自动触发——不在发布事务里生成，也不在服务启动时生成（待用户裁定 D12）。

## Comments
