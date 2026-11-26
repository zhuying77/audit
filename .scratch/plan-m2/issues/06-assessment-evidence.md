# 06: 评估证据附件——上传、关联、预览与下载、操作日志

**What to build:** 需求 EXEC-13 要求评估可上传图片、文档等证据并受控查看下载；`stored_file` 与 `file_link` 表建好了没人写。本票给评估检查项接上证据：分工人对本人分工项上传证据文件（入存档「对象＋日期」目录、元数据入 `stored_file`、关联入 `file_link`，保留上传人、时间、文件名、类型、大小）；图片浏览器原生预览；下载与预览经服务端授权（`evidence.download` 权限＋任务成员或 `plan.write`——D16）并记操作日志 `evidence.download`（SYS-04、EXEC-13、ADR-0002（架构决策记录第 2 号）修订 3 的附件下载延期项在此补齐）。上传成功视为实质填写（锁版口径 D8）。

**Blocked by:** 05（实例执行基础——评估与锁版口径由它建立）。

Spec: `.scratch/plan-m2/spec.md`（「评估证据附件」一节、「操作日志」、必列义务⑤⑧、待用户裁定 D8、D16；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

- [ ] 上传：仅该检查项当前分工人、实例未锁定（状态非 `submitted`/`approved`）时可传；文件入存档根目录下「对象＋日期」子目录（`assessments/<实例标识>/<年-月-日>/`），元数据入 `stored_file`（哈希、大小、类型、上传人、时间），关联入 `file_link`（对象类型 `assessment`、用途 `evidence`、内容修订＝检查项当前 `updated_revision`）（证据：服务层测试＋查存档目录与库行）
- [ ] 类型与大小限制：常见图片（PNG（便携式网络图形）、JPG（联合图像专家组格式）等）与文档（PDF（便携文档格式）、Office（办公软件格式）文档等）类型白名单；单文件不超过 20MB（兆字节）；超限或类型不符得 400 并说明（证据：服务层测试）
- [ ] 列表与移除：检查项的证据清单（文件名、类型、大小、上传人、上传时间）；未锁定时可移除关联（文件本体与元数据保留，不物理删）（证据：服务层测试）
- [ ] 上传即锁版：上传成功时若实例未锁版则写 `first_filled_at`（D8）（证据：服务层测试）
- [ ] 预览与下载：预览走同一接口（图片内联、文档附件）；需 `evidence.download` 且为该任务成员或持 `plan.write`（D16）——审计员（非本任务成员）403、无权 403、未登录 401；路径越界、文件缺失、对象不存在 404（证据：端到端用例）
- [ ] 操作日志：下载（含预览）成功记 `evidence.download`（对象类型 `assessment`）；被权限拒绝记 `permission.denied`（M1（里程碑 1，检查单）工单 05 的机制）（证据：端到端用例）
- [ ] 提交后只读：实例 `submitted`/`approved` 后上传与移除得 400 并说明（复核通过不更正——domain-002 第 7 条；退回补充时可再传）（证据：服务层测试）
- [ ] 页面：评估详情页的检查项表单加「证据」区（清单、上传按钮、预览与下载链接）；无下载权限的人看到说明而非链接（证据：冒烟清单）
- [ ] `npm run typecheck` 退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「评估证据附件」一节、「操作日志」、必列义务⑤⑧、待用户裁定 D8、D16、「每张票的共同约定」；ADR-0002（架构决策记录第 2 号）「配套体系」的附件存储行与修订 3（存档按「对象＋日期」目录、服务端权限校验）。
- 需求说明书 9.3 节 EXEC-13、15.3 节 EXPORT-04（下载留痕）。
- 标准导入批次原件下载接口 `server/api/import/batches/[id]/archive.get.ts`（受控下载、路径限制、中文文件名编码的既有写法——M1（里程碑 1，检查单）合入后还带权限判定）；`server/db/schema.ts` 的 `stored_file`、`file_link`。
- 工单 05 的产物（执行服务、评估页）；M1（里程碑 1，检查单）的权限判定与操作日志服务。

### 做法

1. 证据服务 `server/utils/evidence-service.ts`（新建）：`uploadEvidence(db, actor, executionId, itemKey, file, now)`（校验→写存档→写 `stored_file`→写 `file_link`→锁版检查）、`listEvidence`、`removeLink`（仅删 `file_link` 行，记事件）、`openEvidence(db, actor, fileId)`（权限与存在性校验，返回受控流）。哈希与存档写入参照标准导入上传的写法；目录形状 `data/uploads/assessments/<实例标识>/<年-月-日>/`。
2. 接口：`POST /api/executions/[id]/assessments/[itemKey]/evidence`（multipart（多部分表单）上传）、`GET /api/executions/[id]/assessments/[itemKey]/evidence`（清单）、`DELETE /api/executions/[id]/evidence/[fileLinkId]`、`GET /api/evidence/[fileId]`（预览与下载：内联与附件由查询参数区分；开头 `requirePermission(event, 'evidence.download', { objectType: 'assessment', objectId: 检查项标识 })`，数据范围再校验任务成员或 `plan.write`；发送前记 `evidence.download`）。
3. 页面：评估页证据区（上传、清单、预览新窗、下载链接按 `auth.can('evidence.download')` 显示）。
4. 测试：`test/evidence-service.test.ts`（新建，服务层，专属库 `data/test-m2-evidence.db`，存档用临时目录环境变量指向）；端到端增补（上传→预览→下载→日志行；403/401/404；锁定后拒传）。

### 影响面

一个新服务、四个新接口、评估页增补。存档层首次承接业务证据（标准导入的批次原件存档不动）。

### 对真实开发库意味着什么

本票不改开发库。合并后证据文件由用户在页面上传，落在 `data/uploads/assessments/` 下；种子没重跑时无人体力 `evidence.download`，下载 403、上传不受影响（上传不走权限码，走分工校验）。

### 不做

不做附件实体随离线包携带（OFFLINE-08——离线附件回线上补齐）；不做现场设备采集；不做文件版本与去重合并（哈希不设全局唯一——同材料多对象引用是设计行为）。

## Comments

### 2026-11-26 实施（03＋06 支撑组票实施子代理，交窗口验证）

**实现摘要**：证据服务 `server/utils/evidence-service.ts`（新建：uploadEvidence／listEvidence／removeEvidence／openEvidence）；四个路由（`server/api/executions/[id]/assessments/[itemKey]/evidence.post.ts`＋`evidence.get.ts`、`server/api/executions/[id]/evidence/[fileLinkId].delete.ts`、`server/api/evidence/[fileId].get.ts`）；`operation-log-service.ts` 登记 `evidence.download` 动作（第 8 个；`offline.export`/`offline.return` 随工单 08）与对象类型 `assessment`；`app/pages/execution/assessment.vue` 加「证据附件（EXEC-13）」区；测试：新建 `test/evidence-service.test.ts`（服务层 9 项（R17（第 17 轮）更正；处置补「同内容二传被拒」后为 10 项），专属库 `data/test-m2-evidence.db`）、端到端 ＋6 项（上传/清单/下载/预览/403 两态/401/404/移除/提交后只读）。

**替用户先做的取舍**（请窗口汇总到延后账本）：
1. 已撤回（withdrawn）与已调减（scope_status=reduced）的实例同样拒传/拒移（400 可读原因）——票面只点名 submitted/approved 只读；withdrawn 与评估保存同口径（不能填写，复活后可再传），reduced 已退出实施队列。
2. 移除关联与上传同一分工人口径（当前分工人可移，不是上传人本人）——票面写「未锁定时可移除」未指认人；改派后原上传人不能动新分工人的关联。
3. 媒体类型按 multipart（多部分表单）类型判白名单（12 种：PNG（便携式网络图形）/JPG（联合图像专家组格式）/GIF（图形交换格式）/WebP/PDF（便携文档格式）/Word（微软文字格式）/Excel（表格软件格式）/PowerPoint（演示文稿格式）/纯文本），类型为空或通用 `application/octet-stream` 时按扩展名兜底（浏览器对部分格式给空 type）。
4. 存档相对路径入 `stored_file.storage_path`（照该列注释「受控存档根目录内相对路径」——与 `import_batch.upload_path` 存全路径的旧做法不同）；下载时 resolve（路径解析）并校验限定在存档根目录内，越界与缺失都按 404（票面指定）。
5. 上传两段式照标准导入的既有写法：临时文件 → 库事务（stored_file＋file_link＋锁版＋事件）→ 改名归位；归位失败撤销刚写的库行（不留下「元数据在、文件不在」的中间态）。
6. 移除只删 `file_link` 行，`stored_file` 与文件本体保留（不物理删）；移除不改检查项 `updated_revision`（证据变化不与内容保存抢并发修订；关联行的 content_revision 记上传时的修订号）。
7. 权限拒绝日志的分层：数据范围拒绝（非任务成员且无 plan.write）由接口层记 `permission.denied`（对象带评估行标识）；权限码缺失的拒绝在 `requirePermission`（装载之前，无权者不能用 404 探测文件存在——照批次原件下载接口的同一层序）此时还没有对象标识，日志不带对象。上传与移除不走权限码（票面既定），非分工人上传/移除 403 由服务层分工校验给出、不写权限日志（属分工校验不是权限码）。
8. 清单接口只要登录（元数据可见：文件名/类型/大小/上传人/时间）；文件本体的预览与下载走受控打开（`evidence.download`＋任务成员或 plan.write——D16）。
9. 页面证据区按 `auth.can('evidence.download')` 显示预览/下载；无权限的人看到清单与说明文字而非链接（服务端同样校验，端到端与冒烟各有证据）；上传按钮按「当前分工人＋实例可编辑」显示。
10. 票面验收「上传即锁版（D8）」的服务层证据在 `test/evidence-service.test.ts`（首传写 `first_filled_at` 并转 filling、二传不覆盖）；端到端侧上传落在已锁版实例上不重复断言。

**页面无头冒烟清单**（与工单 03 同一次冒烟会话，2026-11-26 执行完毕；环境同 03 的 Comments——dev 服务器 `127.0.0.1:3217` 用后按 PID 清理、隔离库 `data/test-m2-smoke0306.db` 一族与存档目录用后删除）。冒烟备注：IAB（应用内浏览器）自动化不能驱动原生文件选择框，上传用例在页面上下文里构造 File（二进制大对象）塞进隐藏 input（文件输入框）并派发 change（变更）事件——走的是页面真实的 onChange（变更处理）→ multipart（多部分表单）上传 → 服务端校验链路，非造假回显。

| # | 场景 | 结果 |
| --- | --- | --- |
| 1 | 张志明打开 ORG（组织）1.2 评估页：证据区在检查项表单一屏可达（标题「证据附件（EXEC-13）」、空态文案、上传按钮与「图片…20MB（兆字节）；上传成功即视为实质填写并锁版（D8）」说明） | 通过 |
| 2 | 上传 PNG（便携式网络图形）：toast（提示消息）「已上传（上传成功即视为实质填写并锁版）」→ 清单行带文件名/类型中文名/大小/上传人/上传时间与预览/下载/移除三操作；**实例头部同步转「填写中＋已锁版」**（上传即锁版——D8 活体验证） | 通过 |
| 3 | 查库核对：`stored_file` 1 行（哈希 64 位、大小、类型、上传人）、`file_link`（对象类型 assessment、用途 evidence、内容修订＝检查项修订号、创建人＝张志明）、存档落位 `assessments/<实例 2>/2026-11-26/<哈希>.png`（对象＋日期目录） | 通过 |
| 4 | 点「下载」→ 操作日志记一行 `evidence.download`（对象类型 assessment、对象＝评估行标识、详情带 fileName/disposition（内容处置）/itemKey/executionId（实例标识）） | 通过 |
| 5 | 点「移除」→ 确认对话框（说明「文件本体与元数据会保留」）→ 确认 → toast「证据关联已移除」、清单回空态；查库 `file_link` 0 行、`stored_file` 与存档文件仍在（不物理删） | 通过 |
| 6 | 补传一份后切到「无下载权限账号」（持 plan.write 可看实例、无 evidence.download）：清单行可见，**预览/下载按钮不显示**，取而代之「你没有「下载与预览证据附件」权限（evidence.download）：能看到清单，预览与下载入口不显示（服务端同样校验）」；上传按钮同样隐藏并说明「仅限当前分工人」 | 通过 |
| 7 | 表单只读联动：实例只读/非分工人时证据区不可传（服务端另有 400/403，端到端覆盖） | 通过 |

**自纠记录（如实）**：冒烟预置脚本首版未显式设 `UPLOAD_DIR` 的疏漏发生在本组票会话（详见工单 03 Comments 文末），涉事文件为标准导入原件的重复存档，与证据附件的存档目录（`assessments/`）无关；证据侧的存档全程只落在 `data/test-m2-smoke0306-uploads/`。
- 2026-11-26 12:3x **关票**：与工单 03 同一实施＋评审单元（完整记录见 R17、R18 报告）；R17 处置补同内容二传守卫与扩展名白名单后 558 项全过；窗口隔离库探针另证上传→锁版→隔离存档→无权 403＋日志→持 plan.write 200。险情（预置脚本曾写真实存档后恢复）经窗口复核并修根因（双环境变量守卫）。
