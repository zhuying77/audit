# 评审请求 R15：M2（里程碑 2，计划与执行）工单 09（计划执行跟踪——必演收官）

- 评审范围：git diff 39a2eba...12636ee（当前 HEAD（当前提交）：12636ee）——9 个文件、+1770/−23：`tracking-service.ts`＋两个端点＋`plans/tracking.vue`＋侧栏＋`plan-derivation.ts` 重构（口径不变声明）＋测试＋1 文件＋18 项
- 票面来源：`.scratch/plan-m2/issues/09-tracking-stats.md`
- 规格来源：`.scratch/plan-m2/spec.md`「计划执行跟踪（工单 09）」节、必列义务③⑦、D13、D19（均已裁定同意）；「提交复核与完成口径」节是完成率口径唯一全列处
- 规范来源：`docs/adr/`（两份架构决策记录）、`AGENTS.md` 写作规范、`docs/agents/multi-agent.md` v0.4
- 上一轮报告：无（本单元首审；R07—R14 是前四单元的评审）
- 输出：按协议第 5 节格式落盘 `.scratch/plan-m2/reviews/R15-review.md`，每轴 400 字以内
- 风险级别：**中低风险**（只读推导＋一个受控写动作〔催办〕，不涉权限码扩展与事务链）——按 v0.4 分级可一轮，但涉及对 `plan-derivation` 的重构（完成率口径），从严起见走两轮

## 已知事项（供核对，不是结论）

1. `plan-derivation.ts` 重构：`completionRate` 的分母查询抽为 `completionRowFacts` 共用＋新增 `completionRateByEntry`（按条目聚合薄层）＋`LastAuditFact` 加 `auditType`——实施者声明「口径不变」（同一查询同一过滤逻辑、既有断言全过背书）；请抽核 diff 确认分母/分子/切片过滤逐条等价。
2. 实施者 9 条取舍已记工单 Comments；值得抽核的三条：①月份筛选＝任务起止区间与该月重叠（无起止任务不进任何月份）；②总体完成率切片只随年度＋单位变（月份/类型/组长是明细筛选）；③催办同日重复不重复建通知但每次记事件。
3. 窗口探针已证：空态零分母、筛选 400、404/403 形态、有数据完成率 1/1＝0%、日期顺序护栏、临期催办链（due_soon、通知去重、事件每次记）。
4. 测试基线现为 25 文件 530 项（512＋18）。
