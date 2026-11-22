# AGENTS.md

本仓库的智能体协作配置。ZCode（主力实现）与 Codex（外部评审）共用本文件。

## Agent skills

### Issue tracker

本地 markdown 模式：规格与工单以文件形式存放在 `.scratch/` 下（一功能一目录）。见 `docs/agents/issue-tracker.md`。

### Triage labels

使用默认五个状态角色（needs-triage / needs-info / ready-for-agent / ready-for-human / wontfix），本地文件模式以工单文件内 `Status:` 行记录。见 `docs/agents/triage-labels.md`。

### Domain docs

单上下文布局：仓库根 `GLOSSARY.md`（存在时）+ `docs/adr/`。见 `docs/agents/domain.md`。

## 写作规范（硬性）

所有全大写英文缩写**每次出现**都必须括号附中文解释，例如「符合性报告（CR）」「架构决策记录（ADR，Architecture Decision Record）」——包括对话、代码注释、工单、评审报告、界面文案。常用对照见 GLOSSARY.md（建立后）或问用户。

## 多智能体协作

实现与评审的文件信箱协议见 `docs/agents/multi-agent.md`（v0.1 已生效）。任何一方开工前必读。
