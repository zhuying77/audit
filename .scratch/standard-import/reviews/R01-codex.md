# 评审报告 R01（第 1 轮）：standard-import（Codex）

范围：`ab17fef...c1de7df`，仅评审已实施的前四票。

## Standards 轴（规范）

- **必改**：[schema.ts:22](/D:/ZProject/audit/server/db/schema.ts:22)、同文件第 39、46 行及 [import.vue:111](/D:/ZProject/audit/app/pages/items/import.vue:111)，仍有英文缩写缺中文括注；[standard-labels.ts:11](/D:/ZProject/audit/app/utils/standard-labels.ts:11) 还明确让两种标记原样显示。违反仓库“每次出现须括号附中文解释”的写作规范。补齐注释与界面括注，未定义术语先核实。
- 未发现新的架构决策冲突。

## Spec 轴（规格）

- **高：存档丢失**。[import-service.ts:109](/D:/ZProject/audit/server/utils/import-service.ts:109)：同文件并发上传均通过查重，后者入库失败后删除共享存档，成功批次因此丢失原件。违反“每次导入留痕：文件”。应原子处理查重与存档归属，补偿仅删除本请求新建的文件。
- **中：修正丢失**。[import-review.vue:64](/D:/ZProject/audit/app/pages/items/import-review.vue:64)：保存等待期间仍可编辑，返回后刷新无条件覆盖表单，后续修改静默消失。违背“能修正任一字段并保存”。应锁定编辑，或保留请求发出后的修改。
- **缺失**：[import-review.vue:351](/D:/ZProject/audit/app/pages/items/import-review.vue:351)：只有“有附件，见原件”提示，未实现工单要求的“指向批次存档”。应补受控访问入口；现有自述未构成范围裁减批准。

## 结论

- [ ] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [x] 需返工

规范轴 1 项必改；规格轴 3 项，最严重的是成功批次原件被删除。

验证：存档删除、修正覆盖均已用实际源码与内存替身复现。未运行全量测试；未写入仓库、开发库或真实存档。
