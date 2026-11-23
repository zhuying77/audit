# 评审报告 R07：foundation-m0 工单 03（code-review 技能，首轮）

- 评审范围：git diff 7605366...HEAD（当前 HEAD（最新提交）：3cc5478，仅含工单 03 实施提交）
- 双轴：Standards（规范）轴与 Spec（规格）轴并行子代理，聚合落盘；子代理只读、未运行命令
- 上一轮报告：本目录 R01—R03 属工单 01、R04—R06 属工单 02；工单 03 首轮，编号顺延为 R07

## Standards 轴（规范）

- 结论：硬违规无，必改项无；写作规范、术语表、运行手册硬约束、行为红线均无发现。
- (a) 文档化规范（以下均为判断题）：
  1. 架构决策记录第 1 号：状态管理一致（`nuxt.config.ts:13` `modules: ['@element-plus/nuxt', '@pinia/nuxt']`），组件库沿用（侧栏改手写链接，已记账）；假登录「选账号、无登录门」异于 `docs/adr/0001-demo-tech-stack.md:24`「假登录（选角色即进）」，但 `app/pages/login.vue:1` 仍称「ADR（架构决策记录）第 1 号既定裁剪」，请用户确认。
  2. 依赖：`package.json:17-18,26` 三项均有依据（Pinia 及接入模块见该记录，`@vue/devtools-api` 为必需同伴依赖，`package-lock.json:8842-8845`），锁文件一致。
  3. 界面规范：`app/layouts/default.vue:78` `<el-aside width="178px"` 缺 `设计要点总结-交接.md:111`「窄屏约 164px」，新表无「底部分页」；宜记账。
  4. 时间口径（`docs/design/database-design.md:146`「界面按中国时区展示」）：`app/pages/settings.vue:36-40` 合规；`app/pages/auditors.vue:43-47` `new Date()` 取浏览器日期，异于东八区，宜统一。
  5. 测试隔离合规：库与空库都在 `data/test-m0` 前缀内，`test/e2e-demo-login.test.ts:502` `startServer({ env: { DATABASE_URL: EMPTY_DB } })` 只在隔离值上叠加，不回落默认库。
  6. 记账缺口：`docs/adr/0002-doc-and-ancillary-stack.md:67` 把批次原件按人授权的完成节点写在假登录实施票，本票未注明承接；登录未写操作日志（同文件第 42 行）。宜补记。
- (b) 基线坏味道（判断题）：
  1. 重复代码：盾徽图标 `app/layouts/default.vue:45-49` 与 `app/pages/login.vue:50-54` 重复，宜抽组件；`server/api/auth/login.post.ts:12-15` 与 `server/api/roster/auditors.get.ts:22-25` 的 `createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })` 与既有 `server/api/import/upload.post.ts:13` 同形，宜抽工具；`fmtTime` 同名异义（`app/utils/standard-labels.ts:51` 截世界时，`settings.vue:36-40` 转东八区），宜并入 `~/utils`。
  2. 数据泥团：`app/pages/settings.vue:13-24` 与 `app/pages/login.vue:18-29` 加载函数同形，宜抽公共函数。
  3. 基本类型偏执：`app/pages/auditors.vue:10` `const ALL_ORGS = 0` 以 0 充「全部单位」并伪造树节点（`:25-28`），宜改用空值。
  4. 依恋情结：`server/utils/session.ts:41-53` `toSessionUser` 只读 `UserProfile`，宜移入用户服务；发散式变化：`server/utils/user-service.ts` 兼管账号、组织、专业、名册。
  5. 另有两处轻微：`server/utils/db-http.ts:16` `readableDbError` 名不副实（实为包装执行）；`server/api/roster/auditors.get.ts:21` `total: items.length` 恒等。其余五类：无。
- 必改项：无必改项。

## Spec 轴（规格）

- 结论：无必改项。账本 10—16：10、11、13、14 未越出规格；15、16 合规但需知情；12 是规格外推断，需裁定。第 11 条合规格「权限拦截本切片不做」，但 M1（里程碑 1）起自动合并，登录门须在权限模块立项时补上。未跑命令，验收项 6 的数字取自工单记录。
- (a) 缺失或只做一部分：
  - 等级、站点有展示位没有数据：`app/pages/auditors.vue:204`「`<span v-else class="muted">未登记</span>`」。规格「审计员名册（22 人，含岗位、等级、授权专业范围）」「组织树（公司/部门/站点）」。属账本第 5、6 条，非本票。
  - 验收项 5 按用户裁定成立；其余验收点无发现。
- (b) 规格未要求的行为：
  - 退出登录、停用拒登、按单位筛选、缺表报错翻译：`server/utils/session.ts:74`「`if (profile.status !== 'active') throw new LoginRejected('账号已停用，不能登录')`」。规格只写「选中即建立会话（存用户标识），无密码」。
  - 既有页面外观被改：`app/assets/css/main.css:39`「`html:root .el-table {`」。合「遵循邮航蓝 UI（用户界面）规范与四级导航框架」，但待人工验收的标准导入页外观已变。
- (c) 实现可能不对：
  1. 名册口径：`server/utils/user-service.ts:202`「`exists(db.select({ id: auditorAuthorization.id }).from(auditorAuthorization)`」把有授权记录当入册条件（规格里授权是名册的属性），无授权的审计员会消失。账本第 12 条「库里没有『审计员』标记」不准确：`server/db/seed.ts:337`「`seedKind: 'auditor'`」。种子下恰为 22 人。
  2. 有效期标记不一致：`app/pages/index.vue:12`「`user.value?.disciplines.map((d) => d.name).join('、')`」与顶栏不标已过期，仅名册页标（`app/pages/auditors.vue:63`「`expired: a.validUntil < today`」）；筛选也不看有效期。规格未提；账本第 12 条承诺「已过有效期的标『已过期』」。
  3. 隔离守卫只比对开发库主文件：`test/e2e-demo-login.test.ts:137`「`expect(fileStamp(REAL_DB)).toBe(realDbBefore)`」，不含预写日志与共享内存文件（沿用既有约定）。规格「测试与走查绝不触碰 `data/audit.db` 与 `data/uploads`」。只读、期望值独立、其余筛选逻辑无问题。
- 必须修改：无必改项。

## 结论

- [x] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [ ] 需返工

判据（由执行窗口归纳，用户可复核）：两轴均无硬违规、无必改项。本轮是工单 03 的第一个「通过」，按协议还需下一轮再通过才关票。

## Comments

- 2026-11-24（执行窗口 #1，非阻塞提醒的处置，不改变本轮结论；逐条见工单 03 Comments 的「R07 通过」段）：
  - 核实成立并已处理：Spec (c)1 名册口径（改按种子写进档案的审计员标记入册，授权作为名册的属性；账本第 12 条的理由已更正）；Spec (c)2 已过期标记三处统一；Standards (a)4 与 Spec (c)2 的时区（「今天」按中国时区计算）；Spec (c)3 隔离守卫扩到预写日志与共享内存；Standards (b)1、3、5 的六项小整理；Standards (a)1 的注释更正（改为引用规格并说明与决策记录的对应关系）；Standards (a)6 的记账缺口（不承接的延期项已写入 `state.md` 交接要点第 9 条，M1 写规格时列入）。
  - 记账不改代码：Standards (a)1「选角色即进」与「选账号」的对应关系（账本第 10 条，待用户裁定）；Standards (a)3 窄屏侧栏宽度与底部分页（随账本第 15 条留待人工抽查）。
  - 未采纳（判断题，改动面大于收益）：Standards (b)2 两个页面加载函数同形、(b)4 `toSessionUser` 的归属与用户服务的职责划分。
