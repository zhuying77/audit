# 评审请求 R01：checklist-m1（M1（里程碑 1，检查单）规格与工单，首轮）

- 评审范围：规格 `.scratch/checklist-m1/spec.md` 与工单 `.scratch/checklist-m1/issues/01`—`10`（提交 1122967，相对 main（主分支）纯新增 11 个文件；状态文件 `state.md` 的同步改动不在评审范围）。本单元的交付物就是规格与工单本身，还没有任何代码
- 规格来源（本次被评的是「照需求与硬约束写出来的规格与工单」，所以规格来源是需求与硬约束）：
  - `邮航质量审计系统建设需求说明书.md` 8.3—8.5 节（ITEM-10—ITEM-19）、5.1—5.4 节、14.1—14.2 节（SYS-02、SYS-04、SYS-05、SYS-08）、15.3 节（EXPORT-04、EXPORT-06）
  - `需求逻辑自查与待确认清单.md` 开头与第 2、3 节
  - `GLOSSARY.md`；`docs/design/database-design.md` 第 3、3.1、5、6.1、9、10、11 节；`docs/design/key-business-objects.md`；`server/db/schema.ts`（48 张表的真实定义）
  - `.scratch/autopilot/state.md` 交接要点第 8 条（必列四件事）
  - 硬约束：不新增表、不改表结构；范围止于检查单（M2（里程碑 2，计划与执行）的计划与执行不做）；标准导入链保持不动；歧义按最简可回退方案先定并列入待用户裁定；验收深度＝类型检查加测试
- 规范来源：AGENTS.md（写作规范、「开发阶段入口」）、docs/agents/issue-tracker.md、docs/agents/triage-labels.md、docs/agents/multi-agent.md、docs/adr/0001-demo-tech-stack.md、docs/adr/0002-doc-and-ancillary-stack.md、docs/agents/decision-log.md（domain-001、domain-002、domain-004）、.scratch/autopilot/runbook.md（硬约束、交接、评审与合并）
- 替用户先做的取舍：规格「待用户裁定」D1—D22（都在规格里逐条列了问题、所选做法、依据、影响面）
- 上一轮报告：无（首轮）
- 重点：①必列四件事是否都有可实施的落位；②有没有实质上新增表、改表，或与 48 张表的真实定义对不上的地方（表名、列名、状态值、约束）；③十张工单是否每张都是一个可独立交付的接力单元（大小、依赖顺序、验收项能否逐条核对）；④替用户先做的取舍里有没有超出「最简可回退」，或与架构决策记录、用户确认记录相抵触的；⑤缩写书写规范与工单格式
- 输出：按协议第 5 节格式落盘 .scratch/checklist-m1/reviews/R01-review.md，每轴 400 字以内
