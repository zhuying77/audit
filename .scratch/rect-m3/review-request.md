# 评审请求 R01：rect-m3（M3（里程碑 3，整改闭环）规格与九张工单）

- 评审范围：git diff 7da3c04...HEAD（当前 HEAD：0886ae2）——全部为新增文档（`.scratch/rect-m3/` 下 `spec.md` 与 `issues/01—09` 共 10 个文件、805 行），无任何代码改动
- 规格来源：`.scratch/rect-m3/spec.md`（被评审对象本身；其引用的上游契约为 `.scratch/plan-m2/spec.md` 与 `.scratch/checklist-m1/spec.md`——M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）两份规格在树内，可对照）
- 规范来源：`docs/adr/`（ADR-0001（架构决策记录第 1 号）、ADR-0002（架构决策记录第 2 号），连同文末修订记录）、`GLOSSARY.md`、`AGENTS.md` 写作规范（全大写缩写每次括注中文）、`docs/agents/multi-agent.md`、`docs/agents/decision-log.md`（domain-001—004、process-001）
- 上一轮报告：首轮，无
- 输出：按协议第 5 节格式，每轴 400 字以内；评审重点建议：规格与工单的内部一致性（义务落位、「唯一全列处」不复述、状态映射、D 项四要素）、与上游契约及决策记录的一致性（M2 移交点是否接全、domain-001/002 边界、ADR（架构决策记录）裁剪范围）、表列与约束名与 `server/db/schema.ts` 的事实一致性、写作规范
- 背景说明：本单元为纯规划（用户 2026-11-25 裁定 M3 规划先行、实施待 M2（里程碑 2，计划与执行）完成），评审对象是规格与工单本身的设计质量，不存在实现
