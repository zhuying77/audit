# 评审请求 R07：report-m4 工单 02「CR（符合性报告）取数与覆盖引擎」（实施首审——低风险票一轮；评审编号沿 R04—R06 续编）

- 评审范围：git diff 378714d...6cd8e39（当前 HEAD：6cd8e39；固定点 378714d＝工单 01 关票提交）——差异全文另存 `data/tmp-r07.diff` 供只读评审直接读；三个文件：引擎 `server/utils/cr-selection-engine.ts`（约 660 行）、测试 `test/cr-selection-engine.test.ts`（25 项）、工单 Comments
- 规格来源：`.scratch/report-m4/spec.md`——**「CR（符合性报告）取数与覆盖引擎（工单 02）」节是五门槛、选择规则、计数口径的唯一全列处（逐句对齐）**；另「M4（里程碑 4，报告）与正式版的边界」、Out of Scope 跨版映射条；票面 `.scratch/report-m4/issues/02-cr-selection-engine.md`（含 Comments 实施记录与取舍九条——**评审轴请对取舍九条独立判断**）
- 规范来源：`docs/adr/`（两份架构决策记录）、`AGENTS.md` 写作规范（全大写缩写逐次括注）、`GLOSSARY.md`、`server/db/schema.ts`（表/列/约束名真实性——重点 assessment/execution_submission/standard_item_mapping/issue/registration_period/report_assessment）、`docs/agents/decision-log.md`（domain-003 推导不回写）
- 契约来源：`docs/design/database-design.md` 8.2/8.4 节、`.scratch/plan-m2/spec.md`「检查单实例执行基础」「提交复核与完成口径」（取数事实语义）、确认记录第 14/16/26 项与第 3 节第 5 项（`需求逻辑自查与待确认清单.md`）
- 窗口验证记录（供抽查，不代替评审）：typecheck（类型检查）退出码 0（警告 0）、38 个文件 837 项全过（基线 812，＋25）、真实库一族 md5（信息摘要）前后一致、纯读性独立复核（引擎零 insert/update/delete〔插入/更新/删除〕）、核心逻辑抽读（比较器/挂靠/排除）对上规格
- 上一轮报告：无（本票首审；低风险票一轮「通过」即关票）
- 输出：按协议第 5 节格式，结论三选一（通过／有条件通过〔列必改项〕／需返工），每轴 400 字以内；评审发现须附 文件:行号＋引用原文
