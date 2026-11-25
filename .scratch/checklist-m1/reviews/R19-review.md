# 评审报告 R19：checklist-m1 里程碑末兜底评审（code-review 技能）

评审范围：git diff 5ea9579...HEAD 的代码部分——整个里程碑分支（22 个提交、10857 行差异；差异文件由窗口存 `C:\Users\zkjtAdmin\AppData\Local\Temp\m1-02-window\r19-diff.txt`，两个只读子代理分段读完）。报告逐字落盘如下。

## Standards 轴（规范）

抽样 8 个文件＋全量 diff（10857 行）逐行核对。

**硬违规（写作规范）**
1. `vitest.config.ts:7`——「M1 工单 02」裸缩写，违反「所有全大写英文缩写每次出现都必须括号附中文解释」。该行由本里程碑 diff（diff 第 10849 行）引入，专项清理漏网。必改：补（里程碑 1，检查单）。
2. `nuxt.config.ts:8` 的 M0（里程碑 0）、`:17` 的 PDF（便携文档格式）在原文件中均无括注——先于本分支存在，但抽样确认现状仍残留，与工单 07 链上复扫 CLEAN（无残留）记录不符（推测复扫未覆盖根目录配置文件）。建议随必改项一并补。

**判断题（坏味道 Duplicated Code，重复代码）**
3. `app/pages/items/checklists.vue:46-51` 仍自持 revisionStatusLabel 与 checklistStatusLabel 两份映射，与专项清理新建的 `app/utils/checklist-labels.ts`（两个自制检查单页已改引）及 `custom-checklist-detail.vue:45` 各有一份。建议标准检查单页改引共用文件、checklistStatusLabel 一并入内。

**接缝与专项清理声明核验（均属实，无问题）**：登录门（auth-gate）→权限闸（requirePermission）→操作日志（recordOperation）次序八个写接口一致（401 前于 403、判无权先记 permission.denied、闸先于取数无 404 探测、未登录不记日志）；role-binding.ts 两个使用方（权限判定、名册）同口径；发布链复用 libraryComparedValues/criteriaRowsSignature、发布事务不写检查单、生成服务单事务且有回滚测试；review.post.ts 先 requireLogin 再验快照码、checklist-http.ts 参数校验先于判权且 400 文案不变——五条行为声明成立。其余 Fowler（福勒）坏味道未发现超出文档化取舍者。

**结论：有条件通过**——必改项：第 1 条；建议项：第 2、3 条。

## Spec 轴（规格）

**缺失**：无。九票验收逐项对照均落地；已明示遗留（浏览器冒烟攒人工走查、publish.post/get 映射两处、401 不自动重查）与收口裁定（工单 10—11 移 M2（里程碑 2，计划与执行）：模板菜单、selectable/published/standardItemId 三查询、template.export 接入）不计。跨票核对成立：菜单访问表落实（`app/layouts/default.vue`，唯操作日志按权显示）；八权限码在 `server/db/seed.ts` 的 SEED_ROLES 与 `server/utils/permission-service.ts` 一致且有测试钉住；登录门覆盖全部非白名单接口与页面；Out of Scope（不在范围）未越——无新表新迁移、导入链仅七处允许改动、publish-service（发布服务）两处导出整理逐字等价。

**越界**：无实质蔓延。composables（组合式函数）收敛与 checklist-http/role-binding/checklist-labels 抽取均有评审出处；列表 kind 词表含 internal 仅校验值、无创建入口。

**存疑**：
1. 400/403 次序两族不一：`server/utils/checklist-http.ts`「参数校验先于判权、400 文案不变」（diff 4001）→ 检查单族非法参数得 400；导入族 `requirePermission` 首行（diff 3358）得 403。未登录均 401（中间件先拦），族内一致、有记录，非必改。
2. `server/api/checklists/[id]/versions/[revision]/review.post.ts`（diff 3120）快照权限码非法直接 403「不是系统登记的权限」，未经 requirePermission，漏记 permission.denied（权限拒绝）日志。
3. spec.md（规格）仍写十一张工单，与收口范围（01—09）文档偏差，建议 M2 开工时同步。

**本轴结论：通过**（三条存疑均非必改，第 1、3 条建议记档）。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（规范轴必改一条：vitest.config.ts 裸 M1；规格轴通过）
- [ ] 需返工

计数说明：本兜底评审按高风险口径两轮——「有条件通过」的必改项处置提交后，紧接的下一轮「通过」（R20）即视为达标、可合并；「需返工」全部重置。

## Comments

（执行窗口 `sess_96be6d8d` 处置记录，2026-11-26 04:2x）

- 规范轴必改第 1 条（vitest.config.ts:7 裸 M1——专项清理的扫描范围只有 `app/server/shared/test` 四个目录、漏了根目录配置文件）：**已处置**——补「M1（里程碑 1）」，并把 `nuxt.config.ts` 的两处先于分支存在的裸 M0/PDF（建议第 2 条）一并补齐；复扫范围扩大到根目录配置文件，零残留。
- 规范轴建议第 3 条（标准检查单页自持两份状态映射）：**采纳**——`checklistStatusLabel` 入 `app/utils/checklist-labels.ts`，checklists.vue 与 custom-checklist-detail.vue 两页删本地副本改引（三页共用一份）。
- 规格轴存疑 2（坏快照码 403 漏记拒绝日志）：**采纳**——该分支先 `requireLogin` 再 `recordOperation`（action=permission.denied、详情带权限码与检查单标识/修订号）再抛 403；**对象列不写**（操作日志的对象类型按规格只有批次与模板两种，检查单属业务事件体系——对象信息放详情，已在代码注释写明）。
- 规格轴存疑 1（两族 400/403 次序不一）：**记档接受**——族内各自一致且有记录（检查单族参数校验先于判权＝既有 06/07 评审过的行为；导入族闸在第一行＝工单 03 评审过的行为），统一属行为变更，M2 有需要时再裁定。
- 规格轴存疑 3（spec.md 工单数与收口范围的偏差）：**记档移交 M2**——规格是已评审冻结的文档，工单 10/11 票面已有移转行；M2 开工时在 M2 规格里引用收口口径。
- 处置后窗口验证：typecheck（类型检查）退出码 0、18 个文件 345 项全过、真实库一族文件不变、含根目录配置文件的复扫零残留。
