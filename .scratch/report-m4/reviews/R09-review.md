# 评审报告 R09：report-m4 工单 03「CR（符合性报告）生成与编辑」（实施首审，code-review 技能）

评审范围：git diff b555e44...3601c67（差异全文 `data/tmp-r09.diff`）；两个只读子代理并行（Standards（规范）轴＋Spec（规格）轴）。

## Standards 轴（规范）

硬违规：无。

判断题 3 条：
1. `app/pages/reports/cr.vue:915`——「当前快照：{{ JSON.stringify(detail.outputParameters) }}」，「JSON」以界面插值直接出现在文案中。违反 AGENTS.md「全大写英文缩写每次出现都必须括号附中文解释——包括……界面文案」（同文件 312/775 行均已括注，此处遗漏）。建议改为「当前快照（JSON（JavaScript 对象表示法））：」。
2. `server/utils/cr-report-service.ts:521`——`sum(case when ${reportAssessment.assessmentId} is not null …)`。ADR-0001（架构决策记录第 1 号）「代码不直接写 SQL（结构化查询语言），隔 ORM（对象关系映射）」：此处列引用经 drizzle（对象关系映射）参数化、`count(*)` 有既有先例（registration-period-service 等），判定符合口径；如求稳可改内存计数。
3. `server/utils/cr-report-service.ts:1180` 附近——getCrPreview 对 finalizedBy（定稿人）二次回查 audit_report（审计报告）行，getCrReportDetail 已读过，轻微冗余，建议详情带出。

核对通过项：写接口（index.post、[id]/body.put、[id]/refresh.post）权限闸均在 readBody 之前，读接口经全局 auth-gate（登录门）覆盖；报错统一走 domainResult（CrReportRejected→400、CrReportNotFound→404）；创建草稿（报告行＋采用行＋事件）与 applyCrRefresh（删重建＋更新＋事件）均在同一事务；L3〔三级〕页签结构与邮航蓝 #006da6 沿用；测试真实数据守卫在文件内，9/2/1/66 手算断言与实现一致；接口上移一层后相对导入深度（cr/ 三层、cr/[id]/ 四层）与页面九处调用路径均无误；被引表、列、约束名（ck_report_final_complete、uq_report_period_revision 等）在 schema.ts 全部真实。

## Spec 轴（规格）

(a) 缺失：1. 候选下钻未做跳转。需求 12.2 节 CR-07 原句「支持查看本次采用记录、其他候选及排除原因，**并跳转有权限的实施或整改记录**」；票面验收「可跳转来源评估与问题页（有权限时）」。位置：`app/pages/reports/cr.vue` 候选弹窗仅只读表格，无任何导航入口；工单 Comments 取舍 8 称快照键「页面跳转来源也用它」，页面未兑现，冒烟断言 5 亦未验跳转。

(b) 越界：无发现——未做定稿、文档输出、AR（审计报告）；预览仅回读定稿人占位。

(c) 存疑：1. 「同注册期已有 final（有效）时新建＝修订号递增」仅在无 final 场景测试——修订号 max+1 两场景同构，判行为一致、证据有缺口。2. 名册判定日取 issue_state_captured_at（取舍 4）：规格未定判定日，与问题状态同一次取数口径自洽，判可接受。3. 派生「已废弃」标识：不改旧行状态、按存在更高修订号草稿派生标注并拒绝编辑/刷新——与规格「原草稿保留为已废弃历史不覆盖」及工单 04「撤销的草稿同样只读保留」语义一致，不伪造定稿事实，判无违规。4. 其余逐项核对均符：创建三限与版本提示不拦截（REPORT-01 落点，服务端复用 templateApplicabilityHint）、采用行键齐、刷新保留（body_json 整列不动、补充说明按 entryKey 匹配且有原文比对测试）、评估源字段只读（输入形状无键、多传忽略有测试）、八章节照模板快照渲染——无问题。

## 结论

- [x] **有条件通过**（唯一必改＝缺失①候选跳转；处置提交后 R10（第 10 轮）「通过」即达成低风险一轮关票口径）

## Comments（窗口处置记录，2026-11-28）

- **缺失①（候选跳转）：已处置**——候选弹窗每行加「跳转」列：实施记录→`/execution/assessment?id={executionId}`（既有深链，评估详情页）；按条款查问题→`/issues?clauseNo={目标条款编号}`；弹窗内「关联未关闭问题」表加「台账」列同链。台账页（`app/pages/issues/index.vue`）补查询参数初始化（`?clauseNo=`〔条款编号——来源快照检索〕与 `?taskId=`，进入即带滤值取数——约十行、登录即可的只读页）。跨页小改有全量回归背书。
- **存疑①（修订递增证据缺口）：已补据**——测试文件末尾新增用例：直插 final（有效定稿）行（ck_report_final_complete 齐写定稿人/时间）后再建草稿＝修订号在最大修订之上递增（首版放在创建 describe 内曾把「当前草稿」顶到第 4 修订、搅动后续对第 2 修订的用例——移到文件末尾解决，教训记档）。
- **判断题1（裸 JSON 文案）：已改**「当前快照（JSON（JavaScript 对象表示法））：」。
- **判断题2（sum case when）：留档**——评审自判符合 ORM（对象关系映射）口径（列引用经 drizzle 参数化、count（计数）有先例），不改。
- **判断题3（finalizedBy 二次回查）：留档**——轻微冗余不改；工单 04 定稿落地时预览将带出定稿人，届时自然收口。
- 处置后窗口独立验证：typecheck（类型检查）退出码 0（警告 0）、本票 18 项（17＋1）、**39 个文件 857 项全过**（856＋1）、真实库一族 md5（信息摘要）前后一致。
