# 主干表结构初稿

本文件保留早期局部讨论。项目完整字段及约束已统一至[全业务流程数据库设计](database-design.md)、[字段字典](database-dictionary.md)和[建表参考脚本](database-schema.sql)；后续以完整设计及最新用户确认记录为准。

- 日期：2026-11-23。
- 状态：设计初稿，第 0.1 版；尚未实施。
- 业务依据：[主干对象决策](../agents/decision-log.md#domain-001主干对象关系与执行前版本更新)、[九项简化确认](../agents/decision-log.md#domain-002简化原则与表设计边界)、[领域模型](key-business-objects.md)。
- 目标：先表达检查单、任务执行、评估、问题和整改主链。年度计划、注册期报告、人员权限等外围模块继续沿用其既定需求，分切片细化；本稿不是全系统完整数据库清单。
- 原则：单部门、问题统一期限、根因整体审批、问题整体验证；保留必要来源与历史。

## 1. 已有标准侧表

沿用当前 `server/db/schema.ts` 中的标准版本、专业、子部分、条款、成熟度判据、导入批次及逐条解析结果，不重复建立一套标准主数据。

下列新表引用现有条款的稳定标识。检查单中的标准项引用明确版本条款，自定义项直接保存要求正文；跨版映射按已确认业务后续细化。

## 2. 新增主干表与必要字段

字段名是初稿命名，采用当前数据库的整型内部标识与文本等基本类型。下表省略常规创建、修改时间字段。

| 表 | 作用 | 必要字段草案 | 关键关联与约束 |
| --- | --- | --- | --- |
| `checklist` | 业务检查单的持续身份 | `id`、`name`、`kind`、`status` | 与检查单版本一对多；停用保留历史 |
| `checklist_version` | 一次受控版本 | `id`、`checklist_id`、`revision_no`、`status`、`effective_at`、`approval_data` | 同检查单内版本号唯一；发布后内容受保护 |
| `checklist_item` | 某版本的组成项 | `id`、`checklist_version_id`、`sort_order`、`source_type`、`standard_item_id`、`requirement_text`、`check_instruction` | 标准项引用具体条款；自定义项保留正文；版本内顺序明确 |
| `audit_task` | 一次具体审计活动 | `id`、`plan_entry_id`、`name`、`audited_unit_id`、`audit_type`、`leader_id`、`start_date`、`end_date`、`status` | 来自有效年度安排或已批准专项；上游计划关联在计划切片细化 |
| `checklist_execution` | 任务中的执行单 | `id`、`task_id`、`checklist_id`、`checklist_version_id`、`original_scope_snapshot`、`owner_id`、`scheduled_date`、`first_filled_at`、`first_submitted_at`、`status` | `task_id` 与 `checklist_id` 组合唯一，不能按不同版本重复创建 |
| `assessment` | 一个执行位置及其评估 | `id`、`execution_id`、`item_key`、`source_type`、`standard_item_id`、`source_snapshot`、`assignee_id`、`assessed_on`、`conclusion`、`comment`、`reference_documents`、`actions`、`maturity`、`not_applicable_reason`、`updated_revision` | `execution_id` 与 `item_key` 组合唯一；无结论表示尚未评估；复核通过后锁定 |
| `issue` | 唯一问题及整改总状态 | `id`、`assessment_id`、`number`、`ledger_status`、`discovered_on`、`source_snapshot`、`fact`、`category`、`risk_data`、`department_id`、`responsible_person_id`、`due_on`、`deadline_basis_snapshot`、`root_analysis`、`root_approval_status`、`status`、`closed_at`、`archived_at` | `assessment_id` 唯一，问题编号唯一；统一部门、期限和根因审批状态 |
| `problem_confirmation` | 一问题一确认单 | `id`、`issue_id`、`number`、`content_snapshot`、`content_revision`、`status`、`prepared_by`、`checked_by`、`checked_at`、`signed_by`、`signed_at`、`effective_at` | `issue_id` 唯一；签认绑定对应内容版本；生效后计算问题期限 |
| `root_cause` | 一个根因条目 | `id`、`issue_id`、`sort_order`、`description`、`basis` | 一个问题多个根因；按问题整体审批，批准后禁止增删改 |
| `corrective_action` | 一个措施条目 | `id`、`root_cause_id`、`sort_order`、`action_type`、`description`、`execution_note`、`execution_status` | 每项措施只关联一个根因；由根因追溯问题，部门和完成期限继承问题 |
| `problem_verification` | 一问题一验证单 | `id`、`issue_id`、`confirmation_id`、`number`、`status` | `issue_id` 唯一；确认单必须对应同一问题；不跨问题组单 |
| `verification_record` | 某一次整体验证 | `id`、`verification_id`、`verified_by`、`verified_at`、`method`、`materials_snapshot`、`conclusion`、`comment`、`processing_result` | 一份验证单多个历史记录；结论针对整个问题，不关联单项措施结论 |
| `extension_request` | 问题级延期 | `id`、`issue_id`、`old_due_on`、`requested_due_on`、`reason`、`status`、`requested_by`、`approved_by`、`approved_at` | 一问题可多次申请；批准才更新问题当前期限，保留前后值 |

所有审批、签认和验证人员引用用户身份；问题部门引用组织机构。用户和组织表由基础管理切片统一建立，不在本稿创建重复人员或部门实体。

## 3. 按简单方案合并的内容

- **检查项执行位置与评估放在同一表。** `assessment` 保存当次检查项来源、分工与填写内容；建立空行不等于已填写。这样避免为完全一对一的执行位置再加一张中间表，领域概念仍有区别。
- **根因分析说明与整体审批状态放在问题上。** 多个根因条目放在 `root_cause`，共同继承问题的审批结果；无需每个根因一套审批流程。
- **措施不重复保存责任部门和到期日。** 通过根因关联问题获取当前统一值，防止同一问题下产生互相矛盾的部门或期限。
- **验证只保存问题整体结果。** 不创建逐措施验证表，不自动按措施数量计算关闭结论。
- **统一不适用。** 使用评估结论及理由，不新增本次或公司整体适用层级。

`approval_data`、`root_analysis` 等结构化说明可按现有轻量配置方案保存文本内容；需要唯一性、关联、排序或统计的字段单独保存。具体列类型由实施者按现有数据访问工具落实。

## 4. 必要支持数据

| 支持对象 | 保存内容 | 当前最小实现 |
| --- | --- | --- |
| 业务过程记录 | 对象、动作、操作者、时间、意见、对应版本、必要内容快照 | 一张 `business_event` 表记录提交、复核、退回、签认、延期和版本更新；已提交内容及失败材料可追溯，无需通用流程引擎 |
| 附件 | 文件名、路径、类型、大小、上传人、时间及所属业务对象 | 沿既定本地存储加元数据方案，历史引用保持可用；不建立跨部门证据流转流程 |

`business_event` 的最小字段为 `id`、`object_type`、`object_id`、`action`、`actor_id`、`occurred_at`、`content_revision`、`comment`、`content_snapshot`。业务服务校验关联对象存在且操作有权限，过程记录不替代业务表状态。

附件支持评估、措施及单据材料。验证记录保存当次材料引用及必要快照，后续补材料不得覆盖此前失败时采用的材料。

## 5. 主要约束与写入行为

### 5.1 执行与锁版

1. 重复下发、换版和退回补充始终定位同一 `task_id`、`checklist_id` 对应的实例。
2. 尚未填写的实例自动采用所引用检查单的最新有效版本，保留原发布快照及更新记录。
3. 首次成功保存实质评估内容时记录 `first_filled_at`，整张实例锁定当时版本。只打开页面或创建空评估行不锁版，后续清空填写也不自动解除锁定。
4. 新版发布与保存同时发生时校验客户端采用的版本，版本变化明确提示；不得把按旧版填写的内容静默写到新版检查项。
5. 同任务其他未填写的检查单分别更新；临时追加项按原受控追加规则保留来源，不静默丢失。

### 5.2 提交、复核与入账

1. 填写不符合评估时，按 `assessment_id` 建立或更新唯一草稿问题。
2. 完成有效提交时记录首次提交时间、提交内容快照，将适用草稿问题正式入账，并允许生成各自确认单。该状态转换使用同一提交事务。
3. 首次有效提交计检查完成，退回不扣减，重提不重复计数。组长复核结果记录在执行实例状态及过程记录中，作用于对应提交内容。
4. 复核通过前可退回补充；通过后所有对应评估锁定，当前不提供更正入口。
5. 已签认确认内容与源评估独立保存；在复核前发生源变化时按既有快照保护要求提示差异，不能覆盖签认事实。

草稿问题不作为正式问题台账统计样本，但保留实际发现日期。未入账且来源不再不符合时受控更新草稿状态，不产生另一条正式问题。

### 5.3 整改与关闭

1. 一个问题只有一个责任部门，根因和措施继承该部门。
2. 根因整体提交单位领导审批，退回可修改，批准后根因分析内容及根因条目锁定。
3. 所有措施使用问题的当前统一到期日；按既有十个工作日起算，问题级延期批准后统一更新到期日。
4. 验证单仅针对一个问题，每次验证记录整体通过或不通过。通过则关闭归档，不通过返回整改并保留当次材料。
5. 观察项按既有授权审批后记录不整改理由关闭的路径保留，此类问题可没有措施和验证单。

## 6. 实施边界

以上为表结构和约束设计，不是已完成的迁移。当前标准导入交付继续按其规格与评审推进，不能将本设计草稿视为本轮导入功能的新增验收项。

外键、唯一约束、必要检查约束和服务端状态校验由后续实现共同保证。数据库表数量以实际切片落实为准；不为可能的跨部门协同、批准后更正或逐措施审批预建表。
