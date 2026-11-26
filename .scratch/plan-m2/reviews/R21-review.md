# 评审报告 R21：M2（里程碑 2，计划与执行）里程碑末兜底评审（code-review 技能）

评审范围：git diff 50a4029...353f4df 的代码部分（22996 行，含专项清理）＋本报告随附处置。两个新的只读子代理（规范轴＋规格轴），全量兜底任务书。性质：覆盖整个里程碑分支 diff 的兜底评审——各单元评审（R07—R20）已覆盖各自增量，本评审只找跨单元系统性问题与漏网。

## Standards 轴（规范）

1. **（中危·跨单元漏网）`operation-logs.vue:17-26`**——操作日志页的抄录副本未随 M2 服务端清单同步：动作仍 7 项（缺 `evidence.download`/`offline.export`/`offline.return`）、对象类型仍 2 种（缺 `assessment`/`offline_transfer`）、注释过时——M2 产生的三类日志在查询页筛不出、对象列显示裸英文码。
2. **（低危·词表漂移）`execution/assessment.vue:44`**——`NATURE_LABELS` 自抄第五份词表，与 `standard-labels.ts` 先例（`natureLabel`）文案不一致。
3. **（低危·收拢残留）三处 `status === 'returned' ? '退回补充' : …statusLabel` 三元冗余**（恒等，改词表不跟随）；`monthly/tracking` 把 `executionStatusLabel` 再包同义别名。
4. **（低危·闸序不统一）`changes/index.get.ts`**——`requirePlanId`→`requireLogin`，与其余计划读接口相反（未登录＋非法 id 得 400 而非 401）。
5. **（低危·模式偏差）offline 三接口双重登录闸**——`requirePermission` 后又 `requireExecutionActor`（内部再 `requireLogin`），且是执行侧唯一接口层判权限码的例外组、无说明。
6. **（低危·缩写）三处**：界面文案裸 `B`/`KB`/`MB`；`plan-derivation.ts:80` 裸 UTC；轮次编号 R10—R19 约 15 处裸用（与「R13（第 13 轮）」括注口径不一）。

**无发现项**：Drizzle（对象关系映射）参数化干净（无动态拼接）；文件路径安全三处与先例及 ADR-0002（架构决策记录第 2 号）修订 3 对齐；测试守卫齐备（11 个碰存档测试双环境变量、e2e 统一注入＋隔离前缀＋真实快照比对）；编号与事件无清单外私造。

## Spec 轴（规格）

1. **存疑·收窄**：`withdraw` 对「已追加临时项但无人填写」的实例拒绝撤回——规格字面应可撤回（追加临时项不锁版），实现为保护临时项拒撤（R11 存疑③约束前置、取舍记工单 05 Comments、未见用户裁定）。
2. **存疑·接口不对称**：`listStaleReferences` 读宽（退回也返回）与 `refreshReferences` 写窄（仅草稿）口径不一——页面不可见、用户无感。

**其余无发现**：演示主链代码层无断点（五落点全消费含 D20 点亮、D8 锁版、D9 懒换版＋乐观校验、D12 编号派生时分配、完成率三处同源、D15 裁剪且回传走 `saveAssessment` 同一路径、调减同事务＋库约束兜底）；必列义务八条齐备；M3（里程碑 3，整改闭环）/M4（里程碑 4，报告）零渗漏（确认单零写入、报告侧零代码、问题侧止于 registered）；12 权限码×角色矩阵与菜单同规格表一致、权限闸无漏挂；D1—D23 口径全部存活（含 D21 翻转不撤销、D17 无配置拒提交、D19 通知仅数据、D23 已实施）。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据：兜底未发现颠覆性问题——演示主链无断点、义务八条齐备、边界零渗漏、安全面干净；必改集中在操作日志页同步（中危）与一批低危收尾。

**必改项（窗口归纳）**
1. `operation-logs.vue` 抄录副本同步（三个动作＋两个对象类型＋注释）——中危，直接影响演示查询。
2. `NATURE_LABELS` 改复用 `natureLabel`。
3. 三处三元冗余与两处别名包装删除。
4. `changes/index.get.ts` 闸序统一（先登录后取 id）。
5. offline 双重登录闸合一（`requireExecutionActor` 加可选权限码参数）＋例外说明注释。
6. 缩写补注（B/KB/MB、UTC、轮次编号）。

**处置安排（记录）**
- 存疑①（撤回收窄）：登延后账本第 84 条⑧待裁定。
- 存疑②（读宽写窄）：留档工单 04 Comments（改读接口须动状态判定、收益为零）。

## Comments（窗口核实与处置）

- 两轴发现逐条核实均属实（含中危项复现：操作日志页确实筛不出 M2 动作）。必改六条全部落实：
  1. `operation-logs.vue` 补三动作（照服务端中文名）＋两对象类型（评估/离线记录）＋注释同步；
  2. `NATURE_LABELS` 删除、模板改 `natureLabel(selected.source.nature ?? null)`＋导入；
  3. 三处三元改直显 `statusLabel`（submitted/pending 的 `row.row` 双层访问笔误由 typecheck（类型检查） 当场暴露后修正）；两处别名解包直接用 `executionStatusLabel`；
  4. `changes/index.get.ts` 交换为 `requireLogin`→`requirePlanId`＋注释；
  5. `requireExecutionActor(event, permission?)` 可选参数合一（`PermissionCode` 类型化），三路由并闸、删未用导入、日志记 actor（两处 `user` 引用改 `actor` 由 typecheck 暴露后修正）；例外理由写进函数注释；
  6. B（字节）/KB（千字节）/MB（兆字节）界面括注、UTC（协调世界时）、轮次编号 8 处统一为「R<NN>（第 N 轮）」。
- 处置自纠如实记录：本轮处置全程靠 typecheck 兜底修正三处笔误（双层访问 ×2、`user`→`actor` ×2、null 收窄 ×1），无失败提交产生。
- 处置后复测：typecheck（类型检查）退出码 0；27 个文件 580 项全过（行为不变——操作日志页同步只影响显示副本）；真实库一族与真实存档未触碰。
