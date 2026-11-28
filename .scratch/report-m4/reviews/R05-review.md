# 评审报告 R05：report-m4 工单 01「报告地基」（复轮，code-review 技能）

评审范围：R04（第 4 轮）处置增量 git diff c526231...4bd3afa；复用 R04 同一对只读子代理（窄任务书：必改核实＋增量扫描）。

## Standards 轴（规范）

判断题核实：
1. 裸 SQL（结构化查询语言）：**不到位**——`server/utils/registration-period-service.ts:354` 仍是 `.where(sql\`registration_period_id is not null\`)`；处置只把 `isNotNull` 加进第 16 行导入却未使用（未用导入），Comments 所称「已处置」与代码不符。
2. ReportActor 归位：**到位**——定义在 `server/utils/report-http.ts:12`，两个服务均改自 report-http 导入，反向依赖消除（小疵：registration-period-service.ts:33 的 import 位于文件中部非顶部）。
3. 括注方向：**部分到位**——templates.vue 四处（38/396/557/558）已改「CR（符合性报告）」「AR（审计报告）」；但 seed.ts 改的是第 10 行，R04（第 4 轮）所引 `server/db/seed.ts:237`「任务审计报告（AR）」原样仍在（Comments 误读为第 10 行）。
4. NO-DIFF：**到位**——test/report-foundation.test.ts:2 改「两遍无差异」，全仓无残留。
5. 去「年度」：**到位**——cr.vue:248 改「2026—2027 注册期（二十四个月周期）」，测试名同步，无残留。

增量扫描：无新硬违规；一处判断题——`buildReportTemplateExport`（report-template-service.ts:638）补了业务事件写入副作用但函数名仍是「build（组装）」，建议改名 exportReportTemplate 或在名上体现动作。

## Spec 轴（规格）

一、必改核实：
1. 缺失①（导出记业务事件）：**到位**——`buildReportTemplateExport` 改收 actor、记 `exported` 业务事件（修订号绑 contentRevision〔内容版本〕），`export.get.ts` 同步传 actor、操作日志分工保留，测试新增断言。口径与规格「导出记业务事件、另记操作日志」一致。
2. 缺失②（门户与审计报告管理菜单）：**接受留档**——菜单指向不存在路由必成死链、伤演示优先级；工单 05/07 页面落地时必然随页加菜单，无数据或权限语义损失。不坚持必改。
3. 存疑①（停用闸）：**到位**——asNewRevision（作为新修订）分支补「已停用编码拒修订」（可读原因附复制指引）、复制仍可行、测试两断言齐。

二、增量扫描：「拒修订、许复制」语义与规格「停用（published→inactive）」意图**一致**：停用＝该编码退出活跃流转（不可编辑、发布、修订、被汇编选用），复制建新编码不复活原编码、内容资产可沿用——合理落地，无新缺失/越界。

新发现一处（R04 判断题1 处置失实，规范轴顺带核实）：`registration-period-service.ts:349` 仍是裸 SQL `` sql`registration_period_id is not null` ``，仅第 16 行新增了未使用的 `isNotNull` 导入——处置记录称「已改 isNotNull」与实际不符，需补改或撤导入。

## 结论

- [x] **有条件通过**（唯一必改＝R04 判断题1 处置失实的补改；处置提交后 R06（第 6 轮）「通过」即达成高风险两轮）

## Comments（窗口处置记录，2026-11-28）

- **必改（isNotNull 补改）：已处置**——where 子句真改为 `isNotNull(auditReport.registrationPeriodId)`（全库复核：残留的 `registration_period_id is not null` 仅在 schema.ts 约束与迁移文件——DDL〔数据定义语言〕处本就该用原生 SQL）。**失实根因与勘误**：R04 处置当轮的批量编辑有一半被「文件未读」护栏挡掉、重做时漏了 where 子句一笔（只补了导入），R04 报告 Comments 与提交 4bd3afa 信息中「判断题1 已处置」的表述与实情不符——以本条勘误为准（M3〔里程碑 3，整改闭环〕「锚点未命中的漏改靠补正留痕收口」同型）。
- **seed.ts:237 括注（判断题3 残留）：已处置**——「任务审计报告（AR）」改「AR（审计报告）」；R04 Comments 误把评审所引 237 行读成第 10 行，一并勘误。
- **函数改名（增量判断题）：已采纳**——`buildReportTemplateExport` 改名 `exportReportTemplate`（服务、接口、测试三处同步）——名实相符（导出＝有事件副作用的动作）。
- **导入归位（判断题2 小疵）：已顺手处置**——registration-period-service 的 `import type { ReportActor }` 挪到顶部导入块。
- 处置后验证：typecheck（类型检查）退出码 0（警告 0）、本票 31 项复跑全过、真实库未触碰。
