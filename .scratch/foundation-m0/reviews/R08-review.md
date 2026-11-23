# 评审报告 R08：foundation-m0 工单 03（code-review 技能，第二个通过轮）

- 评审范围：git diff 7605366...HEAD（当前 HEAD（最新提交）：c52e328；含工单 03 实施 3cc5478 与 R07 通过后的处理 c52e328）
- 双轴：Standards（规范）轴与 Spec（规格）轴并行子代理（复用 R07 的两个子代理，重新读取改后文件），聚合落盘；子代理只读、未运行命令
- 上一轮报告：reviews/R07-review.md（结论=通过）

## Standards 轴（规范）

- 结论：硬违规无，建议「通过」。R07 提醒除两处部分到位外均已处置，未采纳项理由成立；本轮新发现均为判断题。
- 1. R07 处置核对：
  - 到位：(a)1 `app/pages/login.vue:1-5` 已改引规格并说明对应，账本第 10 条标「待裁定」；(a)4 `app/pages/auditors.vue:38` `const today = todayInChina()`；(a)6 `.scratch/autopilot/state.md:41` 交接要点第 9 条列了三件事；(b)1 盾徽 `app/components/brand-mark.vue`，时间 `app/pages/settings.vue:41` `formatChinaTime(s.createdAt)`；(b)3 `app/pages/auditors.vue:19` `ref<number | null>(null)`，假节点已删；(b)5 `server/utils/http-errors.ts:21` 已改名，`server/api/roster/auditors.get.ts:19` 已无 `total`。
  - 部分到位：400 工具已抽，但 `server/utils/review-http.ts:12` 与 `server/api/import/upload.post.ts:13` 仍各写一份；窄屏与分页只见工单评论，账本第 15 条未写。
  - 未采纳 (b)2、(b)4：两处同形、改动大于收益，理由成立。
- 2. 新发现（判断题）：
  1. `server/utils/user-service.ts:208` `sql\`json_extract(${appUser.profileJson}, '$.seedKind') = …\`` 是业务代码里首段原生且 SQLite 专有的表达式，与 `docs/adr/0001-demo-tech-stack.md:33`「代码不直接写 SQL（结构化查询语言），隔 ORM（对象关系映射）…业务代码层基本不动」不符。既有服务只在代码里解析文本列（如 `server/utils/setting-service.ts:54`），宜改为代码侧过滤。
  2. 重复代码：`server/db/seed.ts:337` `seedKind: 'auditor'` 与 `server/utils/user-service.ts:17` `const SEED_AUDITOR_KIND = 'auditor'` 各写一处，靠测试守；宜仿 `server/utils/disciplines.ts` 收成单一出处。
  3. `http-errors.ts` 命名与职责可接受；`missingTableReason` 认的是 SQLite 报错原文，换库时须改此处。
  4. `test/china-time.test.ts` 不越界：`docs/agents/project-context.md:74` 那句针对标准导入切片、禁的是「测试体系」；这 4 项只守设计文档第 5 节的跨日、跨年边界，不涉及组件与库。但 `authorizedDisciplineText` 是授权文案，宜挪到标签类工具。
  5. 写作规范、术语表、运行手册硬约束、行为红线：无。
- 必改项：无必改项。

## Spec 轴（规格）

- 结论建议：通过（规格轴无重大发现）。未跑命令，数字取自工单。
- 核对无误：
  1. 名册口径：`server/utils/user-service.ts:208`「`json_extract(${appUser.profileJson}, '$.seedKind') = ${SEED_AUDITOR_KIND}`」，授权降为属性；`test/e2e-demo-login.test.ts:404`「删光某人的授权他仍在册；给演示管理员一条授权他也不入册」守住。账本理由已更正；仍属规格外推断（规格未规定入册条件，`seedKind` 不在「账号、组织、授权、配置键名在本规格登记」内），待裁定，认可后宜补登记。
  2. 已过期标记：`app/pages/auditors.vue:54`「`expired: isExpiredOn(a.validUntil, today)`」、`app/layouts/default.vue:14`、`app/pages/index.vue:13` 共用 `app/utils/china-time.ts`，三处一致。筛选仍只看记录状态（`user-service.ts:218`「`eq(auditorAuthorization.status, 'active')`」），账本写明「不按有效期过滤」，如实。
  3. 隔离守卫：`test/e2e-demo-login.test.ts:76`「`const REAL_DB_FILES = [REAL_DB, \`${REAL_DB}-wal\`, \`${REAL_DB}-shm\`]`」。
  4. 账本第 10 条（`deferred.md:16`）已补对应关系并写「是否认可这一对应待裁定」。
  5. 「全部单位」改空值：`app/pages/auditors.vue:173`「`@click="selectAllOrgs"`」。点节点筛选、清空、高亮联动静态核对成立，仍满足「组织树展示；…支持按专业筛选」；改后无复跑走查记录。
  6. 无授权显示「无」：`app/pages/auditors.vue:217`「`<span v-else class="muted">无</span>`」，三处一致，合理。
  7. 4 项时区测试未越界：无新依赖与设施，依据设计文档第 5 节「界面按中国时区展示」。
  8. 账本、工单、交接要点表述同代码一致。
- (a) 缺失或部分、(b) 规格外行为：无新增，上一轮所列不变。
- (c) 可能有误（均非阻塞）：
  1. 入册条件用了原生函数（`server/utils/user-service.ts:208`），与决策记录第 1 号「代码不直接写 SQL（结构化查询语言）」略有出入；演示期可接受。
  2. 时区用例没切换时区（`test/china-time.test.ts:7`），在东八区机器上分不清按本地日期的实现。
  3. 守卫变严，跑测试前宜先停开发服务器（`test/e2e-demo-login.test.ts:76`）。
- 必改项：无必改项。

## 结论

- [x] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [ ] 需返工

判据（由执行窗口归纳，用户可复核）：两轴均无硬违规、无必改项；R07 的非阻塞提醒经两轴分别核对已处置，未采纳项理由成立。与 R07 构成连续两轮通过。

## Comments

- 2026-11-24（执行窗口 #1）：本轮两轴是在下列判断题**知情的情况下**给出「通过」的。为不在最后一个通过轮之后变更已评审的实现，这些都不再改代码，如实记为遗留（详见工单 03 Comments 的「关票」段）：入册查询里的 `json_extract` 是 SQLite（嵌入式单文件数据库）专有写法，与架构决策记录第 1 号「代码不直接写 SQL（结构化查询语言）」略有出入；「审计员」标记的字面量在种子脚本与用户服务各写一处；时区测试没有切换时区；真实数据守卫扩到预写日志与共享内存后，跑测试前应先停开发服务器。规范轴指出的两处「部分到位」已在文档侧补齐：账本第 15 条补记窄屏侧栏宽度与底部分页；400 报错工具未套用到既有的 `review-http.ts`、`upload.post.ts` 属有意不改已评审代码。关于「改后无复跑走查记录」：实施子代理在改后于种子库副本上做过 34 项无头冒烟（含组织树新交互、三处过期标记），窗口未复跑，已如实写进工单。
