# 01: 报告地基——权限码与配置种子、注册期管理、报告模板管理、输出参数配置页、编号接入、登记

**What to build:** 报告侧的地基（义务⑤⑥⑦⑧⑨⑩）：五个权限码与两个配置随种子装入（`report_workflow` 任务报告审核流程、`report_output` 输出参数默认值——登记后配置编码十三类）；注册期管理（新建、编辑、防重叠、active/historical）；报告模板管理（conformance（符合性报告）/task（任务）两类：创建、复制、修订、发布、停用、JSON（JavaScript 对象表示法）导入导出、校核说明——REPORT-01—03）；输出参数配置页（`app_setting` 版本化写入＋操作日志 `config.update`——仓库首个配置写入口，D8）；编号服务接入 AR（审计报告）种类键（既有键、只接入不扩 kinds）；对象类型与菜单登记。

**Blocked by:** 无（切片内）。

**风险级别：** 高风险（权限种子与配置装入——票面涉及权限；process-001 分级评审两轮收口）。

Spec: `.scratch/report-m4/spec.md`（「报告地基（工单 01）」「权限与菜单」「操作日志」「数据约定（跨工单）」、必列义务⑤⑥⑦⑧⑨⑩、待用户裁定 D2/D3/D8；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 权限码五个与角色矩阵（`report.template.manage`/`report.write`/`report.review`/`report.finalize`→质量审计管理人员；`report.export`→质量审计管理人员＋管理层/查询人员——D2/D3）随种子幂等并入；`permission-service.ts` 的 PERMISSIONS（权限码表）与中文名同步扩（写错编码类型检查会拦）（证据：种子幂等测试——真实库种子副本连跑两遍 NO-DIFF；服务层测试——无码角色调用写接口 403）
- [ ] 配置两个：`report_workflow`（单节点 review（审核），权限 `report.review`）、`report_output`（字体清单、水印四参、页面参数默认值）随种子装入修订号 1；`numbering` kinds 不扩（AR（审计报告）键自 M0（里程碑 0，地基）即有）（证据：种子幂等测试）
- [ ] 注册期管理（CR-01）：新建（编码唯一、名称、起止、目标标准版本限已发布、专业范围默认全部适用专业可收窄、公司信息）、编辑（未被报告引用时可改，已被引用只读——纠错另建新期）、active/historical；**期间重叠校验**（与既有各期含 historical 不重叠，服务层校验可读原因；`ck_period_range` 库层兜底）；创建/变更记业务事件（对象类型 `registration_period`）（证据：服务层测试——重叠被拒可读、起止倒挂被拒、引用后编辑被拒）
- [ ] 报告模板管理（REPORT-01—03）：两类模板的创建、复制（新编码草稿）、编辑（仅草稿）、修订（对已发布模板编辑生成新修订号草稿）、发布（同编码旧发布版自动转 historical——`uq_report_template_published` 单活跃兜底）、停用；章节配置存 `content_json`（必选章节八项沿规格，可调排序与显示）；`validation_note` 校核说明（界面文案明确「内部校核，非 IATA（国际航协）格式认证」）；模板动作记业务事件（对象类型 `report_template`）；JSON（JavaScript 对象表示法）导入导出带格式标记 `audit-report-template`、结构版本 1（导入校验结构、拒绝未知字段——EXPORT-06），导出另记操作日志（证据：服务层测试——修订成新版本、旧版自动 historical、重复发布被唯一索引挡、坏 JSON（JavaScript 对象表示法）导入 400 可读）
- [ ] 输出参数配置页（D8）：编辑 `report_output` 写新修订号（旧版自动转 historical（历史）——照 `app_setting` 版本化惯例）、修改记操作日志动作 `config.update`（对象＝配置编码 `report_output`）；页面只读登录即可、修改需 `report.template.manage`（证据：服务层测试——写入产生新修订、旧版 historical、日志行落库）
- [ ] 编号接入：取号函数对 AR（审计报告）种类可用（模式与分组键照规格「数据约定」编号条——唯一全列处、票面不复述；本票只做函数与测试，建单消费在工单 05）（证据：服务层测试——分组递增、宽度取 sequenceWidth（序号宽度））
- [ ] 模板适用版本（REPORT-01「记录来源和适用版本」）：创建/修订可记适用标准版本（`applicable_standard_version_id`，空＝不限）；CR（符合性报告）汇编时模板适用版本与注册期目标版本不一致给出提示、不拦截（提示落在工单 03 的汇编向导，取数判定归本票模板服务）（证据：服务层测试——不一致提示出现、一致时无提示、空视为不限）
- [ ] 登记：业务事件对象类型白名单十七→二十（`registration_period`、`report_template`、`audit_report`）；`file_link` 新增 `audit_report`（declaration（声明图片）/scan（扫描件）/attachment（材料附件）三用途）；`notification` 新增 `audit_report`；操作日志对象类型新增三类与动作 `config.update`；侧栏新增「符合性报告」「质量审计门户」两个一级菜单（门户菜单项本票只占位登记，页面 07/08 落地）（证据：登记处清单测试或类型检查通过）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M3（里程碑 3，整改闭环）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m4-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「报告地基（工单 01）」「权限与菜单」「操作日志」「数据约定（跨工单）」、必列义务⑤⑥⑦⑧⑨⑩、待用户裁定 D2/D3/D8、「字段撑不住、本切片不加列的七处」、「每张票的共同约定」（Further Notes）。
- `.scratch/rect-m3/spec.md` 的「权限与菜单」（六码矩阵与种子扩展先例——本票照此办理）与「数据约定（跨工单）」（事件白名单十七项的现状）；`.scratch/plan-m2/spec.md` 的「数据约定」编号条（`{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}` 模式与同源取数）。
- `server/db/schema.ts` 的 `registration_period`、`report_template`、`audit_report`（`ck_report_type_anchor` 等——本票只登记不写报告行）、`app_setting`（版本化）、`file_link`、`notification`、`operation_log`；`server/db/seed.ts`（幂等种子与 numbering 就地扩展先例）；`server/utils/permission-service.ts`、`numbering-service.ts`、`setting-service.ts`。

### 做法

1. 种子扩展（照 M3（里程碑 3，整改闭环）工单 01 的写法）：五码入角色矩阵、两配置装入修订号 1；幂等测试两遍 NO-DIFF。
2. 注册期服务 `server/utils/registration-period-service.ts`（新建）；模板服务 `server/utils/report-template-service.ts`（新建，含 JSON（JavaScript 对象表示法）导入导出）；输出参数写入口并入 `setting-service.ts` 或独立小函数（写新修订＋`config.update` 日志）。
3. 接口：注册期 CRUD（写接口 `report.template.manage`、闸在取 body 前）、模板 CRUD/发布/停用/导入/导出、输出参数读/写；报错走共用映射。
4. 页面：`app/pages/reports/templates.vue`（模板管理）、`app/pages/reports/output.vue`（输出参数配置）；`/reports/cr` 只放注册期维护区块（CR（符合性报告）本体在工单 03）——本票先落注册区块与空态。
5. 测试：`test/report-foundation.test.ts`（新建，服务层，专属库 `data/test-m4-foundation.db`）。

### 影响面

种子（五码、两配置）、两个新服务、编号接入、约十二个接口、两个新页面与侧栏两个一级菜单、登记五处扩展。不写任何报告行（`audit_report`/`report_assessment` 由工单 03/05 起）。

### 对真实开发库意味着什么

本票合并后需重跑种子（见规格 Further Notes）。注册期与模板数据由用户在页面创建，无脚本代写。

### 不做

- 只动票面列出的范围；不新增表、不改表结构；新增依赖仅限规格⑪条五件（本票可暂不安装——页面无图表与文档输出需求时留到工单 06/08）。
- 流程配置界面与多节点审批（SYS-03 延后）；配置变更日志通用体系（只有 `config.update` 一个动作留痕——D8）。
- 报告汇编、定稿、AR（审计报告）（工单 03—05）；门户页面（工单 07/08）。

## Comments

（窗口与评审记录用）
