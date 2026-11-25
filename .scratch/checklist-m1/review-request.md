# 评审请求 R06：checklist-m1 工单 01（登录门，首轮）

- 评审范围：git diff 5ea9579...8dafe80 的代码部分（`app/`、`server/`、`test/`，14 个文件：新增 4 个、修改 10 个；当前 HEAD（最新提交）：8dafe80）。同一提交里的工单 Comments、状态文件与延后账本不在评审范围
- 规格来源：
  - `.scratch/checklist-m1/issues/01-auth-gate.md`（What to build、12 条验收项、「实施说明」「不做」；Comments 里有实施子代理的自测与冒烟清单、替用户先做的取舍 5 条、票面与代码对不上的 3 处，以及执行窗口的独立验证记录）
  - `.scratch/checklist-m1/spec.md` 的「登录门」一节、待用户裁定 D1、「Testing Decisions」、「每张票的共同约定」
- 规范来源：AGENTS.md（写作规范、「开发阶段入口」）、docs/adr/0001-demo-tech-stack.md、docs/adr/0002-doc-and-ancillary-stack.md、docs/agents/multi-agent.md、.scratch/autopilot/runbook.md「硬约束」节、周边既有代码的写法（`server/utils/session.ts`、`server/utils/http-errors.ts`、`app/stores/auth.ts` 的原有部分、既有的端到端测试）
- 替用户先做的取舍：`.scratch/autopilot/deferred.md` 第 50—54 条（工单 01 实施时的 5 条）
- 上一轮报告：无（本票首轮）
- 重点：①安全性——有没有绕过登录门的途径（路径变体、公开接口白名单的匹配、重定向地址的构造、回跳地址的校验）；②与票面的符合度——12 条验收项是否都有对应的实现与证据；票面「实施说明」与代码不一致的 3 处，实施子代理按实测调整得对不对；③测试改动的质量——三个既有端到端文件的断言是否确实一行没动，真实数据守卫是否还在，新增用例是否真的在检验登录门；④写作规范与注释是否如实（全大写英文缩写的括注、注释与新行为一致）；⑤有没有越界（做了工单 02 或 03 的事）
- 输出：按协议第 5 节格式落盘 .scratch/checklist-m1/reviews/R06-review.md，每轴 400 字以内
