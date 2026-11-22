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

## 开发阶段入口（2026-11-22）

- 当前功能：标准库导入（ISM（IOSA 标准手册）Word（微软文字格式）/PDF（便携文档格式）解析）——方案见 `docs/design/standard-import-parsing-solution.md`（spike（原型验证）已跑通：77 条款/完整率 100%/残余 0，基准 `tools/spike_parse_org.py`）
- 实施进度（2026-11-22）：spec 与 T0–T5 六票在 `.scratch/standard-import/`。T0 脚手架、T1 解析器核心、T2 受控导入与解析预览已实施并提交，状态 ready-for-human（待人工验收）；T3–T5 未开工。全量测试 16 项通过（`npm run test`；本机安装依赖须加 --legacy-peer-deps）
- T2 有 6 项待用户裁定（D2 字面与实现的冲突、预览形态、置信标记取值、摘要数字个数、开发库坏记录处置、ORG 1.6.1 的规范级别在检查单里印错时以哪个为准），详见 `.scratch/standard-import/issues/02-import-preview.md` 的 Comments；T3 开工前宜先裁定
- 本机开发环境注意事项（依赖安装、端到端测试隔离、开发服务器的启动与清理）见同一工单的「环境须知」
- 冒烟测试已完成（2026-11-22）：R01 报告在 `.scratch/smoke-test/reviews/R01-codex.md`，结论=有条件通过，SMOKE: ok（文件信箱链路验证通过）；三项修订已采纳并提交（`ab17fef`）
