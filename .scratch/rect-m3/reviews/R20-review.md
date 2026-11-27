# 评审报告 R20：rect-m3 工单 08 SMS（安全管理体系）模拟集成（实施第八票，低风险）（code-review 技能）

- 评审范围：git diff de0512b...2bfa335（11 个文件＋1132/−6；只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-08-r20-diff.txt`）
- 评审请求：`.scratch/rect-m3/review-request.md`（R20 版）
- 双轴子代理：两个新的只读子代理（规范轴＋规格轴），报告逐字落盘如下

## Standards 轴（规范）

- 硬违规一处：`.scratch/rect-m3/issues/08-sms-simulation.md` 实施记录冒烟第 8 条「已 DOM 取证」——DOM（文档对象模型）未括注，AGENTS.md（智能体协作配置）写作规范（硬性）明说工单也须括注；改「已 DOM（文档对象模型）取证」。其余全量扫描（sms-integration-service、三接口、页面区块、测试 412 行、prep、state.md）：SMS／ADR（架构决策记录）／SSO（单点登录）／M3（里程碑 3）／R20（第 20 轮）／PID（进程标识符）均括注，环境变量与代码标识符裸写照先例豁免。
- 判断题①（重复代码）：`server/utils/sms-integration-service.ts:128` 手写 11 字段 `SourceSnapshotLoose`＋`:142` `parseSourceSnapshot`，与 `server/utils/confirmation-service.ts:112` 导入式 `Partial<IssueSourceSnapshot>`（单一来源）同构，源型变更会漂移，`safeParse` 亦同；建议改 `Partial<IssueSourceSnapshot>` 或照 R19（第 19 轮）「同构登记」先例进里程碑末清理清单。
- 判断题②（重复代码，轻）：pushSms 事务外先查（`:404`）与 onConflictDoNothing（冲突即忽略）回落（`:422`）两处同串拒因「已有推送记录（一问题一行）……」，宜提取局部消息件；`loadPushableIssue`（`:231`）与 verification 的 `loadIssueOrThrow` 等三处装载闸同构且未拦已关闭问题（供规格轴参考），同登记。
- 重点六件核实通过：词表五组全进 issue-labels.ts（零依赖）；三接口与 remind.post.ts 先例逐字同构、权限闸位置一致，读接口 `{record:null}` 包裹避开 domainResult 空值转 404；测试名全中文、主控整行 `toEqual` 深比对；页面区块沿 block（区块）结构、按钮按 canManage（＝ledger.manage）显隐、文案纯业务语、时间线标签经 SMS_ACTION_LABELS（动作词表）并入。

## Spec 轴（规格）

- **缺失**：无。八条验收逐条有落点——双闸（已入账＋确认单已生效）拒因可读、一问题一行＋幂等键、重试沿用同行同键且 `retry_count`（重试计数）递增、快照/`attempted_at`/`external_id` 落行、失败开关两态各一用例、主控断言（整行深比对）真实有效、事件挂 `issue` 且含行标识、区块按 `ledger.manage` 显隐；401/403 端到端断言按票面原文留工单 09，不算缺失。
- **越界**：无。未见 live（真实）切换或自动/批量推送半成品；共享文件改动（台账服务一处只读挂载、词表五组、页面一区块）均在票面范围。
- **存疑**：①取舍③陈述不实——重试按现值重组覆盖首推请求快照，但事件快照（`SmsEventSnapshot`）只有回执与元数据、无请求内容，原句「历次请求只在事件里」落空，历次请求实际无处可查（不违规格——规格未要求历史，工单 Comments（备注）宜更正）；②重试无并发兜底——`retrySms` 的既有行在事务外读、更新无状态守卫（`pushSms` 有 `onConflictDoNothing`（冲突即忽略）回落），并发重试会双记事件且 `retry_count`（重试计数）丢更新（D8 手动触发下概率低，非票面要求，建议记延后账）；③取舍①②④⑤独立判断均成立：推送/回执在进程内同步原子、再推一律拒防绕重试计数、附件归集计数与 `file_link`（文件关联）三类登记一致、外部编号确定性。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：两轴零缺失零越界、无 Out of Scope 渗漏；必改集中在一处簿记补注、一处记录失实更正与两处小收拢。必改项（窗口直改——均为小修）：

1. 工单 08 冒烟记录「已 DOM 取证」补注（规范轴硬违规）。
2. 工单 08 Comments 取舍③陈述更正（规格轴存疑①——「历次请求只在事件里」失实，实际只有最近一次在行上、事件无请求内容；规格未要求历史，如实改写）。
3. `sms-integration-service.ts` 的 `SourceSnapshotLoose`/`parseSourceSnapshot`/`safeParse` 改为导入 `Partial<IssueSourceSnapshot>` 单一来源（规范轴判断题①采纳——防源型漂移）。
4. pushSms 两处同串拒因提取局部常量（规范轴判断题②前半采纳）。

## Comments（ZCode 处置，2026-11-27）

- 必改 1—4 窗口直改，处置后独立验证再提交、R21（第 21 轮）微确认。
- 规格轴存疑②（retrySms 无并发守卫）：**留痕登延后账本**——D8 手动触发下概率低、非票面要求；要收紧时给更新加状态守卫一行。
- 规范轴判断题②后半（`loadPushableIssue` 装载闸同构、未拦已关闭问题）：**登记里程碑末清理**；「未拦已关闭」经规格轴核不违规格（推送前提字面＝已入账＋确认单生效，关闭态问题两条件仍真），沿现状。
