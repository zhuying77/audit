# 评审报告 R16：checklist-m1 工单 06 标准检查单受控化（code-review 技能）

评审范围：git diff c9e0a71...HEAD 的代码部分（评审请求见当期 `review-request.md`；差异文件由窗口存 `C:\Users\zkjtAdmin\AppData\Local\Temp\m1-02-window\r16-diff.txt`，2078 行）。两个只读子代理并行，报告逐字落盘如下。

## Standards 轴（规范）

**硬性规范核对**

**AGENTS.md 写作规范**：逐行扫 diff 新增/修改行，`M1（里程碑 1）`、`M2（里程碑 2，计划与执行）`、`ORG（组织）`、`JSON（JavaScript 对象表示法）`、`XML（可扩展标记语言）`、`[SMS]（安全管理体系标记）`（checklist-standard-service.test.ts 用例标题中的 `[SMS]` 为数据标记字面量，注释行已括注）均合规。ITEM-10/11、D1/D12/D13/D14/D23、T4/T5 属编号引用且沿仓库既有惯例，不判。**无硬违规**。

**两份 ADR（架构决策记录）**：纯业务层权限校验（服务端 `requirePermission`，不依赖按钮显隐）、Drizzle（对象关系映射）不写原生 SQL（结构化查询语言）、演示规模内存分页不加索引，均与 ADR-0001/0002 一致。

**导出式整理等价性**（读 `server/utils/publish-service.ts` 全文核对）：`libraryComparedValues`（83—90 行）与被删的内联 `libValues` 七字段逐一相同；`criteriaRowsSignature`（94—96 行）与原 `criteriaSignature` 内联实现逐字一致、filter 顺序不变。等价，无行为变更。

**判断题（坏味道，均非必改）**

1. **Duplicated Code**：`server/utils/checklist-query-service.ts` 的 `getChecklistDetail` 手写「版本清单＋逐版计数」（约 214—250 行），与同文件 `versionSummaries` 重复；建议改为调用后者。
2. **Duplicated Code**：`byNaturalCode` 在 checklist-query-service.ts 与 standard-checklist-service.ts 各一份，建议提共享模块。
3. **Primitive Obsession**：签名口径以中文标签字符串为键，散布于 `COMPARED`、`libraryComparedValues`、`viewOf`（`c.compared['标准要求']` 等），键集无编译期校验；建议共享标签常量类型。
4. **Mysterious Name**：`syncStandardChecklists` 内变量 `created_` 避撞计数器，建议改名 `inserted`。
5. **Speculative Generality（轻）**：`/api/checklists/[id]/versions` 端点无页面调用（注释称供 M2（里程碑 2，计划与执行）），仅端到端覆盖；若非本票验收项宜延后。

**结论：通过。** 无硬违规；导出整理等价；判断题 5 项均为建议，不构成返工条件。

## Spec 轴（规格）

**缺失**：无。十七个复选项均有对应实现与证据；`import.vue` 五处及步骤条第六处文案已改，`app/` 下「自动组」零命中；T5 派生接口、事项清单页、`test/item-library-query.test.ts` 均不在差异中，确未动。

**越界**：无。「不做」清单守住：仅查询与生成接口，无编辑停用；发布事务未挂生成（发布链仅注释与两处整理）；子部分消失未处理；冻结仅落标准种类。

**存疑**（均核实为可接受）：
① `server/utils/publish-service.ts:83-96` 两处整理逐字等价——键序、join、模板串、`'\u0000'` 均与原内联相同，调用方各改一行，其余零改动；
② 路由先后由 `test/e2e-checklist.test.ts:80-89`「静态段不被参数段接走」钉死：status/sync 得 200 且返回本接口形状、`/api/checklists/abc` 得 400，证静态段优先；
③ 取舍③（`server/utils/standard-checklist-service.ts:340`「已生成＝有检查单、有生效版本且内容没变」）与「待生成或需更新」构成对 N 的划分，端到端「需更新 1→生成→回 0」行为自洽，接受；
④ 页面浏览器冒烟未跑、攒人工走查（工单 Comments 已披露），与 `spec.md:172`「实施子代理在隔离库上做无头冒烟」存在已披露的流程偏差，非代码缺陷。

**本轴结论：通过。**

## 结论

- [x] 通过（两轴均无重大发现；判据：规范轴无硬违规、导出整理经两轴独立核对逐字等价，规格轴无缺失无越界、存疑四条均核实可接受）
- [ ] 有条件通过（列必改项）
- [ ] 需返工

计数说明：本票为高风险票（权限＋数据冻结语义），按分级制需两轮——R16「通过」为第一个通过位，R17「通过」即关票。

## Comments

（执行窗口 `sess_96be6d8d` 处置记录，2026-11-26 0:0x）

- 规范轴建议 1（getChecklistDetail 手写版本清单与 versionSummaries 重复）：**采纳**，随本报告同批处置提交（详情的 versions 改用 versionSummaries、生效版本计数从摘要取）。
- 规范轴建议 4（created_ 改名 inserted）：**采纳**，同批处置。
- 规范轴建议 2（byNaturalCode 两文件各一份）：**不采纳，留档**——两处三行、语义各自独立（列表排序与分组排序），提取共享模块的间接成本高于收益。
- 规范轴建议 3（中文标签键无编译期校验）：**留档**——键集源自 `COMPARED` 的 label，量小且有两套测试钉住；改共享常量类型要动 publish-service 已评审代码，收益不成比例。
- 规范轴建议 5（versions 端点无页面调用）：**维持**——票面做法 3 明确列了这个端点（详情含版本清单的另一形态），注释已写明供 M2（里程碑 2，计划与执行）挂执行实例用，属票面要求非投机。
- 规格轴存疑 4（无头冒烟流程偏差）：按运行手册 2026-11-23 用户裁定「验收深度＝typecheck（类型检查）＋测试全过即过、页面走查攒人工抽查」接受；八条冒烟断言清单已在工单 Comments 攒人工走查。
- 处置后窗口验证：typecheck 退出码 0、17 个文件 302 项全过（处置只动内部取值来源与变量名）、真实库一族文件不变。
