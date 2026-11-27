# M3（里程碑 3，整改闭环）里程碑末专项清理记录

- 日期：2026-11-27。执行：自主接力（autopilot，自主接力）窗口的专项清理——本文件由续做会话落盘（前任会话 14:23:42 撞 5 小时用量上限中断，完成到原任务书第 3 项、第 4 项过半；本会话先核对前任产出再续建）。
- 分支：`feat/m3-execution`（HEAD e1cfd6f，九票已关票）。未做任何 git 提交（铁律）。
- 范围：原任务书第 1—10 项。行为不变是硬约束——既有测试用例数与断言零改动（导入行与辅助副本删除除外，见下）。

## 一、前任产出（①—④过半）的核对结论

1. **①类别下拉两页——已落实，核对通过**。`app/pages/issues/index.vue` 与 `app/pages/issues/rectify.vue` 的类别下拉均已从手写两个 `el-option` 改为按 `ISSUE_CATEGORY_LABELS`（issue-labels.ts 单一来源）生成选项。
2. **②台账页旧内部条目号——已落实，核对通过（本会话补一处漏网）**。index.vue 确认单区块「一问题一份（domain-001 第 3 条）」已换业务语「一问题一份（不重复建单）」、条目号移入代码注释。核对中发现同页风险调整表单标题仍是可见文案「…——RULE-05、RISK-04」——与前任自设的「条目号只在代码注释，不上界面」口径不一致，本会话补改（条目号移注释、文案去掉尾注）；测试未断言该文案，无行为影响。
3. **③readiness（前提校验）浪费查询——已落实，核对通过**。`issue-ledger-service.ts` 的台账详情措施区块不再连带 `getActionView`（全量视图现算 `validateReadyForVerification` 与逐措施证据/事件清单），改调轻量装载 `getActionSummaryGroups`（证据按措施分组批量计数、不算 readiness）；该函数与 `ActionSummaryRow/ActionSummaryGroup` 类型自 issue-ledger-service 移入 `action-service.ts`（原文件转口再导出——后因重复导入警告改为页面直引，见第 4 项处置）。
4. **④五检收拢——前任只完成一半，本会话续建**。前任状态：共用段 `checkArchiveUploadFile` 已入 `archive-file-service.ts`（类型与大小口径常量也移入该文件）；四份同构段里只 `evidence-service.ts` 已改调。**`action-service.ts`、`confirmation-service.ts`、`verification-service.ts` 三份的内联五检段都还在**（任务书盘点「action-service 可能已含改调」——实际没有，它的 +70 行是③的轻量入口）。本会话把三份全部改为调 `checkArchiveUploadFile`（名词参数逐字保持：措施证据＝证据文件/证据文件/证据；确认单附件＝附件文件/附件/附件；验证材料＝材料文件/材料文件/证据），删除各自内联段与不再使用的 `EVIDENCE_MAX_BYTES/effectiveMediaType` 导入。
   - **连带发现并消除 6 条 typecheck（类型检查）重复导入警告**：前任的「转口再导出」策略（evidence-service 再导出四个口径名、issue-ledger-service 再导出两个类型）与 canonical（唯一来源）导出同名，触发 Nuxt（前端框架）对 server/utils 目录按名字自动注册的 Duplicated imports 警告——工单 09 收口时警告基线为零，不能留。处置：每个名字收敛到单一导出源（`effectiveMediaType` 收为 archive-file-service 模块私有；evidence-service 删除整行再导出；三个整改服务的 `EVIDENCE_MEDIA_TYPES/mediaTypeExtension` 改从 archive-file-service 导入；issue-ledger-service 删除类型再导出）。波及一处测试导入行：`test/evidence-service.test.ts` 的 `EVIDENCE_MAX_BYTES` 改从 archive-file-service 导入（**仅导入路径、断言零改动**——本清理对测试的唯一一处非删副本类改动，如实登记）。

## 二、本会话续建的其余各项

5. **⑤装载同构第三份抽共用——已做**。`setting-service.ts` 新增两段共用提取：`parseActiveSettingValue(db, code)`（查当前生效配置→解析→非对象/解析失败回 null，判空谓词照旧含数组为对象的边界）与 `positiveIntListOf(raw)`（取键→正整数过滤→升序→坏值回空）。三处改调：`alert-derivation.ts` 的 `loadRectThresholds`（一次查询取两键，行为不变）、`tracking-service.ts` 的 `loadTaskDueRemindDays` 与 `escalationDaysOf`、`plan-derivation.ts` 的 `loadAuditFrequency` 与 `dueHint` 的内联过滤（升序不影响 `Math.max`/长度判定，等价）。
6. **⑥催办通知行插入＋收件人计数段抽共用——已做**。新文件 `server/utils/reminder-notification.ts`：`insertReminderNotification`（插一行站内通知，eventKey（事件键）幂等＋返回本次是否新建；分类/紧急度按档位映射：临期→「临期」/normal（普通）、逾期→「逾期」/high（高）——三处原映射等价）与 `reminderCounts`（新建数/同日跳过数）。三处改调：`alert-derivation.ts` 的 `syncNotifications` 收件人插入与 `writeRemind`、`tracking-service.ts` 的 `remindTask` 循环与计数（第三处同构插入一并收拢，任务书只点名两处——预警同步的插入是同一族，一并收）。标题/内容/事件键仍由调用方自拼（三处文案语义不同，不收）。
7. **⑦sms-integration-service 的 loadPushableIssue 与 verification/confirmation 装载闸同构——评估后不抽，记理由**。三份（action/verification/sms，另 confirmation 一份近似）的机械同构段只有「标识校验＋查询＋404」四行；差异面太大：拒绝文案是三种不同句式（措施/验证用「该问题…」式、SMS（安全管理体系）用「问题 ${编号}…」式、确认单带 ISSUE-05 尾注），闸集合不同（措施/验证多一道 closed（已关闭）、SMS 无、确认单另在别处把关），异常类各服务各一对。参数化后调用方仍要传全部文案——参数比逻辑还多，抽了反而催生文案漂移，与清理目的相悖。
8. **⑧测试辅助提取 test/helpers/——已做**。新文件 `test/helpers/import-steps.ts` 收四辅助：`uploadFile`（并合 e2e-standard-import 的 extra 表单字段版签名，五份简单版调用不受影响）、`reviewUrl`、`rejectReason`、`reviewAll`；另具名 `reviewAllByItem`（publish-diff-pdf 的逐条确认版——与批量确认版语义不同，两版并存具名区分，不是同一份的副本）。六个持副本文件全部改引删副本：e2e-checklist、item-library-query、e2e-m2-plan-execution、e2e-m3-rectification、publish-diff-pdf（以 `reviewAllByItem as reviewAll` 别名导入、调用点零改动）、e2e-standard-import。
9. **⑨org 树拍平与 shiftDays——已做**。测试里四处 `walk` 拍平副本（e2e-m2 三处、e2e-m3 一处；任务书说第四份——实清点为四处，盘点口径差一处，如实记）全部改引 `app/utils/org-tree.ts` 的 `flattenOrgs`（先序深度优先，与副本逐字等价；org-tree 的 `~~` 别名导入是纯类型、运行时被擦除，vitest 可直接引）。`shiftDays` 先核语义等价：M2（里程碑 2，计划与执行）版以 `todayInChina` 包裹、本切片版直取 ISO（国际标准）串——输入是「年-月-日」、UTC（协调世界时）午夜锚点加整日毫秒后中国时区（UTC+8）时刻为同日 08:00，两版对任意整数 n 输出一致；等价成立后收进 `shared/utils/china-date.ts` 的 `shiftDays`（n 可负），`nextDay` 改为委托它（n=1 特例，公式同源）。两处测试副本删除、改从 shared 导入。
10. **⑩全库裸缩写负向扫描补注——已做**。扫 `app/`、`server/`、`test/`、`shared/` 与根目录配置文件（`*.ts/*.mjs/*.json`）的散文语境（注释、界面文案、测试标题）；豁免类按惯例不注：条款键前缀（S:ORG 1.1.1）、编号串内段（^\d{6}-SA-CF-NJFGS-\d{3}$）、对象键/映射键/option 值（value.kinds.CF、disciplines 的 ORG:、el-option value="RP"）、标记字面量（[MA]/[SMS] 作被追加的标记值）、JSON.parse 等方法名。补注十处：`app/pages/operation-logs.vue` 两处裸「M2 工单 08」；`test/issue-ledger-service.test.ts` CF 二次出现；`test/seed-data.test.ts` CF/VR/AR/FO 首现；`server/api/standard/pdf-check.post.ts` 行尾二次 PDF；`test/publish-diff-pdf.test.ts` 三处（文件头 PDF、API 层、「仅 PDF」）；`test/e2e-demo-login.test.ts` 一处 API；`test/item-library-query.test.ts` 一处 RP；`test/checklist-standard-service.test.ts` 测试标题里的 [SMS]。

## 三、验证数字

- `npm run typecheck`：退出码 0、错误 0、警告 0（前任中断树退出码 0 但带 6 条重复导入警告，已消除——见第 4 项处置）。
- 串行全量 `npx vitest run --no-file-parallelism`：**36 个文件 781 项全部通过**（与工单 09 收口基线持平：文件数、用例数均不变）。
- 分项中途验证：⑤后 alert+tracking+plan 三文件 75 项过；⑥后 alert+tracking 33 项过；⑧后 e2e-checklist+item-library-query+publish-diff-pdf 三文件 51 项过。
- 真实库一族与真实存档前后不变：`data/audit.db` md5 前后均 `6a8dd1a28760e180057738857ed67d86`；`data/uploads` 仅 1 个文件、md5 前后均 `e7c7c57fe0b20238ecd3ebc499648006`；全程未连真实库（无任何 db:migrate/连库命令）、未触碰 `data/uploads`。

## 四、删行统计与测试改动说明

- 测试文件共删 139 行、增 40 行（`git diff --numstat -- test/`）：全部是四辅助副本（六文件）、walk 副本（四处）、shiftDays 副本（两处）的删除与替代性导入行/注释；另有 6 个「1+1−」是裸缩写补注的原行改写（含一处测试标题加注——标题非断言，vitest 用例计数不变）。**断言零改动、用例数零增减**。
- 测试的唯一非删副本类改动：`test/evidence-service.test.ts` 的 `EVIDENCE_MAX_BYTES` 导入路径改指 archive-file-service（消除同名双导出警告所需，见第 4 项）。
- 服务端与前端：15 个文件改动（314+/246−：server 11、app 3、shared 1；`git diff --stat` 的 27 个文件另含 11 个测试文件与窗口账本 `.scratch/autopilot/deferred.md`＋59 行——后者不是本清理的改动）＋两个新文件（`server/utils/reminder-notification.ts` 47 行、`test/helpers/import-steps.ts` 48 行）。
- `.scratch/autopilot/deferred.md` 的既有改动是执行窗口的账本登记，本会话未动；`.scratch/autopilot/` 与 `.scratch/rect-m3/issues/` 全程未改。

## 五、留给后续/拿不准的点

- ⑦的「不抽」判断与⑧里 reviewAll 两变体并存具名的处置，请兜底评审复核口径。
- e2e-m2 的 walk 副本实为三处（任务书写「第四份」按四处清点后全改）——计数出入如实记，不影响处置。
- `parseActiveSettingValue` 的判空谓词沿 loadAuditFrequency 原样（数组也算「对象」放行——三处消费方对数组的对外行为与 null 一致）；若后续配置取值规范收紧，可在该函数统一收紧。
