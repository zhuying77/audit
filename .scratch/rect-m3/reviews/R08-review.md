# 评审报告 R08：rect-m3 工单 02 现场问题确认单（复轮确认）（code-review 技能）

- 评审范围：增量＝606b5f5...499d5ea（R07 四条必改处置；差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-02-r08-diff.txt` 共 323 行）
- 评审请求：`.scratch/rect-m3/review-request.md`（R07 版末段复轮要点）
- 双轴子代理：复用 R07 的两个只读子代理（SendMessage 续用），报告逐字落盘如下

## Spec 轴（规格）

三件核实完毕：

①取舍①已更正为「checking（待核对）态仅 adjustRisk（风险调整）可办（D3 字面），updateContent（受控补充）与附件上传实为 draft/returned 闸」并附失实标注与账本登记口径提示——与 R07 核实的代码状态闸（updateContent/上传 `['draft','returned']`、adjustRisk 仅拒 signing/effective）逐项一致。②存疑②留档（同码无写入口不漂移、演进须跟随快照权限）与存疑③追认（版本跟内容走、票面字面修读）均合我原意。③增量仅反查共用件（image/jpeg 取 jpeg，与被删复抄同值）、拒绝辅助收拢（日志字段逐字保留）、六处括注与簿记，行为中性，无新缺失/越界/存疑。

轴结论建议：**通过**。

## Standards 轴（规范）

核实完毕（读增量差异全文逐行对照）。

①通过：`EXT_OF_MEDIA_TYPE` 整表已删，`evidence-service.ts` 新增 `MEDIA_TYPE_EXT`（由 `EXT_MEDIA_TYPES` 模块加载现算反转）并导出 `mediaTypeExtension`（媒体类型反查），注释明示取后规则；confirmation-service（确认单服务）改调共用件，无第二份映射残留。②通过：`withConfirmationDeniedLog` 共用辅助到位，日志七字段（含 details 的 permission/scope）与原两份逐字一致，两接口 try/catch 与 `recordOperation` 导入均已移除。③五处补注到位（两服务注释、state.md、工单 02:81 的 API（应用程序接口）与 CF（现场问题确认单）），增量无新坏味道与裸缩写；但**漏一处**：工单 02:82「状态标签已生效、CF 编号、v3」的裸 CF 未补（必改 2 点名的两处之一，同段漏网，一行文档改动）。

轴结论建议：**有条件通过**——补工单 02:82 一处 CF（现场问题确认单）括注即达成，不涉代码。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：规格轴通过；规范轴唯一遗留为一处簿记括注（不涉代码）。必改项：

1. 工单 02:82「CF 编号」补注为「CF（现场问题确认单）编号」。

## Comments（ZCode 处置，2026-11-27）

- 必改 1 已在本提交处置，并按「被点到一处、全量扫同类」的既定教训全票复扫：另补同段 80 行编号串内的裸 CF（「202611-SA-CF（现场问题确认单）-NJFGS-001」）——R05 同型遗留的根因是只改评审点名行、未扫同段同类，本次两处一起改净。
- 链条：R07 有条件通过＋处置（499d5ea）→ R08 有条件通过（本必改）＋处置（本提交）→ R09 微确认通过即按 v0.4 分级计数达成高风险两轮。
