# 评审报告 R12：rect-m3 工单 04 根因分析与观察项处置（实施第四票）（code-review 技能）

- 评审范围：git diff c34eff1...a8dfc79（18 个文件＋2473/−75；只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-04-r12-diff.txt`）
- 评审请求：`.scratch/rect-m3/review-request.md`（R12 版）
- 双轴子代理：两个新的只读子代理（规范轴＋规格轴），报告逐字落盘如下

## Standards 轴（规范）

- **硬违规（按钮显隐）**：`app/pages/issues/rectify.vue:591` 填报表单 `v-if="rootCause.can.edit"` 漏并 `canExecute`——无 rectify.execute（整改办理权限）者可见并可点「保存分析／提交审批」（点击才 403）；违本页自述「根因填报与提交按 rectify.execute…显示」及同页先例（:489 延期表单 `canExecute && canRequest`、:650 审批钮并 `canApprove`）。改 `can.edit && canExecute`，无权落只读分支。
- **硬违规（AGENTS.md 缩写括注）**：`.scratch/rect-m3/issues/04-root-cause-disposition.md:94`「两条 WARN」缺注→「WARN（警告）」；`tools/smoke-m3-prep.ts:10`「追加 ORG 2.2」缺「（组织）」（同文件 ：94 已注）。
- 判断题（Duplicated Code（重复代码），两代接力②）：`server/utils/root-cause-service.ts:102-114` 与 `server/utils/extension-service.ts:46-58` 各一份 `loadActiveRectifyWorkflow`（仅 purpose（用途）文案异）——建议上提 setting-service（设置服务）一份共用导出。
- 判断题（词表③）：root_ 前缀四条动作中文逐字两份：`rectify.vue:202-205`（ROOT_ACTION_LABELS）与 `app/pages/issues/index.vue:44-45`（ACTION_LABELS 新增六条）——建议收进 issue-labels.ts 单一来源（R04（第 4 轮）/R10（第 10 轮）先例）。
- 判断题（Nitro（服务端框架）同名导出告警④）：root-cause-service 导出泛名 submit/approve 撞 submission-service、extension-service；照 confirmation-service 缀名先例（submitConfirmation）改 submitRootCause/approveRootCause 消警（调用点均显式导入，无运行时影响，可不阻塞）。
- 判断题（轻微重复）：`server/utils/closure-service.ts:324/336` snapshotSections（快照区块）数组同函数两写，宜提常量；root-cause-service 事件映射与 `issue-ledger-service.ts:358-379` issueEvents 同构——沿每服务一份先例，可接受。
- 判断题（界面文案）：`rectify.vue:578/609` 与 index.vue 根因区块把 ARCH-04、domain-001 等内部条目号写进用户可见文案，宜换业务语。
- 其余核对无硬违规：六接口权限闸均在取 body（请求体）前、domainResult（领域结果映射）与异常对、actor（操作人）组装照 confirmation/extensions 先例逐字一致；闰年用例注明手工核算与设计 7.3 依据（test:1071、china-date.ts 注释）；测试名全中文合规；状态/方法/处置三组词表已入 issue-labels.ts。

## Spec 轴（规格）

- **缺失：无**。票面七项验收逐条对上：分析填报、审批全路径（提交锁定/退回意见必填落列/重提留历次事件/批准转 action_planning（措施计划）＋守卫含状态）、批准后增改删各一拒、三路径处置（upgrade 断言 category 翻/original_category 保持/编号与 assessmentId 不变）、归档四列同事务＋保留期手工算年＋快照＋只延不缩。票面自认「三路径中 upgrade 不再单独起服务冒烟」——服务层断言已覆盖 upgrade 与 voluntary 的差异点（类别翻转三行 patch），页面对话框三选一同构，端到端矩阵票面明文留工单 09，判足够。
- **越界：无实质**。confirmation-service 仅 sameTree/orgOfUser 私有改导出（无行为变化，服务先例 756—757 行同构复用）；台账详情根因摘要与时间线六标签属规格工单 01「确认单/根因/措施/验证各区块随工单 02—06 逐张点亮」；快照多收 extensionRequests（取舍④）合 ARCH-02 全程口径，判可接受。
- **存疑**：①closeAndArchiveTx 历次事件并集不含 corrective_action 对象类型——工单 05 措施事件按取舍①「各归各类型」后，工单 06 复用本服务时快照会漏措施事件，届时须补并集条件（本票无实际影响）；②no_action 同一事务先插 closed_archived 后插 observation_disposed 事件，时间线因果顺序颠倒（轻微）；③getRootCauseView 用 like 'root_%' 过滤，`_` 是单字符通配——现无词表外动作可误伤，留意即可。取舍①②③⑤⑥（事件统一记 issue、闸序、voluntary 理由从紧、台账只读摘要、冒烟两路探针）与 Nitro WARN（调用点全显式导入、无运行时影响）均判可接受。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：两轴零缺失零实质越界；规范轴一条界面权限显隐硬违规（无权者可见可点）是唯一行为性问题；其余为收拢、消警、文案与两处簿记补注。必改项：

1. `rectify.vue:591` 填报表单显隐改 `can.edit && canExecute`、无权落只读分支（规范轴硬违规①）。
2. 缩写补注两处（工单 04:94 WARN（警告）、smoke-m3-prep.ts:10 ORG（组织）——窗口直改）。
3. `loadActiveRectifyWorkflow` 上提 setting-service 一份共用（两代接力各留一份——判断题②采纳）。
4. root_ 动作词表收进 issue-labels.ts、两页同引（判断题③采纳）。
5. 根因服务导出改缀名（submitRootCause/approveRootCause 等）消 Nitro（服务端框架）同名导出告警（判断题④采纳——照 confirmation-service 先例）。
6. `closure-service.ts` snapshotSections 提常量（判断题⑤前半采纳）；界面文案里的内部条目号（ARCH-04、domain-001 等）换业务语（判断题⑦采纳）。
7. 事件插入顺序对调（规格轴存疑②——observation_disposed 先于 closed_archived）与 `like 'root_%'` 转义（存疑③——R04 同款教训）。

## Comments（ZCode 处置，2026-11-27）

- 必改 2 窗口直改；必改 1、3、4、5、6、7 退续做实施子代理处置（均为小改）。
- 规格轴存疑①（事件并集不含 corrective_action）：**写进工单 05 任务书**——措施事件的对象类型与归档快照并集在 05/06 落地时一并对齐（本票无实际影响，不留代码半成品）。
- 规范轴「事件映射与 issueEvents 同构」沿每服务一份先例留档不改。
