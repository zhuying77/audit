# 06: 整改验证与关闭——验证单与验证记录、通过关闭归档、失败回整改、追加记录

**What to build:** 整改做完要验。整改责任人持 `rectify.execute` 提交验证材料（复用工单 05 的前提校验——D9），首提建验证单（一问题一份，VR（整改验证单）编号、复合外键钉住同属一问题）与第 1 条验证记录；验证人（默认带出原发现审计员——D5）持 `rectify.verify` 按现场或文件方式对**问题整体结论**办验证：pass（通过）在同一事务关闭并归档（复用工单 04 的服务——不加独立验证审批），fail（失败）退回整改且当次记录与材料冻结，重新整改后追加下一条记录（attempt（次数）递增、同一验证单保留历次结论）。建「整改验证」页；整改办理页点亮「提交验证材料」区块（义务②③⑦⑨⑩）。

**Blocked by:** 04（关闭归档服务）、05（前提校验函数）。

**风险级别：** 高风险（关闭归档与材料冻结——验证通过即写关闭归档四列与全程快照、失败历史不可清空，都是终局性数据动作；process-001 分级评审按高风险两轮连续通过收口）。

Spec: `.scratch/rect-m3/spec.md`（「整改验证与关闭（工单 06）」节、「办理状态映射」表、「权限与菜单」、「操作日志」、必列义务②③⑥⑦⑨⑩、待用户裁定 D5、D9；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

## 关票记录（2026-11-27）

实施 e6a23fd（实施子代理；窗口四步前三步记录见工单 Comments 与 state.md 日志 2026-11-27 08:0x）→ R16（第 16 轮）有条件通过（两轴零缺失、越界与存疑均判可接受；规范轴一条界面文案硬违规＋三判断题；报告 `reviews/R16-review.md`）→ 处置 d588e15（界面文案删条目号、共用件注释补第四类、formatBytes 收 app/utils 两页改引、用例改名）→ R17（第 17 轮）两轴通过（报告 `reviews/R17-review.md`）——按 process-001（v0.4 分级计数）达成高风险两轮，关票。关票口径：typecheck（类型检查）退出码 0（警告 0）、33 个文件 743 项全过（基线 721→743）、真实库一族文件与真实存档全程未触碰。留档（不阻塞后续票）：取舍十条登延后账本待汇总；closed_archived 事件挂 issue（复用关闭归档服务的必然——票面二选一按此修读）；并发重复提交的兜底原生错误可读性妥协；403 HTTP（超文本传输协议）形态留工单 09 端到端对号。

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

### 2026-11-27（实施子代理）工单 06 交付（未提交——提交由窗口做）

**交付物（文件级）**：

1. `server/utils/verification-service.ts`（新建）：`submitMaterials`（前提校验复用工单 05 的 `validateReadyForVerification`——缺项逐条报出〔缺项清单先于阶段闸，前置阶段的问题也能拿到可指路的缺项清单〕；仅 rectifying（整改中）可提——首提与失败退回后的再提都在这一阶段；同一验证单同时只有一条待验证记录——服务层先查先拒＋`uq_verification_pending` 兜底；`materials_snapshot_json` 存本次采用的根因/措施/证据/期限快照＋提交时的前提校验结果；首提建验证单〔`issue_id` 唯一先查先拒、VR（整改验证单）编号经 `nextDocumentNumber` 与问题编号同源取数、`confirmation_id` 只取本问题自己的确认单——复合外键 `uq_confirmation_id_pair` 钉住〕与第 1 条验证记录（attempt_no=1）、再提在同单下追加记录（次数递增）；同一事务：验证单与问题同转 awaiting_verification（待验证）——乐观守卫带旧状态与修订号；事件：首提记 created（对象类型 problem_verification）＋materials_submitted（对象类型 verification_record））、`conclude`（办理须持 rectify.verify〔D5——不提供系统内改派，持码者可办理、记录记实际办理人〕；冻结闸先于阶段闸——已办结的历次记录无论验证单什么状态都不可再改（VERIFY-03）；方式限 onsite（现场验证）/document（文件审核）、结论 pass/fail 针对问题整体、fail 意见必填、处理结果由结论按 `ck_verification_result_pair` 配对推出（服务端计算，不收客户端配对值）；pass：验证单转 passed、问题在同一事务调工单 04 的 `closeAndArchiveTx` 关闭归档〔归因 verification_pass——不加独立验证审批〕；fail：验证单转 returned、问题回 rectifying；结论事件记 verification_concluded）、`uploadMaterial`/`openMaterial`（另附材料走存档共用件 saveArchiveFile/openArchiveFile——verifications/<验证单标识>/<年-月-日>/ 子目录、file_link 对象类型 problem_verification 用途 evidence（证据）、下载记 evidence.download 操作日志（对象类型 problem_verification）、路径归属校验照措施证据的 R14（第 14 轮）口径）、`getVerificationView`（listRecords 语义——问题侧口径＋默认验证人（issue.discovered_by＝原发现审计员，D5）＋历次记录与材料聚合＋can 动作口径）、`getVerificationSummary`（台账详情验证区块的轻量摘要）。**服务层权限码兜底校验**（`assertActorPermission`，见取舍 1）。
2. 五个接口（权限闸全部在取 body/表单之前、报错走 domainResult）：`POST /api/issues/[id]/verification/materials`（提交，rectify.execute）、`GET /api/issues/[id]/verification`（读视图，登录即可）、`POST /api/verifications/[id]/records/[attemptNo]/conclude`（办理，rectify.verify；domainResult 加 forbidden 类 VerificationDenied→403）、`POST /api/verifications/[id]/materials`（multipart（多部分表单）字段 file，rectify.execute）、`GET /api/verifications/[id]/materials/[fileId]?disposition=`（下载/预览，evidence.download）。
3. 词表收拢 `server/utils/issue-labels.ts`：验证单状态（草稿/待验证/已退回/已通过＋配色）、验证方式（现场验证/文件审核）、验证结论（通过/不通过＋配色）、验证侧事件动作四条（建验证单/提交验证材料/上传验证材料/验证结论）——页面与台账详情同引一份。
4. 页面：`app/pages/issues/verification.vue`（新建平级文件；侧栏「整改闭环 → 整改验证」菜单项）——待验证列表（默认筛待验证、可清空回溯历次）、办理抽屉（默认验证人带出、方式/结论/意见办理动作——rectify.verify 显隐、历次记录表、材料下载预览——evidence.download 显隐）；`app/pages/issues/rectify.vue`「提交验证材料」区块点亮（预检缺项清单〔工单 05 建的〕＋提交按钮〔rectify.execute＋服务端 can 双闸——有预检结果时先按它提前拦，服务端仍逐条把关〕＋验证单状态与历次材料展示＋另附材料上传）；`app/pages/issues/index.vue` 台账详情「整改验证」区块点亮（替换「随工单 06 点亮」占位——验证单事实、默认验证人、历次记录摘要表、材料件数；只读，办理入口在整改验证页）。
5. `test/verification-service.test.ts`（新建，22 项，专属库 data/test-m3-verification.db＋data/test-m3-verification-uploads；数据准备照工单 05 测试写法——ORG（组织）1.1 四项入账为发现项，主链走到措施已齐起步）。真实数据守卫照既有写法（afterAll 比对 data/audit.db 指纹与 data/uploads 快照）。
6. `tools/smoke-m3-prep.ts` 加 `--with-verification`（隐含 --with-actions）：第三条问题全部措施补齐 → 首提验证材料（建验证单与第 1 条记录）→ 上传一件另附材料 → 原发现审计员办第一次验证不通过（问题回整改中、验证单退回、当次冻结）；再提→通过→关闭归档留给冒烟探针经接口打。未带参数时行为与工单 05 版本完全一致（回归兼容）。

**自测**：`npm run typecheck`（类型检查）退出码 0（错误 0、警告 0）；`npm run test` 33 个文件 743 项全过（基线 32 文件 721 项，＋1 文件＋22 项，只增不减）；真实开发库 data/audit.db（mtime 2026-11-26 22:54 未变）与 data/uploads 前后未触碰；冒烟产物（data/test-m3-smoke.* 与 uploads、探针脚本）已清理、服务按 PID（进程标识符）终止。

**无头冒烟（隔离库 data/test-m3-smoke.db＋data/test-m3-smoke-uploads 双环境变量，PORT=3212 起服务）断言清单**：

- prep（--with-verification）：5 条问题；003 措施已齐（两措施各完成带说明与证据）→ 验证单 202611-SA-VR-NJFGS-001 首提（记录 1 条）→ 另附材料 1 件 → 原发现审计员（史国向）第一次验证不通过（文件审核、意见必填）——问题回整改中、验证单退回。
- 接口探针 39 断言全过：①冻结展示（GET verification——验证单退回、第 1 次记录结论/意见/处理结果/办理人史国向全保留、另附材料 1 件、默认验证人带出、动作口径不可办理可再提）；②再提 200（第 2 条记录追加、次数递增、验证单与问题转待验证、第 1 次结论与意见仍保留）；③形态（方式枚举外 400、不通过缺意见 400、已办结次数再办 400〔冻结〕、不存在次数 404）；④另附材料上传 200＋下载 200（Content-Disposition 受控文件名）＋审计员下载 200＋未登录 401＋借别的验证单标识下载 404（路径归属校验）；⑤权限（未登录读视图/提交材料/下载各 401、审计员不持 rectify.execute 提交 403）；⑥审计员（持 rectify.verify）办理验证 200——记录记实际办理人（D5）、验证通过：问题关闭＋验证单已通过＋pass→close 配对；⑦关闭归档事实（台账行 closed_at 非空、closed_at 与 archived_at 同事务齐写同值、保留期手算＝归档日 2026-11-27＋三个日历年＝2029-11-27、归档快照含验证单与两条历次记录、closed_archived 归因 verification_pass——四列与快照经隔离库只读连库核对，详情接口不外露归档四列）；⑧关闭后视图（历次 fail,pass 保留、动作全关）＋关闭后再办 400＋不存在问题 404＋未登录 401 先于 404；⑨页面两处可达 200（/issues/verification、/issues/rectify）。
- 页面走查（无头浏览器，真实界面操作端到端）：整改验证页（侧栏新菜单项、默认筛待验证、办理抽屉完整渲染〔默认验证人行＋方式/结论单选＋意见框＋历次记录表＋材料下载预览链接〕）；界面点「提交结论」办不通过（意见必填）→ 成功提示＋已退回提示；整改办理页「提交验证材料」区块（预检按钮＋条件齐备提示＋验证单状态标签＋历次记录条数＋另附材料按钮＋提交按钮）→ 界面点「提交验证材料」再提成功（状态标签翻待验证）；再回验证页办通过（补验证说明）→ 成功提示「验证通过：问题已在同一事务关闭并归档」→ 待验证列表清空；台账详情抽屉「整改验证」区块（验证单已通过标签＋VR（整改验证单）编号＋默认验证人＋历次记录表三行）。视觉细节（间距/折叠/滚动）留人工抽查批次。

**替用户先做的取舍**：

1. **服务层加权限码兜底校验**（`assertActorPermission`——submitMaterials/uploadMaterial 判 rectify.execute、conclude 判 rectify.verify）：任务书测试清单点名「无 rectify.verify 被拒」要在服务层测试覆盖，而 M3（里程碑 3，整改闭环）前五票的权限码都在接口层 requirePermission 判；取「持码者可办理」（D5/D9）的纵深防御落法——接口层 requirePermission 仍是 403＋permission.denied 日志的唯一出口（先于取 body/表单），服务层兜底只在直接调用服务的场合（测试、后续复用）生效，属声明过的加严、非行为变更；测试用无绑定账号与审计员（持 rectify.verify 不持 rectify.execute）双向钉住两道闸的口径。
2. 服务层拒绝的「无权」异常用独立类 VerificationDenied（403）：照 confirmation-service（现场问题确认单服务）D2 同树校验的 ConfirmationDenied（403）先例；接口层 domainResult 加 forbidden 映射（该路径在 requirePermission 先判后实际不可达——纯兜底）。
3. `submitMaterials` 的缺项清单先于办理阶段闸（前置阶段的问题拿到缺项清单而非「阶段不符」——D9「缺项逐条报出」更能指路）；待验证阶段的重复提交仍走阶段闸给「还没办结」可读原因。
4. 验证单「另附材料」上传入口放在整改办理页「提交验证材料」区块（rectify.execute——材料的提交侧动作）；整改验证页只做材料展示与下载（验证办理侧）——票面页面清单未点名上传入口，按「提交验证材料」区块的职责归位。
5. 办理抽屉的验证单为空时显示引导文案（「从整改办理页提交验证材料」）而非按钮——验证单只能由材料提交动作创建（一问题一份），验证页不提供空建单入口。
6. 验证页列表默认筛「待验证」、可清空回溯已关闭/退回的问题（票面「待验证列表」的最小扩展——历史回溯也是 listRecords 语义的一部分）；台账查询不记操作日志的口径同样适用于本页列表。
7. 材料快照含提交时刻的前提校验结果（ready=true 恒定）与问题当前期限——快照是「本次采用的整改事实」的完整定格，供失败退回后对照历次差异（回溯时能看出两次提交之间措施/证据变了什么）。
8. `conclude` 的处理结果由服务端按结论推出（pass→close、fail→return），不收客户端配对值——`ck_verification_result_pair` 的约束语义落在服务契约里。
9. 结论为 pass 时意见可空（约束只兜 fail 意见必填——VERIFY-01 的原文口径）；测试钉住 pass 空意见可行。
10. 冒烟链路按「prep 备状态、探针打接口」切分：prep 走到第一次验证失败（冻结态），探针经真实 HTTP（超文本传输协议）完成再提/通过/关闭归档——链路全程覆盖且探针保留可交互动作（工单 05 先例）。

**留给窗口核实的点**：

1. 本代理未提交任何 commit；提交与评审送审（高风险票按 process-001（v0.4 分级）两轮收口）由窗口做。
2. conclude 的 403（无 rectify.verify）HTTP 形态冒烟未打——种子绑定里所有在用账号都持该码（admin 经 verifier 角色、22 名审计员经 auditor 角色），权限闸代码路径与五个兄弟接口完全一致（requirePermission），未登录 401 与服务层兜底拒绝均已打；工单 09 端到端再对号。
3. 页面走查中 IAB（内置浏览器）标签页渲染进程在多次页面往返后出现点击通道停滞（表格按钮选择器点击超时）——重开标签页即恢复、与页面代码无关（同一交互在新标签页全部端到端走通）；这是走查手段的环境差异，不是应用缺陷，但若评审要复走页面建议分批重开标签。
4. 视觉细节（间距/折叠/滚动/抽屉宽度）留人工抽查批次；本走查以页面可见文本与端到端链路为准。
5. 台账详情「整改验证」区块的列宽与意见列截断（show-overflow-tooltip）在窄抽屉里的观感留人工抽查。


### 2026-11-27（实施子代理）R16 处置——退回两项全部落实（未提交——提交由窗口做）

R16 结论「有条件通过」（报告 `reviews/R16-review.md`）；必改 1（界面文案删条目号）、必改 2（共用件注释补第四类 verifications／problem_verification）窗口已直改（核实落位：verification.vue 界面文案已无 VERIFY-03——条目号只在代码注释；archive-file-service.ts 的 dirKind（目录段）与对象类型注释清单已补第四类）。其余两项本代理处置如下：

1. **字节格式化函数收拢（必改 3——判断题①采纳）**：新建 `app/utils/format.ts` 导出 `formatBytes`（两档紧凑格式——不足 1MB（兆字节）按 KB（千字节）向上取整、其余按 MB（兆字节）保留一位小数，展示口径与两页原副本逐字一致）；`app/pages/issues/rectify.vue` 删 `materialBytes` 副本、`app/pages/issues/verification.vue` 删 `bytes` 副本，两页改引 `~/utils/format`（沿 error-reason 的显式导入惯例）。评估证据页（execution/assessment.vue）的 `sizeText` 是三档带中文单位标注的可读格式——展示形态不同（非同构副本），未并入（并它会改 M2（里程碑 2，计划与执行）页面显示文本，超出本项范围）；已在该共用件注释注明差异，供后续要统一展示口径时另立决定。
2. **测试用例名改名实相符（必改 4——判断题③后半采纳）**：取改名的稳妥路线（不加重复被拒调用——前两例已各含被拒断言，本例是其反向断言收尾）：`test/verification-service.test.ts` 用例名由「各形态被拒不落数据：当次记录仍未办结（逐字节不变——反向断言）」改为「拒绝形态不落数据——终局状态复查（前例被拒后当次记录逐字节不变——反向断言）」——名与体内一致（体内即状态复查），用例数不变。

**验证数字**：`npm run typecheck`（类型检查）退出码 0（错误 0、警告 0）；`npm run test` 33 个文件 743 项全过（与 R16 基线持平——只改名与收拢、不加不减用例）；真实开发库 data/audit.db（mtime 2026-11-26 22:54 未变）与 data/uploads 全程未触碰。

**拿不准的点**：评估证据页的三档中文单位格式未并入共用件——若窗口希望全站统一为一种字节展示口径（会改 M2 页面显示文本），属显示行为决定，留窗口裁定。
