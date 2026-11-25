# 评审请求 R09：M2（里程碑 2，计划与执行）01＋02 组票（年度计划编制＋审批与发布）

- 评审范围：git diff 725475b...02d56b9（当前 HEAD（当前提交）：02d56b9）——34 个文件、+4702/−42：计划服务／编号服务／推导模块／接口闸＋17 个路由＋年度计划页＋侧栏；种子与权限清单扩展（权限码 8→12、`plan_workflow` 配置九类）；测试＋2 文件＋44 项（服务层 32、端到端 12）
- 票面来源：`.scratch/plan-m2/issues/01-plan-drafting.md`、`02-plan-approval-publish.md`
- 规格来源：`.scratch/plan-m2/spec.md`（「年度计划编制」「审批与发布」「权限与菜单」「操作日志」「数据约定」「待用户裁定」D1—D3、D12、D13、D17——**均已裁定同意**，权威记录 `ruling.md`；Further Notes 共同约定与评标节奏版剧本）
- 规范来源：`docs/adr/`（两份架构决策记录）、`AGENTS.md` 写作规范、`docs/agents/multi-agent.md` v0.4
- 上一轮报告：无（本单元首审；R07、R08 是模板单元的评审）
- 输出：按协议第 5 节格式落盘 `.scratch/plan-m2/reviews/R09-review.md`，每轴 400 字以内
- 风险级别：**高风险**（种子权限扩展、审批配置驱动、快照冻结语义）——两轮制

## 已知事项（供核对，不是结论）

1. typecheck（类型检查）退出码 0，但有两条 Nuxt 自动导入重名 WARN（警告）（`publishBatch` 与 `BatchDetail`——`plan-service` 与既有 `publish-service`/`import-service` 撞名）：实施者称路由均显式导入、dev 冒烟无碍；请核自动导入路径上是否有误用风险。
2. 实施者取舍（已记两票 Comments，共 16 条）里值得抽核的三条：①**批次退回状态可编辑**（收紧点只在 `EDITABLE_BATCH_STATUSES`）；②预演「缺项」口径＝单位有其他专业的实施记录但本批未安排（规格未定义）；③`published_scope_json` 落为单条目快照对象（与整批快照同构）。
3. 端到端对「引用更新」的构造走了标准导入覆盖发布路径（直改测试库＋再 sync）——服务层另有自制检查单路径的双保险。
