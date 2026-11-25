# 09: 自制检查单——提交审批、修订、停用与版本差异

**What to build:** 自制检查单目前只能停在草稿。本票做完整生命周期：提交审批（流程由配置 `checklist_workflow` 驱动，提交时写快照）→ 审批人通过即生效（原生效版本转历史），或退回（意见必填）→ 生效后可「修订」出新的草稿版本 → 停用与启用（原因必填）。详情页补齐「版本历史」「审批记录」「变更记录」三个页签，并能在页面上比较两个版本的检查项差异。

**Blocked by:** 08（检查项编辑器）。

Spec: `.scratch/checklist-m1/spec.md`（「自制检查单」一节、待用户裁定 D6、D15、D18）

Category: enhancement
Status: ready-for-agent

- [ ] 提交：只有最新修订号、且状态为草稿或退回的版本可提交；检查项至少一项且逐项通过工单 07 的校验；提交后状态 `under_review`、记提交时间；不满足条件得 400 并说明原因（证据：服务层测试）
- [ ] 提交时读取当前生效的流程配置 `checklist_workflow`，把配置标识、修订号、节点写进版本的流程快照；库里没有生效配置、或配置不是单节点时拒绝提交并说明原因（证据：服务层测试）
- [ ] 审批通过：需 `checklist.custom.approve`（以版本上的流程快照为准）；版本转 `effective`、记生效时间；同检查单原有生效版本转 `historical`；全程只有一个生效版本（证据：服务层测试）
- [ ] 退回：需同一权限；意见必填；版本转 `returned`（证据：服务层测试）
- [ ] 提交事件先记为待办（`state` 为 `pending`），审批办结时置为完成并追加审批事件；提交、退回、通过各记一条业务事件（人、时间、意见、修订号）（证据：服务层测试）
- [ ] 修订：生效中的检查单可基于生效版本新建草稿版本（修订号加一，检查项与键照搬）；已有草稿、退回或审批中的版本时得 400（证据：服务层测试）
- [ ] 停用与启用：需 `checklist.custom.disable`；原因必填；停用要求有生效版本且没有审批中的版本；停用后不可编制、提交、修订，生效版本原样保留；启用后恢复（证据：服务层测试）
- [ ] 重复提交、重复审批、对已不在审批中的版本审批，都被状态条件挡住，不产生第二条事件（证据：服务层测试）
- [ ] 版本差异：任意两个版本的检查项差异分新增、移除、内容或检查说明变化、顺序变化、未变五类，按键匹配（证据：服务层测试）
- [ ] 查询接口：检查单的业务事件清单（动作、操作人、时间、意见、修订号）、版本差异；写接口各有 400、403、401 的形态用例（证据：端到端用例）
- [ ] 详情页三个页签：版本历史（版本号、状态、提交与生效时间、操作人；可切到任一版本查看，可选两个版本比较，差异用标记区分五类）、审批记录（提交、退回、通过）、变更记录（新建、保存、新建修订版本、停用、启用）（证据：冒烟清单）
- [ ] 页签不叫「操作日志」：它展示的是业务事件，名称要与工单 05 的系统操作日志区分开（证据：读页面文案）
- [ ] 「提交审批」「修订」「停用」「启用」「通过」「退回」入口按状态与权限显示；服务端校验不依赖它们（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「自制检查单」一节（含页签命名那一条）、待用户裁定 D6、D15、D18；`docs/agents/decision-log.md` 的 domain-001（自动换版以同一检查单身份、多版本并存为前提）。
- `docs/design/database-design.md` 3.1 节（检查单版本的状态流转）、第 9 节（流程用配置版本、少量状态与业务事件，不建流程引擎）、第 10 节。
- `server/db/schema.ts` 的 `checklist`、`checklist_version`、`business_event`；种子里的 `checklist_workflow`。
- 工单 07、08 的服务、接口与页面。

### 做法

1. 服务（在 `server/utils/custom-checklist-service.ts` 里扩展）：
   - `submitVersion(db, actor, checklistId, revision, now)`；`reviewVersion(db, actor, checklistId, revision, { decision, comment }, now)`；`createRevision(db, actor, checklistId, now)`；`setChecklistStatus(db, actor, checklistId, { action, reason }, now)`；`diffVersions(db, checklistId, revisionA, revisionB)`；`listChecklistEvents(db, checklistId)`。
   - 状态流转一律用「按旧状态条件更新」：更新语句带上旧状态条件，更新行数为 0 就拒绝。版本表没有并发修订号列，靠这个防重复提交、重复审批。
   - 流程快照的形状：`{ settingId, revisionNo, nodes: [{ code, name, permission }] }`。审批时要求的权限码取快照里第一节点的；快照为空时退回读当前生效配置。
   - 停用后不可编制：保存、提交、修订三个操作先看检查单是否在用。
   - 差异按键匹配：只在一边的是新增或移除；两边都有但标准项指向的条款、正文或检查说明不同的记为内容变化；都在且顺序相对改变的记为顺序变化。
2. 接口（`server/api/checklists/` 下新增六个文件）：
   - `POST /api/checklists/[id]/versions/[revision]/submit`（权限 `checklist.custom.write`）
   - `POST /api/checklists/[id]/versions/[revision]/review`，请求体 `{ decision: 'approve' | 'return', comment? }`（权限 `checklist.custom.approve`；`return` 时 `comment` 必填）
   - `POST /api/checklists/[id]/revisions`（新建修订版本；权限 `checklist.custom.write`）
   - `POST /api/checklists/[id]/status`，请求体 `{ action: 'disable' | 'enable', reason }`（权限 `checklist.custom.disable`；原因必填）
   - `GET /api/checklists/[id]/events`
   - `GET /api/checklists/[id]/versions/[revision]/diff?against=<修订号>`
3. 页面：
   - 详情页加三个页签：版本历史、审批记录、变更记录。页签名用「变更记录」而不是需求原文的「操作日志」，是因为它展示的是业务事件，而系统里另有一份按需求 SYS-08 记的操作日志（工单 05），同名会让人找错地方。
   - 版本历史里可切版本、可比较；差异视图在检查项表上加「新增／移除／变化」标记，顺序变化的用序号对照说明。
   - 检查项页签：可编辑时显示「提交审批」；当前看的是生效版本且可修订时显示「修订」；审批人看到审批中的版本时显示「通过」「退回」（退回要填意见）。
   - 列表页行内动作按状态与权限增减，停用、启用要填原因。
4. 测试：
   - `test/custom-checklist-service.test.ts` 增补，覆盖验收第 1—9 条。
   - `test/e2e-checklist.test.ts` 增补一条完整链路：新建 → 编制保存 → 提交 → 退回 → 重提 → 通过生效 → 修订 → 新版本生效（旧版转历史）→ 停用 → 启用；并覆盖 400、403、401 的形态。

### 影响面

自制检查单的服务、六个新接口、详情页与列表页。标准检查单不受影响（它的版本不经这套流程）。

### 对真实开发库意味着什么

本票不改开发库；审批能否走通依赖工单 02 的重跑种子（流程配置与角色绑定）。

### 不做

不做多节点审批与流程配置界面；不做撤回提交；不做提交人回避；不做通知与待办页面（待办事件已留落点）；不改标准检查单。

## Comments

- 2026-11-26 01:5x 打包单元实施交付（执行窗口 `sess_96be6d8d`，实施子代理 00:2x—01:4x 依 07→08→09 顺序完成三票；窗口独立验证后提交，三票一个实施＋评审单元、一次提交）：typecheck（类型检查）退出码 0；`npm run test` 18 个文件 343 项全过（打包单元前基线 302，+1 文件 +41 项）。真实库一族文件与真实存档前后核对不变。详见工单 07 的 Comments（打包单元的完整记录落在那里，本票不重复）。
