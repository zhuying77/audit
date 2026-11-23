# 评审请求 R06：foundation-m0（工单 02：幂等种子数据，第二个通过轮）

- 评审范围：git diff d7671f6...HEAD（当前 HEAD（最新提交）：c469065；含工单 02 实施 ad62397、R04 返工 d0a5b68、R05 通过后的顺手处理 c469065）
- 规格来源：.scratch/foundation-m0/spec.md、.scratch/foundation-m0/issues/02-seed-data.md（含实施、R04 返工、R05 处置记录，以及「要做什么」下的实施注）
- 规范来源：docs/adr/、docs/design/database-design.md（第 1.1 版，§5 存储约定、§8.4 频次配置）、GLOSSARY.md、AGENTS.md 写作规范
- 数据来源：materials/sample/IOSAConformanceReport (2025年).pdf 第 3 页名册；需求说明书 4.1、10.3、14.2 节与 D-02；需求逻辑自查与待确认清单第 2 节第 3、21、22、23 项；国务院办公厅 2026 年节假日安排
- 上一轮报告：reviews/R05-review.md（结论=通过，无必改项；非阻塞提醒的处置见报告末尾 Comments 与工单 02 Comments 的「R05 复轮通过」段）
- 重点：R05 两轴各自列出的非阻塞提醒是否处置到位（规范轴 4 条：开发库路径大小写、放行开关单列待裁定、提醒天数形态与整改逾期分级、次要四项；规格轴 3 条：票面实施注与返工记录补提、放行开关须经用户确认、整改逾期分级字段）；顺手处理是否引入新问题
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R06-review.md，每轴 400 字以内
