# 06: 整改验证与关闭——验证单与验证记录、通过关闭归档、失败回整改、追加记录

**What to build:** 整改做完要验。整改责任人持 `rectify.execute` 提交验证材料（复用工单 05 的前提校验——D9），首提建验证单（一问题一份，VR（整改验证单）编号、复合外键钉住同属一问题）与第 1 条验证记录；验证人（默认带出原发现审计员——D5）持 `rectify.verify` 按现场或文件方式对**问题整体结论**办验证：pass（通过）在同一事务关闭并归档（复用工单 04 的服务——不加独立验证审批），fail（失败）退回整改且当次记录与材料冻结，重新整改后追加下一条记录（attempt（次数）递增、同一验证单保留历次结论）。建「整改验证」页；整改办理页点亮「提交验证材料」区块（义务②③⑦⑨⑩）。

**Blocked by:** 04（关闭归档服务）、05（前提校验函数）。

**风险级别：** 高风险（关闭归档与材料冻结——验证通过即写关闭归档四列与全程快照、失败历史不可清空，都是终局性数据动作；process-001 分级评审按高风险两轮连续通过收口）。

Spec: `.scratch/rect-m3/spec.md`（「整改验证与关闭（工单 06）」节、「办理状态映射」表、「权限与菜单」、「操作日志」、必列义务②③⑥⑦⑨⑩、待用户裁定 D5、D9；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 验证单一对一（domain-001 第 5 条、义务②）：`problem_verification.issue_id` 唯一，一问题一份；编号创建时按 VR（整改验证单）分配——规则以规格「数据约定（跨工单）」编号条为准（唯一全列处，票面不复述，义务⑨）；`confirmation_id` 走复合外键——验证单引用的确认单必须属于同一问题（`uq_confirmation_id_pair`＋复合外键生效用例钉住）；确认单生效是建验证单的前提（证据：服务层测试——重复建单被拒、跨问题确认单被外键拒绝）
- [ ] 材料提交：整改责任人持 `rectify.execute` 提交——复用工单 05 的 `validateReadyForVerification`（缺项逐条报出，D9）；`materials_snapshot_json` 存本次采用的根因/措施/证据/期限快照；可另附材料（`file_link` 对象类型 `problem_verification`、用途 evidence（证据）——义务⑩使用侧）；首提建验证单与第 1 条验证记录（`attempt_no`=1）、验证单转 `awaiting_verification`（待验证）、`issue.status` 转 `awaiting_verification`（办理状态以规格「办理状态映射」表为准——唯一全列处，票面不复述）；**同一验证单同时只有一条待验证记录**（`uq_verification_pending` 兜底——上一次有结论才能再提）（证据：服务层测试——前提缺项被拒、重复提交被兜底）
- [ ] 验证办理（VERIFY-01、VERIFY-04、2.3 节「整改验证」行、确认记录第 9 项、D5）：验证人默认带出原发现审计员（`issue.discovered_by`——M2（里程碑 2，计划与执行）落点）；办理须持 `rectify.verify`（不提供系统内改派动作，持码者可办理、记录记实际办理人）；方式限 onsite（现场验证）/document（文件审核）；结论 pass/fail 针对问题整体（不逐措施——domain-002 第 8 条，义务③）；fail 意见必填（`ck_verification_fail_comment` 兜底）；结论与处理结果配对（`ck_verification_result_pair`：pass→close（关闭）、fail→return（退回））（证据：服务层测试——配对约束的拒绝形态、方式枚举外被拒）
- [ ] 通过：验证单转 `passed`，问题在**同一事务**关闭并归档（复用工单 04 的 `closeAndArchive`）——不加独立验证审批（VERIFY-04、确认记录第 9 项）；关闭只改问题状态，不改原评估、不改实际评估日期、不影响检查完成数（VERIFY-05、RULE-04——用例断言）（证据：服务层测试＋查库断言评估行与实例完成口径不变）
- [ ] 失败：验证单转 `returned`（退回）、问题回 `rectifying`；当次记录与材料冻结（只读——VERIFY-03「不能清空失败历史」）；重新整改后追加下一条记录（`attempt_no` 递增、`uq_verification_attempt` 唯一索引兜底），在同一验证单下保留各次结论、材料与人员（domain-001 第 5 条「验证业务对象与当次验证记录分别表达」；「字段撑不住」清单第 3 条：有效性评价由 `conclusion`＋`comment` 承载）（证据：服务层测试——两次失败一次成功的全链回溯、失败后改当次记录被拒）
- [ ] 材料下载（义务⑦）：验证材料的下载与预览需 `evidence.download` 并记操作日志（动作沿用 `evidence.download`，对象类型 `problem_verification`）（证据：服务层测试＋操作日志断言）
- [ ] 事件：材料提交、验证结论、关闭各记业务事件（对象类型 `problem_verification` 或 `verification_record`）（证据：服务层测试）
- [ ] 权限与形态：材料提交＝`rectify.execute`、验证办理＝`rectify.verify`（无权 403、未登录 401、状态不符或结论缺意见 400）——端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] 页面 `/issues/verification`（新建平级文件，侧栏加「整改闭环 → 整改验证」）：待验证列表（默认带出原发现审计员）、办理动作（方式/结论/意见）、历次记录与材料展示；整改办理页的「提交验证材料」区块点亮（`rectify.execute`）（证据：冒烟清单）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m3-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「整改验证与关闭（工单 06）」节、「办理状态映射」表、「权限与菜单」、「操作日志」、「数据约定（跨工单）」、必列义务②③⑥⑦⑨⑩、待用户裁定 D5、D9、「字段撑不住、本切片不加列的九处」第 3 条、「每张票的共同约定」（Further Notes）。
- 用户确认记录第 2 节第 6、9、21 项（一对一验证单、验证默认原发现审计员、措施记录＋验证单承接）与第 21 项（不另设整改报告单/验收单）——规格「用户裁定」行有摘录；需求 2.3 节「整改验证」行与 10.7 节 VERIFY-01、VERIFY-04（默认由原发现问题的审计员验证——13 节资质条目无此内容，锚点经 R01 更正）。
- `.scratch/plan-m2/spec.md` 的「提交复核与完成口径（工单 07）」节（`discovered_by` 落点与 RULE-04 检查完成与整改脱钩的 M2（里程碑 2，计划与执行）侧口径）、「评估证据附件（工单 06）」节（材料附件先例）。
- `docs/agents/decision-log.md` 的 domain-001 第 5 条（一对一验证单、验证记录归属）、domain-002 第 8 条（问题整体验证）。
- `server/db/schema.ts` 的 `problem_verification`（`uq_confirmation_id_pair` 复合外键引用、`ck_verification_status`）、`verification_record`（`ck_verification_fail_comment`、`ck_verification_result_pair`、`uq_verification_pending`、`uq_verification_attempt` 全列）、`issue`；工单 01—05 的产物（工单 04 的 `closeAndArchive`、工单 05 的 `validateReadyForVerification`）。

### 做法

1. 验证服务 `server/utils/verification-service.ts`（新建）：`submitMaterials`（前提校验＋建单/追加记录＋快照＋状态翻转）、`conclude`（结论事务：配对校验、pass（通过）走工单 04 的 `closeAndArchive`、fail（失败）回 `rectifying`）、`listRecords`（历次记录与材料聚合）。
2. 接口：`POST /api/issues/[id]/verification/materials`、`POST /api/verifications/[id]/records/[attemptNo]/conclude`、`GET /api/issues/[id]/verification`；材料附件端点沿 M2（里程碑 2，计划与执行）先例（对象类型 `problem_verification`、用途 evidence（证据））。写接口开头 `requirePermission`；报错走共用映射。
3. 页面 `app/pages/issues/verification.vue`（新建，平级文件；侧栏加菜单项）；整改办理页加「提交验证材料」区块（工单 03 建的页面扩展）。
4. 测试：`test/verification-service.test.ts`（新建，服务层，专属库 `data/test-m3-verification.db`：从措施已齐的问题起步——数据准备照工单 05 测试的写法；覆盖点＝验证配对约束、失败冻结、追加递增、关闭不改评估）。

### 影响面

一个新服务、三个新接口加材料端点复用、一个新页面与侧栏菜单项、整改办理页一个区块。工单 04/05 的两个共用函数只调用不改语义。

### 对真实开发库意味着什么

本票不改开发库。验证与关闭由用户在页面上办理；验证通过即产生关闭归档事实（含 `retention_until` 与存档文件保留期取最晚）——M4（里程碑 4，报告）整改关闭率与平均关闭天数的取数基础，本切片只产事实不做报告侧。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 「同单多问题分别关闭」的组单验证形态（VERIFY-02 已被 domain-001 第 5 条一对一替代——规格「读材料时看到的六处口径差异」第 ② 条）。
- 独立验证审批节点（规格明确不加）；验证人改派动作（D5——持码者可办理、记录留人）。
- 已关闭问题重开与再次整改流程（ARCH-04 属后续受控流程）。

## Comments
