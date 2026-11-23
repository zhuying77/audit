# Triage Labels（分诊标签）

本地 markdown 工单模式没有标签系统，状态与类别以工单文件顶部字段行记录：

- `Category:` 行——类别角色
- `Status:` 行——状态角色

## 类别（Category:）

- `bug`：功能损坏
- `enhancement`：新功能或改进

## 状态（Status:）

- `needs-triage`：待评估
- `needs-info`：等待报告人补充信息
- `ready-for-agent`：规格齐备，可派无人值守智能体实施
- `ready-for-human`：需要人工实施
- `wontfix`：不处理
- `done`：已关票——实施完成且评审门槛（连续两轮通过）达成；autopilot（自主接力）流程关票口径，2026-11-23 起

## 规则

每张工单恰一个类别 + 一个状态；`needs-info` 在报告人回复后回到 `needs-triage`；状态字符串与角色名一致，不另起别名。
