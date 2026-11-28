# 评审请求 R09：report-m4 工单 03「CR（符合性报告）生成与编辑」（实施首审——低风险票一轮；编号沿 R04—R08 续编）

- 评审范围：git diff b555e44...3601c67（当前 HEAD：3601c67；固定点 b555e44＝工单 02 关票簿记）——差异全文另存 `data/tmp-r09.diff`（约 3100 行）：`server/utils/cr-report-service.ts`（新建服务）、`server/api/reports/cr/` 八个接口、`app/pages/reports/cr.vue`（本体点亮）、`test/cr-report-service.test.ts`（17 项）、工单 Comments（含窗口直改记录）
- 规格来源：`.scratch/report-m4/spec.md`「CR（符合性报告）生成与编辑（工单 03）」节（唯一依据）＋「权限与菜单」（`report.write`、菜单访问条件）＋待用户裁定 D4/D5（已裁定同意）＋「字段撑不住七处」第 3 条；票面 `.scratch/report-m4/issues/03-cr-draft-editing.md`（含 Comments 实施记录、取舍八条、冒烟断言九条、窗口直改记录——**评审轴请对取舍八条与「已废弃历史派生标识」独立判断**）
- 规范来源：`docs/adr/`（两份架构决策记录）、`AGENTS.md` 写作规范、`GLOSSARY.md`、`server/db/schema.ts`（`audit_report`/`report_assessment` 约束组真实性——`ck_report_conformance_no_review`、`uq_report_period_revision`、`ck_report_assessment_pair`、`uq_report_target_item`）、`docs/agents/decision-log.md`
- 契约：`server/utils/cr-selection-engine.ts`（工单 02 引擎——本票必须复用不得另写第二套取数）；`server/utils/report-template-service.ts`（汇编提示判定）
- 需求锚点：CR-01/02/04/07/09/10/11（创建与参数快照、逐条表与缺口、候选下钻、章节、源字段保护、刷新不覆盖）
- 窗口验证记录（供抽查，不代替评审）：typecheck（类型检查）退出码 0（警告 0）、39 个文件 856 项全过（基线 839，＋17）、真实库一族 md5（信息摘要）前后一致、隔离库独立端口 3921 探针十项全过（提示/建单/详情/八章节/保存/冲突 400/刷新两步/403/401/页面 200）
- 上一轮报告：无（本票首审；低风险票一轮「通过」即关票）
- 输出：按协议第 5 节格式，结论三选一，每轴 400 字以内；评审发现须附 文件:行号＋引用原文
