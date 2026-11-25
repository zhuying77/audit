# 评审请求 R07：M2（里程碑 2，计划与执行）模板单元（原 M1（里程碑 1，检查单）工单 10、11）

- 评审范围：git diff bd317d6...8b3cd91（当前 HEAD（当前提交）：8b3cd91）——21 个文件、+2908/−9：模板服务与九个接口、模板页与侧栏、自制单「另存为模板」、四个 M2（里程碑 2，计划与执行）落点接口（`selectable=true`、`published=true`、`instantiate`、`standardItemId=`）、`custom-checklist-service` 的键基准参数化抽取（原签名行为不变）、测试＋1 文件＋20 项
- 票面来源：`.scratch/checklist-m1/issues/10-checklist-template.md`、`11-template-import-export.md`（原 M1 工单，process-001 移入 M2 首单元；取舍 D18—D20 已裁定同意）
- 规格来源：`.scratch/checklist-m1/spec.md`（「检查单模板（工单 10、11）」节、「M2（里程碑 2，计划与执行）的落点」节、「数据约定（跨工单）」节、Further Notes）；`.scratch/plan-m2/spec.md`「演示增补」节（四落点随本单元自建）
- 规范来源：`docs/adr/`（两份架构决策记录）、`AGENTS.md` 写作规范（全大写缩写每次括注中文）、`GLOSSARY.md`、`docs/agents/multi-agent.md` v0.4
- 上一轮报告：无（本单元首审；plan-m2 评审系列的 R01—R06 是规格与增补的评审，与本单元 diff 无关）
- 输出：按协议第 5 节格式落盘 `.scratch/plan-m2/reviews/R07-review.md`，每轴 400 字以内
- 风险级别：**高风险**（涉及权限码 `checklist.template.manage`、文件导入导出、对 M1（里程碑 1，检查单）已评审代码的一处抽取）——两轮制

## 实施者自报的口径说明（供规格轴核对，不是结论）

1. `GET /api/checklists?standardItemId=` 只按「生效版本引用该条款」判断，未叠加「在用」条件（票面原文只说「引用了该条款的检查单」）——M2（里程碑 2，计划与执行）工单 10 消费「关联检查单」时若要求排除停用单需再收紧。
2. 票面工单 10 说接口「七个文件」、工单 11 加导入导出——实建九个接口文件（含列表读接口与落点参数），与两票做法合计一致。
3. `published=true` 返回形状按工单 11 票面字段；`selectable=true` 返回沿用检查单列表行形状（规格未另定形状）。
4. 实施时对 M1（里程碑 1，检查单）已评审代码的改动共三处（`custom-checklist-service.ts` 抽取、`checklist-query-service.ts` 落点筛选、`checklists/index.get.ts` 参数解析）——抽取声明「原签名与行为不变」。
