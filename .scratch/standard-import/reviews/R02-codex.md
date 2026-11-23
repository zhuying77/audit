# 评审报告 R02：standard-import（Codex）

范围：`ab17fef...75f5f80`；重点复核 `b9e8dfa...a4e922e`。仅评审已实施的前四票。

## Standards 轴（规范）

- **必改，上轮未关闭**：[import.vue:216](/D:/ZProject/audit/app/pages/items/import.vue:216) 的成熟度评估标记仍缺中文括注；第 111 行的 XML（可扩展标记语言）也未按要求括注。应按仓库“每次出现”规则补齐。
- **决策冲突**：[archive.get.ts:15](/D:/ZProject/audit/server/api/import/batches/[id]/archive.get.ts:15) 只检查批次与路径，未检查请求者权限。规格虽排除权限体系，但与 ADR-0002（架构决策记录第 2 号）的“服务端权限校验”要求矛盾，提请人类裁决延期或补齐；实施者自述不能代替批准。

## Spec 轴（规格）

- **高·存档失败后无法恢复**：[import-service.ts:116](/D:/ZProject/audit/server/utils/import-service.ts:116) 在数据库事务提交后改名，失败时留下批次、逐条结果和临时文件，重传又被判重复。违背“每次导入留痕：文件”。应将存档完成纳入成功条件，并补偿失败记录、允许重试。
- **中·保存后不跳转**：[import-review.vue:123](/D:/ZProject/audit/app/pages/items/import-review.vue:123) 在提交锁内调用下一条，第 100 行又拒绝锁内切换，导致“保存并下一条待校核”始终停留当前条款。应解锁后跳转或允许内部切换。
- 下载入口已补，原并发存档删除路径已修复；未发现需单列的越界。

## 结论

- [ ] 通过（两轴均无重大发现）
- [ ] 有条件通过（列必改项）
- [x] 需返工

规范轴 2 项；规格轴 2 项。两个行为缺陷已用实际源码与内存替身复现；并发上传修复亦通过内存验证。未运行全量测试，未写入仓库、开发库或真实存档。
