# 评审请求 R09：foundation-m0（工单 04 可自主部分 + 缺陷票 05，首轮）

- 评审范围：git diff ef614ed...HEAD（当前 HEAD（最新提交）：27b3f90；仅含工单 04 与 05 的实施提交）
- 规格来源：
  - `.scratch/foundation-m0/issues/04-dev-db-baseline.md`（含分诊注与 Comments；第三条验收项「真实开发库执行」等用户确认，不在本轮范围）
  - `.scratch/foundation-m0/issues/05-migration-foreign-key-with-data.md`（缺陷票）
  - `.scratch/foundation-m0/issues/01-schema-migration-parity.md` 末尾的更正（原「开发库无账本」的判断作废）
- 规范来源：AGENTS.md（写作规范、不得触碰 `data/audit.db` 与 `data/uploads`）、docs/adr/0001-demo-tech-stack.md（「代码不直接写 SQL（结构化查询语言），隔 ORM（对象关系映射）」）、docs/design/database-design.md 第 10 节（数据库约束）、.scratch/autopilot/runbook.md「硬约束」节、周边既有代码的写法（`server/db/seed.ts` 是同目录的同类命令行入口）
- 替用户先做的取舍：`.scratch/autopilot/deferred.md` 第 17—21 条
- 背景事实（已在开发库的只读副本上由窗口独立复现）：开发库其实有账本且准确（6 行，对应迁移 0000—0005），停在迁移 0005；`npm run db:migrate` 失败的真实原因是迁移 0007 在外键开启时重建父表 `import_batch` 失败；空库没有行所以既有测试从不暴露。另：执行窗口 2026-11-24 04:42 有一条没带目标库的误命令把迁移落到了真实开发库上（当时在外键处失败并回滚，库内容未变），因此本轮让标准迁移命令不带目标库即拒绝执行。
- 上一轮报告：本功能目录 R01—R08 分属工单 01—03；本轮编号顺延为 R09
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R09-review.md，每轴 400 字以内
