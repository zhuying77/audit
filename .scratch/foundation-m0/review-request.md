# 评审请求 R08：foundation-m0（工单 03：演示登录与基础查询页，第二个通过轮）

- 评审范围：git diff 7605366...HEAD（当前 HEAD（最新提交）：c52e328；含工单 03 实施 3cc5478 与 R07 通过后的处理 c52e328）
- 规格来源：.scratch/foundation-m0/spec.md、.scratch/foundation-m0/issues/03-demo-login-pages.md（含实施、R07 处置记录）
- 规范来源：docs/adr/（重点 0001 演示期技术选型、0002 修订 3）、docs/design/database-design.md（第 1.1 版，§5 存储约定）、设计要点总结-交接.md 第 5 节（界面规范与导航框架）、GLOSSARY.md、AGENTS.md 写作规范
- 相关原始依据：需求说明书 4.1、14.1 节；需求逻辑自查与待确认清单第 2 节第 23、30 项；种子数据由工单 02 提供（`server/db/seed.ts`）
- 上一轮报告：reviews/R07-review.md（结论=通过，无必改项；非阻塞提醒的处置见报告末尾 Comments 与工单 03 Comments 的「R07 通过」段）
- 重点：R07 两轴各自的非阻塞提醒是否处置到位；处理是否引入新问题（名册口径改按种子的审计员标记、中国时区工具与 4 项纯函数测试、报错工具模块更换、组织树「全部单位」交互、隔离守卫扩到预写日志与共享内存）
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R08-review.md，每轴 400 字以内
