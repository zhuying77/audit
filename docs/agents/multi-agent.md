# 多智能体协作协议（v0.1，2026-11-22 用户审定生效）

> 本文件是 ZCode（主力实现）与 Codex（外部评审）在本仓库协作的「宪法」。任何一方开工前必读本文件与 GLOSSARY.md（存在时）。

## 1. 角色与拓扑

| 角色 | 智能体 | 形态 | 职责 |
|---|---|---|---|
| 编排者 + 实现主力 | ZCode | 桌面会话（可调 Bash（命令行）、后台任务） | 规格撰写、工单拆分、TDD（测试驱动开发）实现、修复、合并 |
| 外部评审 | Codex | 桌面端（交互式深审）或 CLI（命令行界面）无头模式（自动化轮次） | 双轴代码评审：Standards（规范）轴 + Spec（规格）轴 |
| 人类 | 用户 | —— | 拍板、仲裁争议、确认合并 |

## 2. 共享上下文（双方开工前必读）

- `GLOSSARY.md`（未建则跳过）：领域术语表
- `docs/adr/`：架构决策记录（ADR，Architecture Decision Record），已定决策不得复议
- `.scratch/<feature>/spec.md` 与 `issues/`：当前功能的规格与验收标准
- 本文件

## 3. 文件信箱与轮次

```
.scratch/<feature>/
├── spec.md                  # 规格（ZCode 写）
├── issues/                  # 工单（ZCode 写）
├── review-request.md        # 评审请求（ZCode 写，每轮覆盖更新，带轮次号）
└── reviews/
    └── R<NN>-codex.md       # 评审报告（Codex 写，一轮一文件，不覆盖历史）
```

一轮评审 = ZCode 提交实现 → 写 `review-request.md` → Codex 产出 `reviews/R<NN>-codex.md` → ZCode 修复 → 下一轮（NN+1）。**连续两轮「通过」方可合并**。

## 4. 评审请求模板（review-request.md）

```markdown
# 评审请求 R<NN>：<feature>

- 评审范围：git diff <fixed-point>...HEAD（当前 HEAD：<sha>）
- 规格来源：.scratch/<feature>/spec.md
- 规范来源：docs/adr/、GLOSSARY.md（如存在）
- 上一轮报告：reviews/R<NN-1>-codex.md（复轮时必附）
- 输出：按协议第 5 节格式写 reviews/R<NN>-codex.md，每轴 400 字以内
```

## 5. 评审报告模板（reviews/R<NN>-codex.md）

```markdown
# 评审报告 R<NN>：<feature>（Codex）

## Standards 轴（规范）
- 逐条发现：文件:行号 + 坏味道/规范条目 + 修复建议（均为判断题，非硬违规）

## Spec 轴（规格）
- 缺失：规格要求了但未实现（引用规格原句）
- 越界：规格未要求但实现了（scope creep，范围蔓延）
- 存疑：看似实现但可能不对

## 结论
- [ ] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [ ] 需返工
```

## 6. 行为红线

1. 任何一方不得编辑对方的产物文件；对报告有异议 = 新开一轮或在文末追加 `## Comments` 段
2. ADR（架构决策记录）不复议；有异议 → 报告中标注「与 ADR-XXXX 矛盾，提请人类裁决」
3. 评审只对 diff（两次提交之间的差异），不重审全库
4. 单轮全部工件 ≤ 一个上下文窗口（规格 + diff（差异）+ 报告）
5. 所有全大写英文缩写附中文括号解释（项目书写规范）

## 7. 触发方式

- **L1 人工中继**：用户在 Codex 桌面端发送——「按 docs/agents/multi-agent.md 执行 .scratch/<feature>/review-request.md」
- **L2 文件信箱**：话术同上且固定不变，上下文全部来自文件
- **L3 自动（ZCode 编排，冒烟测试通过后启用）**：

  ```
  codex exec --cd D:\ZProject\audit --sandbox read-only ^
    "按 docs/agents/multi-agent.md 第 4、5 节执行 .scratch/<feature>/review-request.md，报告打印到标准输出"
  ```

  ZCode 捕获标准输出后落盘为 `reviews/R<NN>-codex.md`（Codex 全程只读沙箱，不授予写权限）

## 8. 变更

v0.1：2026-11-22 用户审定生效。修订需用户确认并记入 git 提交。
