# 评审报告 R04：report-m4 工单 01「报告地基」（实施首审，code-review 技能；编号沿设计线 R01—R03 之后续编——首审请求曾误标 R01，已全量更正）

评审范围：git diff d1c4e07...c526231（差异全文 `data/tmp-r04.diff`）；两个只读子代理并行（Standards（规范）轴＋Spec（规格）轴），报告由窗口落盘。

## Standards 轴（规范）

硬违规：无。写作规范括注逐行机械扫描（JSON/PDF/CR/AR/RT/IATA/ISM/ASCII 等全命中，译名均与仓库一致）；被引表/列/约束名（registration_period、report_template＋uq_report_template_published、app_setting＋uq_setting_active、audit_report、business_event、operation_log、notification、file_link）全部实存；12 个接口权限闸均在取 body 之前，读接口登录即可与规格一致；测试 13 处更新全部只增不减；未与两份 ADR（架构决策记录）及 process-001、domain-001—004 冲突。

判断题：

1. `server/utils/registration-period-service.ts:354` 裸写 `sql\`registration_period_id is not null\``——ADR-0001（架构决策记录第 1 号）「代码不直接写 SQL（结构化查询语言），隔 ORM（对象关系映射）」，既有先例均内插列对象；建议改 `isNotNull(auditReport.registrationPeriodId)`。
2. `server/utils/report-http.ts:8` 共用类型 ReportActor 反向取自 registration-period-service（后续 03—05 都要用）——霰弹式修改苗头，建议挪 report-http.ts。
3. `app/pages/reports/templates.vue:38/396/557`、`server/db/seed.ts:237` 用「符合性报告（CR）」「任务报告（AR，审计报告）」，与 AGENTS.md 示范词形「CR（符合性报告）」「AR（审计报告）」括注方向相反（译名一致、仓库两形并存，低风险，建议统一）。
4. `test/report-foundation.test.ts:2` 新造「NO-DIFF」无中文括注、无仓库先例，建议改「两遍无差异」。
5. `app/pages/reports/cr.vue:248` 占位「年度注册期」与 GLOSSARY（领域术语表）注册期「避免混用：自然年」有张力。
6. 夸夸其谈通用性：numbering-service.ts 的 nextAuditReportNumber 本票仅测试消费——**不算**：规格编号条明文「本票只做函数与测试」，复用既有 loadNumberingConfig/maxSeqOf 模式，消费在工单 05；file_link/notification 登记 audit_report 不使用亦沿 M3（里程碑 3，整改闭环）「只登记不使用」先例。

## Spec 轴（规格）

(a) 缺失：①模板「导出」未记业务事件——规格「报告地基（工单 01）」节：「模板的动作（创建、修订、发布、停用、导入、导出）记业务事件（对象类型 `report_template`），导出另记操作日志」；`export.get.ts` 只记操作日志，服务无业务事件，测试亦未断言。②「质量审计门户」一级菜单与「审计报告管理」菜单项未加——票面登记条要求「侧栏新增『符合性报告』『质量审计门户』两个一级菜单」；default.vue 仅落「符合性报告」三项；窗口取舍 1 以避免死链延后——但「占位登记」无任何占位形态（菜单与路由均无），属部分未落（理由已记录）。

(b) 越界：无发现。listPublishedVersions（已发布版本清单）附 id 属注册期表单必要扩展；既有测试改动均为登记数随现实更新。

(c) 存疑：①停用可被绕过：createReportTemplate 的 asNewRevision（作为新修订）分支不校验编码停用——停用编码经 API（应用程序编程接口）可再建草稿并发布，与 disableReportTemplate 注释自述「停用后不能再编辑、发布」相悖，仅页面拦截。②权限证据等价替代：票面「服务层测试——无码角色调用写接口 403」实为 permissionsOf 判定（测试自称「接口层 403 的服务层等价」），403 形态仅探针覆盖、未入回归。③config.update 日志 objectType（对象类型）为空、编码记 detailsJson（详情）——与 D8「对象＝配置编码」字面有偏差，但与对象类型白名单自洽（取舍 5 已记录）。④「PUT（更新）编辑已发布版被 400 挡」「部分取值提交被拒」与票面「编辑仅草稿」、D8 版本化整写口径相符，未见偏离；权限矩阵、幂等种子、事件白名单二十项、AR（审计报告）编号模式与 name（名称）列承载均与规格及 D2/D3 一致。

## 结论

- [x] **有条件通过**（两轴零「需返工」级发现；必改项处置提交后 R05（第 5 轮）「通过」即达成高风险两轮）

## Comments（窗口处置记录，2026-11-28）

- **缺失①（导出记业务事件）：已处置**——`buildReportTemplateExport` 改收 actor 并记业务事件（动作 exported、修订号绑内容版本），接口与测试同步（新增断言：事件在、内容版本对）。
- **缺失②（门户与审计报告管理菜单未加）：不采纳、留档**——维持窗口取舍 1：菜单项指向不存在的路由属死链，比「暂缺菜单」更伤演示；「占位」在无路由形态下无实现载体；工单 05（审计报告管理页）与 07（门户三页）落地时随页面一并加。
- **存疑①（停用可被绕过）：已处置**——asNewRevision 分支补闸：编码任一修订停用即拒绝新修订（可读原因「已停用，不能在其下创建新修订；如需沿用内容请复制为新编码」）；复制为新编码仍可行（沿用内容不算复活原编码）；测试补两断言。
- **存疑②（403 形态仅探针）：留档**——服务层等价判定已入回归；端到端 401/403 断言按 M3（里程碑 3，整改闭环）先例在工单 09 统一对号；本轮探针已实测 403（可读权限名）与 401。
- **存疑③（config.update 的 objectType 空）：留档接受**——操作日志对象类型白名单无 app_setting（配置不是业务对象），编码记在详情（取舍 5）；如需对象列可视，后续在工单 09 登记核对时统一定夺。
- **判断题1（裸 SQL）：已处置**——改 `isNotNull(auditReport.registrationPeriodId)`。
- **判断题2（ReportActor 归位）：已处置**——类型定义挪 report-http.ts（工单 03—05 同一处取），registration-period-service 改纯导入；连带消除一处类型重复导入警告（typecheck（类型检查）警告 0）。
- **判断题3（括注方向）：已顺手统一**——templates.vue 四处、seed.ts 一处改示范形「CR（符合性报告）」「AR（审计报告）」（「中文（缩写）」形依用户裁定也合规，统一只为一致；评审所引 seed 行号实为第 10 行注释）。
- **判断题4（NO-DIFF）：已改**「两遍无差异」；**判断题5（年度注册期）：已改**——页面占位与测试名去「年度」（「2026—2027 注册期（二十四个月周期）」）。
- **判断题6：评审自查不成立**，无需处置。
- 处置后窗口独立验证：typecheck（类型检查）退出码 0（警告 0）、**37 个文件 812 项全过**（811＋1 新增导出事件断言）、本票文件复跑 31 项全过、真实库一族未触碰（本轮处置不含连库操作）。
