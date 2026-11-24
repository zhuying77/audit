# 04: 登录与敏感操作日志

**What to build:** 需求 SYS-08 要求记录登录、查看敏感内容、导出等操作日志；`operation_log` 表建好了但没人写。本票把它写起来并能看到：登录成功、登录失败（不记凭据，只记原因）、退出、批次原件下载、权限拒绝；系统管理员在「系统管理 → 操作日志」里按人、按动作、按时间查。以后的敏感入口（模板导出、M2（里程碑 2，计划与执行）的离线导出与回传）调同一个写日志函数。

**Blocked by:** 02（角色权限数据）。

Spec: `.scratch/checklist-m1/spec.md`（「操作日志」一节、待用户裁定 D10、D11）

Category: enhancement
Status: ready-for-agent

- [ ] 登录成功写一行：动作 `login.success`，操作人、时间、账号快照齐全（证据：端到端用例）
- [ ] 登录被拒绝写一行 `login.failure`：原因入详情；账号不存在或格式不对时操作人标识为空；详情里没有任何凭据字段（证据：端到端用例）
- [ ] 退出登录写一行 `logout`；没有会话时调退出不记（证据：端到端用例）
- [ ] 批次原件下载成功写一行 `archive.download`（对象类型 `import_batch`、对象为批次标识）；被权限拒绝写一行 `permission.denied`，详情里有被拒的权限码与对象（证据：端到端用例）
- [ ] 查询接口 `GET /api/logs/operations`：按时间倒序分页，可按操作人、动作、起止时间筛选；只有持 `log.operation.view` 的身份可读，其他人 403、未登录 401；筛选值不合法 400 并说明原因（证据：端到端用例）
- [ ] 页面 `/operation-logs`（侧栏「系统管理 → 操作日志」，没有权限的人看不到入口）：只读表格，时间按中国时区显示，登录失败的行显示被尝试的账号（证据：冒烟清单）
- [ ] 写日志失败只在「库里没有操作日志表」时跳过；其他错误照常抛出（证据：服务层测试）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- 规格的「操作日志」一节与「每张票的共同约定」；`docs/design/database-design.md` 第 9 节（操作日志与业务审批分开、脱敏）。
- `server/db/schema.ts` 的 `operation_log`；`server/utils/permission-service.ts`、`server/api/auth/login.post.ts`、`server/api/auth/logout.post.ts`、`server/api/import/batches/[id]/archive.get.ts`。
- 页面写法参照 `app/pages/settings.vue`；侧栏在 `app/layouts/default.vue`。

### 做法

1. 写与查的服务 `server/utils/operation-log-service.ts`（新建）：
   - 动作清单与中文名在这里定义一处：`login.success`、`login.failure`、`logout`、`archive.download`、`permission.denied`、`template.export`（最后一个本票只登记，工单 10 接入）。
   - `recordOperation(db, entry)`：字段映射到表——操作人标识、操作人快照（账号与姓名，取不到时记被尝试的账号）、动作、对象类型、对象标识、发生时间、结果（成功或失败）、详情（已脱敏）。只有错误信息是「库里没有操作日志表」时跳过，其他错误原样抛出。
   - `listOperationLogs(db, filter)`：按时间倒序，筛选操作人、动作、起止日期；页大小夹取 1—100。
2. 接入三个写入点：
   - 登录接口：登录成功后记成功；被拒绝（账号格式不对、不存在、已停用）记失败，详情只写原因。
   - 退出接口：带着有效会话退出时记一行。
   - 权限判定 `requirePermission`：判无权时先记 `permission.denied` 再抛 403（工单 02 留的对象参数用起来）。
   - 批次原件下载：把批次传给 `requirePermission`；发送文件之前记 `archive.download`。
3. 查询接口 `server/api/logs/operations.get.ts`（新建）：先 `requirePermission(event, 'log.operation.view')`；入参校验——操作人须为正整数、动作须在清单内、日期须为 `年-月-日`、起不晚于止，不合法返回 400。
4. 页面 `app/pages/operation-logs.vue`（新建）：筛选条（操作人下拉、动作下拉、起止日期）、表格（时间、操作人、动作、对象、结果、详情摘要）、分页；详情用可展开行显示。侧栏「系统管理」下加「操作日志」，按 `auth.can('log.operation.view')` 显示。
5. 测试：
   - `test/operation-log-service.test.ts`（新建，服务层，专属库 `data/test-m1-oplog.db`）：写入与筛选；缺表时跳过、其他错误抛出。
   - `test/e2e-demo-login.test.ts` 增补日志用例（不新增端到端文件，避免多一次完整构建）。注意本票之后登录会多写一行日志，核对既有用例里有没有断言「表里没有日志行」之类的话。

### 影响面

登录与退出接口（多一次写库）、权限判定服务（拒绝时多一次写库）、批次原件下载（多一次写库）、新页面与侧栏。业务审批历史不在本票范围（记在业务事件表，工单 08）。

### 对真实开发库意味着什么

本票不改既有数据；合并后一登录就开始写日志。工单 02 的种子没重跑时，演示管理员没有 `log.operation.view`，看不到日志页——日志照记。

### 不做

不记一般查询与业务审批；不记配置变更（没有写入口）；不做日志清理与导出；不改页面上既有的时间显示方式。

## Comments
