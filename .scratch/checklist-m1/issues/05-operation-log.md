# 05: 登录与敏感操作日志

**What to build:** 需求 SYS-08 要求记录登录、查看敏感内容、导出等操作日志；`operation_log` 表建好了但没人写。本票把它写起来并能看到：登录成功、登录失败（不记凭据，只记原因）、退出、标准发布、批次原件下载、权限拒绝；系统管理员在「系统管理 → 操作日志」里按人、按动作、按时间查，没有这个权限的人看不到这个菜单项。以后的敏感入口（模板导出、M2（里程碑 2，计划与执行）的离线导出与回传）调同一个写日志函数。

**Blocked by:** 02（角色权限数据）、03（标准导入写接口——本票要往发布接口里加日志，排在它后面免得改同一处两次）。

Spec: `.scratch/checklist-m1/spec.md`（「操作日志」一节、「菜单访问」一节、待用户裁定 D10、D11、D21、D24）

Category: enhancement
Status: ready-for-agent

- [ ] 登录成功写一行：动作 `login.success`，操作人、时间、账号快照齐全（证据：端到端用例）
- [ ] 登录被拒绝写一行 `login.failure`：原因入详情；账号不存在或格式不对时操作人标识为空；详情里没有任何凭据字段（证据：端到端用例）
- [ ] 退出登录写一行 `logout`；没有会话时调退出不记（证据：端到端用例）
- [ ] 标准发布成功写一行 `standard.publish`（对象为批次，详情里有入库条数与覆盖条数）；碰撞被拦下、什么都没写时不记（证据：端到端用例）
- [ ] 批次原件下载成功写一行 `archive.download`（对象为批次）；被权限拒绝写一行 `permission.denied`，详情里有被拒的权限码与对象（证据：端到端用例）
- [ ] 查询接口 `GET /api/logs/operations`：按时间倒序分页，可按操作人、动作、起止时间筛选；只有持 `log.operation.view` 的身份可读，其他人 403、未登录 401；筛选值不合法 400 并说明原因（证据：端到端用例）
- [ ] 页面 `/operation-logs`：只读表格，时间按中国时区显示，登录失败的行显示被尝试的账号（证据：冒烟清单）
- [ ] 侧栏「系统管理 → 操作日志」只对持 `log.operation.view` 的人显示（规格「菜单访问」一节）；服务端校验不依赖菜单是否显示（证据：冒烟清单与端到端 403 用例）
- [ ] 写日志失败只在「库里没有操作日志表」时跳过；其他错误照常抛出（证据：服务层测试）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「操作日志」一节、「菜单访问」一节、待用户裁定 D10、D11、D21、D24、「每张票的共同约定」；`docs/design/database-design.md` 第 9 节（操作日志与业务审批分开、脱敏）。
- `server/db/schema.ts` 的 `operation_log`；工单 02、03 的产物：`server/utils/permission-service.ts`、`server/api/import/` 下已接入权限的接口。
- `server/api/auth/login.post.ts`、`server/api/auth/logout.post.ts`、`server/api/import/batches/[id]/publish.post.ts`、`server/api/import/batches/[id]/archive.get.ts`。
- 页面写法参照 `app/pages/settings.vue`；侧栏在 `app/layouts/default.vue`。

### 做法

1. 写与查的服务 `server/utils/operation-log-service.ts`（新建）：
   - 动作清单与中文名在这里定义一处：`login.success`、`login.failure`、`logout`、`standard.publish`、`archive.download`、`permission.denied`、`template.export`（最后一个本票只登记，工单 11 接入）。
   - `recordOperation(db, entry)`：字段映射到表——操作人标识、操作人快照（账号与姓名，取不到时记被尝试的账号）、动作、对象类型、对象标识、发生时间、结果（成功或失败）、详情（已脱敏）。只有错误信息是「库里没有操作日志表」时跳过，其他错误原样抛出。
   - `listOperationLogs(db, filter)`：按时间倒序，筛选操作人、动作、起止日期；页大小夹取 1—100。
2. 接入四个写入点：
   - 登录接口：登录成功后记成功；被拒绝（账号格式不对、不存在、已停用）记失败，详情只写原因。
   - 退出接口：带着有效会话退出时记一行。
   - 发布接口：发布成功（返回的状态是已发布）后记 `standard.publish`，对象是批次，详情写入库条数与覆盖条数。批次表里没有发布人身份列，这一行日志就是发布人的留痕（待用户裁定 D21）。
   - 批次原件下载：把批次（对象类型与标识）传给权限判定；发送文件之前记 `archive.download`。
3. 权限判定 `requirePermission` 增加一个可选的对象参数（对象类型与标识）：判无权时先记 `permission.denied` 再抛 403。工单 02 没有预先留这个参数，这里用到才加。
4. 查询接口 `server/api/logs/operations.get.ts`（新建）：先 `requirePermission(event, 'log.operation.view')`；入参校验——操作人须为正整数、动作须在清单内、日期须为 `年-月-日`、起不晚于止，不合法返回 400。
5. 页面 `app/pages/operation-logs.vue`（新建）：筛选条（操作人下拉、动作下拉、起止日期）、表格（时间、操作人、动作、对象、结果、详情摘要）、分页；详情用可展开行显示。侧栏「系统管理」下加「操作日志」，按 `auth.can('log.operation.view')` 显示。
6. 测试：
   - `test/operation-log-service.test.ts`（新建，服务层，专属库 `data/test-m1-oplog.db`）：写入与筛选；缺表时跳过、其他错误抛出。
   - `test/e2e-demo-login.test.ts` 增补登录、退出、日志查询与 403 的用例；`test/e2e-standard-import.test.ts` 增补标准发布与原件下载的日志用例（都不新增端到端文件，避免多一次完整构建）。注意本票之后登录会多写一行日志，核对既有用例里有没有断言「表里没有日志行」之类的话。

### 影响面

登录与退出接口（多一次写库）、权限判定服务（拒绝时多一次写库）、标准发布与批次原件下载（各多一次写库）、新页面与侧栏。业务审批历史不在本票范围（记在业务事件表，工单 09）。

### 对真实开发库意味着什么

本票不改既有数据；合并后一登录就开始写日志。工单 02 的种子没重跑时，演示管理员没有 `log.operation.view`，看不到日志页——日志照记。

### 不做

不记一般查询与业务审批；不记配置变更（没有写入口）；不做日志清理与导出；不改页面上既有的时间显示方式。

## Comments

- 2026-11-25 21:0x 实施交付（执行窗口 `sess_96be6d8d`，实施子代理 18:3x—21:0x；窗口独立验证后提交）：typecheck（类型检查）退出码 0；`npm run test` 15 个文件 281 项全过（基线 273，+1 文件 +8 项：服务层 4＋e2e-demo-login 2＋e2e-standard-import 2）；真实库一族文件与真实存档前后核对不变。窗口读差异核对：四个写入点的记日志时机正确（登录成功/失败（失败在抛 400 前、操作人标识空、无任何凭据字段）、退出（取到操作人才记）、发布成功后（collision 不记）、下载发送前）；`requirePermission` 第三参数可选、既有调用不传时行为不变（既有端到端照过即证）；未登录 401 不记（无可记操作人）。**R12 建议第 3 条一并完成**：新建 `server/utils/role-binding.ts` 的 `activeRoleBindingConditions`，`permissionsOf` 与 `listAuditors` 两处改用（独立小模块避免环状导入），permission-service 的两段 raw sql（结构化查询语言）比较片段就此消除，行为不变（两套既有测试未改一字全过）。实施取舍六条（均属实现细节，未登延后账本）：①起止日期按中国时区日历日解释（与页面显示口径一致，边界值钉住）；②半边区间 400；③查询接口响应带 actors（从日志自身取人——账号清单接口不下发用户标识、名册只有审计员）；④occurredAt 可传（测试固定时间戳）；⑤登录失败快照空账号记 { account: '' }；⑥既有用例核对确认无「表里没有日志行」类断言（operation_log 此前测试零引用）。浏览器冒烟未跑（模板逻辑＋接口行为有端到端钉住），人工走查清单五条记在实施报告。
