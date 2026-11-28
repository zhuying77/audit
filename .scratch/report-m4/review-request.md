# 评审请求 R14：report-m4 工单 05「AR（审计报告）」（实施首审——高风险票两轮的第 1 轮；编号沿 R04—R13 续编）

- 评审范围：git diff e58b53f...9f53dae（当前 HEAD：9f53dae；固定点 e58b53f＝工单 04 关票簿记）——差异全文另存 `data/tmp-r14.diff`（约 3720 行）：`server/utils/ar-report-service.ts`（新建，约 1540 行）、`server/api/reports/ar/` 八接口、`app/pages/reports/ar.vue`＋侧栏菜单项、`test/helpers/report-test-chain.ts`（建链助手收拢）、`test/ar-report-service.test.ts`（25 项）、两 CR（符合性报告）测试文件改引（断言零改动）、`stableFingerprint` 导出复用、`completionRowFacts` 加 export、`requireArWriteActor`、工单 Comments
- 规格来源：`.scratch/report-m4/spec.md`「任务审计报告 AR（审计报告）（工单 05）」节（唯一依据）＋「数据约定（跨工单）」编号条＋「权限与菜单」（起草＝`report.write` 或任务组长——D6、审核＝`report.review`——D1，均已裁定同意）＋「字段撑不住七处」第 1/2/5 条；票面 `.scratch/report-m4/issues/05-task-report-ar.md`（含 Comments 实施记录、取舍十二条——**评审轴请逐条独立判断，尤其：取舍③关联问题含已关闭〔任务时点快照与 CR「未关闭」口径不同〕、取舍⑥起草接口先读 body 取任务再判权〔闸在副作用前〕、取舍⑩菜单位置与规格菜单表行序差异**）
- 规范来源：`docs/adr/`（两份）、`AGENTS.md` 写作规范、`server/db/schema.ts`（task 侧约束组真实性——ck_report_type_anchor、uq_report_task_revision、uq_report_task_final、ck_report_final_complete、ck_report_assessment_pair）、`docs/agents/decision-log.md`（domain-001—004、process-001）
- 需求锚点：AR-01/02/03（12.5 节）、12.1 表「填报、审核、退回修改及办结，节点按配置」、设计 4「两类报告不同去重方式」、设计 3.1 任务报告状态行
- 契约：M2 完成率推导（plan-derivation——复用不另写）、numbering-service（nextAuditReportNumber）、report_workflow 配置、stableFingerprint（同一份哈希）、M3 流程快照与 pending（待办）事件先例
- 窗口验证记录（供抽查，不代替评审）：typecheck（类型检查）退出码 0（警告 0）、41 个文件 896 项全过（基线 871，＋25；两 CR 文件测试数不变）、真实库一族 md5（信息摘要）前后一致、隔离库独立端口 3923 探针十项全过（全链：提交→退回〔无意见 400/带意见 200〕→重提→办结〔final＋签署快照〕→再办结 400、新修订共存、审计员 403、页面 200）
- 上一轮报告：无（本票首审；高风险两轮——R14 有条件通过＋处置→R15 通过即达成）
- 输出：按协议第 5 节格式，结论三选一，每轴 400 字以内；评审发现须附 文件:行号＋引用原文
