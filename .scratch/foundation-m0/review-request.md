# 评审请求 R07：foundation-m0（工单 03：演示登录与基础查询页，首轮）

- 评审范围：git diff 7605366...HEAD（当前 HEAD（最新提交）：3cc5478；仅含工单 03 实施提交）
- 规格来源：.scratch/foundation-m0/spec.md、.scratch/foundation-m0/issues/03-demo-login-pages.md（含实施记录）
- 规范来源：docs/adr/（重点 0001 演示期技术选型）、docs/design/database-design.md（第 1.1 版，§5 存储约定）、设计要点总结-交接.md 第 5 节（界面规范与导航框架）、GLOSSARY.md、AGENTS.md 写作规范
- 相关原始依据：需求说明书 4.1、14.1 节；需求逻辑自查与待确认清单第 2 节第 23、30 项；种子数据由工单 02 提供（`server/db/seed.ts`）
- 实施摘要：实施由窗口拉起的子代理完成，窗口退回两处后提交——去掉页面登录门（会把未迁移开发库上的既有页面锁在外面）；状态管理改用已批准选型 Pinia。替用户先做的取舍见 `.scratch/autopilot/deferred.md` 第 10—16 条
- 上一轮报告：本功能目录 R01—R03 属工单 01、R04—R06 属工单 02；工单 03 首轮，编号顺延为 R07
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R07-review.md，每轴 400 字以内
