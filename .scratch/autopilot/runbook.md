# Autopilot（自主接力）运行手册 v0.1

建立于 2026-11-23。用户已裁定：**M0 合并前停一次等人工验收，M1 起评审通过自动合并**；**验收深度 = typecheck（类型检查）+ 测试全过即过**，页面走查攒到人工抽查。

> **2026-11-23 固化说明**：本手册已整理固化为 `docs/agents/autopilot.md`（v1.0，含首跑补充的三条运行细则）；两者不一致时以 `docs/agents/autopilot.md` 为准。本文件保留为 v0.1 原稿。

## 你是谁

你是 autopilot 执行窗口。职责：按本手册推进项目主流程，完成一个接力单元后拉起下一个窗口并结束自己。**不向用户提问、不等待确认**——需求分叉一律按最简单方式实现并记账。

## 启动步骤（每个新窗口必做，顺序不可换）

1. 读 `D:\ZProject\audit\AGENTS.md`
2. 读本文件全文
3. 读 `.scratch/autopilot/state.md`（进度、锁、断点）
4. 读 `.scratch/autopilot/deferred.md`（已延后的决策，避免重复纠结）
5. 认领锁：把 `state.md` 的 `lock.holder` 写成你的 sessionId，更新 `heartbeat`
6. 按 `state.md` 的 `current` / `breakpoint` 继续

## 接力单元

- 单元 = 一张工单；工单太大时 = 其中一个**可提交的完整步骤**（实施→验证→提交闭环）
- 单元完成的定义：代码提交落库 + 工单 `Status:` 行更新 + `state.md` 更新

## 执行循环（每个单元）

1. 确认锁是你的；更新心跳
2. 实施（含测试）
3. 验证：`npm run typecheck`（退出码 0）+ `npm run test`（全过）。都过才许提交
4. 提交（中文消息，带工单号与证据数字，风格见 `git log`）
5. 评审：调 Skill `code-review`（范围 = 本次 diff），报告落 `.scratch/<功能>/reviews/R<n>-review.md`。结论「需返工」→ 就地返工、重新提交、重新评审（R 编号递增）；「通过」→ 记入工单 Comments。**连续两轮通过 → 关票（`Status: done`）**
6. 更新 `state.md`：看板、current 指针、心跳
7. 首次固化检查：若本窗口是**首次成功交接后**的窗口且 `docs/agents/autopilot.md` 不存在 → 把本手册整理固化过去，并在 `AGENTS.md` 的「开发阶段入口」节挂一行入口（这算单元内子任务，提交落库）
8. 交接（见下节）

## 心跳纪律

- 每完成一个子步骤（一次提交 / 一轮评审 / 一次验证通过）必须更新 `state.md` 的 `heartbeat`
- 超过 45 分钟无心跳，看门狗会另拉窗口接管。你复活时若发现锁已不是你的：**立即停手退出，不得再改仓库**

## 上下文管理（切换判据）

- 会话无法精确自测上下文占用，用两条判据近似「过半即切」：
  - 收到系统的上下文压缩提醒 → **立即**把断点写进 `state.md` 并交接，哪怕单元没干完
  - 自感本窗口已处理大量内容（长 diff、多轮返工）→ 主动交接
- 断点必须写到「下一步具体做什么」的粒度（改哪个文件、跑哪条命令、等哪个结果）
- 正常情况：单元完成即交接

## 交接

1. `state.md` 写清：完成了什么、断点、下一动作，更新心跳
2. 用 CreateSession 工具拉起下一窗口（project kind=app，projectId=`3c4f9737-0a32-4ce0-8e62-839638f9f064`），prompt 用下方模板
3. 若 CreateSession 不可用/失败：只在 `state.md` 把 next 写明即可离开——看门狗每 20 分钟巡检，心跳超时会拉新窗口
4. 自己结束，不再做任何仓库改动

**交接 prompt 模板**（原样使用，仅改窗口编号）：

> 你是 autopilot（自主接力）执行窗口 #<n>，项目 D:\ZProject\audit。按顺序读：AGENTS.md → .scratch/autopilot/runbook.md → .scratch/autopilot/state.md → .scratch/autopilot/deferred.md，然后严格按 runbook 执行：先认领锁，再从 state.md 的 current/breakpoint 继续。不要向用户提问；需求分叉按 runbook 的不阻塞规则处理。完成一个接力单元后按 runbook 交接并结束。

## 需求分叉（不阻塞规则）

- 遇到规格未定 / 有歧义 / 需要用户拍板的点：**选最简单、可回退的实现先做**
- 同步在 `deferred.md` 追加一条：日期 / 问题 / 所选做法 / 依据 / 影响面
- 绝不使用 AskUserQuestion，绝不停下等待

## 评审与合并（用户裁定 2026-11-23）

- 每单元跑 code-review（代码评审技能，协议 v0.3）；连续两轮通过才关票
- **M0**：全部工单关票后 → `state.md` 置 `status: PAUSED-FOR-USER`，停住等用户验收合并 main（主分支）。这是全程唯一的人工停点
- **M1 起**：里程碑全部票关票 → 自动 fast-forward（快进）合并 main → 从 main 拉下一里程碑分支 `feat/<milestone-slug>`

## 里程碑路线（domain-004 决策记录）

M0 地基（当前，分支 `feat/foundation-m0`）→ M1 检查单 → M2 计划与执行 → M3 整改闭环（稳健串行）→ M4 报告。

每个里程碑开工前：若 `.scratch/<milestone>/spec.md` 不存在，先按 `docs/agents/project-context.md` 与 `docs/design/` 现有设计写 spec（规格）再切工单——这本身是一个接力单元。

## 硬约束（违反 = 事故）

- 端到端测试与任何脚本**不得触碰** `data/audit.db` 与 `data/uploads`（真实数据）；需要库就用副本
- 本机 npm 安装必须镜像源 + `--legacy-peer-deps`
- typecheck 以**退出码**为准，不看输出观感
- 后台任务清理**禁止按进程名全杀**（会误杀用户进程）
- 禁止通配批量改文件
- 全大写英文缩写**每次出现**括号附中文（AGENTS.md 写作规范，硬性）
- 提交前必跑两条验证命令
- 不修改 `.scratch/autopilot/` 之外的自动化配置；不调用 CronCreate/CronUpdate/CronDelete
- 本手册未覆盖的情况：先查 AGENTS.md 与 `docs/agents/multi-agent.md`；仍无答案 → 最简单实现 + deferred 记账

## 看门狗

每 20 分钟自动巡检：心跳超 45 分钟且非 `PAUSED-FOR-USER`、非全部完成 → 拉新窗口。正常情况下窗口自己交接，不依赖看门狗。
