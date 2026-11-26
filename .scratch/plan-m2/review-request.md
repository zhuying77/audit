# 评审请求 R21：M2（里程碑 2，计划与执行）里程碑末兜底评审（覆盖整个里程碑分支 diff 的代码部分）

- 评审范围：git diff 50a4029...353f4df 的**代码部分**（统一差异文件：C:/Users/zkjtAdmin/AppData/Local/Temp/m2-final-diff.txt——不含 .scratch/ 文档；含里程碑末专项清理 353f4df）——约 23000 行：11 个服务（plan/task-dispatch/execution/submission/evidence/offline/tracking/numbering/plan-derivation/execution-labels/org-tree）＋37 个路由＋8 个页面＋3 组件＋种子与权限清单扩展＋8 个测试文件
- 规格来源：.scratch/plan-m2/spec.md（含演示增补）——十一张工单已全部关票（R07—R20，各票验收在票内与 reviews/ 各报告）
- 规范来源：docs/adr/（两份架构决策记录含修订记录）、AGENTS.md 写作规范、GLOSSARY.md、docs/agents/multi-agent.md v0.4、仓库既有代码风格
- 上一轮报告：reviews/R20-review.md
- 输出：按协议第 5 节格式落盘 .scratch/plan-m2/reviews/R21-review.md，每轴 400 字以内
- 性质：**兜底评审**（覆盖整个里程碑分支 diff 的全量双轴——各单元评审已覆盖各自增量，本评审只找跨单元的系统性问题与漏网，不重审各票已过的验收）

## 兜底重点（供两轴定向，非穷举）

1. 跨单元一致性：词表/编号/状态机/事件写法在收拢后是否仍有漂移残留；M1 产物（登录门、权限判定、检查单服务）的调用面是否全部走对了契约。
2. 安全面：全部新接口的权限闸序（id→权限→操作人）、文件路径安全（上传/下载/存档）、SQL（结构化查询语言）注入面（Drizzle（对象关系映射）参数化）、并发兜底。
3. 演示主链完整性：从发布分册到跟踪催办的全链在代码层面有无断点（五落点、锁版、编号、完成率、离线往返）。
4. 缩写括注与文案：兜底扫一遍残留裸缩写。
5. 测试体系：27 文件 580 项的结构合理性与守卫覆盖（真实数据守卫、隔离库约定）。
