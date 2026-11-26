# 评审报告 R10：rect-m3 工单 03 期限计算与延期（实施第三票）（code-review 技能）

- 评审范围：git diff da72622...a222eb1（16 个文件＋1833/−21；只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-03-r10-diff.txt`）
- 评审请求：`.scratch/rect-m3/review-request.md`（R10 版）
- 双轴子代理：两个新的只读子代理（规范轴＋规格轴），报告逐字落盘如下

## Standards 轴（规范）

- **无硬违规**：缩写括注逐文件全量扫净（两新服务、五接口、rectify.vue、测试 555 行、工单 Comments——JSON（JavaScript 对象表示法）、JS（JavaScript）、ISO（国际标准）、NaN（非数）、PRAGMA（SQLite 编译指令）、ORG（组织）、SPA（单页应用）、M3（里程碑 3，整改闭环）各处均已注，ACTION-04/D1 条目号按口径不注）；三写接口权限闸均在取 body 前且注释一致；EXTENSION_STATUS_LABELS 已收 issue-labels.ts；测试头注明依据「种子摘录的国务院安排」、各用例「手工重算」逐日列明。
- 判断题①Duplicated Code：rectify.vue:115-118 与 issues/index.vue:32-36 的 STATUS_TYPE 配色映射逐字重复（含注释）——建议随词表收进 issue-labels.ts（R04（第 4 轮）同型教训）。
- 判断题②Duplicated Code：extension-service.ts:998-1022 的快照类型与 loadActiveRectifyWorkflow 同构于 confirmation-service.ts:269-281（仅配置码/节点条件异），R07（第 7 轮）收过同型复抄——建议抽共用装载辅助。
- 判断题③日期收拢：往返校验两份（deadline-service.ts:824-827、extension-service.ts:1072-1078），nextDay/weekdayNameOf（deadline-service.ts:773-779）私有新建——china-date.ts 自述日期运算唯一一份，建议三件收进 shared/utils/china-date.ts。
- 判断题④：deadline.get.ts:557-563 手写 badRequest/notFound，其余四接口走 domainResult；http-errors.ts:28 明文「不每个模块抄一份」——建议 getDeadlineView 改抛异常以统一。
- 判断题⑤（轻）：类别下拉硬编码两 option（rectify.vue:302 沿 index.vue:437 先例，ISSUE_CATEGORY_LABELS 未用于下拉）；deadline-service.ts:857 魔法数 400/800 未具名。

## Spec 轴（规格）

- 缺失：无。票面验收逐条在差异中落实（推算、生效事务落值、不重算、延期约束、逐次审批、不编号、事件、页面、权限）；端到端形态留工单 09 属票面自认。
- 越界：无实质。五个既有文件改动均有票面依据或行为随改；工单 02 测试仅三处注释/用例名更新、断言零改动（差异证实 `toEqual([null,null,null])` 未动）。快照多存 effectiveOn/computedAt（取舍④）在规格唯一全列五项之外，已声明，判可接受。
- 存疑：推算语义核过无误——起算日＝生效次一工作日、届满＝第 N 个工作日（含起算）、例外日放假转休/补班转班方向正确、未覆盖年份按周末并在快照注明；测试期望值按种子例外日逐例手工验算全对（09-30→10-20、02-13→03-05、11-28→12-11、2027 两例、5 日→10-13、冒烟 11-26→12-10，种子春节休 02-16..23＋补班 02-14/28、国庆休 10-01..07＋补班 10-10 均对上）。落值在生效事务内、期限拒绝（DeadlineRejected）转 400 后签认列同回滚，合规格「同一事务」。不重算＝无入口＋为空守卫＋整行不变断言。漂移核对先拒＋事务内旧值等值双守卫，语义即「被其他批准改动则拒绝」；事件留新旧值、权限码（申请 rectify.execute／审批 rectify.approve，权限闸在取 body 前）、延期单不编号均落实。轻微：request（申请）与 approve（批准）前置读在事务外，靠待审唯一索引与双守卫兜底（先例同款）；审批闸用字面权限码不按快照动态取（取舍②已留档）——均可接受，不需返工。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：规格轴零缺失零越界、五例期望值逐例验算全对、事务与漂移语义核实无误（轴结论＝通过——报告无「轴结论建议」行，按内容归纳：全部发现判可接受不需返工）；规范轴无硬违规，五条判断题中四条半窗口采纳为必改（均为收拢与统一类小改，且工单 04 马上要第三处装载流程配置——现在收拢正是时机）。必改项：

1. STATUS_TYPE 配色映射收进 issue-labels.ts，两页同引（判断题①）。
2. 流程配置装载抽共用辅助（confirmation-service 与 extension-service 同构收拢；工单 04 将第三处消费，先立单一来源——判断题②）。
3. 日期三件（往返校验、nextDay、weekdayNameOf）收进 `shared/utils/china-date.ts`，两服务改引（判断题③）。
4. `deadline.get.ts` 改抛类型化异常走 domainResult，删手写分支（判断题④）；deadline-service 的守卫魔法数 400/800 具名（判断题⑤后半）。

## Comments（ZCode 处置，2026-11-27）

- 必改 1—4 全部退原实施子代理处置（均为行为中性收拢，处置后窗口独立验证再提交）。
- 判断题⑤前半（类别下拉硬编码）**留里程碑末专项清理**：沿 index.vue:437 既有先例、两页同型，届时与该先例一起改（连带台账页）。
- 规格轴两条轻微观察（事务外前置读、审批闸字面权限码）随取舍②③留档，不改。
