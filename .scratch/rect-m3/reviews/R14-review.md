# 评审报告 R14：rect-m3 工单 05 措施与执行（实施第五票，低风险）（code-review 技能）

- 评审范围：git diff bb7e4fc...1b79df9（17 个文件＋1914/−32；只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-05-r14-diff.txt`）
- 评审请求：`.scratch/rect-m3/review-request.md`（R14 版）
- 双轴子代理：两个新的只读子代理（规范轴＋规格轴），报告逐字落盘如下

## Standards 轴（规范）

**硬违规**
1. `server/utils/action-service.ts:222`「由 SQLite 单写者串行化」未括注——仓库惯例均注「（嵌入式单文件数据库）」（`item-library-service.ts:4、113` 先例），工单 Comments（评论）同句已注，一行补齐。
2. 上传结构段第三处复抄：R07（第 7 轮）报告已留档「上传结构复抄（第二处，**第三处出现前抽存档共用件**）」——本票 `action-service.ts` 上传段（临时文件→二传守卫→事务入库→归位→失败撤销，约 90 行）正是第三处（前两处 `evidence-service.ts:203`、`confirmation-service.ts:996`），触发条件已到未抽共用件，工单 Comments 亦未留档取舍；受控打开段（路径限定＋操作日志）同为第三处（`evidence-service.ts:337`、`confirmation-service.ts:1094` 之后），建议一并收拢为存档共用件。
3. 簿记级：`state.md` 新增行 R12/R13/R14（评审轮次）裸出现约 8 处未注「（第 N 轮）」，同文件多数已注。

**判断题**
4. 测试注释自造代号 F0/F2 未注（`test/action-service.test.ts:1832、1983、1991`）。
5. `rectify.vue:438` 措施类型配色（corrective→warning）内联三元，未随 `ACTION_EXECUTION_STATUS_TYPE`（执行状态配色词表）收进 `issue-labels.ts`（R10（第 10 轮）曾收拢状态配色；台账页类型列纯文字，现仅一处用）。
6. `issue-ledger-service.ts` 详情摘要调 `getActionView` 连带现算 readiness（就绪校验）——摘要只用 groups（分组），纯浪费查询，可留里程碑末。

**合格面**：七接口权限闸均在取 body（请求体）/表单/文件之前、报错全走 domainResult（领域结果映射）；GET（读）视图照 root-analysis（根因分析）先例 requireLogin（登录校验）；词表三组入 issue-labels.ts；测试名全中文、反向断言（不落数据/前后比对）齐；页面双闸（canExecute＋视图 can）与下载单闸照确认单附件先例、文案纯业务语无内部条目号。

## Spec 轴（规格）

- **缺失**：无。票面验收逐条落实：创建闸（根因 approved（已批准）＋条目归属＋类型词表）、邻接流转不可跳级、completed_at（完成时刻）仅在转 completed（已完成）时记、首条联动、D9 四类缺项逐条报出、空措施从严、关闭后只读、批准后仍可增改均有测试钉住；evidence.download（证据下载）403 形态未冒烟系已声明边界——服务层操作日志断言＋401＋共用权限闸与确认单附件端点同路径，判覆盖够。
- **越界**：两处，均已声明且判可接受——GET /api/issues/[id]/actions 读视图（登录即可，照工单 04 root-analysis GET 先例，页面区块必要数据源）；台账详情措施区块点亮（spec 工单 01 节明文「措施区块随工单 02—06 逐张点亮」，在规格内）。closure-service（关闭归档服务）仅一行并集条件＋注释，严格限于 R12（第 12 轮）存疑①定向对齐，保留期收集工单 04 已含措施证据、本票未动。
- **存疑**：①openActionEvidence（打开证据）只按 fileId 定位，URL（统一资源定位符）中的 [id] 未参与校验——/api/actions/1/evidence/99 可打开实属措施 5 的文件，权限无损但路径语义虚设；②transitionAction（流转）顺带 executionNote 传空串会清空已有说明，与 updateAction「显式 null 才清空」口径略不对称（页面已防护）。窗口取舍八条独立判断均可接受；并集对齐断言（corrective_action 事件≥9 条）真实存在、移除条件必失败。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：两轴零缺失；越界两处已声明判可接受；必改集中在 R07（第 7 轮）留档条件已触发的存档共用件抽取（第三处复抄）与四处小修。必改项：

1. `action-service.ts:222` SQLite（嵌入式单文件数据库）补注（窗口直改——已完成）。
2. `state.md` 新增行裸 R 轮次号补注（窗口直改——已完成，历史行不动）。
3. **抽存档共用件**（硬违规②）：上传段（第三处）与受控打开段（第三处）收拢为共用模块，三处改调——evidence-service、confirmation-service、action-service 行为不变（既有测试一字不动全过为背书）。
4. 测试注释 F0/F2 代号补注或改白话（判断题④采纳）。
5. 措施类型配色收进 issue-labels.ts（判断题⑤采纳——与执行状态配色同模式）。
6. 证据下载路径归属校验（规格轴存疑①）：fileId 须属于路径中的措施标识，越界 404。
7. 流转顺带执行说明的清空口径对齐（规格轴存疑②）：空串不清空（与 updateAction 显式 null 才清空对称），补一条用例。

## Comments（ZCode 处置，2026-11-27）

- 必改 1、2 窗口直改（已完成）；必改 3—7 退实施子代理处置。
- 判断题⑥（详情摘要连带现算 readiness）**留里程碑末专项清理**（评审同判）。
- 低风险票计数：R14（第 14 轮）有条件通过＋处置 → R15（第 15 轮）通过即关票。
