# 评审请求 R19：report-m4 工单 07「我的工作台与通知中心」（实施首审——低风险票一轮；编号沿 R04—R18 续编）

- 评审范围：git diff 121cab0...f14253c（当前 HEAD：f14253c；固定点 121cab0＝工单 06 关票簿记）——差异全文另存 `data/tmp-r19.diff`（约 2820 行）：`server/utils/portal-service.ts`（新建聚合）、`server/utils/portal-labels.ts`（词表）、`server/api/portal/` 八接口、两页面＋两组件（铃铛/回程条）＋`default.vue`、五个业务页条件回程条、`test/portal-service.test.ts`（29 项）、工单 Comments
- 规格来源：`.scratch/report-m4/spec.md`「我的工作台与通知中心（工单 07）」节（唯一依据）＋待用户裁定 D7（两类待办——已裁定同意）＋「字段撑不住七处」第 6 条；票面 `.scratch/report-m4/issues/07-portal-workbench.md`（含 Comments 实施记录、取舍九条——**评审轴请逐条独立判断，尤其：取舍①验证办理环节无待办落点的如实口径〔M3〔里程碑 3，整改闭环〕验证材料提交只记 completed〔已完成〕事件——规格「各流程已写」对此不成立〕、取舍②检查单审批事件快照回退读版本行、取舍⑧词表单独立文件的运行时值导入约束**）
- 规范来源：`docs/adr/`（两份）、`AGENTS.md` 写作规范、`server/db/schema.ts`、ADR-0001（架构决策记录第 1 号）「一个进程＋一个文件」（无后台轮询——Out of Scope〔范围外〕）
- 需求锚点：需求说明书 6.2 节 PORTAL-01—08 原句逐条对照
- 契约：M1—M4 各流程的 assignedTo（待办人）落点与 workflow_snapshot_json（流程快照）、notification（站内通知）表、plan-derivation 完成率（RULE-04）、notification_thresholds 两键
- 窗口验证记录（供抽查，不代替评审）：typecheck（类型检查）退出码 0（警告 0）、43 个文件 944 项全过（基线 915，＋29）、真实库一族 md5（信息摘要）前后一致、隔离库独立端口 3925 探针七项全过（汇总形状/已读链/他人通知 404/双页 200/401）
- 上一轮报告：无（本票首审；低风险票一轮「通过」即关票）
- 输出：按协议第 5 节格式，结论三选一，每轴 400 字以内；评审发现须附 文件:行号＋引用原文
