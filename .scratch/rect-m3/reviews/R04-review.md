# 评审报告 R04：rect-m3 工单 01 台账地基（实施首票）（code-review 技能）

- 评审范围：git diff 95889fd...3f26033（22 个文件＋2131/−85；只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-01-r04-diff.txt`）
- 评审请求：`.scratch/rect-m3/review-request.md`（R04 版）
- 双轴子代理：两个新的只读子代理（规范轴＋规格轴），报告逐字落盘如下

## Standards 轴（规范）

- 硬违规（过时注释）：`server/db/seed.ts:228`「九类配置键名」——清单已十一类，同文件他处均已改「十一类」，此处漏改，应改「十一类」。
- 硬违规（约定）：`server/api/issues/index.get.ts:16` 内联 `single()` 取数组首元素，违背 `http-query.ts:1-2`「数组视为没传」共用件约定（该约定正是 R06 评审为消灭各端点各写一份而抽的），应复用 `queryStringParam/Trimmed` 或经评审扩展共用件。
- 硬违规（簿记级）：工单 Comments 与 state.md「按 PID 终止/停止」两处裸 PID（进程标识符）未括注；工单冒烟清单「条款 ORG 1.1.2」裸 ORG（组织）。
- 判断题：`app/pages/issues/index.vue:113-129` 状态/类别/动作中文词表页面手抄副本，而既有模式是页面直导纯词表模块 `execution-labels.ts`（monthly.vue:16 先例）——Duplicated Code（重复代码），建议抽 `issue-labels.ts` 两端共用；`permission-service.ts:46` evidence.download 描述仍「另须为任务成员或持 plan.write」，与五角色扩码矛盾且 `evidence-service.ts:352` 范围校验未动，新持码角色实际用不了，宜括注衔接口径；`nextIssueNumber`/`nextDocumentNumber` 模式与宽度校验四行两处抄；事件白名单 BUSINESS 与 RECTIFICATION 六值双列（测试把守）；条款号/任务号对 JSON 快照做 LIKE（Primitive Obsession（原始偏执），注释已自述边界，建议 json_extract 或转义）；抽屉里部分对象 `as IssueLedgerRow` 强转；登记处模块本票只登记不使用（Speculative Generality（投机通用性），票面义务⑩正当）。
- 合规确认：种子 6c 就地扩键照 6b 先例形状、幂等有测试；编号扩展与取号风格一致、报错可读；recordExecutionEvent（记录执行事件）、domainResult、requirePermission、PlanActor（计划操作者）均复用未另造；无裸 M3/M2；页面平级、邮航蓝写法一致。

## Spec 轴（规格）

- **缺失**：无实质缺失。票面验收逐条有落点，六码矩阵与规格「权限与菜单」逐格一致（含 evidence.download 五角色），三绑定、两流程配置、kinds 就地扩、五处登记、撤销六拒绝形态＋成功路径均在。编号条「撞唯一索引重试一次」因本票无 CF（现场问题确认单）/VR（整改验证单）插入点，仅注释指引调用方套 insertWithCodeRetry——票面证据（两类取号、分组递增）已覆盖，留工单 02/06 落地，不算缺失；401/403/400 端到端与另三菜单项按票面留工单 09。
- **越界**：无实质越界。仅两处披露的票外产物：package.json 加 imports 别名、tools/smoke-m3-prep.ts 留库（均照 M2（里程碑 2，计划与执行）先例、不改既有行为）；既有五测试文件改动系随种子现实收紧计数/并集，非放松。
- **存疑**：①差异标记未按规格「读 source_snapshot_json 的入账时结论比对」，「入账时结论」用固定文案——已核实 M2（里程碑 2）快照结构确无 conclusion 字段、问题恒由不符合结论派生，语义等价且已披露，建议追认；②条款编号筛选是对整个快照 JSON（JavaScript 对象表示法）未转义的 like 包含匹配，可误中 itemKey/checklistCode 等他字段（%/_ 通配不转义）；③撤销窗放行确认单 checking/signing/returned（未生效）阶段——与 D6 字面一致，但 COMMON-05「已进入签认」措辞可议，建议确认。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：规格轴无缺失无越界（实现忠实于票面）；规范轴两处代码级硬违规＋簿记级漏注均为机械修复；规格轴存疑②是唯一行为性问题（误匹配可能）。必改项：

1. `server/db/seed.ts:228`「九类配置键名」改「十一类」（规范轴硬违规①）。
2. `server/api/issues/index.get.ts` 复用 `http-query.ts` 共用件取参，删内联 `single()`（规范轴硬违规②）。
3. 簿记补注：工单 Comments 与 state.md 的两处 PID（进程标识符）、工单冒烟清单的 ORG（组织）（规范轴硬违规③）。
4. 条款编号筛选修复（规格轴存疑②）：转义 LIKE 通配符并把匹配锚定到 `"displayNo":"…"` 字段边界（任务号匹配同款锚定先例），补一条「不误中他字段」的回归用例。
5. 页面词表收拢（规范轴判断题①采纳）：照 `execution-labels.ts`／monthly.vue 先例抽共用词表模块，页面直导，删手抄副本。
6. `permission-service.ts` 的 evidence.download 中文描述补衔接口径（评估证据范围校验仍是 M2（里程碑 2，计划与执行）口径、整改侧附件随工单 02/05/06 各自落地）。

## Comments（ZCode 处置，2026-11-27）

- 必改 1—6 全部采纳：1、3、6 窗口直改；2、4、5 退原实施子代理处置（其有完整上下文），处置后窗口独立验证再提交。
- 规格轴存疑①（「入账时结论」固定文案）：**追认留档**——评审已核实 M2（里程碑 2，计划与执行）来源快照确无结论字段、问题恒由不符合结论派生，「不符合（入账时）」语义等价；精确化需加列或读提交快照，另立票不属本票。
- 规格轴存疑③（撤销窗放行未生效各阶段）：**按已裁定的 D6 执行**——D6 原文「仅确认单尚未生效（不存在或未生效）可撤销；已签认或已进入整改的只保持」，2026-11-26 用户批量裁定同意；COMMON-05 的「已进入签认」由规格 R02 评审确认以签认快照＋台账差异标记承载。意见留档，不改。
- 规范轴判断题不采纳/留档三条：取号校验四行两处抄（收拢留里程碑末专项清理——M2 先例）；事件白名单双列（登记处设计使然、有测试把守）；`as IssueLedgerRow` 强转与登记处「本票只登记不使用」（票面义务⑩正当，工单 02—08 消费）。
- evidence.download 的范围校验事实（评审判断题②后半）：评估证据下载范围校验（任务成员或 plan.write）是 M2（里程碑 2，计划与执行）行为、本票未动也未要求动；整改侧附件（确认单附件、措施证据、验证材料）的下载端点与范围校验分别在工单 02、05、06 落地——描述补注后此矛盾消除，工单 Comments 同步记一条给 02/05/06 的衔接提示。
