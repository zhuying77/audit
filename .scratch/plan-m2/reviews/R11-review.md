# 评审报告 R11：M2（里程碑 2，计划与执行）工单 04（code-review 技能）

评审范围：git diff b049fc8...6f9bade（13 文件、+2797/−7）。两个新的只读子代理（规范轴＋规格轴），全量任务书。风险级别：高风险（两轮制）。

## Standards 轴（规范）

**硬违规**
- `issues/04-monthly-dispatch.md:87/88/92`：PB-2027-001、TP-001、CK-2026-001 二次出现未括注（首现均括注）。

**判断题（Fowler（福勒）坏味道）**
- `server/api/tasks/index.get.ts:12-16`：月份预检与服务层 MONTH_RE 校验重复；以 `throw domainResult(()=>{throw…})` 充当 400 构造器（`http-errors.ts` 现成 badRequest）。
- `task-dispatch-service.ts:94/134`：recordEvent/objectEvents 与 `plan-service.ts`/`checklist-template-service.ts` 的事件清单与 actorSnapshotJson 解析逐字同构——第三份内联（任务书①核实成立）。
- `task-dispatch-service.ts:189/201/368/900`：四个 scope 解析小函数同构。
- `task-dispatch-service.ts:771/1023/1094`＋`monthly.vue:27/34/526`：状态词表服务端与页面双源；行视图 executionStatusLabel 页面弃用。
- `server/api/tasks/[id].patch.ts:20/25/34/40`：同一 {rejected, missing, missingMessage} 四份逐字。
- `task-dispatch-service.ts:71`：TaskPreparation 名不副实（实装排期与负责人暂存）。
- `task-dispatch-service.ts`（1144 行）、`monthly.vue`（649 行）：发散式变化（工单 05/07 将叠加，留档拆分）。

**合规抽查**：接口闸同构✓；编号豁免口径✓；页面文案与测试标题括注全量✓；转单复用落点、授权校验单点✓；两份 ADR（架构决策记录）辖域未触及。

## Spec 轴（规格）

- **缺失**：无实质缺失——17 条验收均有实现与证据。唯票面「含并发路径的断言」由直插撞 `plan_entry_id` 唯一索引的代理用例覆盖，`ensureTask` 撞索引读回分支未被直接执行。
- **越界**：未发现。12 条取舍均属实现细节级且已记 Comments。
- **存疑**：①下发整单校验在事务外预读，并发插入撞 `uq_execution_task_checklist` 时以原始 UNIQUE（唯一）错误回滚而非可读 400——票面「唯一索引兜底」成立，仅报错形态粗糙。②取舍②核实无误（模板无标准项放行、下发按生效版本适用范围重查，合规格整专业口径）。③**复活路径整删评估行重建：工单 05 落临时项后（D8 追加临时项不锁版、`first_filled_at` 可空），带临时项的未填写实例撤回复活将静默丢失临时项——票面与规格均未授权此删除，需在 05 复核**。④取舍①③④与代码一致。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据：无缺失、无越界，四条已知取舍全部核实成立；必改仅三处括注；存疑③为前瞻性问题（05 未落地前不可复现），以约束前置处置。按 v0.4：处置后下一轮通过即达成。

**必改项（窗口归纳）**
1. 工单 Comments 三处编号二次出现补括注。

**处置安排（记录）**
- 存疑③：记工单 04 Comments＋写入工单 05 实施任务书（撤回校验须含临时项、或复活按「换版保留临时项」同语义处理），05 验收含此断言。
- 存疑①与缺失注：接受（票面明言兜底、代理用例覆盖约束）。
- 判断题七条：记里程碑末专项清理（照 R09 先例）。

## Comments（窗口核实与处置）

- 两轴发现逐条核实均属实。必改一处（三行括注）已直改；处置记录见工单 04 Comments 末条。
- 本单元无代码改动处置——提交 6f9bade 的代码即评审对象，处置仅涉文档。
