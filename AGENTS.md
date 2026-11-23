# AGENTS.md

本仓库的智能体协作配置。ZCode / GLM（开发主力模型）负责实现，Codex 负责需求代理、授权范围内的决策与外部评审。

## 新会话必读

- 首次进入项目或通过 CLI（命令行界面）接手任务时，先读 `docs/agents/project-context.md`，再按其中的任务入口读取原始依据。
- 代表用户答复开发问题或请求决策时，必读 `docs/agents/decision-proxy.md` 和 `docs/agents/decision-log.md`。已有确认直接沿用，普通实现细节按授权处理。
- 本文件和交接摘要提供导航；具体业务结论必须能追溯到规格、用户确认记录或决策记录。进度以工单最新评论、评审及当前代码为准。

## Agent skills

### Issue tracker

本地 markdown 模式：规格与工单以文件形式存放在 `.scratch/` 下（一功能一目录）。见 `docs/agents/issue-tracker.md`。

### Triage labels

使用默认五个状态角色（needs-triage / needs-info / ready-for-agent / ready-for-human / wontfix）加关闭态 `done`（已关票，2026-11-23 起），本地文件模式以工单文件内 `Status:` 行记录。见 `docs/agents/triage-labels.md`。

### Domain docs

单上下文布局：仓库根 `GLOSSARY.md`（存在时）+ `docs/adr/`。见 `docs/agents/domain.md`。

## 写作规范（硬性）

所有全大写英文缩写**每次出现**都必须括号附中文解释，例如「符合性报告（CR）」「架构决策记录（ADR，Architecture Decision Record）」——包括对话、代码注释、工单、评审报告、界面文案。常用对照见 GLOSSARY.md（建立后）或问用户。

## 多智能体协作

实现、决策与评审的文件信箱协议见 `docs/agents/multi-agent.md`（v0.3 已生效：外部评审由本地 code-review 技能执行）。任何一方开工前必读。

## 开发阶段入口（2026-11-23）

- **自主接力执行中（2026-11-23 起）**：无人值守时项目的持续执行由 autopilot（自主接力）执行窗口承担，协议见 `docs/agents/autopilot.md`；进度、锁与断点以 `.scratch/autopilot/state.md` 为唯一真源，替用户先做的选择记在 `.scratch/autopilot/deferred.md`（待用户逐条裁定）。**其他会话开工前先看 `state.md` 的锁，不要与持锁窗口并行改同一批文件**
- 当前功能：标准库导入（ISM（IOSA 标准手册）Word（微软文字格式）/PDF（便携文档格式）解析）——方案见 `docs/design/standard-import-parsing-solution.md`；解析器实测 ORG（组织）分册 77 条款 / 完整率 100% / 残余 0，对拍基准 `tools/spike_parse_org.py` 与 `.scratch/spike-org-result.json`
- 开发路线已拍板（决策记录 domain-004）：里程碑 M0 地基（48 表一次迁移+演示登录+种子）→ M1 检查单 → M2 计划与执行 → M3 整改闭环 → M4 报告；M0 与标准导入收尾并行，M3 稳健串行。**下一切片 M0 规格：`.scratch/foundation-m0/spec.md`**（待切工单；开工分支 `feat/foundation-m0` 基于 main）
- **任何一方开工前必读 `docs/agents/multi-agent.md` 与 `docs/adr/`。** T0–T3 是在未读这两者的情况下实施的，事后对照才发现实现有 5 处与已批准的决策不一致（逐条见各工单的 Comments）
- 实施进度：spec 与 T0–T5 六票在 `.scratch/standard-import/`。T0 脚手架、T1 解析器核心、T2 受控导入与解析预览、T3 人工校核工作台、T4 发布入库+差异报告+PDF（便携文档格式）交叉校验已实施，状态 ready-for-human（待人工验收；用户已对 T0–T3 的开发库批次做过一轮人工验收，77 条已确认）；T5 未开工
- 提交前的验证命令：`npm run typecheck`（0 错误；范围是 `app/`、`server/`、`shared/`，**不含 `test/`**）与 `npm run test`（56 项通过，2026-11-23 T4 实施后；本机安装依赖须加 --legacy-peer-deps）。端到端测试与页面走查都不得触碰开发库 `data/audit.db` 与真实存档 `data/uploads`
- 解析器只对 ORG（组织）分册做过逐字段对照。其余 7 册都能读出条款，但「8 个分册结构同构」的假设不成立：签派（DSP）、客舱（CAB）、飞行（FLT）三册有组织分册没有的表结构，会产生结构异常残余——详见 `docs/design/standard-import-parsing-solution.md` 第 8 节
- 用户已于 2026-11-23 裁定并落实：ADR-0001（架构决策记录第 1 号）关于服务端外部依赖的表述、ADR-0002（架构决策记录第 2 号）的解析选型与 PDF（便携文档格式）交叉校验范围均已修订（见两份文件的「修订记录」）；导入页步骤条由三步扩为四步已确认接受
- 分支流程（2026-11-23 用户裁定）：自 `26149a2` 之后的提交都在功能分支 `feat/standard-import` 上，经外部评审（协议 v0.2 为 Codex，v0.3 起为本地 code-review 技能）连续两轮通过后再合并到 main。此前的 T0–T3 提交是在改用分支之前直接提交到 main 的，没有回退
- 评审进度：R01、R02、R03 三轮结论均为「需返工」，返工均已提交（R03 的三项处置见工单 02、03 的 Comments）。R02 的决策冲突项已经用户裁定（2026-11-23：批次原件下载的按人授权**延期**、存档改按「对象+日期」目录——ADR-0002（架构决策记录第 2 号）修订 3、决策信箱 q001/q002）。**2026-11-23 用户裁定（decision-log delegation-002）：外部评审改由本地 code-review 技能执行（协议 v0.3）**，Codex 保留需求代理。**R04（首审）与 R05（复轮）均「通过」，连续两轮达成**（R04 九条建议项与 R05 五条收拢遗留均已处置，见两份报告的 Comments）——**用户已确认合并（2026-11-23，fast-forward）**；Spec 存疑项（批次级「错误明细」形态）用户裁定**接受现状**（逐条承载+批次级统计聚合，不另设字段，记录于工单 04）。评审请求在 `.scratch/standard-import/review-request.md`，各轮报告在 `reviews/`，决策信箱在 `questions/` 与 `decisions/`
- 本机开发环境注意事项（依赖安装、类型检查工具版本、端到端测试隔离、开发服务器的启动与清理、页面走查方式）见工单 02 与 03 的 Comments
- 冒烟测试已完成（2026-11-22）：R01 报告在 `.scratch/smoke-test/reviews/R01-codex.md`，结论=有条件通过，SMOKE: ok（文件信箱链路验证通过）；三项修订已采纳并提交（`ab17fef`）
