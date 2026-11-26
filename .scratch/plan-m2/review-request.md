# 评审请求 R13：M2（里程碑 2，计划与执行）05＋07 组票（实例执行基础＋提交复核）

- 评审范围：git diff b1f6b51...d28aa84（当前 HEAD（当前提交）：d28aa84）——25 个文件、+5174/−6：`execution-service.ts`（工单 05 全部）＋`submission-service.ts`（工单 07 全部）＋`execution-http.ts`＋10 个端点＋三个执行页＋历史抽屉组件＋`task-dispatch-service.ts` 的撤回护栏一处＋测试＋2 文件（服务层 59 项）
- 票面来源：`.scratch/plan-m2/issues/05-execution-assessment.md`（含 R11（第 11 轮）存疑③约束前置的「撤回与复活对临时项的保护」验收项）、`07-submission-review.md`
- 规格来源：`.scratch/plan-m2/spec.md`「检查单实例执行基础（工单 05）」「提交复核与完成口径（工单 07）」「M2/M3/M4 边界」节、必列义务①②⑦⑧、D8—D11、D21（均已裁定同意；锁版触发清单以正文为唯一全列处）
- 规范来源：`docs/adr/`（两份架构决策记录）、`AGENTS.md` 写作规范、`docs/agents/multi-agent.md` v0.4
- 上一轮报告：无（本单元首审；R07—R12 是前三单元的评审）
- 输出：按协议第 5 节格式落盘 `.scratch/plan-m2/reviews/R13-review.md`，每轴 400 字以内
- 风险级别：**高风险**（问题派生与入账、提交事务、复核锁定、对工单 04 服务的一处受控修改）——两轮制

## 已知事项（供核对，不是结论）

1. 实施者 21 条取舍已记两票 Comments；值得抽核的五条：①撤回保护取「拒绝」路径（工单 04 `withdraw()` 加前置校验——对「不修改工单 04 服务」的受控例外，票面验收项要求）；②队列可见范围取宽口径（任务成员可看——窄口径下组长看不到待复核行）；③「不符合」判定＝标准五态中三态＋内部 nonconforming（`isProblemConclusion` 一份）；④保存与派生同一事务；⑤`refreshToEffectiveVersion` 加可选 actor 参数（票面签名无——事件外键需真实操作人）。
2. 窗口探针已证：派生即带编号（202611-SA-FO-JWGC-001）、提交门槛 7 处缺口逐条列出、翻转清理、提交→first_submission→复核通过→锁定后保存 400；「关标签页重开内容还在」由子代理真实浏览器冒烟通过（模块③评分点）。
3. 测试基线现为 24 文件 510 项（442＋68）。
