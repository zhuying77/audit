# 多智能体协作协议（v0.3，2026-11-23 外部评审改由本地技能执行）

> 本文件约定开发方与 Codex 在本仓库的实现、决策及评审协作。任何一方开工前必读本文件与领域术语表（存在时）。

## 1. 角色与拓扑

| 角色 | 智能体 | 形态 | 职责 |
|---|---|---|---|
| 编排者 + 实现主力 | ZCode / GLM（开发主力模型） | 桌面会话或 CLI（命令行界面） | 规格撰写、工单拆分、TDD（测试驱动开发）实现、修复；满足评审与用户确认后合并 |
| 需求代理与决策 | Codex | 桌面端或 CLI（命令行界面） | 解释已有需求、在授权内代答开发问题、记录结论与依据；边界见 `decision-proxy.md` |
| 外部评审 | **code-review 技能**（matt-pocock-skills，由 ZCode 编排调用） | Skill（技能）调用：双轴并行子代理（Standards（规范）轴 + Spec（规格）轴） | 双轴代码评审：Standards（规范）轴 + Spec（规格）轴；报告由 ZCode 落盘 |
| 人类 | 用户 | —— | 需求及架构实质变更、超出代理授权的争议裁决、确认合并 |

本文后续出现的 ZCode 指承担实现与编排职责的开发方，GLM（开发主力模型）接手时沿用同样的文件归属与评审流程。开发问题的代理答复不等同外部评审通过。**评审由 code-review 技能执行，但「连续两轮通过 + 用户确认合并」的独立性与门槛不变——技能也是 ZCode 侧的能力，因此评审结论必须附可核对的证据（文件:行号 + 引用原文），用户可抽查。**

## 2. 共享上下文（双方开工前必读）

- `GLOSSARY.md`（未建则跳过）：领域术语表
- `docs/adr/`：架构决策记录（ADR，Architecture Decision Record），已定决策不得复议
- `.scratch/<feature>/spec.md` 与 `issues/`：当前功能的规格与验收标准
- 本文件
- `docs/agents/project-context.md`：项目知识入口；涉及代理决策时另读 `decision-proxy.md` 和 `decision-log.md`

## 3. 文件信箱与轮次

```
.scratch/<feature>/
├── spec.md                  # 规格（ZCode 写）
├── issues/                  # 工单（ZCode 写）
├── review-request.md        # 评审请求（ZCode 写，每轮覆盖更新，带轮次号）
└── reviews/
    └── R<NN>-review.md      # 评审报告（code-review 技能产出、ZCode 落盘，一轮一文件，不覆盖历史）
```

一轮评审 = ZCode 提交实现 → 写 `review-request.md` → 以 code-review 技能评审、ZCode 把聚合报告落盘为 `reviews/R<NN>-review.md` → ZCode 修复 → 下一轮（NN+1）。**连续两轮「通过」方可合并**。历史文件 `R01-codex.md`—`R03-codex.md` 是 v0.2 时代 Codex 的产物，保留原名不改。

## 4. 评审请求模板（review-request.md）

```markdown
# 评审请求 R<NN>：<feature>

- 评审范围：git diff <fixed-point>...HEAD（当前 HEAD：<sha>）
- 规格来源：.scratch/<feature>/spec.md
- 规范来源：docs/adr/、GLOSSARY.md（如存在）
- 上一轮报告：reviews/R<NN-1>-review.md（复轮时必附；v0.2 时代为 R<NN-1>-codex.md）
- 输出：按协议第 5 节格式落盘 reviews/R<NN>-review.md，每轴 400 字以内
```

## 5. 评审报告模板（reviews/R<NN>-review.md）

```markdown
# 评审报告 R<NN>：<feature>（code-review 技能）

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

## 7. 触发方式（v0.3：code-review 技能）

- **编排**：ZCode 调用本地 **code-review 技能**（matt-pocock-skills）执行评审，输入全部来自 `review-request.md`：固定点（评审范围里的基点 SHA，如 `ab17fef`）、规格来源、规范来源（`docs/adr/`、`GLOSSARY.md`、AGENTS.md 写作规范，另加设计文档等仓库自有标准）。
- **执行**：技能按其流程固定点校验 → 并行两个子代理（Standards（规范）轴对文档化标准 + Fowler（福勒）坏味道基线；Spec（规格）轴对缺失/越界/存疑，引用规格原句）→ 聚合双轴报告（每轴 ≤ 400 字）。
- **落盘**：ZCode 把聚合报告按协议第 5 节模板（含「结论」勾选，由 ZCode 按技能发现归纳并注明判据，用户可复核）写入 `reviews/R<NN>-review.md`，一轮一文件，不覆盖历史。
- **独立性**：技能与子代理只读仓库、只对 diff（两次提交之间的差异）评审；ZCode 不得在报告落盘后修改其发现内容（格式整理除外），对发现有异议 = 新开一轮或在文末追加 `## Comments`。
- 不再使用 Codex 做评审；Codex 仅保留需求代理（协议第 8 节）

## 8. 决策信箱

开发问题写入 `.scratch/<feature>/questions/q001.md`，代理答复写入 `.scratch/<feature>/decisions/q001-codex.md`。格式、授权边界和只读调用方式见 [需求代理规则](decision-proxy.md)。各轮历史不覆盖；开发方引用结论编号更新自己的工单与实现。

本节补充用户已授权的日常需求代理能力，不改变既定架构不可擅改、连续两轮评审通过及用户确认合并的要求。代理答复、评审请求和评审报告分别保存。

## 9. 变更

v0.1：2026-11-22 用户审定生效。修订需用户确认并记入 git 提交。

v0.2：2026-11-23 根据用户本轮明确授权增加开发模型接手、需求代理职责与决策信箱，授权来源见 [授权记录](decision-log.md)。本轮未更改业务规则或架构选型。

v0.3：2026-11-23 用户裁定：外部评审由 Codex 改为本地 **code-review 技能**（matt-pocock-skills，双轴并行子代理），触发方式见第 7 节；报告文件名由 `R<NN>-codex.md` 改为 `R<NN>-review.md`（历史文件保留原名）；「连续两轮通过 + 用户确认合并」的门槛与行为红线不变。Codex 保留需求代理职责（第 8 节）。授权来源见 [授权记录](decision-log.md)。
