# 01: 报告地基——权限码与配置种子、注册期管理、报告模板管理、输出参数配置页、编号接入、登记

**What to build:** 报告侧的地基（义务⑤⑥⑦⑧⑨⑩）：五个权限码与两个配置随种子装入（`report_workflow` 任务报告审核流程、`report_output` 输出参数默认值——登记后配置编码十三类）；注册期管理（新建、编辑、防重叠、active/historical）；报告模板管理（conformance（符合性报告）/task（任务）两类：创建、复制、修订、发布、停用、JSON（JavaScript 对象表示法）导入导出、校核说明——REPORT-01—03）；输出参数配置页（`app_setting` 版本化写入＋操作日志 `config.update`——仓库首个配置写入口，D8）；编号服务接入 AR（审计报告）种类键（既有键、只接入不扩 kinds）；对象类型与菜单登记。

**Blocked by:** 无（切片内）。

**风险级别：** 高风险（权限种子与配置装入——票面涉及权限；process-001 分级评审两轮收口）。

Spec: `.scratch/report-m4/spec.md`（「报告地基（工单 01）」「权限与菜单」「操作日志」「数据约定（跨工单）」、必列义务⑤⑥⑦⑧⑨⑩、待用户裁定 D2/D3/D8；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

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

### 中断与接手记录（2026-11-28，如实分段）

- **实施子代理于 09:24 撞周/月用量上限中断**（限额 2026-12-03 18:01 重置）——中断点在「修复测试文件中发现的问题」阶段：实现与新测试文件已完整（`test/report-foundation.test.ts` 30 项单跑全过、typecheck（类型检查）退出码 0），但未跑全量回归、未做冒烟、未留 Comments。**实施者未留下取舍清单与冒烟断言清单**——按「不代拟中断者的取舍」纪律，偏差交 R04（第 4 轮）评审识别后如实记录；下方「窗口核对后补记的取舍」为窗口核对差异后的**事实性记录**（非代拟理由）。
- **窗口接手补完**（「中断接手流程」）：①全量回归——首轮 13 项失败（7 个文件）全部为登记数量/清单断言随 M4（里程碑 4，报告）现实更新型（配置十一→十三、权限码十八→二十三、日志动作十→十三、事件白名单十七→二十、通知对象＋`audit_report`、`listPublishedVersions`〔已发布版本清单〕附行标识），逐处更新后 **37 个文件 811 项全过**（基线 781，＋30）、typecheck（类型检查）退出码 0；②真实库一族 md5（信息摘要）前后一致（`a7c21e01…`）；③隔离库独立端口 3920 探针 16 项全过——未登录 401、审计员 403（可读权限名）、注册期创建/重叠被拒（提示撞期编码与区间）/倒挂被拒、模板空白建（RT（报告模板）-001）→发布→修订（POST＋source＋asNewRevision；PUT（整体改）编辑已发布版被 400 挡——正确）→再发布→旧修订 historical（历史）、坏 JSON（JavaScript 对象表示法）导入 400（格式标记不合法）、输出参数读取（修订 1 默认值）→全量写入出修订 2、`config.update` 日志行落库（result=success）、三页面（`/reports/templates`、`/reports/output`、`/reports/cr`）均 200；④窗口直改机械遗留三处「微软文字格式」→「微软文字处理格式」（permission-service、operation-log-service、output.vue；历史四处〔archive-file-service×2、import-service、items/import.vue〕系 M3（里程碑 3，整改闭环）及更早时代所写，记入里程碑末清扫清单不动）。探针服务按 PID（进程标识符）31492 终止、探针库已清。

### 窗口核对后补记的取舍（事实性记录，非实施者自述）

1. 侧栏「审计报告管理」菜单项与「质量审计门户」一级菜单**本票不加**（等工单 05/07 页面落地时加，避免死链）——规格「门户菜单项本票只占位登记」按此口径落地。
2. 输出参数写入要求**完整取值**（fonts〔字体〕＋watermark〔水印〕＋page〔页面〕三段齐全才收，部分提交 400 可读）——页面整表单提交，不做部分合并。
3. 模板清单接口**按编码分组**（每码一行，带 latestRevisionNo〔最新修订号〕/latestRevisionStatus/publishedRevisionId〔已发布修订标识〕等字段），修订明细走 `[id]` 详情。
4. `listPublishedVersions`（已发布版本清单）附带行标识 id（注册期/模板表单提交用），既有消费方只读 code/name 不受影响（item-library-query 断言随更新）。
5. `config.update` 日志行的对象配置编码记在 detailsJson（详情），清单投影的 objectType 为空。

### 关票记录（2026-11-28）

- **R06（第 6 轮）微确认两轴通过**（规范轴「全部到位」、规格轴「到位＋一致」），链条 R04（第 4 轮）有条件通过＋处置（4bd3afa）→ R05（第 5 轮）有条件通过＋处置（07267c8）→ R06 通过——按 v0.4（第 4 版）分级计数达成高风险两轮（「有条件通过」不重置计数）；票面置 done。
- 评审全程：R04 首审（规范轴零硬违规＋六判断题、规格轴两缺失＋四存疑、零越界）→ R05 复轮（唯一必改＝R04 判断题1 处置失实的补改与勘误）→ R06 微确认。**编号勘误**：设计线 R01—R03 已占用，实施首审曾误标 R01、全量更正为 R04（state.md 2026-11-28 勘误条）。
- 留档不阻塞：①门户与「审计报告管理」菜单随工单 05/07 落地（避免死链——R04 缺失②留档、R05 规格轴接受）；②端到端 401/403 断言工单 09 统一对号；③`config.update` 的 objectType 取舍 5 留档（工单 09 登记核对的定夺）；④历史四处「微软文字格式」（archive-file-service×2、import-service、items/import.vue——M3 及更早时代）入里程碑末清扫清单。
- 取舍登账（待窗口汇总延后账本）：窗口补记五条（工单 Comments「窗口核对后补记的取舍」）＋ R05 处置两条（exportReportTemplate 改名、ReportActor 导入归位）。
