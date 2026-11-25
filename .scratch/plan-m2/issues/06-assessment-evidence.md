# 06: 评估证据附件——上传、关联、预览与下载、操作日志

**What to build:** 需求 EXEC-13 要求评估可上传图片、文档等证据并受控查看下载；`stored_file` 与 `file_link` 表建好了没人写。本票给评估检查项接上证据：分工人对本人分工项上传证据文件（入存档「对象＋日期」目录、元数据入 `stored_file`、关联入 `file_link`，保留上传人、时间、文件名、类型、大小）；图片浏览器原生预览；下载与预览经服务端授权（`evidence.download` 权限＋任务成员或 `plan.write`——D16）并记操作日志 `evidence.download`（SYS-04、EXEC-13、ADR-0002（架构决策记录第 2 号）修订 3 的附件下载延期项在此补齐）。上传成功视为实质填写（锁版口径 D8）。

**Blocked by:** 05（实例执行基础——评估与锁版口径由它建立）。

Spec: `.scratch/plan-m2/spec.md`（「评估证据附件」一节、「操作日志」、必列义务⑤⑧、待用户裁定 D8、D16；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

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
