# 01: 登录门——未登录不能进业务页、接口在服务端校验登录

**What to build:** 现在（M0（里程碑 0）工单 03）没登录照样能打开任何页面、调用任何接口，登录只决定顶栏显示谁。本票加两道门：服务端一道中间件管住全部接口（未登录返回 401）和页面地址（未登录重定向到登录页并带回原地址）；页面里一道路由中间件管住应用内跳转（未登录去登录页，登录后回到原地址）。公开的只有登录、账号清单、当前用户、退出、健康检查五个接口。不留任何绕过开关。三个不带会话调接口的既有端到端测试文件要改成先登录再调用。

**Blocked by:** 无。

Spec: `.scratch/checklist-m1/spec.md`（登录门一节、待用户裁定 D1；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 未登录调用受保护接口返回 401，响应体 `message` 是可读原因「未登录或登录已失效，请重新登录」（证据：端到端用例）
- [ ] 五个公开接口不要求登录：`/api/auth/login`、`/api/auth/accounts`、`/api/auth/me`、`/api/auth/logout`、`/api/health`，行为与现在一致（证据：端到端用例）
- [ ] 未登录访问业务页地址，服务端返回 302，跳到 `/login?redirect=<原地址>`；`/login` 与框架内部路径（`/_nuxt/…`）不受限（证据：端到端用例；断言重定向的请求要带 `redirect: 'manual'`，否则跟随重定向后看到的是登录页的 200）
- [ ] 已登录访问不受影响；会话标识伪造、过期、指向已停用账号的，一律按未登录处理（证据：端到端用例）
- [ ] 应用内跳转：未登录时去任何业务页都落到登录页；登录成功后回到原地址；回跳地址只接受站内相对路径，以 `//`、`/\` 或完整网址开头的一律回首页（证据：隔离环境无头冒烟清单，记在 Comments）
- [ ] 已登录时访问登录页 → 回首页或回跳地址（证据：冒烟清单）
- [ ] 既有端到端测试 `test/e2e-standard-import.test.ts`、`test/item-library-query.test.ts`、`test/publish-diff-pdf.test.ts` 改为先装种子、真实登录取得会话标识、每个请求带上；三个文件的用例数不减（证据：测试输出）
- [ ] `test/e2e-demo-login.test.ts` 里「没有登录门」「本切片不做权限拦截」「零张表的空库」三处断言按登录门改写，对应用例不删（证据：测试输出）
- [ ] 仓库里没有绕过登录门的途径：没有环境变量、配置项或请求头能让中间件放行（证据：读代码）
- [ ] 页面与代码注释里「没登录也能浏览」「不做登录门」的表述全部改掉（证据：全局搜索「登录门」「不登录也能」）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（基线 13 个文件 254 项）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「登录门」一节与「每张票的共同约定」。
- 现状代码：`server/utils/session.ts`（当前用户与会话）、`app/stores/auth.ts`、`app/app.vue`、`app/pages/login.vue`、`app/layouts/default.vue`、`app/pages/index.vue`、`server/utils/http-errors.ts`。
- 测试：`test/e2e-demo-login.test.ts`（会话保管、真实数据守卫、空库用例的写法），以及上面三个要改的端到端文件。

### 做法

1. 服务端中间件 `server/middleware/auth-gate.ts`（新建；放进 Nuxt 的服务端中间件目录就对每个请求生效）：
   - 取请求路径（不含查询串）。
   - 五个公开接口直接放行。
   - 其余以 `/api/` 开头的：当前用户为空就抛 401（`createError({ statusCode: 401, statusMessage: 'Unauthorized', message: '未登录或登录已失效，请重新登录' })`）。查当前用户时遇到「库里没有这张表」，照既有做法给可读原因（`withMissingTableReason`）。
   - 页面地址（不以 `/api/`、`/_` 开头，且不是 `/login`）：当前用户为空就 `sendRedirect` 到 `/login?redirect=` 加编码后的原地址（路径加查询串），状态码 302。
   - 其余路径（`/_nuxt/…` 等框架内部路径与静态资源）直接放行。
   - 中间件要轻：放行分支不查库（没带会话标识时 `currentUser` 本来就不查库）。
2. 客户端路由中间件 `app/middleware/auth.global.ts`（新建）：
   - 先等登录状态确认完成。状态仓库 `app/stores/auth.ts` 增加一个「确认完成」的承诺：第一次用到时发 `/api/auth/me`，之后复用结果，不重复发请求。
   - 去登录页：已登录 → 去回跳地址（校验后）或首页；未登录 → 放行。
   - 去其他页：未登录 → `navigateTo({ path: '/login', query: { redirect: to.fullPath } }, { replace: true })`。
   - `app/app.vue` 里「已登录访问登录页 → 回首页」的监听改成走同一套回跳逻辑；`onMounted` 里确认登录状态那一次请求改由状态仓库的承诺触发，只发一次。
3. 登录页 `app/pages/login.vue`：登录成功后跳到回跳地址（必须是 `/` 开头、且第二个字符不是 `/` 或 `\`），没有回跳地址去首页。
4. 文案与注释：`app/layouts/default.vue`、`app/pages/index.vue`、`app/app.vue`、`app/stores/auth.ts`、`server/utils/session.ts` 里关于「没有登录门」「不登录也能浏览」的注释与文案改掉。首页未登录时的那段提示随登录门不再出现，可删。
5. 测试：
   - 新增测试辅助 `test/helpers/api-session.ts`：真实登录（`POST /api/auth/login`）取得会话标识，之后的请求自动带 `cookie` 头；提供带类型的 `$fetch` 包装与原生 `fetch` 包装两种。`test/e2e-demo-login.test.ts` 里现有的会话保管逻辑迁进来共用。
   - 三个既有端到端文件：在 `setup` 之前调 `seed(testDb, 固定时间)`，用演示管理员 `admin` 登录，所有 `$fetch(`、`fetch(` 调用换成带会话的包装。不要改用例的断言。
   - `test/e2e-demo-login.test.ts`：名册、组织树、配置等取数辅助函数现在是不带会话直接调接口的，登录门之后全部 401——先在文件开头登录一次（演示管理员），辅助函数一律走带会话的调用；个别断言「未登录」的用例自己把会话清掉。然后改写三处：
     - 「没有登录门」→「登录门」：受保护接口未登录 401；公开接口放行；页面地址未登录 302 且 `location` 指向登录页带回跳地址；`/login` 返回 200。
     - 「本切片不做权限拦截」→ 未登录 401、登录后照常。
     - 「零张表的空库」：未登录访问业务页 → 302；`/login` → 200；`/api/auth/accounts` → 500 且带可读原因；带旧会话标识问当前用户 → 500 且带可读原因；受保护接口未登录 → 401（不查库，所以空库也一样）。

### 影响面

全部页面与全部接口；四个端到端测试文件。标准导入链的业务代码不动——页面请求靠浏览器自动带会话标识，上传与原件下载链接都不用改。

### 对真实开发库意味着什么

不改任何数据。合并后打开系统必须先登录；开发库里已有演示账号，选账号即可。

### 不做

不做角色与权限的判断（工单 02）；标准导入写接口的权限校验与操作人留痕在工单 03；不改会话凭证的形态（仍是选账号即登录、标识不签名）。

## Comments
