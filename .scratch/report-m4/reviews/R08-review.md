# 评审报告 R08：report-m4 工单 02「CR（符合性报告）取数与覆盖引擎」（复轮，code-review 技能）

评审范围：R07（第 7 轮）处置增量 git diff 6b37d37...aac3e00（`data/tmp-r08.diff`）；复用 R07 同一对只读子代理（窄任务书）。

## Standards 轴（规范）

必改核实：①到位——`server/utils/cr-selection-engine.ts:166—168` 类型改 `exclusionEntries: Array<{reason,detail}>`、351—353 求值改对式压入（原因去重删除）、401 `eligible` 改判 entries、146 接口头注释同步；`test/cr-selection-engine.test.ts` 九组断言全改 `map(e=>e.reason/detail)`，失实「一一对应」注释已删，同类多明细形态照常可构造。②到位——`server/utils/disciplines.ts:7—10` 单一导出（注释括注齐全）；`server/utils/plan-service.ts` 原导出已删改导入；registration-period-service 与引擎两份私有副本均已删改导入。

增量扫描（isActive〔有效行〕过滤、专业只能收窄不能扩大收口、两新用例）：**无发现**——引擎仍纯读（仅 select）、无裸 SQL（结构化查询语言）、新注释缩写逐次括注、try/finally 恢复保住后续用例基数。

## Spec 轴（规格）

①isActive 过滤：**到位**——候选查询加 `eq(assessment.isActive, true)`，测试新增置 is_active=0 用例（候选数减一、轨迹无此行、finally 恢复）。口径正确：M2（里程碑 2，计划与执行）语义下已填写实例不换版、其活跃行 is_active 恒 1，已批准实例不受误伤；失效空行按门槛②本就不属「实例当前版本组成项」，关联问题快照同源查询一并收口，无副作用。

②取数专业收口：**到位**——resolveContext（参数解析）先解注册期范围（scope_json〔范围〕或全部适用专业），传入专业超出即给「只能收窄不能扩大」可读拒绝；测试新增 CAB（客舱）被拒与 ORG（组织）收窄照常两用例，缺省链与注册期服务口径不变。

增量扫描：**无发现**——exclusionEntries（排除条目）成对化不改变门槛判定、四类文案与 eligible 语义；APPLICABLE_DISCIPLINES（适用专业清单）收拢为同表达式单一出处，行为等价，有全量回归背书。

## 结论

- [x] **通过**（两轴均无发现）

链条：R07（第 7 轮）有条件通过＋处置（aac3e00）→ R08（第 8 轮）通过——按 v0.4（第 4 版）分级计数达成（低风险票：「有条件通过」不重置计数，紧接的「通过」即关票）。
