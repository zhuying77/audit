# 08: SMS（安全管理体系）模拟集成——集成行、进程内模拟端点、推送与重试

**What to build:** 确认单生效后的已入账问题可推送 SMS（安全管理体系）（模拟——INT-03、INT-04、INT-06、确认记录第 2 节第 19 项）：携带来源标识、问题编号、办理状态与附件关联引用；**本系统主控整改状态——外部响应不静默改写问题状态**。落点 `integration_record` 一问题一行（`uq_integration_object`：systemCode=SMS（安全管理体系）、objectType=issue），首推建行、重试沿用同一行与 `idempotency_key`（幂等键）；模拟端点＝进程内模拟接收函数（不出网、不起外部服务——ADR-0001（架构决策记录第 1 号）「一个进程＋一个文件」形态），带演示失败开关以演练重试。推送与重试入口在问题详情的「SMS（安全管理体系）推送」区块，手动触发（D8、义务⑩）。

**Blocked by:** 02（确认单生效是可推送的前提）。

**风险级别：** 低风险（模拟集成不出网、不改问题状态、失败可重试，无冻结或权限扩展风险点；process-001 分级评审按低风险一轮收口）。

Spec: `.scratch/rect-m3/spec.md`（「SMS（安全管理体系）模拟集成（工单 08）」节、「权限与菜单」、必列义务⑥⑩、待用户裁定 D8；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 推送范围与内容（INT-03、INT-06、确认记录第 2 节第 19 项）：确认单生效后的已入账问题可推送，携带来源标识、问题编号、办理状态与附件关联引用；未生效或未入账的问题推送被拒；**本系统主控整改状态——外部响应不静默改写问题状态**（INT-05/INT-06 的写入方与主状态口径按确认记录第 19 项）（证据：服务层测试——推送前后 issue 行不变断言、未生效被拒）
- [ ] 集成行（INT-04）：`integration_record` 一问题一行（`uq_integration_object`：systemCode=SMS（安全管理体系）、objectType=issue）——首推建行，重试沿用同一行与 `idempotency_key`（幂等键，防重复创建）；`mode` 恒 simulated（模拟——约束允许 live（真实）但本切片不提供切换）；请求/响应快照（`request_snapshot_json`/`response_snapshot_json`）、`attempted_at`、`retry_count` 落行；成功回执外部编号（`external_id`）（证据：服务层测试——重试不新建行、`retry_count` 递增、快照落行）
- [ ] 模拟端点：进程内模拟接收函数（不出网、不起外部服务——ADR-0001（架构决策记录第 1 号）「一个进程＋一个文件」形态），带演示失败开关以演练重试（开关实现取最简：参数或环境注入，不做界面）（证据：服务层测试——开关关/开两态各一用例：成功回执外部编号、失败后重试成功）
- [ ] 事件：每次推送/回执/重试记业务事件（对象类型 `issue`——已在 M2（里程碑 2，计划与执行）白名单；快照含集成行标识与结果，不新增集成对象类型——义务⑩使用侧）（证据：服务层测试）
- [ ] 入口与权限（D8）：推送与重试入口在问题详情的「SMS（安全管理体系）推送」区块，需 `ledger.manage`、触发方式手动（不自动推送、不做批量推送；批量与自动触发留正式版）（证据：服务层测试——无码角色被拒）
- [ ] 页面：台账详情抽屉的「SMS（安全管理体系）推送」区块——推送/重试按钮（按 `ledger.manage` 显示）、集成行状态与请求/响应快照展示（证据：冒烟清单）
- [ ] 权限与形态：无权 403、未登录 401、未生效推送 400——端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m3-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「SMS（安全管理体系）模拟集成（工单 08）」节、「权限与菜单」、必列义务⑥⑩、待用户裁定 D8、「每张票的共同约定」（Further Notes）。
- 用户确认记录第 2 节第 19 项（SMS（安全管理体系）问题主控——本系统主控整改闭环）——规格「用户裁定」行有摘录；需求 14.3 节（INT-01—06）。
- ADR-0002（架构决策记录第 2 号）配套体系「SSO（单点登录）/SMS（安全管理体系）集成＝模拟推送端点」行与修订记录——模拟定位的决策依据。
- `server/db/schema.ts` 的 `integration_record`（`uq_integration_object`、`ck_integration_mode`、`ck_integration_status`、`ck_integration_retry` 全列）、`issue`、`business_event`（`source_event_id` 关联）；工单 01、02 的产物。

### 做法

1. 集成服务 `server/utils/sms-integration-service.ts`（新建）：`push(db, actor, issueId, now)`（生效与入账校验→建行或沿用→调模拟端点→落快照/`attempted_at`/`retry_count`→事件）、`retry`（沿用同一行与 `idempotency_key`（幂等键））、模拟接收函数（含演示失败开关）。
2. 接口：`POST /api/issues/[id]/sms-push`、`POST /api/issues/[id]/sms-retry`、`GET /api/issues/[id]/sms-record`。写接口开头 `requirePermission(event, 'ledger.manage')`；报错走共用映射。
3. 页面：台账详情抽屉「SMS（安全管理体系）推送」区块（工单 01 建的抽屉扩展）。
4. 测试：`test/sms-integration-service.test.ts`（新建，服务层，专属库 `data/test-m3-sms.db`：从已生效确认单的问题起步——数据准备照工单 02 测试的写法；覆盖点＝一行一问题、幂等键、失败重试、状态不回写）。

### 影响面

一个新服务、三个新接口、台账详情抽屉一个区块。不出网、不起外部服务；问题状态与办理不受任何外部响应影响。

### 对真实开发库意味着什么

本票不改开发库。集成行由用户在页面上手动推送产生（模拟回执，`mode` 恒 simulated（模拟））；真实协议、认证与字段映射属正式版。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 真实 SMS（安全管理体系）接口：协议、字段映射、频率、认证、错误处理与双向同步的完整规则（INT-01、INT-02、INT-05 的正式版；需求 D-16 待公司定义）；真实统一登录（SSO（单点登录））。
- 自动推送与批量推送（D8 只手动逐问题）；live（真实）模式切换（约束允许、本切片不提供）。

## Comments
