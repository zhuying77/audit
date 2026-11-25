# 评审报告 R09：checklist-m1 工单 02 角色权限（code-review 技能，确认轮）

评审范围：R08 处置的增量——git diff 572d73b...3fd9984 的代码部分（差异文件由窗口存 `C:\Users\zkjtAdmin\AppData\Local\Temp\m1-02-window\r09-diff.txt`，119 行）。复用 R08 的两个只读子代理、窄任务书（额度约为首轮一成）。主体实现自 572d73b 冻结。

## Standards 轴（规范）

**① 等价性：等价。** composable（组合式函数）内 `canDownloadArchive` 的 computed（计算属性）逻辑与提示句逐字同原实现（「下载批次原件需质量审计管理人员权限。」三处一致）；两页模板的 v-if/v-else（显隐分支）条件未动，只换文案来源为 `{{ archiveHint }}`；`can(code: PermissionCode)` 是纯类型收紧（import type，类型擦除，无运行时变化），写错码改由类型检查拦。删去两页各自 `useAuthStore()` 实例化后无残留引用。

**② 新增缺失/越界/存疑：无。** 改动仅限 R08 建议 2、3 的处置，未碰服务端与种子，未越工单 02 范围；Nuxt 自动导入 app/composables/ 属框架惯例；新注释缩写均括注中文（如 computed（计算属性））。极轻微观察：`ARCHIVE_DOWNLOAD_PERMISSION_HINT` 常量导出后无外部直接引用（页面经返回值 hint 使用），不构成问题。

**③ 本轴结论：通过。**

## Spec 轴（规格）

**①与验收项一致性：行为无变化。** composable 收进的 computed（计算属性）与提示文案逐字同 572d73b（`archive-download-permission.ts` 第 15、20 行），两页 `v-if/v-else` 显隐逻辑不变；已读两页现状确认删去的 `auth` 无残留引用。工单「没有下载权限的人看不到『下载批次原件』链接，看到一句说明；服务端校验不依赖链接是否显示」仍成立。`can()` 收紧为 `PermissionCode` 仅类型层，无运行时变化。工单 03 的七个写接口未碰，无越界；新建 composable 属 R08 建议处置，不属范围蔓延（scope creep）。

**②新增发现：无缺失、无越界、无存疑。**

**③本轴结论：通过。**

## 结论

- [x] 通过（两轴均确认增量等价、无新发现）
- [ ] 有条件通过（列必改项）
- [ ] 需返工

计数说明（分级制，decision-log process-001）：本票为高风险票（权限）——R08「通过」＋R09「通过」＝连续两个通过位，达成关票门槛。

## Comments

（执行窗口 `sess_96be6d8d`，2026-11-25 15:1x）

- 规范轴的极轻微观察（`ARCHIVE_DOWNLOAD_PERMISSION_HINT` 常量导出暂无外部直接引用）：**保留现状**——导出常量供后续工单（03 起标准导入页还有同类提示句）复用是本意，删导出反而马上要加回来。
- 关票前窗口验证（3fd9984 上）：typecheck（类型检查）退出码 0、14 个文件 267 项全过、真实库一族文件与真实存档不变。工单 02 置 `Status: done`，M1（里程碑 1）下一单元＝工单 03（标准导入写接口的权限校验与操作人留痕，高风险两轮）。
