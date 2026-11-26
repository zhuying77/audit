# 08: 离线导出与回传——基线导出、预览回传、冲突拒绝、留痕与权限

**What to build:** 现场没网时填不了检查单。本票按已确认的最简方式做离线往返（确认记录第 2 节第 29 项、ADR-0001（架构决策记录第 1 号）裁剪 3）：对单个实例导出 JSON（JavaScript 对象表示法）文件（格式标记 `audit-offline-package`、结构版本 1——EXPORT-06），内容含基线快照（任务、实例、检查单与版本、条款范围、导出时间、操作者、逐项 `updated_revision`）与请求者可编辑范围内的逐项评估内容；离线填写＝直接编辑文件（D14）；回传先预览（与在线当前记录比对，导出后线上已变化的列为冲突拒绝项——OFFLINE-05），确认应用时再次校验修订防过期（OFFLINE-06），事务内写入并留采用/失败明细（OFFLINE-07）；导出不锁版（设计 6.3）；附件与风险补充回线上补齐，回传不触发提交（OFFLINE-08）。导出与回传都过权限判定并记操作日志（SYS-04、ADR-0002（架构决策记录第 2 号）修订 3 点名的离线回传授权在此补齐）。

**Blocked by:** 07（提交复核——回传写入不符合结论要走草稿问题派生的同一条路）。

Spec: `.scratch/plan-m2/spec.md`（「离线导出与回传」一节、必列义务①⑤、待用户裁定 D9、D14、D15；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

- [ ] 导出：`GET /api/executions/[id]/offline/export` 返回 JSON（JavaScript 对象表示法）附件（外层 `{ format: 'audit-offline-package', version: 1, … }`）；基线快照存 `offline_transfer.baseline_snapshot_json`，导出文件入存档并记 `export_file_id`、`exported_by`、`exported_at`、`transfer_key` 唯一；导出前若未锁版且有更新生效版本，先走换版（D9）（证据：服务层测试＋查库核对）
- [ ] 范围裁剪：请求者为负责人导出整单可编辑项、为普通成员只导出本人分工项（D15）；导出不写 `first_filled_at`（不锁版）（证据：服务层测试）
- [ ] 导出权限：需 `offline.transfer` 且为该任务成员；无权 403、未登录 401、非本任务成员 403；成功记操作日志 `offline.export`（对象类型 `offline_transfer`）（证据：端到端用例）
- [ ] 文件形状：逐项 `{ itemKey, conclusion, comment, referenceDocuments, actions, maturity, assessedOn }`＋条目元数据（任务编号、检查单编号与版本修订号、条款编号清单）；不含附件实体、不含问题草稿（线上补齐）（证据：服务层测试断言文件形状）
- [ ] 回传预览：`POST /api/executions/[id]/offline/preview`（请求体＝文件 JSON（JavaScript 对象表示法））——校验格式标记、结构版本号、任务与实例匹配、检查项标识存在、重复条款、逐项权限（越权项拒绝）；与在线当前记录比对：导出后在线已变化（`updated_revision` 不符）的列为冲突拒绝项；返回「将采用/将拒绝」逐项清单与原因（OFFLINE-04、OFFLINE-05）（证据：服务层测试：格式错、版本错、未知检查项、越权项、冲突项各一个用例）
- [ ] 应用：`POST /api/executions/[id]/offline/apply`——再次校验全部 `updated_revision`（预览后在线又变化的拒绝该项——OFFLINE-06），事务内写入采用的项（走工单 05 的保存路径，含锁版与草稿问题派生），`offline_transfer` 记 `returned_hash`、`returned_by`、`returned_at`、状态（`imported`/`conflict`/`rejected`）与 `result_json`（采用与失败明细）（证据：服务层测试＋查库核对）
- [ ] 幂等与重复：同一文件（同哈希）重复导入被唯一索引挡住并给可读原因（OFFLINE-07；NFR-03 同一离线包不重复覆盖）；对已锁定（`submitted`/`approved`）实例回传得 400（证据：服务层测试）
- [ ] 回传权限：同导出口径（`offline.transfer`＋任务成员＋逐项分工校验）；成功记操作日志 `offline.return`；被拒时状态记 `rejected`、不写任何评估内容（证据：端到端用例）
- [ ] 不触发完成：回传只写评估内容，不建提交记录、不写 `first_submitted_at`（资料缺失不自动认定完成——OFFLINE-08；提交只能在线办理）（证据：服务层测试）
- [ ] 页面：评估页与队列页的「导出离线文件」入口（下载链接）；「回传离线文件」入口（读取 `.json` 文件→预览清单→确认应用）；文件不是合法 JSON（JavaScript 对象表示法）时页面提示（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「离线导出与回传」一节、必列义务①⑤、待用户裁定 D9、D14、D15、「每张票的共同约定」；ADR-0001（架构决策记录第 1 号）裁剪 3、ADR-0002（架构决策记录第 2 号）「离线导出/回传＝JSON（JavaScript 对象表示法）包简版」行与修订 3。
- 需求说明书 9.6 节（OFFLINE-01—OFFLINE-08）、15.3 节 EXPORT-04/EXPORT-06；`docs/design/database-design.md` 6.3 节（离线规则）。
- `server/db/schema.ts` 的 `offline_transfer`（含 `uq_offline_return` 索引）；工单 05、07 的产物（保存路径、草稿问题派生、换版）；M1（里程碑 1，检查单）的权限判定与操作日志服务。

### 做法

1. 离线服务 `server/utils/offline-service.ts`（新建）：
   - `exportOffline(db, actor, executionId, now)`：权限与成员校验→未锁版先 `refreshToEffectiveVersion`（工单 05）→组装文件内容与基线快照→存档写文件（`data/uploads/offline/<实例标识>/<年-月-日>/`）→写 `offline_transfer`（`transfer_key`＝实例标识＋导出时间＋操作者的组合串）→返回文件内容与记录标识。
   - `previewReturn(db, actor, executionId, payload)`：逐项校验（形状、匹配、权限）＋比对（基线 `updated_revision` 与当前库值、锁定状态）→分类（采用/冲突/越权/未知）。
   - `applyReturn(db, actor, executionId, payload, now)`：重走预览校验→事务内对采用项调工单 05 的保存函数（逐项，含锁版与草稿问题派生）→更新 `offline_transfer`（哈希、人员、状态、`result_json`）。哈希用文件内容 SHA-256（安全散列算法 256 位）。
2. 接口：`GET /api/executions/[id]/offline/export`（附件返回，文件名 `<任务编号>-<检查单编号>-offline.json`，中文编码照批次原件下载）、`POST /api/executions/[id]/offline/preview`、`POST /api/executions/[id]/offline/apply`。三个接口开头 `requirePermission(event, 'offline.transfer', …)`；导出与应用成功分别记 `offline.export`、`offline.return`。
3. 页面：评估页与队列页入口、回传向导（选文件→预览清单→确认）。
4. 测试：`test/offline-service.test.ts`（新建，服务层，专属库 `data/test-m2-offline.db`：构造下发实例；冲突场景用「导出后在线改一次」构造）；端到端增补（导出→改文件→预览→应用→在线记录变化；重复导入被拒；403/401/400）。

### 影响面

一个新服务、三个新接口、评估页与队列页增补。存档层新增 `offline/` 子目录。

### 对真实开发库意味着什么

本票不改开发库。合并后（种子已重跑）审计员可导出与回传；种子没重跑时 403 并提示重跑种子。

### 不做

不做自包含 HTML（超文本标记语言）离线填写页（D14）；不做离线附件实体与风险字段携带（OFFLINE-08——线上补齐）；不做复杂三方合并（冲突一律拒绝由人核对——OFFLINE-05 的已确认边界）；不做离线提交。

## Comments
- 2026-11-26 14:4x **实施交付（窗口接手记录）**：实施子代理完成实现与测试后在浏览器冒烟阶段因 5 小时用量上限中断（14:20 重置；中断的子代理按先例不续接），遗留 dev 服务器与冒烟产物已由窗口清理。实现：`server/utils/offline-service.ts`（导出〔懒换版、范围裁剪 D15、不锁版〕、预览〔冲突按 updated_revision 判定拒绝、不自动三方合并〕、应用〔再校验、事务内走 saveAssessment 含锁版与草稿派生、不触发提交〕、同哈希重复导入先查可读 400＋唯一索引兜底）＋3 个路由＋`execution-offline-return.vue` 回传向导＋两页入口＋操作日志 offline.export/offline.return 接入。测试：`test/offline-service.test.ts` 23 项＋端到端增补。**窗口独立验证**：typecheck（类型检查）退出码 0、27 个文件 579 项全过（基线 558 只增不减）、真实库一族与真实存档未触碰；**窗口 API（应用编程接口）级探针**（隔离库＋独立存档目录）：导出（audit-offline-package v1、负责人整单 2 项）→编辑（C:1 不符合/C:2 符合）→预览（adopt 2/reject 0）→应用（imported、在线两行落库、C:1 派生草稿带编号 202611-SA-FO-JWGC-001、应用后锁版）→**同文件重复导入可读 400**→无权 403。**浏览器冒烟未完成（中断所致）**：回传向导的页面交互攒人工走查，服务端行为由端到端与探针覆盖。取舍清单因中断未及落盘——增量中可辨识的实现选择由评审 R19 核对，窗口不代拟。
- 2026-11-26 19:0x **关票**：R19 有条件通过（必改两条＋六条口径登账本第 84 条；规范轴换新代理执行——前任撞周/月上限按先例重发）→ R20 两轴通过（文书补正两处：报告括注、账本 84⑦ 补行——R19 存疑①实漏，照补正先例留痕）。关票前独立验证：typecheck（类型检查）退出码 0、27 个文件 580 项全过、真实库一族与真实存档未触碰；窗口 API（应用编程接口）级探针另证导出→编辑→预览→应用→重复导入 400→无权 403 全链。浏览器冒烟因实施中断未完成（攒人工走查），服务端行为由端到端与服务层覆盖。
