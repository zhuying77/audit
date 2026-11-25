# 评审请求 R09：checklist-m1 工单 02（角色权限，确认轮）

- 评审范围：R08 处置的增量——git diff 572d73b...3fd9984 的代码部分（`app/`：新增 `app/composables/archive-download-permission.ts`（composable（组合式函数），Nuxt 自动导入）、两个标准导入页面改用该 composable 并删去各自的重复 computed（计算属性）与文案、`app/stores/auth.ts` 的 `can()` 参数由 `string` 收紧为 `PermissionCode` 联合类型；当前 HEAD（最新提交）：3fd9984）。工单 02 的主体实现自 572d73b 起冻结，未再改动
- 规格来源、规范来源：同 R08（见 `reviews/R08-review.md` 头部与评审请求存档——本请求为覆盖更新，R08 请求内容已并入 R08 报告所在提交）
- 上一轮报告：reviews/R08-review.md（两轴均「通过」；三条判断题的处置记录在其 Comments：采纳两条＝本次增量，不采纳一条留档）
- 重点（窄）：①增量是否与 R08 前行为等价（显隐逻辑同一句、文案同一句、类型收紧不改变运行时行为）；②composable 的自动导入在类型检查与端到端构建下真实成立（窗口已跑 typecheck（类型检查）退出码 0 与 14 个文件 267 项全过，评审读代码核对即可）；③增量里有没有新的违规或越界
- 输出：按协议第 5 节格式落盘 .scratch/checklist-m1/reviews/R09-review.md，每轴 400 字以内
- 计数说明：按分级制（decision-log process-001），本票为高风险票——R08「通过」为第一个通过位，本轮「通过」即视为达成连续两轮、关票；「需返工」全部重置
