# 评审请求 R10：rect-m3 工单 03 期限计算与延期（实施第三票）

- 评审范围：git diff da72622...a222eb1（当前 HEAD：a222eb1；16 个文件＋1833/−21）——只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-03-r10-diff.txt`（2047 行），需要上下文时读仓库原文件
- 规格来源：`.scratch/rect-m3/issues/03-deadline-extension.md`＋`.scratch/rect-m3/spec.md` 的「期限计算与延期（工单 03）」节（唯一全列处——计数规则与快照口径）、D1、「办理状态映射」表、「权限与菜单」、「数据约定（跨工单）」（延期单不编号）、义务④⑧、「字段撑不住」清单第 2、9 条
- 规范来源：`docs/adr/`（两份连修订记录）、`GLOSSARY.md`、`AGENTS.md` 写作规范、`docs/agents/multi-agent.md`、既有模式（setting-service 配置读取、issue-labels 词表、confirmation-service 调用位与事件模式、plan-service 流程快照先例、http-query/domainResult/requirePermission）
- 上一轮报告：无（本票首审；工单 01—02 的 R04—R09 已收口）
- 输出：按协议第 5 节格式，每轴 400 字以内
- 窗口陈述（供独立判断）：独立验证 typecheck（类型检查）退出码 0、30 个文件 669 项全过（基线 643）；隔离库探针全绿（期限落值与手工核算一致、延期批准与五拒绝形态）。替用户先做的取舍五条记工单 03 Comments——①延期审批不做同树校验（D2 只落确认单——审批人是同一单位领导角色，语义上恒同树）；②`rectify_workflow` 缺失时申请被拒（对齐确认单先例——无生效配置给可读原因）；③期限落值不另发 issue 事件（signed 事件＋三列快照承载）；④快照额外存生效日/计算时刻两个展示字段；⑤办理页筛选收窄到状态＋类别两项。既有工单 02 用例仅注释/用例名更新（注入替身用例合法保留，断言零改动）。已知边界：端到端形态矩阵留工单 09
