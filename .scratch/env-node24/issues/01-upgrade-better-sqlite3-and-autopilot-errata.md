# 01: 迁机适配——better-sqlite3 升到 ^13.2.0，自主接力文档三处事实更正

**What to build:** 让项目在本机（Node v24.22.0）装得上依赖、跑得通两条验证命令，并让自主接力的两份文件在本机重新成立。①`package.json` 里 `better-sqlite3` 由 `^11.10.0` 升到 `^13.2.0`，锁文件同步；②`.scratch/autopilot/runbook.md`「交接」第 2 步的项目编号改为用 `ListProjects` 现查（原值是旧机器的）；③`.scratch/autopilot/state.md` 交接要点第 2 条的在飞会话日志路径改为随用户主目录，第 4 与第 9 条的开发库核对基线更新为迁机后的值，并在日志顶部追加一行迁机事实。不改任何业务代码、不改表结构、不动真实开发库 `data/audit.db` 与真实存档 `data/uploads`。

**Blocked by:** 无。

Category: bug
Status: ready-for-agent

- [x] 依赖树一致：`npm ls` 无缺失、无无效；`better-sqlite3` 13.2.0 落地，`node-addon-api` 随之进入，`prebuild-install` 等旧依赖退出
- [x] `npm run typecheck` 退出码 0；`npm run test` 13 个文件 254 项全过，与迁机前的基线相同
- [x] 运行手册不再写死项目编号：写明用 `ListProjects` 现查，并留本机实查值与作废的旧值；修订记录加一行勘误
- [x] 状态文件的三处事实正确：日志路径在本机可达、开发库基线与实际文件的大小和修改时间一致、日志多一行迁机事实；`status` 与锁不变
- [x] 真实开发库 `data/audit.db` 与真实存档 `data/uploads` 在全部操作前后大小与修改时间不变

## Comments

- 2026-11-25（立票，交互会话；不是自主接力窗口，未认领锁——状态为 PAUSED-FOR-USER（暂停待用户），锁无人持有）：项目于 2026-11-24 22:37 从旧机器（用户名 HUAWEI，Node 22）迁到本机（用户名 zkjtAdmin，Node v24.22.0），仓库路径不变。依赖升级由用户在另一项目的会话里选定，2026-11-24 23:19 落到工作树，立票时尚未提交；用户同日深夜在本会话同意提交依赖升级、更正运行手册的项目编号与状态文件的路径。架构记录 ADR-0001（架构决策记录第 1 号）里「环境为 Windows + Node 22」「已验证 Node 22 环境」两处表述没有改——改架构记录须用户裁定，已向用户提出。

- 2026-11-25 00:10（实施与独立验证，交互会话；测试全日志存本机临时目录，未入库）：
  - `npm ls better-sqlite3 @types/better-sqlite3 node-addon-api`：无缺失、无无效；`better-sqlite3` 13.2.0，其下 `node-addon-api` 8.9.2；drizzle-orm 与 nuxt 的依赖链都解析到 13.2.0。
  - `npm run typecheck` 退出码 0。
  - `npm run test` 退出码 0：13 个文件 254 项全过，用时 65 秒（本机默认并行方式一次跑完，没有遇到旧机器上的启动钩子超时）。
  - 真实数据核对（验证前后各一次，结果相同）：`data/audit.db` 1765376 字节、修改时间 2026-11-24 22:37:56，没有预写日志与共享内存旁文件；`data/uploads` 1 个文件、修改时间 2026-11-24 22:37:58、291261 字节。验证前后都没有残留的 Node 进程。
  - 改动面：`package.json` 一行（`better-sqlite3` 的版本范围）；锁文件 14 行新增、338 行删除（`prebuild-install` 一族的下载、解压依赖退出，`node-addon-api` 进入）；运行手册「交接」第 2 步与修订记录各一处；状态文件三处事实更正加一行日志。没有改任何业务代码。
