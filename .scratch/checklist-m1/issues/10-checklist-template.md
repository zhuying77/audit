# 10: 检查单模板——建立、编辑、发布、停用与生成检查单

**What to build:** 需求 ITEM-17—ITEM-19 的模板。可新建（空白、从自制检查单另存、复制另一张模板）、编辑草稿的检查项、发布、停用；只有已发布的模板能用来生成检查单。从模板生成的检查单有独立身份与生命周期（草稿第 1 版），之后改模板不影响它。模板与计划的关系（预挂、执行前转成有效检查单）留给 M2（里程碑 2，计划与执行），本票只保证「已发布模板可查、可转成检查单」，并在页面上写明模板与有效检查单的区别。

**Blocked by:** 09（自制检查单的审批流程——生成的检查单要走它）。

Spec: `.scratch/checklist-m1/spec.md`（「检查单模板」一节、待用户裁定 D18—D20）

Category: enhancement
Status: ready-for-agent

- [ ] 新建三种来源都生成新模板：编号 TP（模板）-<三位序号>、修订号 1、草稿、种类 `custom_standard`；从自制检查单另存、复制另一张模板时，检查项（键、顺序、检查说明）照来源复制；另存时适用范围（标准版本、专业）取自来源（证据：服务层测试）
- [ ] 编辑草稿：可改名称与检查项，校验与自制检查单相同；已发布、历史、停用的修订不可编辑，得 400（证据：服务层测试）
- [ ] 「编辑已发布模板」＝以已发布修订为底、在同一编码下新建草稿修订（修订号加一），原发布修订保持已发布；该编码已有草稿修订时得 400（证据：服务层测试）
- [ ] 发布：草稿修订转 `published` 并记发布时间；同编码原发布修订转 `historical`；同编码始终最多一个已发布修订（库里有唯一索引）（证据：服务层测试）
- [ ] 停用：原因必填；该编码下已发布与草稿修订一并转 `inactive`；停用后不能再编辑、发布、生成检查单（证据：服务层测试）
- [ ] 生成检查单：只有已发布修订可用；生成种类 `custom_standard` 的新检查单（草稿第 1 版、检查项照搬、来源模板记为该修订）；之后修改并发布模板的新修订，已生成的检查单不变（证据：服务层测试）
- [ ] 业务事件的归属：模板自身的新建、保存、发布、停用记在模板上（对象类型 `checklist_template`）；生成检查单只记一条事件，挂在新生成的检查单上（对象类型 `checklist`、动作 `created`，快照里写来源模板的编码与修订号），模板自身不另记（证据：服务层测试）
- [ ] 查询接口：模板列表（按编码汇总：最新修订号与状态、已发布修订号、检查项数）、修订详情（含检查项）；写接口各有 400、403、401 的形态用例（证据：端到端用例）
- [ ] 权限：新建、编辑、发布、停用需 `checklist.template.manage`；生成检查单需 `checklist.custom.write`；读只要登录（证据：端到端用例）
- [ ] 页面 `/items/checklist-templates`（侧栏「审计事项管理」下加「检查单模板」）：列表（编号、名称、修订号、状态、检查项数、创建人、创建时间、发布时间）与行内动作（编辑、发布、停用、复制、编辑新修订、生成检查单），顶部「新建模板」；编辑在抽屉里做，复用工单 08 的编辑器组件（证据：冒烟清单）
- [ ] 页面写明模板与有效检查单的区别：模板不能直接下发执行，须先生成检查单并审批生效（证据：读页面文案）
- [ ] 自制检查单详情页提供「另存为模板」（有模板权限才显示），可另存任一版本（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「检查单模板」一节、待用户裁定 D18—D20；`docs/design/database-design.md` 6.1 节。
- 需求说明书 8.5 节 ITEM-17—ITEM-19、7.1 节 PLAN-04 与 PLAN-06（计划侧怎么用模板，只为知道落点在哪）。
- `server/db/schema.ts` 的 `checklist_template`、`checklist.source_template_id`、`plan_checklist.template_id`。
- 工单 07—09 的服务（校验函数、检查项读写形状、新建检查单的函数）、共用的报错映射、接口与编辑器组件。

### 做法

1. 服务 `server/utils/checklist-template-service.ts`（新建）：`createTemplate`、`saveTemplateDraft`、`publishTemplate`、`disableTemplate`、`instantiateTemplate`、`listTemplates`、`getTemplateRevision`。检查项校验与键规则复用工单 07 抽出的函数，不复制粘贴。
2. 存储：
   - 模板的种类字段 `kind` 取 `custom_standard`——本切片只做自制检查单模板，表约束允许的另两个值（`standard`、`internal`）不用。导出文件原样带出这个值（工单 11）。
   - `content_json`：`{ structureVersion: 1, items: [...] }`，检查项形状同检查单。
   - `applicable_scope_json`：`{ standardVersionCode, disciplineCodes }`，由检查项推出；没有标准项时两者为空。
   - 自定义项的键沿用 C:<序号>。生成检查单时键照搬；新检查单之后新增的自定义项，从照搬来的最大序号之后继续编号。
3. 接口（新建目录 `server/api/checklist-templates/`，七个文件）：
   - `GET /api/checklist-templates`：按编码汇总的列表。只列已发布修订的那个查询（供计划预挂）等工单 11 做落点核对时再加，本票没有页面用它。
   - `POST /api/checklist-templates`，请求体 `{ name, source?: { type: 'checklist' | 'template', id, revisionNo? }, asNewRevision? }`（来源用 `type` 区分，免得与模板自己的种类字段 `kind` 混淆）。`asNewRevision` 为真时在来源模板的编码下建下一修订号（验收第 3 条），否则新编码。
   - `GET /api/checklist-templates/[id]`（修订详情，含检查项）、`PUT /api/checklist-templates/[id]`（保存草稿）。
   - `POST /api/checklist-templates/[id]/publish`、`POST /api/checklist-templates/[id]/disable`（请求体 `{ reason }`，效果作用于整个编码）、`POST /api/checklist-templates/[id]/instantiate`（请求体 `{ name }`，返回新建的检查单）。
4. 页面 `app/pages/items/checklist-templates.vue`（新建）：
   - 筛选条（关键词）、表格、顶部「新建模板」对话框（名称＋来源单选：空白／从自制检查单另存（下拉选一张与版本）／复制模板（下拉选一张））。
   - 编辑抽屉：名称、只读的适用范围（标准版本、专业）、检查项编辑器组件、「保存草稿」「发布」。已发布修订的「编辑」走「新建修订」。
   - 「生成检查单」弹出名称输入，成功后跳到该自制检查单的详情页。
   - 页头说明：模板是可复用的检查项集合，不能直接下发执行；要用于审计，须先生成检查单并审批生效。
5. 侧栏 `app/layouts/default.vue` 加「检查单模板」；自制检查单详情页 `app/pages/items/custom-checklist-detail.vue` 加「另存为模板」。
6. 测试：
   - `test/checklist-template-service.test.ts`（新建，服务层，专属库 `data/test-m1-tpl-service.db`）。
   - `test/e2e-checklist.test.ts` 增补：另存 → 编辑 → 发布 → 生成检查单 → 修改模板并再发布 → 已生成的检查单不变；403、401、400 的形态。

### 影响面

新增模板的服务、接口目录与页面；侧栏多一项；自制检查单详情页多一个入口。

### 对真实开发库意味着什么

本票不改开发库；模板由用户在页面上创建。

### 不做

导入导出与落点查询（工单 11）；模板删除（只有停用）；标准检查单与内审检查单的模板；模板审批；计划预挂的界面与逻辑（M2（里程碑 2，计划与执行））。

## Comments

- 2026-11-25 用户裁定（编排会话转达，decision-log process-001 第 2 条）：本票移至 M2（里程碑 2，计划与执行）开工首单元；Status 保持 ready-for-agent，票面内容不改。
