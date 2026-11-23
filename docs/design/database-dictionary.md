# 数据库字段字典

日期：2026-11-23。由目标建表参考脚本在内存数据库中解析生成；字段约束以[建表参考脚本](database-schema.sql)为准，业务规则见[全流程设计](database-design.md)。

共 48 张业务及支持表。`id` 为整型稳定标识；日期和时间规则见设计说明。空值表示尚未发生或不适用，不以零值或空字符串冒充业务事实。

## organization：组织与被审计单位

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定标识；主键 |
| `parent_id` | `integer` | 是 | — | 上级组织 |
| `code` | `text` | 否 | — | 组织编码 |
| `name` | `text` | 否 | — | 组织名称 |
| `kind` | `text` | 否 | `'department'` | 公司、部门、站点等分类 |
| `status` | `text` | 否 | `'active'` | 在用状态 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `updated_at` | `text` | 否 | — | 更新时间 |

外键：

- `(parent_id)` → `organization(id)`。

唯一约束：

- `(code)` 唯一。

## app_user：用户与审计员档案

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定人员标识；主键 |
| `organization_id` | `integer` | 否 | — | 所属组织 |
| `account` | `text` | 否 | — | 演示身份账号 |
| `display_name` | `text` | 否 | — | 姓名 |
| `job_title` | `text` | 是 | — | 岗位 |
| `phone` | `text` | 是 | — | 电话 |
| `email` | `text` | 是 | — | 邮件地址，仅档案 |
| `auditor_grade` | `text` | 是 | — | 审计员等级，仅档案 |
| `profile_json` | `text` | 否 | `'{}'` | 其他基本档案 |
| `status` | `text` | 否 | `'active'` | 在岗可用状态 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `updated_at` | `text` | 否 | — | 最后修改时间 |

外键：

- `(organization_id)` → `organization(id)`。

唯一约束：

- `(account)` 唯一。

## role：业务角色与操作权限

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 角色编码 |
| `name` | `text` | 否 | — | 角色名称 |
| `permissions_json` | `text` | 否 | `'[]'` | 菜单及操作权限码集合 |
| `status` | `text` | 否 | `'active'` | 当前业务状态，合法值见建表约束 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `updated_at` | `text` | 否 | — | 最后修改时间 |

唯一约束：

- `(code)` 唯一。

## user_role：用户角色及数据范围授权

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `user_id` | `integer` | 否 | — | 所关联人员 |
| `role_id` | `integer` | 否 | — | 所授权业务角色 |
| `scope_mode` | `text` | 否 | — | 数据范围 |
| `organization_id` | `integer` | 是 | — | 组织范围锚点 |
| `valid_from` | `text` | 否 | — | 生效时间 |
| `valid_until` | `text` | 是 | — | 到期时间，空表示不限定 |
| `status` | `text` | 否 | `'active'` | 当前业务状态，合法值见建表约束 |
| `granted_by` | `integer` | 否 | — | 授权人员 |
| `granted_at` | `text` | 否 | — | 授权时间 |

外键：

- `(granted_by)` → `app_user(id)`。
- `(organization_id)` → `organization(id)`。
- `(role_id)` → `role(id)`。
- `(user_id)` → `app_user(id)`。

## app_setting：轻量配置及其历史版本

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 流程、风险、日历、通知、公司资料等配置编码 |
| `revision_no` | `integer` | 否 | — | 受控修订号 |
| `name` | `text` | 否 | — | 名称 |
| `value_json` | `text` | 否 | — | 经结构校验的配置内容 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `effective_at` | `text` | 是 | — | 生效时间 |
| `created_by` | `integer` | 是 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |

外键：

- `(created_by)` → `app_user(id)`。

唯一约束：

- `(code)` 唯一，条件：`status = 'active'`。
- `(code, revision_no)` 唯一。

## calendar_day：日历例外日期

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `setting_id` | `integer` | 否 | — | 对应日历配置版本 |
| `calendar_date` | `text` | 否 | — | 中国业务日历日期 |
| `is_workday` | `integer` | 否 | — | 休息或补班 |
| `reason` | `text` | 是 | — | 原因 |

外键：

- `(setting_id)` → `app_setting(id)`。

唯一约束：

- `(setting_id, calendar_date)` 唯一。

## stored_file：文件存档元数据

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `storage_path` | `text` | 否 | — | 受控存档根目录内的相对路径 |
| `original_name` | `text` | 否 | — | 原文件名 |
| `media_type` | `text` | 否 | — | 文件媒体类型 |
| `byte_size` | `integer` | 否 | — | 文件字节数 |
| `file_hash` | `text` | 否 | — | 内容哈希，不作为全局唯一键 |
| `uploaded_by` | `integer` | 是 | — | 上传人员 |
| `uploaded_at` | `text` | 否 | — | 上传时间 |
| `retention_until` | `text` | 是 | — | 最早可受控处置日期，不自动删除 |
| `status` | `text` | 否 | `'available'` | 当前业务状态，合法值见建表约束 |

外键：

- `(uploaded_by)` → `app_user(id)`。

唯一约束：

- `(storage_path)` 唯一。

## app_meta：现有迁移链验证及轻量元信息

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `key` | `text` | 否 | — | 元信息键；主键 |
| `value` | `text` | 是 | — | 元信息值 |

唯一约束：

- `(key)` 唯一。

## standard_version：标准版本

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 版本显示编码 |
| `name` | `text` | 否 | — | 名称 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |

唯一约束：

- `(code)` 唯一。

## standard_discipline：专业字典

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `name` | `text` | 否 | — | 名称 |
| `not_applicable` | `integer` | 否 | `0` | 当前公司专业适用配置 |

唯一约束：

- `(code)` 唯一。

## standard_subsection：标准子部分

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `discipline_code` | `text` | 否 | — | 所属专业编码 |
| `version_code` | `text` | 否 | — | 标准版本显示编码 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `title` | `text` | 否 | — | 通知标题或子部分标题 |

外键：

- `(version_code)` → `standard_version(code)`。
- `(discipline_code)` → `standard_discipline(code)`。

唯一约束：

- `(version_code, discipline_code, code)` 唯一。

## import_batch：标准导入批次

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `file_name` | `text` | 否 | — | 导入原文件名 |
| `file_hash` | `text` | 否 | — | 保持现有文件级重复识别 |
| `version_code` | `text` | 否 | — | 导入时标准版本可尚未发布，不设版本外键 |
| `importer` | `text` | 否 | `'演示账号'` | 保留原显示姓名 |
| `import_time` | `text` | 否 | — | 导入发生时间 |
| `status` | `text` | 否 | `'parsed'` | 当前业务状态，合法值见建表约束 |
| `upload_path` | `text` | 否 | — | 兼容已有存档定位字段 |
| `stats_json` | `text` | 否 | `'{}'` | 解析统计及摘要 |
| `importer_user_id` | `integer` | 是 | — | 身份体系接入后补充 |
| `cross_check_json` | `text` | 是 | — | 条款号交叉校验的文件引用、结果及版本差异 |
| `publish_time` | `text` | 是 | — | 发布时间（T4 已落地命名；原设计名 published_at 弃用） |
| `publish_residual_ack` | `integer` | 是 | — | 发布时「已知悉未识别残余」勾选留痕（T4 已落地，D4） |

外键：

- `(importer_user_id)` → `app_user(id)`。

唯一约束：

- `(file_hash)` 唯一。

## import_item_result：逐条解析及人工校核

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `batch_id` | `integer` | 否 | — | 所属标准导入批次 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `subsection_code` | `text` | 否 | — | 所属子部分编码 |
| `confidence` | `text` | 否 | `'ok'` | 解析质量分类标记 |
| `parsed_json` | `text` | 否 | — | 不可覆盖的解析原值 |
| `revised_json` | `text` | 是 | — | 人工校核修正后的值 |
| `source_json` | `text` | 否 | `'[]'` | 源文段落内容 |
| `residual_dispositions_json` | `text` | 否 | `'[]'` | 未识别残余的处置及理由 |
| `has_annex` | `integer` | 否 | `0` | 源条款是否包含图片或嵌入对象 |
| `review_status` | `text` | 否 | `'pending'` | 校核或复核状态，依所属表区分 |
| `reviewer` | `text` | 是 | — | 原校核人员显示姓名 |
| `reviewed_at` | `text` | 是 | — | 校核或复核时间 |
| `reviewer_user_id` | `integer` | 是 | — | 关联校核人员身份 |

外键：

- `(reviewer_user_id)` → `app_user(id)`。
- `(batch_id)` → `import_batch(id)`。

## audit_item：标准条款

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `version_code` | `text` | 否 | — | 标准版本显示编码 |
| `discipline_code` | `text` | 否 | — | 所属专业编码 |
| `subsection_code` | `text` | 否 | — | 所属子部分编码 |
| `text_en` | `text` | 否 | — | 标准英文正文 |
| `text_zh` | `text` | 是 | — | 标准中文正文，可待翻译 |
| `translation_status` | `text` | 否 | `'pending'` | 中文翻译状态 |
| `nature` | `text` | 否 | — | 沿用现有强制或建议性质编码 |
| `markers_json` | `text` | 否 | `'[]'` | 标准标记集合 |
| `actions_json` | `text` | 否 | `'[]'` | 标准条款的审计行动要求 |
| `guidance` | `text` | 是 | — | 标准指导材料 |
| `maturity_desired` | `text` | 是 | — | 成熟度期望结果 |
| `maturity_suitability` | `text` | 是 | — | 成熟度适用性考虑 |
| `source_result_id` | `integer` | 是 | — | 追溯校核结果及批次原件 |

外键：

- `(version_code, discipline_code, subsection_code)` → `standard_subsection(version_code, discipline_code, code)`。
- `(source_result_id)` → `import_item_result(id)`。
- `(discipline_code)` → `standard_discipline(code)`。
- `(version_code)` → `standard_version(code)`。

唯一约束：

- `(code, version_code)` 唯一。
- `(source_result_id)` 唯一。

## maturity_criteria：标准成熟度判据

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `item_code` | `text` | 否 | — | 对应标准条款的显示编码 |
| `version_code` | `text` | 否 | — | 标准版本显示编码 |
| `tier_level` | `text` | 否 | — | 成熟度判据档位 |
| `seq` | `text` | 否 | — | 档内判据显示序号 |
| `text` | `text` | 否 | — | 判据正文 |
| `sort_order` | `integer` | 否 | `0` | 显示或执行顺序 |

外键：

- `(item_code, version_code)` → `audit_item(code, version_code)`。

唯一约束：

- `(item_code, version_code, tier_level, seq)` 唯一。

## standard_item_mapping：经人工确认的新旧条款映射

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `source_item_id` | `integer` | 否 | — | 旧版来源条款 |
| `target_item_id` | `integer` | 否 | — | 新版目标条款 |
| `change_kind` | `text` | 否 | — | 要求不变或实质变化的映射分类 |
| `allow_reuse` | `integer` | 否 | `0` | 是否允许沿用原有效评估 |
| `basis` | `text` | 否 | — | 依据或证明说明 |
| `confirmed_by` | `integer` | 否 | — | 人工映射确认人员 |
| `confirmed_at` | `text` | 否 | — | 人工映射确认时间 |

外键：

- `(confirmed_by)` → `app_user(id)`。
- `(target_item_id)` → `audit_item(id)`。
- `(source_item_id)` → `audit_item(id)`。

唯一约束：

- `(source_item_id, target_item_id)` 唯一。

## auditor_authorization：整专业授权

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `user_id` | `integer` | 否 | — | 所关联人员 |
| `discipline_code` | `text` | 否 | — | 所属专业编码 |
| `valid_from` | `text` | 否 | — | 有效期开始 |
| `valid_until` | `text` | 否 | — | 有效期结束 |
| `status` | `text` | 否 | `'active'` | 当前业务状态，合法值见建表约束 |
| `basis` | `text` | 否 | — | 依据或证明说明 |
| `certificate_file_id` | `integer` | 是 | — | 证书存档文件 |
| `granted_by` | `integer` | 否 | — | 授权人员 |
| `granted_at` | `text` | 否 | — | 授权时间 |

外键：

- `(granted_by)` → `app_user(id)`。
- `(certificate_file_id)` → `stored_file(id)`。
- `(discipline_code)` → `standard_discipline(code)`。
- `(user_id)` → `app_user(id)`。

## auditor_training：培训与证书档案

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `user_id` | `integer` | 否 | — | 所关联人员 |
| `course_name` | `text` | 否 | — | 培训课程名称 |
| `institution` | `text` | 是 | — | 培训机构 |
| `trained_on` | `text` | 否 | — | 培训日期 |
| `result` | `text` | 是 | — | 培训考核结果或操作结果，依所属表区分 |
| `certificate_no` | `text` | 是 | — | 证书编号 |
| `valid_until` | `text` | 是 | — | 有效期结束 |
| `certificate_file_id` | `integer` | 是 | — | 证书存档文件 |
| `notes` | `text` | 是 | — | 档案备注 |
| `created_at` | `text` | 否 | — | 创建时间 |

外键：

- `(certificate_file_id)` → `stored_file(id)`。
- `(user_id)` → `app_user(id)`。

## checklist_template：检查单模板版本

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 同一模板的持续编码 |
| `revision_no` | `integer` | 否 | — | 受控修订号 |
| `name` | `text` | 否 | — | 名称 |
| `kind` | `text` | 否 | — | 业务分类 |
| `content_json` | `text` | 否 | — | 组成项、来源版本、说明及字段配置 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `applicable_scope_json` | `text` | 否 | `'{}'` | 适用范围配置 |
| `source_file_id` | `integer` | 是 | — | 模板来源文件 |
| `created_by` | `integer` | 否 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `published_at` | `text` | 是 | — | 发布时间 |

外键：

- `(created_by)` → `app_user(id)`。
- `(source_file_id)` → `stored_file(id)`。

唯一约束：

- `(code)` 唯一，条件：`status = 'published'`。
- `(code, revision_no)` 唯一。

## checklist：业务检查单身份

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `name` | `text` | 否 | — | 名称 |
| `kind` | `text` | 否 | — | 业务分类 |
| `source_template_id` | `integer` | 是 | — | 衍生来源，后续独立维护 |
| `auto_group_key` | `text` | 是 | — | 自动组标准单的稳定专业和子部分分组键 |
| `status` | `text` | 否 | `'active'` | 当前业务状态，合法值见建表约束 |
| `created_by` | `integer` | 是 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `updated_at` | `text` | 否 | — | 最后修改时间 |

外键：

- `(created_by)` → `app_user(id)`。
- `(source_template_id)` → `checklist_template(id)`。

唯一约束：

- `(auto_group_key)` 唯一。
- `(code)` 唯一。

## checklist_version：受控检查单版本

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `checklist_id` | `integer` | 否 | — | 业务检查单持续身份 |
| `revision_no` | `integer` | 否 | — | 受控修订号 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `applicable_scope_json` | `text` | 否 | `'{}'` | 适用范围配置 |
| `field_config_json` | `text` | 否 | `'{}'` | 自定义字段配置 |
| `workflow_snapshot_json` | `text` | 否 | `'{}'` | 当次采用的流程配置快照 |
| `created_by` | `integer` | 是 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `submitted_at` | `text` | 是 | — | 提交时间 |
| `effective_at` | `text` | 是 | — | 生效时间 |

外键：

- `(created_by)` → `app_user(id)`。
- `(checklist_id)` → `checklist(id)`。

唯一约束：

- `(checklist_id)` 唯一，条件：`status = 'effective'`。
- `(id, checklist_id)` 唯一。
- `(checklist_id, revision_no)` 唯一。

## checklist_item：检查单版本组成项

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `checklist_version_id` | `integer` | 否 | — | 具体业务检查单版本 |
| `item_key` | `text` | 否 | — | 同一检查单跨修订可匹配的组成项键 |
| `sort_order` | `integer` | 否 | — | 显示或执行顺序 |
| `source_type` | `text` | 否 | — | 来源分类 |
| `standard_item_id` | `integer` | 是 | — | 具体版本的标准条款 |
| `requirement_text` | `text` | 是 | — | 自定义要求正文 |
| `requirement_text_en` | `text` | 是 | — | 自定义检查要求英文内容 |
| `check_instruction` | `text` | 是 | — | 检查说明 |

外键：

- `(standard_item_id)` → `audit_item(id)`。
- `(checklist_version_id)` → `checklist_version(id)`。

唯一约束：

- `(checklist_version_id, item_key)` 唯一。

## audit_plan_batch：年度计划整批编制审批发布

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `plan_year` | `integer` | 否 | — | 计划年度 |
| `name` | `text` | 否 | — | 名称 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `revision_no` | `integer` | 否 | `1` | 受控修订号 |
| `workflow_snapshot_json` | `text` | 否 | `'{}'` | 当次采用的流程配置快照 |
| `published_snapshot_json` | `text` | 是 | — | 年度批次发布时的整批内容快照 |
| `created_by` | `integer` | 否 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `published_at` | `text` | 是 | — | 发布时间 |

外键：

- `(created_by)` → `app_user(id)`。

唯一约束：

- `(code)` 唯一。

## audit_plan_entry：年度条目及专项立项

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `batch_id` | `integer` | 是 | — | 所属年度计划批次 |
| `source_type` | `text` | 否 | — | 来源分类 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `name` | `text` | 否 | — | 名称 |
| `audited_unit_id` | `integer` | 否 | — | 被审计单位 |
| `audit_type` | `text` | 否 | — | 审计类型编码：FA 全面、SA 系统、SP 专项、AO 航站外委、AI 驻站机构 |
| `discipline_codes_json` | `text` | 否 | `'[]'` | 计划专业范围 |
| `planned_month_from` | `text` | 否 | — | 计划开始月份 |
| `planned_month_until` | `text` | 否 | — | 计划结束月份 |
| `proposed_leader_id` | `integer` | 是 | — | 年度拟派组长 |
| `background` | `text` | 是 | — | 立项背景及目的 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `published_scope_json` | `text` | 是 | — | 该计划安排原发布或立项批准时的范围快照 |
| `workflow_snapshot_json` | `text` | 否 | `'{}'` | 当次采用的流程配置快照 |
| `created_by` | `integer` | 否 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `approved_at` | `text` | 是 | — | 批准时间 |

外键：

- `(created_by)` → `app_user(id)`。
- `(proposed_leader_id)` → `app_user(id)`。
- `(audited_unit_id)` → `organization(id)`。
- `(batch_id)` → `audit_plan_batch(id)`。

唯一约束：

- `(code)` 唯一。

## plan_checklist：计划预挂及有效检查范围

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `plan_entry_id` | `integer` | 否 | — | 对应的同源计划安排 |
| `template_id` | `integer` | 是 | — | 所引用模板的具体版本 |
| `checklist_id` | `integer` | 是 | — | 业务检查单持续身份 |
| `checklist_version_id` | `integer` | 是 | — | 具体业务检查单版本 |
| `original_selection_json` | `text` | 否 | — | 原发布选择内容，自动更新不覆盖 |
| `status` | `text` | 否 | `'active'` | 当前业务状态，合法值见建表约束 |
| `created_at` | `text` | 否 | — | 创建时间 |

外键：

- `(checklist_version_id, checklist_id)` → `checklist_version(id, checklist_id)`。
- `(checklist_id)` → `checklist(id)`。
- `(template_id)` → `checklist_template(id)`。
- `(plan_entry_id)` → `audit_plan_entry(id)`。

唯一约束：

- `(plan_entry_id, template_id)` 唯一，条件：`checklist_id is null`。
- `(plan_entry_id, checklist_id)` 唯一，条件：`checklist_id is not null`。

## plan_change：已发布计划受控变更

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `plan_entry_id` | `integer` | 否 | — | 对应的同源计划安排 |
| `change_type` | `text` | 否 | — | 调整、调减或其他变更 |
| `reason` | `text` | 否 | — | 原因 |
| `before_snapshot_json` | `text` | 否 | — | 变更前内容 |
| `after_snapshot_json` | `text` | 否 | — | 申请变更后内容 |
| `workflow_snapshot_json` | `text` | 否 | `'{}'` | 当次采用的流程配置快照 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `requested_by` | `integer` | 否 | — | 申请人员 |
| `requested_at` | `text` | 否 | — | 申请时间 |
| `approved_by` | `integer` | 是 | — | 批准人员 |
| `approved_at` | `text` | 是 | — | 批准时间 |
| `applied_at` | `text` | 是 | — | 批准变更实际应用时间 |

外键：

- `(approved_by)` → `app_user(id)`。
- `(requested_by)` → `app_user(id)`。
- `(plan_entry_id)` → `audit_plan_entry(id)`。

## audit_task：月度排期及一次审计任务

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `plan_entry_id` | `integer` | 否 | — | 当前简单方案一条安排形成一个任务 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `name` | `text` | 否 | — | 名称 |
| `leader_id` | `integer` | 是 | — | 任务组长 |
| `start_date` | `text` | 是 | — | 任务开始日期 |
| `end_date` | `text` | 是 | — | 任务结束日期 |
| `preparation_json` | `text` | 否 | `'{}'` | 审前准备事项 |
| `status` | `text` | 否 | `'preparing'` | 当前业务状态，合法值见建表约束 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `dispatched_at` | `text` | 是 | — | 下发时间 |

外键：

- `(leader_id)` → `app_user(id)`。
- `(plan_entry_id)` → `audit_plan_entry(id)`。

唯一约束：

- `(code)` 唯一。
- `(plan_entry_id)` 唯一。

## task_member：任务成员及参与业绩

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `task_id` | `integer` | 否 | — | 所属审计任务 |
| `user_id` | `integer` | 否 | — | 所关联人员 |
| `roles_json` | `text` | 否 | `'[]'` | 该人员在任务中的业务角色 |
| `performance_json` | `text` | 否 | `'{}'` | 工作评价和表现，实际工作量从执行记录计算 |
| `evaluated_by` | `integer` | 是 | — | 任务业绩评价人员 |
| `evaluated_at` | `text` | 是 | — | 任务业绩评价时间 |

外键：

- `(evaluated_by)` → `app_user(id)`。
- `(user_id)` → `app_user(id)`。
- `(task_id)` → `audit_task(id)`。

唯一约束：

- `(task_id, user_id)` 唯一。

## checklist_execution：同任务同检查单唯一执行实例

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `task_id` | `integer` | 否 | — | 所属审计任务 |
| `plan_checklist_id` | `integer` | 否 | — | 来源计划范围选择记录 |
| `checklist_id` | `integer` | 否 | — | 业务检查单持续身份 |
| `checklist_version_id` | `integer` | 否 | — | 具体业务检查单版本 |
| `owner_id` | `integer` | 否 | — | 检查单负责人 |
| `scheduled_date` | `text` | 是 | — | 检查单排期日期 |
| `original_scope_snapshot_json` | `text` | 否 | — | 首次下发范围及来源版本快照，后续更新不覆盖 |
| `status` | `text` | 否 | `'not_started'` | 当前业务状态，合法值见建表约束 |
| `scope_status` | `text` | 否 | `'active'` | 有效或批准调减的范围状态 |
| `first_filled_at` | `text` | 是 | — | 首次成功保存实质填写的时间 |
| `first_submitted_at` | `text` | 是 | — | 首次有效提交时间，完成统计依据 |
| `dispatched_at` | `text` | 否 | — | 下发时间 |
| `updated_revision` | `integer` | 否 | `1` | 并发校验修订号 |

外键：

- `(checklist_version_id, checklist_id)` → `checklist_version(id, checklist_id)`。
- `(owner_id)` → `app_user(id)`。
- `(checklist_id)` → `checklist(id)`。
- `(plan_checklist_id)` → `plan_checklist(id)`。
- `(task_id)` → `audit_task(id)`。

唯一约束：

- `(task_id, checklist_id)` 唯一。
- `(plan_checklist_id)` 唯一。

## assessment：执行检查项、分工与评估

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `execution_id` | `integer` | 否 | — | 所属检查单执行实例 |
| `item_key` | `text` | 否 | — | 组成项或执行位置的稳定键 |
| `checklist_item_id` | `integer` | 是 | — | 对应版本中的组成项 |
| `source_type` | `text` | 否 | — | 来源分类 |
| `standard_item_id` | `integer` | 是 | — | 具体版本的标准条款 |
| `source_snapshot_json` | `text` | 否 | — | 来源内容及版本快照 |
| `sort_order` | `integer` | 否 | — | 显示或执行顺序 |
| `is_active` | `integer` | 否 | `1` | 是否属于当前执行范围 |
| `assignee_id` | `integer` | 否 | — | 该检查项实际分工人员 |
| `assessed_on` | `text` | 是 | — | 实际评估日期，不以提交日冒充 |
| `conclusion` | `text` | 是 | — | 评估结论或验证整体结论，依所属表区分 |
| `comment` | `text` | 是 | — | 补充说明或办理意见 |
| `reference_documents_json` | `text` | 否 | `'[]'` | 评估采用的参考文件名称、版本及章节 |
| `actions_json` | `text` | 否 | `'[]'` | 标准审计行动要求或实际行动记录，依所属表区分 |
| `maturity_json` | `text` | 是 | — | 判据记录、人工档位及支撑说明 |
| `not_applicable_reason` | `text` | 是 | — | 统一不适用理由 |
| `appended_by` | `integer` | 是 | — | 临时项追加人员 |
| `appended_at` | `text` | 是 | — | 临时项追加时间 |
| `append_reason` | `text` | 是 | — | 临时项追加依据 |
| `first_filled_at` | `text` | 是 | — | 首次成功保存实质填写的时间 |
| `updated_by` | `integer` | 是 | — | 最后修改人员 |
| `updated_at` | `text` | 否 | — | 最后修改时间 |
| `updated_revision` | `integer` | 否 | `1` | 并发校验修订号 |

外键：

- `(updated_by)` → `app_user(id)`。
- `(appended_by)` → `app_user(id)`。
- `(assignee_id)` → `app_user(id)`。
- `(standard_item_id)` → `audit_item(id)`。
- `(checklist_item_id)` → `checklist_item(id)`。
- `(execution_id)` → `checklist_execution(id)`。

唯一约束：

- `(execution_id, item_key)` 唯一。

## execution_submission：历次提交及组长复核

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `execution_id` | `integer` | 否 | — | 所属检查单执行实例 |
| `submission_no` | `integer` | 否 | — | 本实例第几次提交 |
| `content_snapshot_json` | `text` | 否 | — | 提交范围、评估内容与每条修订号 |
| `submitted_by` | `integer` | 否 | — | 提交人员 |
| `submitted_at` | `text` | 否 | — | 提交时间 |
| `review_status` | `text` | 否 | `'pending'` | 校核或复核状态，依所属表区分 |
| `reviewed_by` | `integer` | 是 | — | 复核人员 |
| `reviewed_at` | `text` | 是 | — | 校核或复核时间 |
| `review_comment` | `text` | 是 | — | 复核意见 |

外键：

- `(reviewed_by)` → `app_user(id)`。
- `(submitted_by)` → `app_user(id)`。
- `(execution_id)` → `checklist_execution(id)`。

唯一约束：

- `(execution_id)` 唯一，条件：`review_status = 'approved'`。
- `(execution_id)` 唯一，条件：`review_status = 'pending'`。
- `(execution_id, submission_no)` 唯一。

## offline_transfer：简单离线文件往返

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `execution_id` | `integer` | 否 | — | 所属检查单执行实例 |
| `transfer_key` | `text` | 否 | — | 离线往返唯一标识 |
| `structure_version` | `integer` | 否 | `1` | 离线文件结构版本 |
| `baseline_snapshot_json` | `text` | 否 | — | 实例版本、逐项修订与人员范围 |
| `export_file_id` | `integer` | 是 | — | 导出存档文件 |
| `exported_by` | `integer` | 否 | — | 离线导出人员 |
| `exported_at` | `text` | 否 | — | 离线导出时间 |
| `return_file_id` | `integer` | 是 | — | 离线回传文件 |
| `returned_hash` | `text` | 是 | — | 回传文件内容哈希 |
| `returned_by` | `integer` | 是 | — | 回传操作人员 |
| `returned_at` | `text` | 是 | — | 回传时间 |
| `status` | `text` | 否 | `'exported'` | 当前业务状态，合法值见建表约束 |
| `result_json` | `text` | 否 | `'{}'` | 采用、冲突、拒绝记录及原因 |

外键：

- `(returned_by)` → `app_user(id)`。
- `(return_file_id)` → `stored_file(id)`。
- `(exported_by)` → `app_user(id)`。
- `(export_file_id)` → `stored_file(id)`。
- `(execution_id)` → `checklist_execution(id)`。

唯一约束：

- `(execution_id, returned_hash)` 唯一，条件：`returned_hash is not null and status = 'imported'`。
- `(transfer_key)` 唯一。

## issue：问题台账与整改总状态

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `assessment_id` | `integer` | 否 | — | 来源评估记录 |
| `number` | `text` | 否 | — | 唯一业务编号 |
| `ledger_status` | `text` | 否 | `'draft'` | 草稿、正式入账或撤销分类 |
| `registered_at` | `text` | 是 | — | 正式入账时间 |
| `discovered_on` | `text` | 否 | — | 实际发现日期 |
| `source_snapshot_json` | `text` | 否 | — | 来源内容及版本快照 |
| `fact` | `text` | 是 | — | 草稿可未填完整，正式入账必须有事实 |
| `category` | `text` | 是 | — | 发现项或观察项类别 |
| `original_category` | `text` | 是 | — | 问题最初类别 |
| `severity` | `integer` | 是 | — | 严重度一至五 |
| `likelihood` | `integer` | 是 | — | 可能性一至五 |
| `risk_value` | `integer` | 是 | — | 严重度与可能性的乘积 |
| `automatic_risk_level` | `integer` | 是 | — | 按当时矩阵计算的等级 |
| `adjusted_risk_level` | `integer` | 是 | — | 人工受控调整后的等级 |
| `risk_adjustment_reason` | `text` | 是 | — | 人工风险调整理由 |
| `risk_adjusted_by` | `integer` | 是 | — | 风险等级人工调整人员 |
| `risk_adjusted_at` | `text` | 是 | — | 风险等级人工调整时间 |
| `risk_rule_snapshot_json` | `text` | 是 | — | 当时风险矩阵及配置快照 |
| `department_id` | `integer` | 是 | — | 问题唯一责任部门 |
| `responsible_person_id` | `integer` | 是 | — | 同一责任部门内的整改责任人 |
| `discovered_by` | `integer` | 否 | — | 原发现审计员，默认验证人 |
| `due_on` | `text` | 是 | — | 问题当前批准的统一完成日期 |
| `original_due_on` | `text` | 是 | — | 确认生效后首次计算的完成日期 |
| `deadline_basis_snapshot_json` | `text` | 是 | — | 起算日、日历版本及实际采用工作日清单 |
| `root_analysis_json` | `text` | 否 | `'{}'` | 根因分析方法、过程及支撑材料 |
| `root_approval_status` | `text` | 否 | `'draft'` | 同一问题全部根因的整体审批状态 |
| `root_submitted_by` | `integer` | 是 | — | 根因整体提交人员 |
| `root_submitted_at` | `text` | 是 | — | 根因整体提交时间 |
| `root_approved_by` | `integer` | 是 | — | 根因整体审批人员 |
| `root_approved_at` | `text` | 是 | — | 根因整体批准时间，批准后锁定 |
| `root_approval_comment` | `text` | 是 | — | 根因审批意见 |
| `observation_disposition` | `text` | 是 | — | 观察项不整改、自愿整改或升级的决定 |
| `disposition_reason` | `text` | 是 | — | 观察项处置理由或升级理由 |
| `disposition_by` | `integer` | 是 | — | 处置决定人员 |
| `disposition_at` | `text` | 是 | — | 处置决定时间 |
| `status` | `text` | 否 | `'awaiting_confirmation'` | 当前业务状态，合法值见建表约束 |
| `closed_at` | `text` | 是 | — | 问题关闭时间 |
| `archived_at` | `text` | 是 | — | 问题归档时间 |
| `retention_until` | `text` | 是 | — | 自关闭归档日起至少三年的最早受控处置日期 |
| `archive_snapshot_json` | `text` | 是 | — | 归档时的全过程内容和文件引用快照 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `updated_at` | `text` | 否 | — | 最后修改时间 |
| `updated_revision` | `integer` | 否 | `1` | 并发校验修订号 |

外键：

- `(disposition_by)` → `app_user(id)`。
- `(root_approved_by)` → `app_user(id)`。
- `(root_submitted_by)` → `app_user(id)`。
- `(discovered_by)` → `app_user(id)`。
- `(responsible_person_id)` → `app_user(id)`。
- `(department_id)` → `organization(id)`。
- `(risk_adjusted_by)` → `app_user(id)`。
- `(assessment_id)` → `assessment(id)`。

唯一约束：

- `(number)` 唯一。
- `(assessment_id)` 唯一。

## problem_confirmation：一问题一确认单

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `issue_id` | `integer` | 否 | — | 所属审计问题 |
| `number` | `text` | 否 | — | 唯一业务编号 |
| `content_snapshot_json` | `text` | 否 | — | 当次内容快照 |
| `content_revision` | `integer` | 否 | `1` | 对应业务内容版本 |
| `workflow_snapshot_json` | `text` | 否 | `'{}'` | 当次采用的流程配置快照 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `prepared_by` | `integer` | 否 | — | 确认单编制人员 |
| `prepared_at` | `text` | 否 | — | 确认单编制时间 |
| `checked_by` | `integer` | 是 | — | 责任单位接口人 |
| `checked_at` | `text` | 是 | — | 接口人核对时间 |
| `signed_by` | `integer` | 是 | — | 责任单位领导签认人员 |
| `signed_at` | `text` | 是 | — | 领导签认时间 |
| `signer_snapshot_json` | `text` | 是 | — | 当时姓名、单位、授权及所签内容版本 |
| `effective_at` | `text` | 是 | — | 生效时间 |

外键：

- `(signed_by)` → `app_user(id)`。
- `(checked_by)` → `app_user(id)`。
- `(prepared_by)` → `app_user(id)`。
- `(issue_id)` → `issue(id)`。

唯一约束：

- `(id, issue_id)` 唯一。
- `(number)` 唯一。
- `(issue_id)` 唯一。

## root_cause：多个根因，按问题整体审批

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `issue_id` | `integer` | 否 | — | 所属审计问题 |
| `sort_order` | `integer` | 否 | — | 显示或执行顺序 |
| `description` | `text` | 否 | — | 内容描述 |
| `basis` | `text` | 是 | — | 依据或证明说明 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `updated_at` | `text` | 否 | — | 最后修改时间 |

外键：

- `(issue_id)` → `issue(id)`。

## corrective_action：单一根因下的措施

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `root_cause_id` | `integer` | 否 | — | 所属唯一根因 |
| `sort_order` | `integer` | 否 | — | 显示或执行顺序 |
| `action_type` | `text` | 否 | — | 纠正或预防措施分类 |
| `description` | `text` | 否 | — | 内容描述 |
| `execution_status` | `text` | 否 | `'planned'` | 措施实际执行状态 |
| `execution_note` | `text` | 是 | — | 措施完成情况说明 |
| `completed_at` | `text` | 是 | — | 实际执行完成时间，不是独立计划期限 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `updated_at` | `text` | 否 | — | 最后修改时间 |

外键：

- `(root_cause_id)` → `root_cause(id)`。

## problem_verification：一问题一验证单

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `issue_id` | `integer` | 否 | — | 所属审计问题 |
| `confirmation_id` | `integer` | 否 | — | 同问题现场确认单 |
| `number` | `text` | 否 | — | 唯一业务编号 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `created_by` | `integer` | 否 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |

外键：

- `(confirmation_id, issue_id)` → `problem_confirmation(id, issue_id)`。
- `(created_by)` → `app_user(id)`。
- `(issue_id)` → `issue(id)`。

唯一约束：

- `(number)` 唯一。
- `(confirmation_id)` 唯一。
- `(issue_id)` 唯一。

## verification_record：一次问题整体验证记录

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `verification_id` | `integer` | 否 | — | 所属问题验证单 |
| `attempt_no` | `integer` | 否 | — | 同验证单第几次验证 |
| `materials_snapshot_json` | `text` | 否 | — | 本次采用的根因、措施、证据及期限快照 |
| `submitted_by` | `integer` | 否 | — | 提交人员 |
| `submitted_at` | `text` | 否 | — | 提交时间 |
| `verified_by` | `integer` | 是 | — | 本次验证人员 |
| `verified_at` | `text` | 是 | — | 本次验证时间 |
| `method` | `text` | 是 | — | 现场验证或文件审核方式 |
| `conclusion` | `text` | 是 | — | 评估结论或验证整体结论，依所属表区分 |
| `comment` | `text` | 是 | — | 补充说明或办理意见 |
| `processing_result` | `text` | 是 | — | 验证关闭或退回结果 |

外键：

- `(verified_by)` → `app_user(id)`。
- `(submitted_by)` → `app_user(id)`。
- `(verification_id)` → `problem_verification(id)`。

唯一约束：

- `(verification_id)` 唯一，条件：`conclusion is null`。
- `(verification_id, attempt_no)` 唯一。

## extension_request：统一问题期限的逐次延期

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `issue_id` | `integer` | 否 | — | 所属审计问题 |
| `old_due_on` | `text` | 否 | — | 申请时的现行完成日期 |
| `requested_due_on` | `text` | 否 | — | 本次申请的新完成日期 |
| `reason` | `text` | 否 | — | 原因 |
| `status` | `text` | 否 | `'submitted'` | 当前业务状态，合法值见建表约束 |
| `requested_by` | `integer` | 否 | — | 申请人员 |
| `requested_at` | `text` | 否 | — | 申请时间 |
| `approved_by` | `integer` | 是 | — | 批准人员 |
| `approved_at` | `text` | 是 | — | 批准时间 |
| `approval_comment` | `text` | 是 | — | 延期审批意见 |

外键：

- `(approved_by)` → `app_user(id)`。
- `(requested_by)` → `app_user(id)`。
- `(issue_id)` → `issue(id)`。

唯一约束：

- `(issue_id)` 唯一，条件：`status = 'submitted'`。

## registration_period：二十四个月注册期及汇编范围

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `name` | `text` | 否 | — | 名称 |
| `starts_on` | `text` | 否 | — | 注册期起始日期 |
| `ends_on` | `text` | 否 | — | 注册期结束日期 |
| `standard_version_id` | `integer` | 否 | — | 所采用目标标准版本 |
| `scope_json` | `text` | 否 | `'{}'` | 专业及条款范围配置，不增加不适用层级 |
| `company_info_json` | `text` | 否 | `'{}'` | 当前公司及运行资料 |
| `status` | `text` | 否 | `'active'` | 当前业务状态，合法值见建表约束 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `updated_at` | `text` | 否 | — | 最后修改时间 |

外键：

- `(standard_version_id)` → `standard_version(id)`。

唯一约束：

- `(code)` 唯一。

## report_template：报告模板版本

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `code` | `text` | 否 | — | 业务或条款显示编码 |
| `revision_no` | `integer` | 否 | — | 受控修订号 |
| `report_type` | `text` | 否 | — | 注册期符合性报告或任务审计报告 |
| `name` | `text` | 否 | — | 名称 |
| `content_json` | `text` | 否 | — | 章节、版式和基础必填规则 |
| `applicable_standard_version_id` | `integer` | 是 | — | 模板适用标准版本 |
| `source_file_id` | `integer` | 是 | — | 模板来源文件 |
| `validation_note` | `text` | 是 | — | 内部校核说明，不冒充外部格式认证 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `created_by` | `integer` | 否 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `published_at` | `text` | 是 | — | 发布时间 |

外键：

- `(created_by)` → `app_user(id)`。
- `(source_file_id)` → `stored_file(id)`。
- `(applicable_standard_version_id)` → `standard_version(id)`。

唯一约束：

- `(code)` 唯一，条件：`status = 'published'`。
- `(id, report_type)` 唯一。
- `(code, revision_no)` 唯一。

## audit_report：两类报告及其逐次修订

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 一行代表一份报告的一个修订；主键 |
| `report_type` | `text` | 否 | — | 注册期符合性报告或任务审计报告 |
| `registration_period_id` | `integer` | 是 | — | 所属注册期 |
| `task_id` | `integer` | 是 | — | 所属审计任务 |
| `revision_no` | `integer` | 否 | — | 受控修订号 |
| `name` | `text` | 否 | — | 名称 |
| `language` | `text` | 否 | — | 报告语言，与界面语言分开 |
| `template_id` | `integer` | 否 | — | 所引用模板的具体版本 |
| `template_snapshot_json` | `text` | 否 | — | 当时采用的模板内容快照 |
| `assessment_cutoff_on` | `text` | 否 | — | 评估取数截止日期 |
| `issue_state_captured_at` | `text` | 否 | — | 与评估截止日分别表示 |
| `selection_parameters_json` | `text` | 否 | — | 当时注册期起止、目标标准版本、范围及取数参数 |
| `selection_trace_json` | `text` | 否 | `'{}'` | 候选、排除原因及映射依据 |
| `source_fingerprint` | `text` | 是 | — | 源变化比较用的内容指纹 |
| `company_snapshot_json` | `text` | 否 | `'{}'` | 当时公司、运行概况、机队及相关资料快照 |
| `body_json` | `text` | 否 | `'{}'` | 人工正文和补充说明，不覆盖源评估 |
| `warnings_snapshot_json` | `text` | 否 | `'[]'` | 预览及定稿当时的缺口和来源变化提示 |
| `coverage_snapshot_json` | `text` | 否 | `'{}'` | 当时覆盖计算结果及统计口径 |
| `output_parameters_json` | `text` | 否 | `'{}'` | 版式、字体、水印及输出参数快照 |
| `workflow_snapshot_json` | `text` | 否 | `'{}'` | 当次采用的流程配置快照 |
| `status` | `text` | 否 | `'draft'` | 当前业务状态，合法值见建表约束 |
| `created_by` | `integer` | 否 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `finalized_by` | `integer` | 是 | — | 定稿人员 |
| `finalized_at` | `text` | 是 | — | 定稿时间 |
| `updated_revision` | `integer` | 否 | `1` | 并发校验修订号 |

外键：

- `(template_id, report_type)` → `report_template(id, report_type)`。
- `(finalized_by)` → `app_user(id)`。
- `(created_by)` → `app_user(id)`。
- `(template_id)` → `report_template(id)`。
- `(task_id)` → `audit_task(id)`。
- `(registration_period_id)` → `registration_period(id)`。

唯一约束：

- `(task_id)` 唯一，条件：`report_type = 'task' and status = 'final'`。
- `(registration_period_id)` 唯一，条件：`report_type = 'conformance' and status = 'final'`。
- `(task_id, revision_no)` 唯一，条件：`report_type = 'task'`。
- `(registration_period_id, revision_no)` 唯一，条件：`report_type = 'conformance'`。
- `(id, report_type)` 唯一。

## report_assessment：报告采用的评估来源与冻结内容

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `report_id` | `integer` | 否 | — | 所属报告具体修订 |
| `report_type` | `text` | 否 | — | 用于约束两类报告不同的去重规则 |
| `entry_key` | `text` | 否 | — | 注册期按目标条款，任务报告按评估标识去重 |
| `target_item_id` | `integer` | 是 | — | 新版目标条款 |
| `assessment_id` | `integer` | 是 | — | 缺口条款可无评估 |
| `submission_id` | `integer` | 是 | — | 实际采用的通过复核提交记录 |
| `mapping_id` | `integer` | 是 | — | 采用的人工条款映射依据 |
| `source_snapshot_json` | `text` | 否 | — | 来源内容及版本快照 |
| `related_issues_snapshot_json` | `text` | 否 | `'[]'` | 包含关联未关闭问题，不因新符合结论隐藏 |
| `supplemental_note` | `text` | 是 | — | 报告独立补充说明 |

外键：

- `(report_id, report_type)` → `audit_report(id, report_type)`。
- `(mapping_id)` → `standard_item_mapping(id)`。
- `(submission_id)` → `execution_submission(id)`。
- `(assessment_id)` → `assessment(id)`。
- `(target_item_id)` → `audit_item(id)`。
- `(report_id)` → `audit_report(id)`。

唯一约束：

- `(report_id, target_item_id)` 唯一，条件：`report_type = 'conformance'`。
- `(report_id, entry_key)` 唯一。

## file_link：文件与业务内容版本的关联

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `file_id` | `integer` | 否 | — | 所关联不可变文件 |
| `object_type` | `text` | 否 | — | 允许的业务表名由服务端白名单限定 |
| `object_id` | `integer` | 否 | — | 业务对象稳定标识，由服务端校验归属 |
| `content_revision` | `integer` | 否 | `1` | 对应业务内容版本 |
| `usage` | `text` | 否 | — | 源文件、证据、附件、输出等 |
| `sort_order` | `integer` | 否 | `0` | 显示或执行顺序 |
| `created_by` | `integer` | 是 | — | 创建人员 |
| `created_at` | `text` | 否 | — | 创建时间 |

外键：

- `(created_by)` → `app_user(id)`。
- `(file_id)` → `stored_file(id)`。

唯一约束：

- `(file_id, object_type, object_id, content_revision, usage)` 唯一。

## business_event：提交审批签认及关键业务历史

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `object_type` | `text` | 否 | — | 业务对象表名，由服务端白名单校验 |
| `object_id` | `integer` | 否 | — | 业务对象稳定标识，由服务端校验归属 |
| `action` | `text` | 否 | — | 业务动作或操作类型 |
| `content_revision` | `integer` | 是 | — | 对应业务内容版本 |
| `actor_id` | `integer` | 是 | — | 操作人员 |
| `actor_snapshot_json` | `text` | 否 | `'{}'` | 当时操作者姓名、组织及必要授权信息 |
| `occurred_at` | `text` | 否 | — | 发生时间 |
| `workflow_setting_id` | `integer` | 是 | — | 关联的流程配置版本 |
| `workflow_snapshot_json` | `text` | 是 | — | 当次采用的流程配置快照 |
| `assigned_to` | `integer` | 是 | — | 当前审批待办办理人，历史事件可空 |
| `state` | `text` | 否 | `'completed'` | 业务事件待办或完成状态 |
| `comment` | `text` | 是 | — | 补充说明或办理意见 |
| `content_snapshot_json` | `text` | 是 | — | 当次内容快照 |
| `dedup_key` | `text` | 是 | — | 动作去重键 |

外键：

- `(assigned_to)` → `app_user(id)`。
- `(workflow_setting_id)` → `app_setting(id)`。
- `(actor_id)` → `app_user(id)`。

唯一约束：

- `(dedup_key)` 唯一。

## operation_log：登录敏感查看导出及运维日志

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `actor_id` | `integer` | 是 | — | 操作人员 |
| `actor_snapshot_json` | `text` | 否 | `'{}'` | 当时操作者姓名、组织及必要授权信息 |
| `action` | `text` | 否 | — | 业务动作或操作类型 |
| `object_type` | `text` | 是 | — | 业务对象表名，由服务端白名单校验 |
| `object_id` | `integer` | 是 | — | 业务对象稳定标识，由服务端校验归属 |
| `occurred_at` | `text` | 否 | — | 发生时间 |
| `result` | `text` | 否 | — | 培训考核结果或操作结果，依所属表区分 |
| `details_json` | `text` | 否 | `'{}'` | 脱敏内容，不存凭据 |

外键：

- `(actor_id)` → `app_user(id)`。

## notification：每个收件人的站内通知

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `recipient_id` | `integer` | 否 | — | 通知收件人员 |
| `event_key` | `text` | 否 | — | 通知业务事件去重键 |
| `category` | `text` | 否 | — | 通知业务分类，如分派、待办、临期、逾期 |
| `urgency` | `text` | 否 | `'normal'` | 通知紧急程度 |
| `title` | `text` | 否 | — | 通知标题或子部分标题 |
| `content` | `text` | 否 | — | 通知内容 |
| `object_type` | `text` | 否 | — | 业务对象表名，由服务端白名单校验 |
| `object_id` | `integer` | 否 | — | 业务对象稳定标识，由服务端校验归属 |
| `created_at` | `text` | 否 | — | 创建时间 |
| `read_at` | `text` | 是 | — | 通知已读时间，与任务完成无关 |

外键：

- `(recipient_id)` → `app_user(id)`。

唯一约束：

- `(recipient_id, event_key)` 唯一。

## integration_record：模拟外部关联及状态推送结果

| 字段 | 类型 | 可空 | 默认值 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | `integer` | 否 | — | 稳定内部标识；主键 |
| `system_code` | `text` | 否 | — | 外部系统编码 |
| `object_type` | `text` | 否 | — | 业务对象表名，由服务端白名单校验 |
| `object_id` | `integer` | 否 | — | 业务对象稳定标识，由服务端校验归属 |
| `external_id` | `text` | 是 | — | 外部关联编号 |
| `mode` | `text` | 否 | `'simulated'` | 模拟或真实接口模式，当前使用模拟模式 |
| `status` | `text` | 否 | `'pending'` | 当前业务状态，合法值见建表约束 |
| `source_event_id` | `integer` | 是 | — | 最近推送对应的业务事件 |
| `idempotency_key` | `text` | 否 | — | 推送动作防重复标识 |
| `request_snapshot_json` | `text` | 否 | `'{}'` | 脱敏请求内容快照 |
| `response_snapshot_json` | `text` | 否 | `'{}'` | 脱敏响应或失败信息 |
| `attempted_at` | `text` | 是 | — | 最近推送尝试时间 |
| `retry_count` | `integer` | 否 | `0` | 累计重试次数 |

外键：

- `(source_event_id)` → `business_event(id)`。

唯一约束：

- `(system_code, object_type, object_id)` 唯一。
- `(idempotency_key)` 唯一。
