# Issue tracker: Local Markdown（本地工单跟踪器）

本仓库的规格与工单以 markdown（轻量标记语言）文件形式存放在 `.scratch/` 下。

## 约定

- 一个功能一个目录：`.scratch/<feature-slug>/`
- 规格文件：`.scratch/<feature-slug>/spec.md`
- 实施工单：一票一文件 `.scratch/<feature-slug>/issues/<NN>-<slug>.md`，从 `01` 起按依赖顺序编号，绝不合并成单文件
- 分诊状态记录在工单文件顶部 `Status:` 行（角色字符串见 `triage-labels.md`）
- 评论与讨论历史追加到文件底部 `## Comments` 标题下

## 「发布到工单跟踪器」= 什么

在 `.scratch/<feature-slug>/` 下新建文件（目录不存在则创建）。

## 「取相关工单」= 什么

按引用路径读取文件。用户通常会直接给路径或工单编号。

## Wayfinding 操作

本仓库暂不使用 wayfinder（大雾规划）；如需启用，map（地图）为 `.scratch/<effort>/map.md`，子票为 `.scratch/<effort>/issues/NN-<slug>.md`，阻塞关系用 `Blocked by: NN, NN` 行表达。
