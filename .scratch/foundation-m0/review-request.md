# 评审请求 R04：foundation-m0（工单 02：幂等种子数据，首轮）

- 评审范围：git diff d7671f6...HEAD（当前 HEAD：ad62397；仅含工单 02 实施提交）
- 规格来源：.scratch/foundation-m0/spec.md、.scratch/foundation-m0/issues/02-seed-data.md（含实施记录）
- 规范来源：docs/adr/、docs/design/database-design.md（第 1.1 版，§5 存储约定）、GLOSSARY.md、AGENTS.md 写作规范
- 数据来源：materials/sample/IOSAConformanceReport (2025年).pdf 第 3 页名册；需求说明书 4.1、10.3、14.2 节与 D-02；国务院办公厅 2026 年节假日安排
- 上一轮报告：本功能目录 R01—R03 属工单 01；工单 02 首轮，编号顺延为 R04
- 实施摘要：server/db/seed.ts（幂等种子 + 命令行入口）、test/seed-data.test.ts（11 项）、package.json 增 `db:seed`；全量 125 项通过、typecheck（类型检查）退出码 0；替用户先做的取舍见 .scratch/autopilot/deferred.md 第 5—8 条
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R04-review.md，每轴 400 字以内
