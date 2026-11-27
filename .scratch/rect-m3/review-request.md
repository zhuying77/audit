# 评审请求 R16：rect-m3 工单 06 整改验证与关闭（实施第六票，高风险——两轮收口）

- 评审范围：git diff a26e3f2...e6a23fd（当前 HEAD：e6a23fd；16 个文件＋2196/−24）——只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-06-r16-diff.txt`（2477 行），需要上下文时读仓库原文件
- 规格来源：`.scratch/rect-m3/issues/06-verification-close.md`＋`.scratch/rect-m3/spec.md` 的「整改验证与关闭（工单 06）」节、D5、「办理状态映射」表、「权限与菜单」、「操作日志」、「数据约定（跨工单）」（VR〔整改验证单〕编号条）、义务②③⑥⑦⑨⑩、「字段撑不住」清单第 3 条
- 规范来源：`docs/adr/`（两份连修订记录）、`GLOSSARY.md`、`AGENTS.md` 写作规范、`docs/agents/multi-agent.md`、既有模式（archive-file-service 共用件、closeAndArchiveTx、异常对/domainResult、词表收拢、双闸显隐）
- 上一轮报告：无（本票首审；工单 01—05 的 R04—R15 已收口）
- 输出：按协议第 5 节格式，每轴 400 字以内
- 窗口陈述（供独立判断）：独立验证 typecheck（类型检查）退出码 0（警告 0）、33 个文件 743 项全过（基线 721）；隔离库探针全绿（失败→再提→通过→关闭归档全链、冻结与关闭后拒绝、401）。替用户先做的取舍十条记工单 06 Comments——要点：①服务层权限码兜底校验（接口层 requirePermission 仍是 403＋拒绝日志唯一出口，服务层加严为声明过的）；②VerificationDenied→403 照确认单 D2 先例；③缺项清单先于阶段闸；④另附材料上传入口归整改办理页；⑤—⑩（验证页空态引导、列表默认筛可清空回溯、快照含期限与前提结果、处理结果服务端推出、pass 意见可空、冒烟按 prep/探针切分）。已知边界：conclude 的 403 HTTP（超文本传输协议）形态冒烟未打（种子绑定全员持 rectify.verify——服务层无权拒有测试，工单 09 端到端对号）；端到端矩阵留工单 09
