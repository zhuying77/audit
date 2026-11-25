# 02: 角色权限数据与按人授权（含批次原件下载授权、配置键命名统一）

**What to build:** 种子里十类角色的权限集合是空的，也没有任何用户绑定角色，服务端无从判断「谁能做什么」。本票把 M1（里程碑 1，检查单）要用的权限一次装齐：八个权限码写进角色，演示管理员与 22 名审计员绑定角色，新增流程配置 `checklist_workflow`，审计频次配置里两个短风格的键改成长风格；再写一个权限判定服务，并接到批次原件下载上（架构决策记录第 2 号修订 3 的延期项）：有权限的能下，没权限的 403，没登录的 401。库里五处「按人授权未完成」的标注改为如实表述。标准导入写接口的权限校验与操作人留痕在工单 03，用的就是本票的判定服务。

**Blocked by:** 01（登录门）。

Spec: `.scratch/checklist-m1/spec.md`（「按人授权」一节的权限矩阵、「菜单访问」一节、待用户裁定 D2—D9、D24）

Category: enhancement
Status: done

- [ ] 八个权限码按规格的矩阵写进种子角色；重跑种子会把权限写进已有角色，不复活已停用的角色（证据：种子测试）
- [ ] 用户角色绑定：演示管理员绑 `qa_manager`、`approver`、`sys_admin`；22 名审计员各绑 `auditor`；数据范围记「全部」、生效日 2026-01-01、不设到期；重跑不重复建，已撤销的绑定不重建（证据：种子测试）
- [ ] 新增配置编码 `checklist_workflow`（自制检查单审批流程：单节点，审批权限 `checklist.custom.approve`），修订号 1、当前生效；配置编码从此八个（证据：种子测试与配置接口用例）
- [ ] 配置键命名：新装的库里 `audit_frequency` 只有 `auditDueRemindDays`、`auditOverdueEscalationDays`；带着旧键的库重跑种子后被就地改名，再跑不变，取值与其余字段不变（证据：种子测试）
- [ ] `/api/auth/me` 与登录接口多返回 `roles`（角色编码）与 `permissions`（权限码），其余字段不变；顶栏用户卡显示角色（证据：端到端用例与冒烟清单）
- [ ] 权限判定只认「在用的绑定＋当天在有效期内＋角色在用」；到期、撤销、角色停用都不计入（证据：服务层测试）
- [ ] 「今天」的函数前后端只有一份：实现搬到共用的 `shared/utils/`，页面与服务端用的是它；既有的固定时刻测试照过（证据：读代码与纯函数测试）
- [ ] 批次原件下载：演示管理员 200 且内容与原件逐字节相同；审计员 403 并带可读原因；未登录 401；批次不存在、存档缺失、路径越界仍是 404（证据：端到端用例）
- [ ] 一个角色都没绑的账号调受控接口得 403；库里完全没有在用的角色绑定时，原因里提示「请重跑种子」；页面对没有任何角色的账号显示提示条（证据：端到端用例与冒烟清单）
- [ ] 没有下载权限的人看不到「下载批次原件」链接，看到一句说明；服务端校验不依赖链接是否显示（证据：读代码）
- [ ] 侧栏现有的五个菜单项对任何登录用户都显示，不因权限隐藏（规格「菜单访问」一节）；受权限控制的只是页面内的操作入口（证据：冒烟清单）
- [ ] 五处标注改为如实表述：`app/pages/items/import.vue`（一处）、`app/pages/items/import-review.vue`（三处）、`app/pages/items/index.vue`（一处），以及 `server/api/import/batches/[id]/archive.get.ts` 的头注释（证据：在 `app/`、`server/` 下搜索「按人授权」，五处标注与头注释都已改写，没有留下「未完成」的说法）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「按人授权」一节（权限矩阵）、「菜单访问」一节、待用户裁定 D2—D9 与 D24、「每张票的共同约定」。
- `server/db/seed.ts` 全文；`server/db/schema.ts` 里的 `role`、`user_role`、`app_setting`；`server/utils/session.ts`、`server/utils/http-errors.ts`。
- `app/utils/china-time.ts`（「今天」函数现在的位置）、`vitest.config.ts`。
- `server/api/import/batches/[id]/archive.get.ts` 与 `.scratch/standard-import/decisions/q001-codex.md`（延期项的来龙去脉与验证要求：有权身份成功、无身份与无权身份直接调接口被拒绝）。
- 测试：`test/seed-data.test.ts`、`test/china-time.test.ts`、`test/e2e-demo-login.test.ts`、`test/e2e-standard-import.test.ts`（批次原件下载用例）。

### 做法

1. 「今天」的函数前后端共用一份，不另写第二份：
   - 新建 `shared/utils/china-date.ts`，把 `app/utils/china-time.ts` 里的 `todayInChina` 原样搬过去。`shared/` 是 Nuxt 留给前后端共用代码的目录（路径别名 `#shared`，类型检查本来就覆盖它）；服务端不允许引用 `app/` 下的代码，所以函数体只能住在共用目录。
   - `app/utils/china-time.ts` 改为转出：`export { todayInChina } from '#shared/utils/china-date'`。四个页面与既有测试的导入路径都不用改。
   - 服务端从同一个文件导入：`import { todayInChina } from '#shared/utils/china-date'`。
   - 测试不经打包器，解析不了 `#shared` 别名（依赖包 `@nuxt/kit` 的报错提示也是这么说的）：在 `vitest.config.ts` 里加一条别名，把 `#shared` 指向仓库根目录的 `shared/`。
   - 既有的 `test/china-time.test.ts` 已经用固定时刻断言过「零时区 16:00 起算次日」，搬动后照过即可。
2. 权限判定 `server/utils/permission-service.ts`（新建），权限码与中文名在这里定义一处：
   - `permissionsOf(db, userId, today)`：查用户的角色绑定 → 角色 → 权限码并集；同时返回库里在用的绑定总数（用于提示）。这个查询函数与会话工具分开存放（另放一个小文件），因为会话工具要用它给当前用户补 `roles` 与 `permissions`，而权限判定要用会话工具取当前用户——放在一起会互相引用。
   - `requirePermission(event, code)`：未登录 → 401；无权 → 403，原因写「没有「某权限的中文名」权限」，库里没有任何在用的角色绑定时追加「这个库还没有装入角色数据，请重跑种子后再试」；返回当前用户。本票不加别的参数；工单 05 记权限拒绝日志时如果需要对象信息，到那时再加。
3. 种子 `server/db/seed.ts`：
   - `SEED_ROLES` 每项加 `permissions`；角色写入的冲突更新里一并写 `permissions_json`（状态列照旧不动）。本切片没有角色编辑界面，所以权限以种子为准。
   - 用户角色绑定（放在用户与角色都写完之后）：演示管理员绑三个角色；档案里带种子审计员标记的用户绑 `auditor`。`user_role` 没有唯一键，按（用户, 角色）先查后插，已有记录（含已撤销的）不动；`granted_by` 记演示管理员。
   - `SEED_SETTINGS` 加 `checklist_workflow`，取值 `{ nodes: [{ code: 'approve', name: '审批', permission: 'checklist.custom.approve' }] }`。
   - `audit_frequency` 的取值改用长风格的两个键。另加一步幂等改名：读出该编码各个修订的取值，带旧键的就改键名写回（同一行、同一修订号，其余不动；新旧键都在时以新键为准）。
   - 汇总 `SeedSummary` 增加「角色绑定数」，命令行输出跟着变。
4. 会话用户加字段：`server/utils/session.ts` 的 `SessionUser` 增加 `roles`、`permissions`，在查当前用户时一并取。顺带改掉 `server/utils/session.ts` 与 `app/pages/login.vue` 头注释里「种子还没有绑定角色」「本切片不做权限拦截」的说法。
5. 批次原件下载接口：开头加 `requirePermission(event, 'standard.archive.download')`；头注释改成如实表述（按人授权已做；资源层控制不变）。
6. 页面：
   - `app/stores/auth.ts` 加 `can(code)`（当前用户是否持有某权限码）。
   - 两个标准导入页面里的下载链接按 `auth.can('standard.archive.download')` 显示；没有权限时显示「下载批次原件需质量审计管理人员权限」。五处「未完成」标注删掉或改写。
   - `app/layouts/default.vue`：用户卡加「角色」一行；全站提示条——已登录但没有任何角色时显示「当前账号没有绑定任何角色，受权限控制的操作不可用。这个库若还没重跑种子，请重跑种子装入角色数据。」侧栏的菜单项不动。
7. 测试：
   - `test/seed-data.test.ts`：角色权限、绑定、八类配置、长风格键名、旧键库改名与幂等、重跑不重建已撤销的绑定。
   - `test/permission-service.test.ts`（新建，服务层，专属库 `data/test-m1-perm.db`）：有效期、撤销、角色停用三种情形；「今天」可传入。
   - `test/e2e-demo-login.test.ts`：当前用户带角色与权限；配置从七个编码变八个。
   - `test/e2e-standard-import.test.ts`：原件下载加「审计员会话 403」用例（沿用工单 01 的会话辅助换账号登录）。

### 影响面

种子、会话返回结构（多两个字段）、批次原件下载、三个标准导入页面上的文字、顶栏用户卡；新建 `shared/utils/china-date.ts`，`app/utils/china-time.ts` 改为转出，`vitest.config.ts` 多一条别名。标准导入的写接口不动（工单 03）。

### 对真实开发库意味着什么

本票不改开发库。合并后需要用户确认并重跑一次种子（命令见规格 Further Notes），效果是：十个角色的权限集合被写入；新增 25 条角色绑定；新增一行配置（`checklist_workflow` 修订号 1）；`audit_frequency` 修订号 1 取值里两个键改名。不动组织、账号、授权、日历，不动标准导入的批次与条款。没重跑之前的表现见验收第 9 条。

### 不做

标准导入写接口的权限校验与操作人留痕在工单 03；不做角色与权限的管理界面；名册口径在工单 04。

## Comments

- 2026-11-25 15:15 **关票**（执行窗口 `sess_96be6d8d`）：分级制（高风险两轮）达成——R08「通过」（两轴无硬违规、无缺失无越界；三条判断题处置：采纳 composable（组合式函数）收敛与 PermissionCode（权限码）类型收紧、ROLE_LABELS 两处维护不采纳留档，报告 `reviews/R08-review.md`）＋处置提交 3fd9984＋R09「通过」（确认轮：增量等价、无新发现，报告 `reviews/R09-review.md`）。关票前验证：typecheck（类型检查）退出码 0、14 个文件 267 项全过、真实库一族文件与真实存档不变。遗留与移交：①合并后需用户确认并重跑一次种子（命令见规格 Further Notes；重跑前受控操作 403 并提示重跑种子是验收第 9 条的预期行为）；②`user_role` 无唯一键，种子绑定「先查后插」在理论并发下可能重复插入（种子单进程运行，与授权表同一做法，未另加防护）；③「绑定存在但全部过期/撤销」时零角色提示条文案按票面文字显示（R09 规格轴观察，接受现状）。
- 2026-11-25 14:25 实施交付（执行窗口 `sess_96be6d8d`，实施子代理 13:27—14:08；窗口独立验证后提交）：typecheck（类型检查）退出码 0；`npm run test` 14 个文件 267 项全过（基线 257，+10：seed-data +3、permission-service 新文件 +5、demo-login +1、standard-import +1）；真实库一族文件与真实存档前后核对不变（主文件 1765376 字节、修改时间 2026-11-24 22:37:56、无旁文件；uploads 唯一文件 291261 字节不变）。窗口亲自实测两件：①新种子在真实开发库的副本上连跑两遍——第一遍后逐项核对（十个角色的权限矩阵＝规格矩阵、25 条绑定（演示管理员×3＋22 审计员×1，生效 2026-01-01 不设到期、范围「全部」、授权人记演示管理员）、`checklist_workflow` 修订号 1 生效、`audit_frequency` 两键就地改名且取值不变；其余 45 张表逐表不变），第二遍后快照 NO-DIFF；②#shared 别名三件事复核成立——Nuxt（Vue 官方全栈框架）生成的 `.nuxt/tsconfig.shared.json` include 含 `../shared/**/*`（实施子代理另做过负向探针：探针文件里故意类型错，typecheck 退出码 2 且报错指向该文件，取证后已删）；vitest 别名后 `china-time` 4 项照过；服务端运行时导入经 267 项测试真实解析（vitest 不做类型检查，通过即证明别名真实解析）。实施中替用户先做的取舍（均属实现细节，不构成需求分叉，未登延后账本）：①`test/migrate-command.test.ts` 夹具 user_role 期望 2→27（25 种子绑定＋2 夹具，注释写明来源）；②SEED_ROLES 用 `satisfies` 把权限矩阵钉在编译期（写错权限码类型检查会拦）；③顶栏用户卡的角色显示名映射放 layout 本地（ROLE_LABELS 十项，清单外编码原样显示）；④`checklist_workflow` 的中文名定「自制检查单审批流程」；⑤`requirePermission` 的 401 文案独立抄录登录门同句（注明来源，未抽公共常量，避免动工单 01 的文件）。一处行为取舍提请评审关注：批次原件下载的权限闸在取批次之前——无权者对不存在的批次也得 403（不用 404 探测批次存否）；票面「批次不存在……仍是 404」按「对有权者」理解，端到端两角都有用例钉住（有权者 404、无权者 403）。
