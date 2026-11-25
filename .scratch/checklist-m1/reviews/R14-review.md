# 评审报告 R14：checklist-m1 工单 05 登录与敏感操作日志（code-review 技能）

评审范围：git diff 1090056...HEAD 的代码部分（评审请求见当期 `review-request.md`；差异文件由窗口存 `C:\Users\zkjtAdmin\AppData\Local\Temp\m1-02-window\r14-diff.txt`，1211 行）。两个只读子代理并行，报告逐字落盘如下。

## Standards 轴（规范）

**硬违规（写作规范：「M1」须作「M1（里程碑 1）」，R12/R13 同类前科）**

1. `server/api/import/batches/[id]/archive.get.ts:2`——本次改写行「（按人授权由 M1 工单 02 补做……」，M1（里程碑编号）未附括号。
2. `server/api/import/batches/[id]/archive.get.ts:23`——新增注释「按人授权（M1 工单 02）……对象信息（M1 工单 05）」，同行两处未附。
3. `server/api/import/batches/[id]/publish.post.ts:3`——新增注释「按人授权（M1 工单 03）」，未附。

三处均在 diff 新增/修改行内，须补「（里程碑 1）」。SYS-08、D11、D21、R12 等编号按仓库惯例（AGENTS.md 自身用法）不附中文，不判。

**判断题（Fowler 坏味道）**

4. Duplicated Code（重复代码）：`app/pages/operation-logs.vue:103` 的 `actionName: ACTION_NAMES[row.action] ?? row.action`——服务端 `OperationLogRow` 已返回 `actionName`（operation-log-service.ts 的 toRow），中文名三处存在会漂移；建议表格行直接用 `row.actionName`，页面 ACTION_OPTIONS 只留给下拉（不导入服务端值模块的理由成立，该项保留）。
5. Duplicated Code：`userIdOf` 在 `test/e2e-demo-login.test.ts` 与 `test/e2e-standard-import.test.ts` 新增段逐字重复，可提取到 test/helpers。
6. `operation-log-service.ts` 的 clampPage 与批次服务同口径复制——注释已说明不引入依赖的理由，可接受；若后续再添第三处宜放中立模块。

**ADR（架构决策记录）对照**

ADR-0002「操作日志＝日志表＋中间件（对应 SYS-08），轻量」：operation_log 表＋recordOperation 集中写入、permission.denied 收在 requirePermission 一处、登录/发布/下载已接、模板导出登记待工单 11，符合轻量决策，无冲突。role-binding.ts 收拢共享条件正是消重复的正向处置。

**结论：有条件通过。** 必改项：第 1—3 条（三处 M1 补「（里程碑 1）」）；第 4—6 条为建议项。

## Spec 轴（规格）

**特别核对**（均已验证）：① `server/utils/role-binding.ts:14-21` 四项条件（绑定在用、角色在用、生效日不晚于今天、到期日为空或不早于今天）与 `permission-service.ts` 原比较片段（差异文件 687-691 行）、`user-service.ts` listAuditors 原构建器条件逐项等价，行为不变；② `permission-service.ts:93` 第三参数可选，既有调用判定、状态码与文案不变，仅按票面新增拒绝日志（未登录 401 不记，端到端钉住）。

**缺失**：无。十一个验收复选项逐条落实，证据齐备（验证命令数字为实施记录自报，本轴未复跑；窗口已独立复跑全过）。

**越界**：无。动作恰为规格七项；template.export 只登记未接入（`operation-log-service.ts:24`）；无清理与导出接口；不记一般查询与配置变更；既有页面时间显示未动。

**存疑**：
1. 票面验收项写「详情里有被拒的权限码与对象」（`05-operation-log.md:16`），实现 details 只含权限码、对象记入对象列（`permission-service.ts:98-106`，页面「对象」列可见）；该取舍未登实施记录六条，且 `archive.get.ts:9` 注释「详情带被拒的权限码与对象」与代码不符。建议改注释或票面注明口径，不阻塞。
2. `default.vue:6`「侧栏的五个菜单项对任何登录用户都显示」已过时（现六项、其一按权限），`:38`「其余七项」当前菜单实为五项；仅注释失准，行为符合规格「菜单访问」节。

D10、D11、D21、D24 已按裁定节「同意规格暂定做法」核对相符；取舍①（中国时区日历日）③（actors 从日志取人）已在 Comments 登记且实现一致。

**本轴结论：通过**（两条存疑均为注释/口径级，不构成必改项）。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（规范轴必改三条：M1 括注；规格轴通过）
- [ ] 需返工

计数说明：本票为低风险票，按分级制一轮「通过」即关票——R14 为「有条件通过」，必改项处置提交后紧接一轮「通过」（R15）即关票；「需返工」才重置。

## Comments

（执行窗口 `sess_96be6d8d` 处置记录，2026-11-25 21:5x）

- 规范轴必改第 1—3 条（三处 M1 括注）：**已处置**——archive.get.ts 两处、publish.post.ts 一处补齐；default.vue 顺手发现的第 121 行同类缺注一并补齐（四个文件核至零残留）。
- 规范轴建议第 4 条（表格 actionName 直接用服务端值）：**采纳**——`rows` 映射改用 `row.actionName`，删掉页面里多余的一份 ACTION_NAMES 映射（下拉的 ACTION_OPTIONS 保留）。
- 规范轴建议第 5 条（userIdOf 两文件重复）：**不采纳，留档**——测试辅助两处三行，提取收益低于跨文件共享的间接成本；后续票再添第三处时再提。
- 规范轴建议第 6 条（clampPage 同口径复制）：**维持**——注释已说明理由，评审亦认可。
- 规格轴存疑 1（「详情带对象」注释与代码不符）：**已处置**——archive.get.ts 第 9 行注释改为「详情带被拒的权限码，对象记进日志的对象列」（实现口径不变：对象在对象列，页面「对象」列可见；票面原句按此口径理解，补登本报告为准据）。
- 规格轴存疑 2（菜单注释失准）：**已处置**——default.vue 两处注释改为如实描述（菜单项不按权限隐藏的通则＋操作日志是唯一例外）。
- 处置后窗口验证：typecheck（类型检查）退出码 0、15 个文件 281 项全过（处置只动注释与显示取值来源）、真实库一族文件不变。
