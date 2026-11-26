# 评审请求 R17：M2（里程碑 2，计划与执行）03＋06 支撑组票（调减＋变更历史＋证据附件）

- 评审范围：git diff 7628405...23895ac（当前 HEAD（当前提交）：23895ac）——21 个文件、+2672/−40：调减六函数＋变更历史时间线（plan-service）、证据服务＋10 个路由、两页增补、`operation-log-service` 登记、`tools/smoke-m2-prep.ts` 双环境变量守卫、测试＋1 文件＋27 项
- 票面来源：`.scratch/plan-m2/issues/03-plan-reduction.md`（含变更历史追溯验收项）、`06-assessment-evidence.md`
- 规格来源：`.scratch/plan-m2/spec.md`「计划变更·调减（工单 03）」「评估证据附件（工单 06）」「操作日志」「权限与菜单」节、必列义务⑤⑧、D7、D8、D16（均已裁定同意）；锁版触发清单以正文「检查单实例执行基础」为唯一全列处
- 规范来源：`docs/adr/`（两份架构决策记录——工单 06 的存档与受控下载对应 ADR-0002（架构决策记录第 2 号）配套体系「附件存储」行与修订 3）、`AGENTS.md` 写作规范、`docs/agents/multi-agent.md` v0.4
- 上一轮报告：无（本单元首审；R07—R16 是前五单元的评审）
- 输出：按协议第 5 节格式落盘 `.scratch/plan-m2/reviews/R17-review.md`，每轴 400 字以内
- 风险级别：**高风险**（文件上传与受控下载、审批应用事务、变更历史聚合）——两轮制

## 已知事项（供核对，不是结论）

1. **险情与处置（2026-11-26，实施者自纠＋窗口复核）**：实施者冒烟预置脚本首版只校验 `DATABASE_URL` 未校验 `UPLOAD_DIR`，`importDocx` 曾把黄金分册原件写入真实存档（`data/uploads/standard-import/2026-11-26/`，与既有文件同哈希、开发库无行引用）——已当场删除恢复（窗口复核：存档回 1 文件、开发库指纹 1765376 不变）；`tools/smoke-m2-prep.ts` 已补双环境变量守卫（拒绝运行除非都指向 `data/test-` 前缀）；05＋07 单元冒烟遗留（`test-m2-smoke.db` 一族＋上传目录）已清。请核守卫实现与规格 Further Notes「连库命令铁律」的适配。
2. 实施者 19 条取舍已记两票 Comments；值得抽核的五条：①快照另存 `reducedPlanChecklistIds`；②`plan_change` 的 rejected 词表值不用（退回转 returned 可改重提）；③提交与审批通过时对已填写实例复过守卫；④`stored_file` 存相对路径（与 import_batch 旧做法不同——照列注释）；⑤权限拒绝日志分层（范围拒绝带对象、权限码拒绝不带）。
3. 票面静默点两处（已在 Comments 声明）：变更历史时间线未含工单 08 的 offline_transfer 事件（该对象类型属工单 08）；e2e 未对「调减混有已填写实例整单拒绝」构造（服务层已细验＋窗口探针已证）。
4. 窗口探针已证：上传→锁版（D8）→隔离存档目录→无权 403＋permission.denied 日志→持 `plan.write` 200→已锁版实例调减 400 整单拒绝→变更历史时间线（entry/task 事件带 actionLabel）。
5. 测试基线现为 26 文件 557 项（530＋27）。
