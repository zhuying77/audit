# 11: 检查单模板——导入导出、落点查询与全链串联

**What to build:** 三件事收尾。其一，模板的 JSON（JavaScript 对象表示法）文件导出与导入（需求 ITEM-17）：导出是本切片新增的「导出」入口，服务端校验权限并记操作日志（需求 SYS-04、EXPORT-04）；文件带格式标记、结构版本号与种类，导入时不把它当别的数据（EXPORT-06）。其二，给后面的切片留的三个查询在这里落地并核对：可供计划预挂的有效检查单与已发布模板（M2（里程碑 2，计划与执行））、引用了某条条款的检查单（需求 ITEM-04 的「关联检查单」）——前面的票里没有页面用它们，所以留到这里一起做。其三，用一条端到端用例把整个切片串起来。

**Blocked by:** 10（检查单模板）、05（操作日志——导出要记日志）。

Spec: `.scratch/checklist-m1/spec.md`（「检查单模板」一节、「M2（里程碑 2，计划与执行）的落点」、待用户裁定 D20）

Category: enhancement
Status: done

- [ ] 导出：`GET /api/checklist-templates/[id]/export` 返回 JSON（JavaScript 对象表示法）附件，带 `format: 'audit-checklist-template'`、`version: 1` 与模板的种类 `kind: 'custom_standard'`；标准项按「条款编号＋标准版本」写，不带库内标识；需 `checklist.template.manage`（无权 403、未登录 401）；成功写操作日志 `template.export`（证据：端到端用例）
- [ ] 导入：`POST /api/checklist-templates/import` 校验格式标记、结构版本号、名称、种类（只认 `custom_standard`）、条款能否在本库解析、是否同一标准版本、自定义项正文；任何一项不符整体拒绝（400），原因逐条列出；成功生成新草稿模板（新编号、修订号 1），记业务事件；需 `checklist.template.manage`（证据：端到端用例，每条规则一个被拒的用例）
- [ ] 导出再导入：新模板的名称、种类与检查项（来源、条款编号、顺序、检查说明、自定义项正文）与原模板一致（证据：端到端用例）
- [ ] 页面：模板列表的「导出」「导入模板」入口；导入由页面读取文件后提交，文件不入存档；文件不是合法的 JSON（JavaScript 对象表示法）时页面给出提示（证据：冒烟清单）
- [ ] 落点查询三个：`GET /api/checklists?selectable=true` 只返回在用且有生效版本的检查单；`GET /api/checklists?standardItemId=<条款标识>` 只返回引用了该条款的检查单；`GET /api/checklist-templates?published=true` 只返回已发布修订（标识、编码、修订号、名称、检查项数、标准版本、专业、发布时间）（证据：端到端用例）
- [ ] 全链串联用例通过：发布真实分册 → 生成标准检查单 → 引用创建自制检查单 → 编制 → 提交 → 审批生效 → 另存为模板 → 发布 → 生成检查单 → 导出 → 导入；过程中逐项核对三个落点查询的结果（证据：端到端用例）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「检查单模板」一节、「M2（里程碑 2，计划与执行）的落点」、待用户裁定 D20、「每张票的共同约定」。
- 需求说明书 15.3 节 EXPORT-04 与 EXPORT-06；原型 `prototype/assets/sms-frame.js` 里模板导出的文件形状（`format: 'audit-checklist-template'`、`version: 1`）——文件的外层标记沿用原型，内容按本票。
- 工单 05 的 `server/utils/operation-log-service.ts`；工单 06 的读模型（`listChecklists`）；工单 10 的模板服务与页面。

### 做法

1. 导出文件形状：
   - 外层：`{ format: 'audit-checklist-template', version: 1, template: { name, kind, applicableScope, items }, exportedAt, exportedBy }`，其中 `kind` 就是模板的种类字段，本切片恒为 `custom_standard`。
   - 检查项：标准项 `{ itemKey, sourceType: 'standard', standardItem: { code, versionCode }, checkInstruction }`；自定义项 `{ itemKey, sourceType: 'internal', requirementText, requirementTextEn, checkInstruction }`。
2. 导出接口 `server/api/checklist-templates/[id]/export.get.ts`：先 `requirePermission(event, 'checklist.template.manage')`，记 `template.export`，再以附件返回（响应头 `Content-Disposition`，文件名 `<编码>-template.json`；中文名的编码方式照批次原件下载接口的写法）。
3. 导入接口 `server/api/checklist-templates/import.post.ts`：请求体就是文件的 JSON（JavaScript 对象表示法）。校验与建模板放进模板服务的一个函数里；校验不通过时把全部原因汇总成一条 400（原因用「；」连接放响应体 `message`，同时在响应体 `data.errors` 里给清单）。条款按「条款编号＋标准版本」在本库的已发布条款里解析，解析不到就拒绝。
4. 落点查询（改读模型与模板列表接口，各加一个筛选参数）：
   - `listChecklists` 增加 `selectable`（检查单在用且有生效版本）与 `standardItemId`（生效版本里引用了该条款的检查单）。
   - 模板列表接口增加 `published=true`（只返回已发布修订）。
   - 这三个查询在 M1（里程碑 1，检查单）里没有页面消费，只由本票的端到端用例核对；M2（里程碑 2，计划与执行）与条款详情的「关联检查单」到时直接用。
5. 页面 `app/pages/items/checklist-templates.vue`：行内「导出」用下载链接；「导入模板」按钮弹出文件选择（只收 `.json`），页面读出文本、解析后提交，成功后刷新列表。
6. 测试（增补进 `test/e2e-checklist.test.ts`）：导出文件的形状与权限；导入的各条拒绝规则；导出再导入的往返一致；三个落点查询；全链串联。

### 影响面

模板页面多两个入口；模板服务多导入导出两个函数；两个新接口；读模型与模板列表各多筛选参数。

### 对真实开发库意味着什么

本票不改开发库。

### 不做

不导出检查单（只导出模板）；不做 Excel（表格软件格式）或 PDF（便携文档格式）导出；不保存导入的源文件；不做离线文件的导出与回传（属 M2（里程碑 2，计划与执行））。

## Comments

- 2026-11-25 用户裁定（编排会话转达，decision-log process-001 第 2 条）：本票移至 M2（里程碑 2，计划与执行）开工首单元；Status 保持 ready-for-agent，票面内容不改。

- 2026-11-26 0x:xx **模板单元实施交付**（与工单 10 同一实施＋评审单元，完整记录见工单 10 的 Comments；本票只记本票特有内容）：typecheck（类型检查）退出码 0；`npm run test` 19 个文件 365 项全过（+20 项里本票相关：导出文件形状与操作日志、导入七条拒绝规则与往返一致、三个落点查询、全链串联——都在 `test/e2e-checklist.test.ts` 22 项与服务层 14 项内）。新文件：`server/api/checklist-templates/[id]/export.get.ts`（导出附件＋记 `template.export` 操作日志）、`server/api/checklist-templates/import.post.ts`（校验与建模板在模板服务的 `importTemplate`）。路由先后实证：`/api/checklist-templates/import`（静态段）与 `/api/checklist-templates/[id]`（参数段）并存，import 按本路由响应（先例 `/api/checklists/standard`）。
  **替用户先做的取舍（实现细节级，未登延后账本）**：①导出动作目标——页面行内「导出」优先指向已发布修订（无已发布修订时最新修订）；接口本身对任何修订都可导出（票面未限制，草稿模板也能导出留档）。②导出文件名 `<编码>-template.json`（编码 TP（模板）-数字 本就是 ASCII（美国信息交换标准代码），响应头写法照批次原件下载接口）。③导入的逐条原因清单放响应体 `data.errors`（服务层 TemplateRejected 携带、接口层组装；请求错误的 `data` 是整个响应体，页面取 `.data.data.errors` 展示）。④「混用多个标准版本」的拒绝用例在端到端层做不了（端到端库只有 Ed18R1 一个已发布版本、构造不出两个都能解析的版本），由服务层用例覆盖——服务层在测试库里直接补了一个第二版条款行构造混版文件；端到端覆盖其余六条规则（格式标记、结构版本号、名称、种类、条款解析不到、自定义项正文）各一个被拒用例＋多项不符时清单与「；」连接。⑤导入的自定义项键：合法的 C（自定义）:<序号> 照搬（键空间基准取文件自身的自定义键），缺键的按序新分配——保证导出再导入键不变。⑥操作日志 `template.export` 的详情记模板编码与修订号。
  **页面无头冒烟清单（本票部分）**：①模板列表行内「导出」为下载链接（指向已发布修订的 export 接口）；顶部「导入模板」按钮只在持模板维护权时显示。②导入由页面读取 `.json`（JavaScript 对象表示法）文件后提交（文件不入存档，D20）；文件选择器交互无头环境不支持选文件，非法 JSON（JavaScript 对象表示法）的页面提示与服务端逐条拒绝由端到端钉住、攒人工走查。③三个落点查询无页面消费（票面口径：M1 无页面用它们），端到端逐项核对——`selectable=true` 只返回在用且有生效版本的检查单（标准 22 张全在、草稿单不在、参数不合法 400）；`standardItemId=` 只返回生效版本引用该条款的检查单（ORG（组织）1.1 与引用它的自制单在、无关条款空集）；`published=true` 只返回已发布修订（标识、编码、修订号、名称、检查项数、标准版本、专业、发布时间；同名的草稿模板不在列）。④全链串联用例通过：发布真实分册（文件开头数据准备）→ 生成标准检查单 → 引用创建自制检查单 → 编制 → 提交 → 审批生效 → 另存为模板 → 发布 → 生成检查单 → 导出 → 导入，过程中逐项核对三个落点查询（生效前后 selectable 总数变化、published 落点发布前后对比、standardItemId 命中、生成单未生效不在 selectable）。
- 2026-11-26 01:5x **R07 处置补充**（窗口）：评审「越界」发现导入多了一条票面外规则——「检查项至少一项」否则拒绝；**保留**（空模板无法生成有意义的检查单、一行守卫属最简可回退），记为本票取舍⑦（实现细节级）。同批处置明细见 `.scratch/plan-m2/reviews/R07-review.md` 的 Comments。
- 2026-11-26 02:2x **关票**：与工单 10 同一实施＋评审单元（完整评审记录见工单 10 与 .scratch/plan-m2/reviews/R07-review.md、R08-review.md）；R07 处置补充（取舍⑦）与本票交付记录见上。关票前独立验证同工单 10。
