# 评审报告 R18：checklist-m1 工单 07—09 打包单元 自制检查单全生命周期（code-review 技能）

评审范围：git diff <工单06关票提交>...HEAD 的代码部分（评审请求见当期 `review-request.md`；差异文件由窗口存 `C:\Users\zkjtAdmin\AppData\Local\Temp\m1-02-window\r18-diff.txt`，4060 行）。两个只读子代理并行，报告逐字落盘如下。

## Standards 轴（规范）

**一、硬违规：无。** 新增/修改行中 M1（里程碑 1）、CK（检查单）、CUS（自定义）、ORG（组织）、JSON（JavaScript 对象表示法）等均随文括注中文；R16（评审轮次）、D16—D18（决策编号）、SYS-08（需求编号）系项目记号，与 AGENTS.md 自身用法一致，不判。

**二、ADR（架构决策记录）核对：均符合。** 0001 裁剪 2——审批流从 app_setting 读 JSON（JavaScript 对象表示法）配置并写版本快照，未引入流程引擎；0002——八个写接口均经 requirePermission 服务端校验，界面按钮只管显隐、注释多处明示不承担安全。

**三、判断题（Fowler（福勒）坏味道）：**
1. Duplicated Code（重复代码）：server/api/checklists/ 下八个接口重复「id/revision 正整数校验＋{ id, account, displayName } 组装」（如 [id].delete.ts:9—15）；建议抽共用小函数，与已抽的 domainResult 同思路。
2. Duplicated Code：revisionStatusLabel 在 app/pages/items/custom-checklists.vue:34 与 custom-checklist-detail.vue:41 两份同表；建议挪 app/utils（先例 standard-labels）。
3. 建议项：recordChecklistEvent 不收 comment，reviewVersion（server/utils/custom-checklist-service.ts 约 647 行）与 setChecklistStatus（约 770 行）只能插入事件后按 desc(id) 回查补写 comment；给该函数加可选 comment 参数即消。
4. Speculative Generality（投机泛化，轻）：CreateChecklistSource.revisionNo 页面未传、仅服务层测试在用；已有用例守着，可接受。

**本轴结论：通过。**

## Spec 轴（规格）

**四项特别核对**

① `review-http.ts` 改调共用 `domainResult` 行为等价：空值→404「批次不存在」、ReviewRejected→400、ReviewNotFound→404、其余原样抛出，判定次序与旧写法一致（`server/utils/http-errors.ts:17`、`server/utils/review-http.ts:8`）；既有校核端到端用例照过，06 用例未改一字（仅测试 import 行加 `role`）。
② 列表扩展未破坏 06：`scopeVersion = effective ?? latest`，标准检查单恒有生效版本、恒走原路（`server/utils/checklist-query-service.ts:233`）；`status` 为新可选参，06 调用方不传即不受影响。
③ 「按旧状态条件更新」已落实：`conditionalUpdate`（`server/utils/custom-checklist-service.ts:478`）用于提交、审批、停用、启用，且事件写在条件更新之后——重复提交/审批/停用被挡且不产生第二条事件，服务层有断言（`test/custom-checklist-service.test.ts`「重复提交被状态条件挡住」等）。
④ 快照权限自洽：`approvePermissionOf` 快照优先→空/坏快照读当前生效配置→兜底码仍须经接口层 `PERMISSIONS` 校验，不在权限表即 403 不放行（`server/api/checklists/[id]/versions/[revision]/review.post.ts:17-27`），与票面「以快照为准」一致。

**三分类**

- **缺失**：未发现。三票 39 条验收逐条有实现与用例（编号 CK（检查单）-年-序号中国时区、键分配四情形、删除不留孤儿行、五类差异、pending 办结、页签命名「变更记录」均在）。
- **越界**：未发现。「不做」清单（拖拽、批量导入、多节点审批、撤回、回避、通知待办页面、模板）未碰；`app/pages/items/checklists.vue` 的「引用创建」按钮系票面第 11 条要求。
- **存疑**：
  1. `review.post.ts:18` 权限码校验先于登录判定：未登录者遇坏快照码得 403 而非 401（轻微信息泄露）。
  2. submit、revisions 两写接口无直接 403 用例——从严读票面「写接口各有 400、403、401 的形态用例」未全中（同权限码 403 已由 07 用例在共用中间件钉住，风险低）。
  3. 「已发布条款」按条款库存在即认，取舍已在工单 07 Comments 记录。
  4. 两处程序失误处置得当：替换内容逐行读回核对无误、工单 07 Comments 如实记档，08/09 交叉引用各在案。

**结论：通过**（存疑 1、2 为低风险改进项，建议复轮顺手处置，不构成必改）。

## 结论

- [x] 通过（两轴均无重大发现；判据：规范轴无硬违规、规格轴无缺失无越界，四项特别核对全部成立）
- [ ] 有条件通过（列必改项）
- [ ] 需返工

计数说明：本单元为低风险票（07—09），按分级制一轮「通过」即关票（三票一起）。

## Comments

（执行窗口 `sess_96be6d8d` 处置记录，2026-11-26 02:1x）

- 两轴均「通过」，按分级制**三票一起关票**。规范轴建议 1、2、3 与规格轴存疑 1、2（共五条小改进）**并入里程碑末专项清理批次处置**——该批次与裸 M0/M1 括注清理同批提交，随后由覆盖整个里程碑分支 diff（差异）的全量双轴兜底评审一并覆盖（处置的代码不游离于评审之外）。建议 4（revisionNo 测试专用参数）维持现状。
- 关票前窗口验证（实施提交上）：typecheck（类型检查）退出码 0、18 个文件 343 项全过、真实库一族文件与真实存档不变。
