# 评审报告 R07：M2（里程碑 2，计划与执行）模板单元（code-review 技能）

评审范围：git diff bd317d6...8b3cd91（21 文件、+2908/−9）。两个新的只读子代理（规范轴＋规格轴），全量任务书。风险级别：高风险（两轮制）。

## Standards 轴（规范）

**硬违规（AGENTS.md「写作规范（硬性）」：全大写缩写每次出现须括注中文）**
- `app/layouts/default.vue:49`、`app/pages/items/custom-checklist-detail.vue:10/28/278`、`test/e2e-checklist.test.ts:69/608`：M1（里程碑 1，检查单）、M2（里程碑 2，计划与执行）未括注（同文件他处均注，漏注）
- `server/utils/checklist-template-service.ts:454`、`test/checklist-template-service.test.ts:169`：CK（检查单）未括注
- `test/checklist-template-service.test.ts:3/98/143`、`test/e2e-checklist.test.ts:619`：TP（模板）未括注
- `test/e2e-checklist.test.ts:70/612/898`：ORG（组织）未括注

**判断题（Fowler（福勒）坏味道）**
- Speculative Generality（投机泛化）：`custom-checklist-service.ts:204` `customKeyBasisOfChecklist` 全库零调用（模板实际用自建 `templateKeyBasis`），建议删除
- Duplicated Code（重复代码）：`checklist-template-service.ts:483` `instantiateTemplate` 内联第三份 businessEvent 插入，与 137 行 `recordTemplateEvent` 同形；建议复用（加 objectType 参数）
- `server/api/checklist-templates/[id]/export.get.ts:25`：`buildTemplateExport` 已读修订行却丢弃 code/revisionNo，接口重查一遍；建议由服务层带回
- Mysterious Name（轻）：`test/e2e-checklist.test.ts:744` 注释「五个写接口」实为七次尝试

**专项核对（均通过）**：「原签名与行为不变」成立；`template-http.ts` 与既有 `checklist-http.ts` 同构；`export.get.ts` 的 `recordOperation` 与 `archive.get.ts` 一致；两份 ADR（架构决策记录）无冲突。

## Spec 轴（规格）

- **缺失**：①工单 10 验收 8「写接口各有 400、403、401 的形态用例（证据：端到端用例）」——`PUT` 与 `publish` 对已发布修订的 400 形态端到端未断言（注释声称但无断言，仅服务层覆盖）。②工单 11 验收 2「每条规则一个被拒的用例（证据：端到端用例）」——「混用多个标准版本」仅服务层用例（实施者自报构造不出，属可接受偏差）。其余验收项均有对应用例。
- **越界**：`listTemplateEvents`（约 932 行起）无任何接口或页面消费；`customKeyBasisOfChecklist` 无调用点——两处票面未要求的死代码；导入另加「检查项至少一项」拒绝规则（票面七条之外）。
- **存疑**：无。四条口径核对均成立（`standardItemId` 不叠加「在用」与票面相符；九个接口文件＝工单 10 七个＋工单 11 两个；两个落点返回形状与票面/规格一致；抽取行为不变）。状态流转与唯一索引 `uq_checklist_template_published` 不矛盾；导出文件形状、权限口径与票面一致。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据：无颠覆性问题（四条口径核对全部成立、状态流转与约束自洽、ADR 无冲突）；必改集中在缩写漏注与端到端 400 断言缺失，处置量小。按 v0.4：处置后下一轮通过即达成。

**必改项（窗口归纳）**
1. 缩写漏注全部补齐（约 14 处，含测试文件）。
2. 端到端补两条 400 形态断言：对已发布修订 `PUT` 保存、重复 `publish`（工单 10 验收 8）。
3. 删除两处死代码：`listTemplateEvents`（连同 `TemplateEventRow`）、`customKeyBasisOfChecklist`。

**建议项（采纳）**
4. `instantiateTemplate` 复用 `recordTemplateEvent`（加 objectType 参数）消第三份重复。
5. `buildTemplateExport` 带回 code/revisionNo，导出接口不再重查。
6. 测试注释「五个写接口」更正。

**记录项（不处置）**
- 「混用多个标准版本」端到端构造不出：实施者已自报（库只有 Ed18R1），服务层用例覆盖，工单 11 Comments 已留档——接受为可接受偏差。
- 导入「检查项至少一项」规则：票面外多加的拒绝——保留（空模板无法生成有意义检查单，一行守卫属最简可回退），记工单 11 Comments 取舍⑦。

## Comments（窗口核实与处置）

- 两轴发现逐条核实均属实。处置：**必改三条全部落实**——①缩写补注 14 处（`default.vue`、`custom-checklist-detail.vue` ×2、`e2e-checklist.test.ts` ×6、模板服务 CK（检查单）×1、服务测试 ×4）；②端到端补两条 400 断言（已发布修订 `PUT` 保存、重复 `publish`）；③删除两处死代码（`listTemplateEvents` 连同 `TemplateEventRow` 与 `desc` 导入、`customKeyBasisOfChecklist`）。**建议三条**：④`recordTemplateEvent` 加 `objectType` 参数、`instantiateTemplate` 复用（消第三份重复）；⑤`export.get.ts` 的重查——**不采纳**：`buildTemplateExport` 的返回值直接作为导入载荷在测试与页面往返使用（往返契约），为文件名元数据改返回形状得不偿失，接口处单行主键查询成本可忽略；⑥「五个写接口」注释更正为七。处置后复测见后续提交。
