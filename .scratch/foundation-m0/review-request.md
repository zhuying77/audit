# 评审请求 R05：foundation-m0（工单 02：幂等种子数据，复轮）

- 评审范围：git diff d7671f6...HEAD（当前 HEAD（最新提交）：d0a5b68；含工单 02 实施 ad62397 与 R04 返工 d0a5b68）
- 规格来源：.scratch/foundation-m0/spec.md、.scratch/foundation-m0/issues/02-seed-data.md（含实施与 R04 返工记录）
- 规范来源：docs/adr/、docs/design/database-design.md（第 1.1 版，§5 存储约定、§8.4 频次配置）、GLOSSARY.md、AGENTS.md 写作规范
- 数据来源：materials/sample/IOSAConformanceReport (2025年).pdf 第 3 页名册；需求说明书 4.1、10.3、14.2 节与 D-02；需求逻辑自查与待确认清单第 2 节第 3、21、22、23 项；国务院办公厅 2026 年节假日安排
- 上一轮报告：reviews/R04-review.md（结论=需返工；必改项与采纳、不采纳情况见工单 02 Comments 的「R04 返工」段及报告末尾 Comments）
- 重点：R04 必改项是否处置到位；返工是否引入新问题（配置取值结构调整、重跑语义、命令行入口的双重确认、测试的独立抄录）
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R05-review.md，每轴 400 字以内
