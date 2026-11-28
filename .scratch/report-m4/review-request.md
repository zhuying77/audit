# 评审请求 R11：report-m4 工单 04「CR（符合性报告）定稿与历史版本」（实施首审——高风险票两轮的第 1 轮；编号沿 R04—R10 续编）

- 评审范围：git diff 5446b1a...4a702ce（当前 HEAD：4a702ce；固定点 5446b1a＝工单 03 关票簿记）——差异全文另存 `data/tmp-r11.diff`（约 1290 行）：`server/utils/cr-report-service.ts`（扩展定稿与指纹）、`server/api/reports/cr/[id]/finalize.post.ts`（新建）、`app/pages/reports/cr.vue`（点亮）、`test/cr-finalize.test.ts`（13 项）、工单 Comments（含窗口核对与探针记录）
- 规格来源：`.scratch/report-m4/spec.md`「CR（符合性报告）定稿与历史版本（工单 04）」节（唯一依据——定稿事务、每期唯一有效、并发兜底、源指纹、历史只读）＋待用户裁定 D2（`report.finalize` 归质量审计管理人员——已裁定同意）；票面 `.scratch/report-m4/issues/04-cr-finalize.md`（含 Comments 实施记录、取舍八条——**评审轴请逐条独立判断**）
- 规范来源：`docs/adr/`（两份架构决策记录）、`AGENTS.md` 写作规范、`server/db/schema.ts`（`uq_report_period_final`/`ck_report_final_complete`/`uq_report_period_revision` 真实性）、`docs/design/database-design.md` 8.3 节与第 10 节（「报告有效修订替换」事务边界）、确认记录第 15 项（缺口仅提示不拦截）
- 需求锚点：CR-12/13/14/15（不审批直接定稿生效、每期唯一有效修订＋历史快照、源变化不自动改写、缺口不阻止定稿）
- 窗口验证记录（供抽查，不代替评审）：typecheck（类型检查）退出码 0（警告 0）、40 个文件 870 项全过（基线 857，＋13）、真实库一族 md5（信息摘要）前后一致、隔离库独立端口 3922 探针九项全过（定稿链全形态：缺项逐条、成功定格、再定稿 400、R2 定稿后 R1 转历史、每期唯一、403/401）
- 上一轮报告：无（本票首审；高风险票两轮——R11 有条件通过＋处置→R12 通过即达成）
- 输出：按协议第 5 节格式，结论三选一，每轴 400 字以内；评审发现须附 文件:行号＋引用原文
