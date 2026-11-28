# 评审报告 R14：report-m4 工单 05「AR（审计报告）」（实施首审，code-review 技能）

评审范围：git diff e58b53f...9f53dae（差异全文 `data/tmp-r14.diff`）；两个只读子代理并行（Standards（规范）轴＋Spec（规格）轴）。

## Standards 轴（规范）

【硬违规】
1. `app/pages/reports/ar.vue:699-714`——CSS（层叠样式表）引用 `--audit-text/--audit-muted/--audit-border/--audit-bg-soft` 四个变量，全局 main.css（全局样式）仅定义 `--audit-nav/-head/-ink/-line`，均未定义：`.table-pane` 的 border（边框）、`.muted` 灰字声明整体失效；`--audit-primary` 回退值 `#087faa` 偏离邮航蓝主色 `#006da6`。修复：改用已定义变量或硬编码主色。
2. 写作规范「全大写英文缩写每次出现都必须括号附中文解释……包括代码注释、工单、界面文案」：`server/utils/ar-report-service.ts:29、117、377、686` 裸「AR」；`app/layouts/default.vue:64` 新增注释「按 CR／AR／模板」；工单 05 Comments 约 7 处裸 AR；`server/utils/plan-derivation.ts` 新注释「复用 M2 推导函数」及 `test/ar-report-service.test.ts` 两处「M2 直连」裸 M2。逐处补注。

【判断题】
3. reviewAr 事务内退回/办结两处 update（更新）未验 `changes===0`（submitArReview、applyArRefresh 均验）——事务内已 fresh（重取）复核状态，属防御性不一致。
4. ar.vue:470 提交按钮 `v-if="editable && (canWrite || status==='returned')"`——退回态对无权者也显示、与草稿态不对称，建议对齐并注明理由。
5. 福勒重复代码：AR（审计报告）办结降级（final〔有效〕转 historical〔历史〕再办结）与 CR（符合性报告）定稿同型、错误类三件套平行——模式复用暂可接受，第三份出现时应抽公共。

【核实无发现】schema.ts 六个被引约束名全部属实；签署留痕与 ADR-0002（架构决策记录第 2 号）电子签认口径一致；stableFingerprint、completionRowFacts 无命名冲突，report-http 反向依赖为 type-only（纯类型导入）无运行时环；两 CR 测试文件断言块零改动属实。

## Spec 轴（规格）

(a) 缺失：无发现。规格「任务审计报告 AR（审计报告）（工单 05）」节①—⑤逐句对照均落齐：创建门槛与取号写 name（名称）列、ck_report_type_anchor 钉住、预填五项（检查统计直连 M2〔里程碑 2，计划与执行〕推导同源，未另写第二套）、entry_key（条目键）＝评估标识不按条款去重（设计 4）、未实施范围单独列示（AR-02）、流程四态＋签署留痕、AR-03 重新汇总保留正文与审批历史。

(b) 越界：无发现。CR（符合性报告）侧仅 stableFingerprint 导出与两个测试文件改引助手（票面授权与 R11〔第 11 轮〕处置），断言零改动、无行为变化；未做导出实体。

(c) 存疑五条：
1. 编号取数链：`audit_report.name` 无唯一索引、createArDraft 未套 insertWithCodeRetry（插入撞号重试），并发撞号无兜底——「字段撑不住」第 1 条称「唯一性由编号服务保证」，单进程演示（ADR-0001〔架构决策记录第 1 号〕）下可接受，提请知悉。
2. 权限两路：创建接口先读 body（请求体）取任务再判权，票面「闸在取 body 前」未字面达成（取舍 6 已记）；「先判任务角色再查权限码」语义保留——可接受。
3. 关联问题含已关闭、不含撤销（taskIssueFactsOf）：合规格「任务的 registered（已入账）问题……按当前状态快照」与 AR-01 字面（未限定状态）——可接受。
4. 转历史时点：原 final 在新修订办结同一事务内降级（reviewAr），合设计 10「报告有效修订替换」事务边界——正确。
5. 审核中/已退回拒新建修订、菜单落位第四项、assessment_cutoff_on（取数截止日）记创建日：规格均未明说、已记取舍沿 M3（里程碑 3，整改闭环）先例——可接受。

## 结论

- [x] **有条件通过**（必改＝规范轴两条硬违规；处置提交后 R15（第 15 轮）「通过」即达成高风险两轮）

## Comments（窗口处置记录，2026-11-28）

- **硬违规1（CSS 失效变量与主色偏离）：已处置**——`.pane-title/.section-title` 文字色改 `#303133`、`.table-pane/.unimplemented` 边框改 `var(--audit-line)`、`.muted` 改 `#909399`（cr.vue 同款）、`.section-title` 左边条改硬编码主色 `#006da6`、`.unimplemented` 底色落地 `#f7fafc`——全部不再引用未定义变量。
- **硬违规2（裸 AR/M2 括注）：已处置**——代码侧七处（ar-report-service 四处、default.vue 一处、plan-derivation 一处、测试两处〔其中一对被首对全量替换吸收〕）＋工单 Comments 的 CR／AR 行，脚本化替换逐对断言命中。
- **判断题3（防御不一致）：已处置**——reviewAr 退回与办结两处 update 验 `changes===0`（零改即拒「报告状态刚被他人改动」）。
- **判断题4（提交按钮不对称）：已处置**——改 `v-if="editable"`（与同排「重新汇总」同条件；服务端 editable〔可编辑〕＝当前草稿或退回态，写权限由服务端闸权威把关——组长无码可提交的链路不受影响）。
- **判断题5（重复模式）与规格存疑①（编号并发）：留档**——第三份同型出现时抽公共（工单 06/07 任务书留意）；name 列无唯一索引故重试机制无从谈起，强唯一须加列（「字段撑不住」框架）。
- 处置后窗口独立验证：typecheck（类型检查）退出码 0（警告 0）、**41 个文件 896 项全过**（持平——处置为样式/注释/防御性校验，无行为变化）、真实库一族 md5（信息摘要）前后一致。
