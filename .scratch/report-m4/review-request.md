# 评审请求 R22：report-m4 工单 08「数据分析看板」（实施首审——低风险票一轮；编号沿 R04—R21 续编）

- 评审范围：git diff 4d53505...cac9371（当前 HEAD：cac9371；固定点 4d53505＝工单 07 关票簿记）——差异全文另存 `data/tmp-r22.diff`（约 3050 行）：`server/utils/analysis-service.ts`（新建统计）、`server/utils/analysis-labels.ts`、`server/api/analysis/` 约十组接口、`app/pages/portal/analysis.vue`（四页签）、`default.vue` 侧栏第三项、`test/analysis-service.test.ts`（21 项）、package.json（echarts ^6.1.0——依赖恰一件）、工单 Comments（含中断与接手记录）
- 实施背景（评审须知）：实施子代理准备冒烟阶段撞登录态失效中断——实现与测试完整（21 项单跑全过、typecheck〔类型检查〕退出码 0），窗口按「中断接手流程」补完探针与簿记；**实施者未留取舍清单与冒烟断言**——评审轴请对实现里的未声明口径（分母/筛选/维度/显示）多加独立判断
- 规格来源：`.scratch/report-m4/spec.md`「数据分析看板（工单 08）」节（**四页口径唯一全列处——逐句对齐**）＋待用户裁定 D10（已裁定同意）；票面 `.scratch/report-m4/issues/08-analysis-dashboard.md`
- 需求锚点：需求说明书 6.3 节 ANALYSIS-01—06 与 6.3.1—6.3.4 四小节原句、2.5 节统计概念、确认记录第 17/18 项
- 规范来源：`docs/adr/`（两份——ADR-0002〔架构决策记录第 2 号〕「ECharts〔开源图表库〕演示必做」）、`AGENTS.md` 写作规范、`server/db/schema.ts`
- 契约：工单 02 引擎 aggregateCoverage（**复用不另写——直连一致断言**）、工单 06 exportAnalysisExcel 签名（report.export 闸＋analysis.export 日志）
- 窗口验证记录（供抽查，不代替评审）：typecheck 退出码 0（警告 0）、44 个文件 965 项全过（基线 944，＋21）、真实库一族 md5（信息摘要）前后一致、隔离库独立端口 3926 探针九项全过
- 上一轮报告：无（本票首审；低风险票一轮「通过」即关票）
- 输出：按协议第 5 节格式，结论三选一，每轴 400 字以内；评审发现须附 文件:行号＋引用原文
