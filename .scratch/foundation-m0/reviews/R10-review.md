# 评审报告 R10：foundation-m0 工单 04（可自主部分）+ 缺陷票 05（code-review 技能，复轮）

- 评审范围：git diff ef614ed...HEAD（当前 HEAD（最新提交）：d4c3ae7；含实施 27b3f90 与 R09 返工 d4c3ae7）
- 双轴：Standards（规范）轴与 Spec（规格）轴并行子代理（复用 R09 的两个子代理，重新读取改后文件），聚合落盘；子代理只读、未运行命令
- 上一轮报告：reviews/R09-review.md（结论=需返工）

## Standards 轴（规范）

- R09 处置：必改项已补（`.scratch/autopilot/state.md:35`，实测输出见 `.scratch/foundation-m0/issues/04-dev-db-baseline.md:61-64`）；(c)1、(c)2、(b) 均已改到位（`server/db/migrations/0007_productive_grey_gargoyle.sql:1004` `conclusion is null;--> statement-breakpoint`，`test/migrate-command.test.ts:349-356`）；(c)3、(c)4 记为局限恰当（均失败方向安全）；`.gitignore` 断言已补，循环断言保留可接受；`.gitattributes` 一条未处置、影响小。
- (a) 硬违规：无。
- (b) 新坏味道（判断题）：
  - `test/dev-db-baseline.test.ts:384-389`、`:599-604` `const devFile = (slug: string)` 同文件两份，`DEV_STEP_TAG` 两文件各一份。
  - `server/db/upgrade.ts:262` `options.allowRealData ? '1' : undefined` 布尔转字符串再比较，宜让守卫收布尔。
  - `:109` `now = new Date()`、`test/helpers/db-test-kit.ts:30` `readDirNames` 与 `:98` 写死运行器内部路径，均宜删改。
- (c) 新实质风险：
  1. `.scratch/autopilot/state.md:5` `**当前步骤 = 评审 R09**` 与 `:6` `**当前步骤 = 复轮评审 R10**` 并存，`:6` 末尾留档仍含整套旧流程，`:55` 仍写 206 项；接续窗口可能照旧指针走。宜更新并移走留档。
- 判断题：
  2. `server/db/target-guard.ts:47-51` `VALUE_OPTIONS` 五个短横线名与实际不符（实际是驼峰名）；仍失败关闭，报错可能错位。宜照 `node_modules/drizzle-kit/bin.cjs:91059-91061`「不带等号的选项一律吃掉下一参数」。
  3. `:35` `REAL_DATA_DB.test(databaseUrl)` 用未规范化路径，`./data/./audit.db` 可绕过确认；宜对规范化后的路径再匹配。
  4. `server/db/upgrade.ts:270` `new Database(target, { fileMustExist: true })` 读写打开后才判定：已是最新时不写库，但带预写日志的库关闭时会被检查点；宜只读打开（`server/db/baseline.ts:355` 同）。
  5. `test/migrate-command.test.ts:338-340` `EXEMPT` 豁免靠人工填理由，加一行即绕过；宜按上一步外键引用机械判定。
  6. `.scratch/foundation-m0/issues/05-migration-foreign-key-with-data.md:12` `窗口未复跑` 与 `:35` 的窗口实测相左。
- 配置引入脚本模块稳妥：零依赖，加载器会补 `.ts` 扩展名（`node_modules/@esbuild-kit/esm-loader/dist/index.js`），`check`、`generate`、`migrate`、`push` 四条有子进程用例，其余五条未覆盖。
- 结论建议：规范轴通过。
- 必改项：无必改项。

## Spec 轴（规格）

- 结论建议：**通过**，规格轴无重大发现。未运行命令。
- 核对无误（R09 各条已处置）：
  - **必改 1、2 已到位**：`state.md:35`、`:39`、`:44` 与 `04:62-65`、`server/db/upgrade.ts:287`、`:297`、`:337-338` 一致（两种副本都实跑，存量表经独立脚本比对，复核即提交前那个检查函数）。
  - **其余**：行尾证据已由窗口克隆实测（`05:36`）；空表由带行新表起点与静态守卫补上（`test/migrate-command.test.ts:117-135`、`:335-361`）；两点补记、基线化局限、备份前提如实（`04:47-54`）；工单 01 的 ① 已更正（`01:44`）。
  - **返工**：0006 去两句有对照实验与回归用例（`05:41`、`test/migrate-command.test.ts:211`）；豁免清单合理；「已是最新也检查」属载体范围、已记账（`04:46`），无副作用；新用例期望值取自参照库、种子与迁移文件原文。
- (a) 缺失或部分：无。
- (b) 规格外行为：无新增，`.env` 绕过已记账（`.scratch/autopilot/deferred.md:28`）；待裁定不变：标准命令指向开发库无需第二个确认（`deferred.md:26`）。票面：「本票只解决账本与执行载体，不改表结构」。
- (c) 可能有误（均不阻塞）：
  1. 「同样的库经标准命令 `npm run db:migrate`（进程级，退出码 0）升级成功」：`test/migrate-command.test.ts:408-415` 改用 0006 起点后（`05:46`），票面所指的 0005 起点不再有进程级用例；`:179` 也不再断言「8 张表」。
  2. 「真实开发库执行前经用户确认」：`state.md:35` 称标准命令已实跑，实为返工前的文件（`04:66`）；返工后未在真实副本上重跑。
  3. 文字滞后：`05:12` 仍写「窗口未复跑」。票面：「迁移文件与账本日志的行尾固定，重新检出后账本散列不变」。`05:25` 的「补位」未含复核（只能发现、不能回滚）。`deferred.md:24` 仍称两个散列都变，现在只有 0007。`state.md:5` 仍写「当前步骤 = 评审 R09」，`:55` 仍 206 项。
  4. 「事实与更正记入工单 01 的 Comments」：`01:44` 的 ②、`04:23` 属对旧记录的解读，宜标为推断。
- 必改项：无必改项。

## 结论

- [x] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [ ] 需返工

判据（由执行窗口归纳，用户可复核）：两轴均无硬违规、无必改项；R09 的两条必改项经两轴分别核对已处置到位。本轮是工单 04、05 的第一个「通过」，按协议还需下一轮再通过才关票。
