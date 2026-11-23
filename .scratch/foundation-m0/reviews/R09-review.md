# 评审报告 R09：foundation-m0 工单 04（可自主部分）+ 缺陷票 05（code-review 技能，首轮）

- 评审范围：git diff ef614ed...HEAD（当前 HEAD（最新提交）：27b3f90；仅含工单 04 与 05 的实施提交）
- 双轴：Standards（规范）轴与 Spec（规格）轴并行子代理，聚合落盘；子代理只读、未运行命令
- 上一轮报告：本功能目录 R01—R08 分属工单 01—03；本轮编号顺延为 R09

## Standards 轴（规范）

- (a) 硬违规：无。直接写语句仅限迁移工具链，不违 `docs/adr/0001-demo-tech-stack.md:33`。
- (b) 坏味道（判断题）：
  - 重复代码：`export const REAL_DATA_DB = /(^|[\\/])data[\\/]audit\.db$/i` 与 `requireTargetUrl` 共三份（`server/db/baseline.ts:319-340`、`server/db/seed.ts:418-428`、`server/db/upgrade.ts:235`），建议抽共用模块；两个新测试文件的 `stepAfter`、`workDir` 等脚手架各一份（`test/dev-db-baseline.test.ts:60-84`、`test/migrate-command.test.ts:42-60`），宜并入测试辅助。
  - 预留通用：`now?: () => Date`（`/** 生成备份目录名用的时间；测试时固定它 */`，无测试传入）、`applied: string[]`（无读取方）（`server/db/upgrade.ts:55`、`server/db/baseline.ts:40`），建议删。
- (c) 实质风险：
  1. 修法成立。`server/db/migrations/0006_pink_sir_ram.sql:929` `PRAGMA defer_foreign_keys = OFF;` 纯副作用——`0006` 不删被引用的父表，这句只让「新加外键与存量数据不符」静默提交（`docs/design/database-design.md:302` `基础数据先就绪，再逐步加约束`），建议删 `0006` 两句。`server/db/migrations/0007_productive_grey_gargoyle.sql:1005` 断点标记单独成行，与工单 `.scratch/foundation-m0/issues/05-migration-foreign-key-with-data.md:22` `0007 的标记跟在语句同一行` 不符，宜对齐。人工补写无守卫，宜加测试。
  2. `drizzle.config.ts:8` `process.argv.slice(2).find((arg) => !arg.startsWith('-'))`：`--config <路径> migrate` 写法漏判，不走清晰报错；`drizzle-kit` 自动加载当前目录 `.env`（`node_modules/drizzle-kit/bin.cjs:91604-91613`），一旦含 `DATABASE_URL` 即静默绕过；:12 `例：DATABASE_URL=./data/audit.db npm run db:migrate` 示例教人指向真实库，宜换。
  3. `server/db/baseline.ts:236` `if (matches.length > 1) {`：两步结构相同即拒绝；日后有只改数据的迁移即误拒。
  4. `server/db/upgrade.ts:112-121` `if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) {` 备份缺整族复查；:246-259 `plan = planBaseline(sqlite, migrationsFolder)` 判定在事务外。回滚有测试。
- 判断题：
  5. 测试隔离可信（`test/migrate-command.test.ts:269-270` `expect(options.databaseUrl.startsWith(tmpRoot), '测试的目标库必须在临时目录里').toBe(true)`）；期望值取自被测实现：`test/dev-db-baseline.test.ts:312` `expect(readLedger(sqlite)).toEqual(ledgerFor(chain, stepAfter(DEV_STEP_TAG)))`、:434-435；:681 标题称「被版本控制忽略」却无断言。
  6. `.gitattributes:10` `server/db/migrations/** -text` 偏宽无害；回车换行的旧工作树会显示被修改，勿提交。
- 必改项：`.scratch/autopilot/state.md:35` `以下命令都只在开发库的**只读副本**上用临时路径验证过` 与记录不符：只见基线化与标准命令（:6），推荐的 `db:upgrade`（:37-39、:44）未见副本演练。补演练或改写。

## Spec 轴（规格）

- 总评：代码与票面基本相符，必改两处，都在给用户的操作步骤里。未运行命令，测试数字沿用窗口记录。
- 逐项判定：04 第 1 项达成；04 第 2 项达成（窗口只列两张表）；04 第 4 项达成；05 第 1 项达成（已发布分布、8 张表有行，`test/migrate-command.test.ts:134-152`）；05 第 2 项达成（真子进程跑命令行本体，`:290-302`）；05 第 3 项达成；05 第 4 项部分，见 (a)；05 第 5 项达成，见 (c)5。回滚与五项提交前校验属实（`test/dev-db-baseline.test.ts:606-666`、`server/db/upgrade.ts:185-229`）。
- (a) 缺失或部分：
  - 「迁移文件与账本日志的行尾固定，重新检出后账本散列不变」：规则已加（`.gitattributes:4`），证据不足——`05:12` 自注「窗口未复跑」，也没有自动化用例。
  - 「防止再出现『只在空库上验证过』的迁移」：只守有行的 8 张表（`test/migrate-command.test.ts:144`），40 张空表上的重建测不出。
- (b) 规格外行为：票面「本票只解决账本与执行载体」。均已记账（`.scratch/autopilot/deferred.md:23-27`），除「已是最新不校验」「只认结构、不采信账本」两点。待裁定：标准命令只凭目标库变量即指向开发库（`deferred.md:26`）；「其他连库命令同样被拒」没有测试。
- (c) 可能不对：
  1. `.scratch/autopilot/state.md:35`「以下命令都只在开发库的只读副本上…验证过」：真实副本只跑过基线化与标准命令（`state.md:6`、`04:41`）。`db:upgrade` 没有在真实副本上运行的记录，预期输出是读代码推出的。票面：「真实开发库执行前经用户确认」。
  2. `state.md:44` 的复核：`server/db/upgrade.ts:255-257` 已是最新即返回，不查外键与完整性。最少做法走完后真实库没有任何外键检查，接不上 `05:25`「补位是升级载体的提交前外键检查」。
  3. 基线化误判（现链不触发）：账本领先迁移链会被改写（`server/db/baseline.ts:291`、`:314`）；出现同构相邻步骤就一律拒绝（`:236`）；指纹不含自增、排序规则（`:116-154`）。票面：「基线化方案明确且可复跑」。
  4. 备份逐文件复制、不持读锁（`server/db/upgrade.ts:100-131`），别的进程中途做检查点不会被发现。
  5. 工单 01 更正：`01:41`「没有当时的记录可查」不准，`01:31` 就记着「逐句执行 0006+0007 于副本验证通过」；`01:22` 的「无账本副本」没有一并更正；`state.md:54` 末句「值为空…先核实」与段首更正并存。票面：「事实与更正记入工单 01 的 Comments」。
- 必改项：
  1. `state.md:35`：在真实开发库的两种副本上实跑 `db:upgrade` 与复核，逐行比对存量表并记下实际输出；做不到就改写表述。
  2. `state.md:44`：写明复核只核对结构与账本，或让已是最新路径补上外键与完整性检查。

## 结论

- [ ] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [x] 需返工

判据（由执行窗口归纳，用户可复核）：两轴各列必改项，且指向同一处——写给用户的真实开发库操作步骤里，推荐的升级载体没有在真实副本上演练过的记录（表述与实际验证不符），「复核」一步在已是最新的路径上不做外键与完整性检查。就地返工后重新评审（R10）。

## Comments

- 2026-11-24（执行窗口 #1，返工处置；逐条证据见工单 04、05 的 Comments「R09 返工」段与「窗口#1 独立验证」段）：
  - **两轴必改项**：
    - 升级载体补演练——窗口亲自在开发库的两种只读副本上（主文件加预写日志；只复制主文件）实跑 `db:upgrade` 与复核，退出码均为 0，表数 8 → 48；窗口另写了一份不依赖升级工具的比对脚本，8 张存量表按升级前的列逐表相同。`.scratch/autopilot/state.md` 的操作步骤已改到与实测一致（实际输出记在工单 04）。
    - 复核一步——`db:upgrade` 在「已是最新」时也查结构、外键、完整性、账本四项并打印结果，有问题以退出码 1 结束；补了「已是最新但外键有违例」「已是最新但完整性有问题」等测试。
  - **核实成立并已处理**：Standards (c)1——0006 的两句去掉（对照实验：带着它们，一条指向不存在子部分的条款会被静默提交；去掉后迁移在 0006 处报外键错并回滚），0007 的断点标记对齐，新增守卫测试（含 `DROP TABLE` 的迁移必须成对带这两句，0006 列入有理由的豁免清单且清单不过期也有测试）；(c)2——命令名识别跳过选项及其取值，报错示例换成中性的临时库路径，`.env` 会被自动加载的事实写进注释（账本第 22 条）；(b) 重复代码——目标库防护抽成 `server/db/target-guard.ts` 一份，四个入口共用，测试脚手架并入辅助模块，没人用的参数与字段已删；Spec (a)——行尾规则由窗口克隆到临时目录实测（散列逐字节相同、克隆里不含回车符、属性显示未设置）；新增「停在 0006、新建的表里也有行 → 跑 0007」的用例，让新表的重建也受带数据的检验；Spec (b)——「只认结构、不采信账本」「已是最新也检查」已补记；Spec (c)5——工单 01 的更正追加「补充更正」，状态文件里过时的那句已删。
  - **记为已知局限、未改**（现链不触发，改动大于收益）：基线化在相邻两步结构相同时一律拒绝、账本领先迁移链时会被改写、结构指纹不含自增与排序规则；备份逐文件复制且不持读锁（运行前须停掉所有使用该库的进程）、判定在事务外、备份不做整族复查——均写在工单 04 的 Comments。
  - **未采纳**：Standards 判断题 5 里「期望值取自被测实现」——账本期望值取的是迁移器自己在空库上生成的行，与被测的基线化、升级路径相互独立，保持现状。
