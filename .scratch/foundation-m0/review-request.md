# 评审请求 R11：foundation-m0（工单 04 可自主部分 + 缺陷票 05，第二个通过轮）

- 评审范围：git diff ef614ed...HEAD（当前 HEAD（最新提交）：2096291；含实施 27b3f90、R09 返工 d4c3ae7、文档 cb7ba26、R10 收尾 2096291）
- 规格来源：
  - `.scratch/foundation-m0/issues/04-dev-db-baseline.md`（含分诊注与 Comments；第三条验收项「真实开发库执行」等用户确认，不在本轮范围）
  - `.scratch/foundation-m0/issues/05-migration-foreign-key-with-data.md`（缺陷票）
  - `.scratch/foundation-m0/issues/01-schema-migration-parity.md` 末尾的更正与补充更正
- 规范来源：AGENTS.md（写作规范、不得触碰 `data/audit.db` 与 `data/uploads`）、docs/adr/0001-demo-tech-stack.md（「代码不直接写 SQL（结构化查询语言），隔 ORM（对象关系映射）」）、docs/design/database-design.md 第 10 节、.scratch/autopilot/runbook.md「硬约束」节、周边既有代码的写法（`server/db/seed.ts`）
- 替用户先做的取舍：`.scratch/autopilot/deferred.md` 第 17 条（已更新）与第 18—25 条
- 上一轮报告：reviews/R10-review.md（结论=通过，无必改项；非阻塞提醒的处置见工单 04、05 的 Comments「评审 R10 的非阻塞提醒收尾」段与「窗口#1 独立验证」段）
- 重点：R10 的各条非阻塞提醒是否处置到位（尤其三处涉及安全防护的：路径规范化、判定阶段不打开目标库、命令名识别）；收尾是否引入新问题（判定改在临时副本上做的代价与失败路径、守卫测试的反向约束、备份时机的变化）；`.scratch/autopilot/state.md` 的指针与测试数是否已更正
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R11-review.md，每轴 400 字以内
