# 评审请求 R25：rect-m3 里程碑末兜底评审（M3〔里程碑 3，整改闭环〕全量，高风险口径——两轮收口）

- 评审范围：git diff 95889fd...e0f49a5（当前 HEAD：e0f49a5；127 个文件＋18401/−404——覆盖整个 `feat/m3-execution` 分支：九票实施＋处置＋里程碑末专项清理）。只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-final-r25-diff.txt`（20280 行，**可分次读完**——照 M2〔里程碑 2，计划与执行〕兜底先例），需要上下文时读仓库原文件
- 规格来源：`.scratch/rect-m3/spec.md`（含 D1—D9 裁定后正文）＋九张工单（关票记录在票）——**各票已过 21 轮分票评审（R04—R24，报告在 reviews/），本轮不做逐票重审**，聚焦：跨票一致性、义务八条与「办理状态映射」全链、边界零渗漏（Out of Scope 无渗漏）、安全面（权限/数据冻结/真实数据防护）、清理提交的行为不变
- 规范来源：`docs/adr/`（两份连修订记录）、`GLOSSARY.md`、`AGENTS.md` 写作规范、`docs/agents/multi-agent.md`、`.scratch/rect-m3/ruling.md`（D1—D9 裁定）、`.scratch/rect-m3/cleanup.md`（清理记录）
- 上一轮报告：无（兜底首审；分票评审 R04—R24 已收口）
- 输出：按协议第 5 节格式，每轴 400 字以内
- 窗口陈述（供独立判断）：九票关票口径 typecheck（类型检查）退出码 0（警告 0）＋串行全量 36 文件 781 项＋真实库一族指纹前后一致（每票与清理均独立验证两遍）；清理提交断言零改动（行为不变背书）；清理记录在 cleanup.md（含三项判断题处置：装载闸不抽、reviewAll 两变体具名、宽松判空沿旧）。清理子代理留请复核的三点：⑦不抽判断、reviewAll 变体并存、parseActiveSettingValue 宽松判空
