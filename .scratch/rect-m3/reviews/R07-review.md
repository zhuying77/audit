# 评审报告 R07：rect-m3 工单 02 现场问题确认单（实施第二票）（code-review 技能）

- 评审范围：git diff 6a46f40...606b5f5（16 个文件＋2616/−45；只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-02-r07-diff.txt`）
- 评审请求：`.scratch/rect-m3/review-request.md`（R07 版）
- 双轴子代理：两个新的只读子代理（规范轴＋规格轴），报告逐字落盘如下

## Standards 轴（规范）

- 硬违规（写作规范·缩写括注）：`server/utils/confirmation-service.ts:35` 头注释「沿 M1/M2 先例」、`server/utils/issue-ledger-service.ts:606`「沿 M1/M2 先例」——裸 M1/M2（里程碑 1/2）未括注；`state.md:94` 新增日志「（M3 实施窗口」裸 M3（里程碑 3）；工单 `.scratch/rect-m3/issues/02-problem-confirmation.md:81—82`「走 API（应用程序接口）全链」「CF（现场问题确认单）编号」未注。补注即可。
- 硬违规（既定模式·词表收拢，R04（第 4 轮）处置建立单一来源）：`confirmation-service.ts:966` `EXT_OF_MEDIA_TYPE` 把 `evidence-service.ts:74` `EXT_MEDIA_TYPES` 的 15 条「扩展名↔媒体类型」映射整表复抄为反向版，白名单增删时两处易走样。建议 evidence-service（证据服务）导出反查函数共用。
- 判断题（Duplicated Code（重复代码））：①`check.post.ts:29` 与 `sign.post.ts:28` 的「非同树记 permission.denied（权限拒绝）再抛 403」try/catch 块逐字重复两份，宜抽共用辅助；②`uploadConfirmationAttachment`（confirmation-service.ts:986 起，约 90 行：临时文件→事务→归位→失败删行）与 `uploadEvidence` 结构复抄，第三处出现前宜抽存档共用件；`parseSourceSnapshot`（来源快照解析）系仓库第三份私有实现。
- 判断题：页面 `CONFIRMATION_ACTION_LABELS`（动作中文词表）仅页面一处、服务端不展示中文，不构成副本，可沿 issue-labels.ts（问题词表）先例收拢；状态闸数组与 `can`（动作口径）在服务内两处并列、靠注释对齐。
- 合规确认：六个接口 `requirePermission`（权限闸）均在取 body（请求体）/表单之前，`domainResult`（领域异常映射）选项一致且正确使用 forbidden（403）；确认单状态词表已收 issue-labels.ts；测试（713 行）名称与注释规范、缩写均已括注。

## Spec 轴（规格）

- 缺失：无。票面 14 项验收逐条有实现与测试证据（服务层 40 项＋冒烟清单）；端到端 401/403/400 矩阵留工单 09 属票面自认。
- 越界：无。submission-service／evidence-service 确为纯导出加注释；issue-ledger 详情点亮与撤销取消待办分别对应票面「台账详情抽屉的『确认单』区块点亮」与「问题撤销时置完成/取消」；页面既有区块仅风险段一句文案改指确认单区块与抽屉 620→640px，属点亮配套。
- 存疑：①取舍①陈述与实现不符：工单 Comments 称「adjustRisk/updateContent/上传附件……checking 态三者仍可办」，实际 updateContent 与附件上传的状态闸为 ['draft','returned']，checking 被拒（「checking 态拒传」用例自证），仅 adjustRisk 在 checking 可办——延后账本照此记录将致用户裁定基于失实事实。方向从严可辩护（附件合票面「编制与重提时可上传」字面、受控补充窗口规格未细分，仅风险调整明文「仅签认前」），但陈述须更正。②「此后按快照办理」（义务⑪）半落地：快照只用于重提不重写与 assignedTo 筛选，核对／签认鉴权在接口层固定 confirmation.sign、不读快照节点权限——规格限定两节点权限均此码且配置无写入口故暂不漂移，但配置演进时接口不跟随。③票面「每次退回重提 content_revision 加一」实现为内容修订才递增、重提动作本身不加——更合设计 7.2「历次内容留版本」本意，与字面有差。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：两轴零缺失零越界；必改集中在记录失实更正、漏注补齐与一处单一来源复抄。必改项：

1. 工单 02 Comments 取舍①陈述更正（规格轴存疑①——「checking 态三者仍可办」失实，按实现改为「仅风险调整可办，受控补充与上传为 draft/returned 闸」，延后账本按更正后口径登记）。
2. 缩写补注六处（confirmation-service.ts:35、issue-ledger-service.ts:606、state.md:94、工单 02:81—82 两处 API〔应用程序接口〕/CF〔现场问题确认单〕）。
3. `EXT_OF_MEDIA_TYPE` 删复抄：evidence-service（证据服务）导出反查函数（或直接导出反向表），confirmation-service（确认单服务）改用共用件（规范轴硬违规②）。
4. `check.post.ts`/`sign.post.ts` 的非同树拒绝 try/catch 抽共用辅助（规范轴判断题①采纳——两份逐字重复且都在本票新文件里）。

## Comments（ZCode 处置，2026-11-27）

- 必改 1、2 窗口直改（已完成）；必改 3、4 退原实施子代理处置。
- 规格轴存疑②（按快照办理半落地）：**留档**——现行配置两节点权限同码、配置无写入口（Out of Scope），无实际漂移；配置体系演进时接口层须跟随快照节点权限，记延后账本提示。
- 规格轴存疑③（重提不递增版本、内容修订才递增）：**追认**——合设计 7.2「历次内容留版本」本意（无内容变化则无新版本），票面字面「每次退回重提加一」据此修读。
- 规范轴判断题②③不采纳、留里程碑末专项清理：上传结构复抄（第二处，第三处出现前抽存档共用件）与 `parseSourceSnapshot` 第三份私有实现（收拢涉及三个既有文件，M2（里程碑 2，计划与执行）先例在里程碑末统一做）；页面动作词表（页面独有非副本）与状态闸/`can` 并列（注释对齐、有测试把守）沿现状。
