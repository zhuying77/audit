# 评审请求 R10：foundation-m0（工单 04 可自主部分 + 缺陷票 05，复轮）

- 评审范围：git diff ef614ed...HEAD（当前 HEAD（最新提交）：d4c3ae7；含实施 27b3f90 与 R09 返工 d4c3ae7）
- 规格来源：
  - `.scratch/foundation-m0/issues/04-dev-db-baseline.md`（含分诊注、Comments；第三条验收项「真实开发库执行」等用户确认，不在本轮范围）
  - `.scratch/foundation-m0/issues/05-migration-foreign-key-with-data.md`（缺陷票）
  - `.scratch/foundation-m0/issues/01-schema-migration-parity.md` 末尾的更正与补充更正
- 规范来源：AGENTS.md（写作规范、不得触碰 `data/audit.db` 与 `data/uploads`）、docs/adr/0001-demo-tech-stack.md（「代码不直接写 SQL（结构化查询语言），隔 ORM（对象关系映射）」）、docs/design/database-design.md 第 10 节、.scratch/autopilot/runbook.md「硬约束」节、周边既有代码的写法（`server/db/seed.ts`）
- 替用户先做的取舍：`.scratch/autopilot/deferred.md` 第 17 条（已更新）与第 18—22 条
- 上一轮报告：reviews/R09-review.md（结论=需返工；两条必改项与各条发现的处置见报告末尾 Comments、工单 04 与 05 的 Comments「R09 返工」段与「窗口#1 独立验证」段）
- 重点：R09 的两条必改项是否处置到位（窗口亲自在开发库的两种只读副本上实跑升级载体与复核，独立比对存量表；升级载体在「已是最新」时也做四项检查）；返工是否引入新问题（迁移 0006 回到原样、守卫测试与豁免清单、`server/db/target-guard.ts` 共用防护模块、命令名识别、测试脚手架合并）
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R10-review.md，每轴 400 字以内
