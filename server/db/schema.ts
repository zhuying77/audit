// Drizzle schema：全量 48 表（M0（里程碑 0）工单 01，一次建全——用户裁定 domain-004）
// 权威结构：docs/design/database-schema.sql（隔离校验 tools/verify_database_design.py 33 项通过）
// 约定：内部关联用整型稳定标识；时间零时区 ISO（国际标准组织）8601 串；状态小写编码；布尔 0/1；空值不冒充事实（设计文档 §5）
import { sql } from 'drizzle-orm'
import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
  check,
  foreignKey,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core'

// ─────────────────────────── 基础与授权 ───────────────────────────

/** 组织与被审计单位（公司/部门/站点，自引用树） */
export const organization = sqliteTable('organization', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  parentId: integer('parent_id').references((): AnySQLiteColumn => organization.id),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  kind: text('kind').notNull().default('department'), // company/department/site 等分类
  status: text('status').notNull().default('active'), // active/inactive
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  check('ck_organization_parent', sql`parent_id is null or parent_id <> id`),
  check('ck_organization_status', sql`status in ('active','inactive')`),
])

/** 用户与审计员档案（演示账号；等级仅档案，不自动绑定权限——用户确认记录第 2 节第 30 项） */
export const appUser = sqliteTable('app_user', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  organizationId: integer('organization_id').notNull().references(() => organization.id),
  account: text('account').notNull().unique(),
  displayName: text('display_name').notNull(),
  jobTitle: text('job_title'),
  phone: text('phone'),
  email: text('email'), // 仅档案；邮件渠道演示不做（ADR（架构决策记录）第 1 号裁剪）
  auditorGrade: text('auditor_grade'),
  profileJson: text('profile_json').notNull().default('{}'),
  status: text('status').notNull().default('active'), // active/inactive
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  check('ck_app_user_status', sql`status in ('active','inactive')`),
])

/** 业务角色与操作权限集合 */
export const role = sqliteTable('role', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  permissionsJson: text('permissions_json').notNull().default('[]'),
  status: text('status').notNull().default('active'), // active/inactive
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  check('ck_role_status', sql`status in ('active','inactive')`),
])

/** 用户角色及数据范围授权（范围模式：全部/组织/本人/任务） */
export const userRole = sqliteTable('user_role', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => appUser.id),
  roleId: integer('role_id').notNull().references(() => role.id),
  scopeMode: text('scope_mode').notNull(), // all/organization/self/task
  organizationId: integer('organization_id').references(() => organization.id),
  validFrom: text('valid_from').notNull(),
  validUntil: text('valid_until'), // 空=不限定
  status: text('status').notNull().default('active'), // active/revoked
  grantedBy: integer('granted_by').notNull().references(() => appUser.id),
  grantedAt: text('granted_at').notNull(),
}, (t) => [
  check('ck_user_role_scope_mode', sql`scope_mode in ('all','organization','self','task')`),
  check('ck_user_role_status', sql`status in ('active','revoked')`),
  check('ck_user_role_scope_org', sql`(scope_mode = 'organization' and organization_id is not null) or (scope_mode <> 'organization' and organization_id is null)`),
  check('ck_user_role_validity', sql`valid_until is null or valid_until > valid_from`),
  index('ix_user_role_lookup').on(t.userId, t.status, t.validUntil),
])

/** 轻量配置及其历史版本（流程/风险/日历/通知/公司资料；同编码仅一个 active——流程可配置的载体） */
export const appSetting = sqliteTable('app_setting', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull(),
  revisionNo: integer('revision_no').notNull(),
  name: text('name').notNull(),
  valueJson: text('value_json').notNull(),
  status: text('status').notNull().default('draft'), // draft/active/historical
  effectiveAt: text('effective_at'),
  createdBy: integer('created_by').references(() => appUser.id),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('uq_setting_code_revision').on(t.code, t.revisionNo),
  check('ck_setting_revision_positive', sql`revision_no > 0`),
  check('ck_setting_status', sql`status in ('draft','active','historical')`),
  uniqueIndex('uq_setting_active').on(t.code).where(sql`status = 'active'`),
])

/** 日历例外日期（休息日/补班日；期限计算保留采用时日历版本） */
export const calendarDay = sqliteTable('calendar_day', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  settingId: integer('setting_id').notNull().references(() => appSetting.id),
  calendarDate: text('calendar_date').notNull(),
  isWorkday: integer('is_workday', { mode: 'boolean' }).notNull(),
  reason: text('reason'),
}, (t) => [
  uniqueIndex('uq_calendar_day').on(t.settingId, t.calendarDate),
  check('ck_calendar_day_workday', sql`is_workday in (0,1)`),
])

/** 文件存档元数据（哈希不作全局唯一键——同一材料可被多对象引用；保留期限到期不自动删除） */
export const storedFile = sqliteTable('stored_file', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  storagePath: text('storage_path').notNull().unique(), // 受控存档根目录内相对路径
  originalName: text('original_name').notNull(),
  mediaType: text('media_type').notNull(),
  byteSize: integer('byte_size').notNull(),
  fileHash: text('file_hash').notNull(),
  uploadedBy: integer('uploaded_by').references(() => appUser.id),
  uploadedAt: text('uploaded_at').notNull(),
  retentionUntil: text('retention_until'),
  status: text('status').notNull().default('available'), // available/missing/retired
}, (t) => [
  check('ck_stored_file_size', sql`byte_size >= 0`),
  check('ck_stored_file_status', sql`status in ('available','missing','retired')`),
  index('ix_file_hash').on(t.fileHash),
])

// ─────────────────────────── 标准与导入（8 表沿用+补强） ───────────────────────────

/** 迁移链路验证表（T0，目标结构不变） */
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value'),
})

/** 标准版本（如 Ed18R1 = ISM（IOSA 标准手册）第 18 版第 1 次修订） */
export const standardVersion = sqliteTable('standard_version', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(), // 显示编号，如 Ed18R1
  name: text('name').notNull(),
  status: text('status').notNull().default('draft'), // draft/published/historical
}, (t) => [
  check('ck_standard_version_status', sql`status in ('draft','published','historical')`),
])

/** 专业（ORG（组织）/FLT（飞行）/…；CAB（客舱）带不适用标记，货运航司不适用） */
export const standardDiscipline = sqliteTable('standard_discipline', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  notApplicable: integer('not_applicable', { mode: 'boolean' }).notNull().default(false),
}, (t) => [
  check('ck_discipline_not_applicable', sql`not_applicable in (0,1)`),
])

/** 子部分（版本内按专业+编码唯一；补强：外键与唯一键） */
export const standardSubsection = sqliteTable('standard_subsection', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  disciplineCode: text('discipline_code').notNull().references(() => standardDiscipline.code),
  versionCode: text('version_code').notNull().references(() => standardVersion.code),
  code: text('code').notNull(), // 1.1
  title: text('title').notNull(),
}, (t) => [
  uniqueIndex('uq_subsection_scope').on(t.versionCode, t.disciplineCode, t.code),
])

/** 导入批次（T2 建、T4 补发布留痕；M0（里程碑 0）补强：身份列与交叉校验存档，存量不回填） */
export const importBatch = sqliteTable('import_batch', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fileName: text('file_name').notNull(),
  fileHash: text('file_hash').notNull().unique(), // SHA-256（安全散列算法 256 位）
  versionCode: text('version_code').notNull(), // 导入时标准版本可尚未发布，不设版本外键
  importer: text('importer').notNull().default('演示账号'), // 保留原显示姓名
  importTime: text('import_time').notNull(),
  status: text('status').notNull().default('parsed'), // parsed/published
  uploadPath: text('upload_path').notNull(),
  statsJson: text('stats_json').notNull().default('{}'),
  // 发布留痕（T4，D4）
  publishTime: text('publish_time'),
  publishResidualAck: integer('publish_residual_ack', { mode: 'boolean' }),
  // M0（里程碑 0）补强（设计文档 §11）：身份体系接入后补充；发布时间以 T4 落地的 publish_time 为准（原设计名 published_at 弃用）
  importerUserId: integer('importer_user_id').references(() => appUser.id),
  crossCheckJson: text('cross_check_json'), // PDF（便携文档格式）条款号交叉校验的文件引用、结果及版本差异
}, (t) => [
  check('ck_import_batch_status', sql`status in ('parsed','published')`),
])

/** 逐条解析结果（T2 建、T3/T4 消费；M0（里程碑 0）补强：批次外键与校核人身份列，存量不回填） */
export const importItemResult = sqliteTable('import_item_result', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  batchId: integer('batch_id').notNull().references(() => importBatch.id),
  code: text('code').notNull(),
  subsectionCode: text('subsection_code').notNull(),
  confidence: text('confidence').notNull().default('ok'), // ok/residual/structural/incomplete
  parsedJson: text('parsed_json').notNull(), // 解析原值，入库后不再改动
  revisedJson: text('revised_json'),
  sourceJson: text('source_json').notNull().default('[]'),
  residualDispositionsJson: text('residual_dispositions_json').notNull().default('[]'),
  hasAnnex: integer('has_annex', { mode: 'boolean' }).notNull().default(false),
  reviewStatus: text('review_status').notNull().default('pending'), // pending/confirmed/corrected
  reviewer: text('reviewer'),
  reviewedAt: text('reviewed_at'),
  reviewerUserId: integer('reviewer_user_id').references(() => appUser.id), // M0（里程碑 0）补强
}, (t) => [
  check('ck_import_result_review_status', sql`review_status in ('pending','confirmed','corrected')`),
  check('ck_import_result_has_annex', sql`has_annex in (0,1)`),
  index('ix_import_result_batch').on(t.batchId, t.reviewStatus),
])

/** 条款（audit_item）：(显示编号, 版本) 唯一——重复导入比对依据；M0（里程碑 0）补强外键与追溯列 */
export const auditItem = sqliteTable('audit_item', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull(), // 如 ORG（组织）1.1.1
  versionCode: text('version_code').notNull().references(() => standardVersion.code),
  disciplineCode: text('discipline_code').notNull().references(() => standardDiscipline.code),
  subsectionCode: text('subsection_code').notNull(),
  textEn: text('text_en').notNull(),
  textZh: text('text_zh'),
  translationStatus: text('translation_status').notNull().default('pending'), // D3：演示版只入库英文原文
  nature: text('nature').notNull(), // S（强制标准）/ RP（建议措施）
  markersJson: text('markers_json').notNull().default('[]'),
  actionsJson: text('actions_json').notNull().default('[]'),
  guidance: text('guidance'),
  maturityDesired: text('maturity_desired'),
  maturitySuitability: text('maturity_suitability'),
  sourceResultId: integer('source_result_id'), // M0（里程碑 0）补强：追溯校核结果及批次原件
}, (t) => [
  uniqueIndex('uq_audit_item_code_version').on(t.code, t.versionCode),
  index('ix_item_scope').on(t.versionCode, t.disciplineCode, t.subsectionCode),
  foreignKey({ columns: [t.versionCode, t.disciplineCode, t.subsectionCode], foreignColumns: [standardSubsection.versionCode, standardSubsection.disciplineCode, standardSubsection.code] }),
  foreignKey({ columns: [t.sourceResultId], foreignColumns: [importItemResult.id] }),
  uniqueIndex('uq_audit_item_source_result').on(t.sourceResultId),
])

/** 成熟度判据：一行一条 C 判据，三级分组；M0（里程碑 0）补强外键与唯一键 */
export const maturityCriteria = sqliteTable('maturity_criteria', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  itemCode: text('item_code').notNull(),
  versionCode: text('version_code').notNull(),
  tierLevel: text('tier_level').notNull(), // Established/Mature/Leading
  seq: text('seq').notNull(), // C1..Cn
  text: text('text').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [
  uniqueIndex('uq_maturity_criteria').on(t.itemCode, t.versionCode, t.tierLevel, t.seq),
  foreignKey({ columns: [t.itemCode, t.versionCode], foreignColumns: [auditItem.code, auditItem.versionCode] }),
])

/** 人工跨版映射（换版沿用评估的唯一依据；实质变化不得标记允许沿用） */
export const standardItemMapping = sqliteTable('standard_item_mapping', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sourceItemId: integer('source_item_id').notNull().references(() => auditItem.id),
  targetItemId: integer('target_item_id').notNull().references(() => auditItem.id),
  changeKind: text('change_kind').notNull(), // unchanged/substantive
  allowReuse: integer('allow_reuse', { mode: 'boolean' }).notNull().default(false),
  basis: text('basis').notNull(),
  confirmedBy: integer('confirmed_by').notNull().references(() => appUser.id),
  confirmedAt: text('confirmed_at').notNull(),
}, (t) => [
  uniqueIndex('uq_item_mapping_pair').on(t.sourceItemId, t.targetItemId),
  check('ck_item_mapping_change_kind', sql`change_kind in ('unchanged','substantive')`),
  check('ck_item_mapping_allow_reuse', sql`allow_reuse in (0,1)`),
  check('ck_item_mapping_pair', sql`source_item_id <> target_item_id`),
  check('ck_item_mapping_reuse', sql`allow_reuse = 0 or change_kind = 'unchanged'`),
])

/** 整专业授权（资质等级仅档案；按整个专业授权，不按子部分） */
export const auditorAuthorization = sqliteTable('auditor_authorization', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => appUser.id),
  disciplineCode: text('discipline_code').notNull().references(() => standardDiscipline.code),
  validFrom: text('valid_from').notNull(),
  validUntil: text('valid_until').notNull(),
  status: text('status').notNull().default('active'), // active/suspended/revoked
  basis: text('basis').notNull(),
  certificateFileId: integer('certificate_file_id').references(() => storedFile.id),
  grantedBy: integer('granted_by').notNull().references(() => appUser.id),
  grantedAt: text('granted_at').notNull(),
}, (t) => [
  check('ck_authorization_validity', sql`valid_until >= valid_from`),
  check('ck_authorization_status', sql`status in ('active','suspended','revoked')`),
  index('ix_authorization_user').on(t.userId, t.disciplineCode, t.status, t.validUntil),
])

/** 培训与证书档案 */
export const auditorTraining = sqliteTable('auditor_training', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => appUser.id),
  courseName: text('course_name').notNull(),
  institution: text('institution'),
  trainedOn: text('trained_on').notNull(),
  result: text('result'),
  certificateNo: text('certificate_no'),
  validUntil: text('valid_until'),
  certificateFileId: integer('certificate_file_id').references(() => storedFile.id),
  notes: text('notes'),
  createdAt: text('created_at').notNull(),
})

// ─────────────────────────── 检查单 ───────────────────────────

/** 检查单模板版本（模板独立维护，衍生业务检查单后独立身份） */
export const checklistTemplate = sqliteTable('checklist_template', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull(),
  revisionNo: integer('revision_no').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull(), // standard/custom_standard/internal
  contentJson: text('content_json').notNull(),
  status: text('status').notNull().default('draft'), // draft/published/historical/inactive
  applicableScopeJson: text('applicable_scope_json').notNull().default('{}'),
  sourceFileId: integer('source_file_id').references(() => storedFile.id),
  createdBy: integer('created_by').notNull().references(() => appUser.id),
  createdAt: text('created_at').notNull(),
  publishedAt: text('published_at'),
}, (t) => [
  uniqueIndex('uq_checklist_template_revision').on(t.code, t.revisionNo),
  check('ck_checklist_template_revision', sql`revision_no > 0`),
  check('ck_checklist_template_kind', sql`kind in ('standard','custom_standard','internal')`),
  check('ck_checklist_template_status', sql`status in ('draft','published','historical','inactive')`),
  uniqueIndex('uq_checklist_template_published').on(t.code).where(sql`status = 'published'`),
])

/** 业务检查单持续身份（auto_group_key：按专业＋子部分生成标准检查单的稳定分组键——到标准检查单页显式生成（M1（里程碑 1）工单 06 起受控）） */
export const checklist = sqliteTable('checklist', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  kind: text('kind').notNull(), // standard/custom_standard/internal
  sourceTemplateId: integer('source_template_id').references(() => checklistTemplate.id),
  autoGroupKey: text('auto_group_key').unique(),
  status: text('status').notNull().default('active'), // active/inactive/archived
  createdBy: integer('created_by').references(() => appUser.id),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  check('ck_checklist_kind', sql`kind in ('standard','custom_standard','internal')`),
  check('ck_checklist_status', sql`status in ('active','inactive','archived')`),
])

/** 受控检查单版本（同检查单仅一个 effective 版本；快照供执行实例复合外键） */
export const checklistVersion = sqliteTable('checklist_version', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  checklistId: integer('checklist_id').notNull().references(() => checklist.id),
  revisionNo: integer('revision_no').notNull(),
  status: text('status').notNull().default('draft'), // draft/under_review/returned/effective/historical/inactive
  applicableScopeJson: text('applicable_scope_json').notNull().default('{}'),
  fieldConfigJson: text('field_config_json').notNull().default('{}'),
  workflowSnapshotJson: text('workflow_snapshot_json').notNull().default('{}'),
  createdBy: integer('created_by').references(() => appUser.id),
  createdAt: text('created_at').notNull(),
  submittedAt: text('submitted_at'),
  effectiveAt: text('effective_at'),
}, (t) => [
  uniqueIndex('uq_checklist_version_revision').on(t.checklistId, t.revisionNo),
  uniqueIndex('uq_checklist_version_id_pair').on(t.id, t.checklistId),
  check('ck_checklist_version_revision', sql`revision_no > 0`),
  check('ck_checklist_version_status', sql`status in ('draft','under_review','returned','effective','historical','inactive')`),
  uniqueIndex('uq_checklist_effective').on(t.checklistId).where(sql`status = 'effective'`),
])

/** 检查单版本组成项（item_key：跨修订可匹配的组成项键；标准项必引条款、内部项必存正文） */
export const checklistItem = sqliteTable('checklist_item', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  checklistVersionId: integer('checklist_version_id').notNull().references(() => checklistVersion.id),
  itemKey: text('item_key').notNull(),
  sortOrder: integer('sort_order').notNull(),
  sourceType: text('source_type').notNull(), // standard/internal
  standardItemId: integer('standard_item_id').references(() => auditItem.id),
  requirementText: text('requirement_text'),
  requirementTextEn: text('requirement_text_en'),
  checkInstruction: text('check_instruction'),
}, (t) => [
  uniqueIndex('uq_checklist_item_key').on(t.checklistVersionId, t.itemKey),
  check('ck_checklist_item_source_type', sql`source_type in ('standard','internal')`),
  check('ck_checklist_item_source', sql`(source_type = 'standard' and standard_item_id is not null) or (source_type = 'internal' and standard_item_id is null and requirement_text is not null)`),
])

// ─────────────────────────── 计划与任务 ───────────────────────────

/** 年度计划整批（编制→审批→整批发布，发布保存整批快照） */
export const auditPlanBatch = sqliteTable('audit_plan_batch', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  planYear: integer('plan_year').notNull(),
  name: text('name').notNull(),
  status: text('status').notNull().default('draft'), // draft/under_review/returned/published
  revisionNo: integer('revision_no').notNull().default(1),
  workflowSnapshotJson: text('workflow_snapshot_json').notNull().default('{}'),
  publishedSnapshotJson: text('published_snapshot_json'),
  createdBy: integer('created_by').notNull().references(() => appUser.id),
  createdAt: text('created_at').notNull(),
  publishedAt: text('published_at'),
}, (t) => [
  check('ck_plan_batch_revision', sql`revision_no > 0`),
  check('ck_plan_batch_status', sql`status in ('draft','under_review','returned','published')`),
])

/** 计划条目（年度条目随整批发布；专项独立批准——source_type 互斥） */
export const auditPlanEntry = sqliteTable('audit_plan_entry', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  batchId: integer('batch_id').references(() => auditPlanBatch.id),
  sourceType: text('source_type').notNull(), // annual/special
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  auditedUnitId: integer('audited_unit_id').notNull().references(() => organization.id),
  auditType: text('audit_type').notNull(), // FA（全面审计）/SA（系统审计）/SP（专项审计）/AO（航站外委审计）/AI（驻站机构审计）
  disciplineCodesJson: text('discipline_codes_json').notNull().default('[]'),
  plannedMonthFrom: text('planned_month_from').notNull(),
  plannedMonthUntil: text('planned_month_until').notNull(),
  proposedLeaderId: integer('proposed_leader_id').references(() => appUser.id),
  background: text('background'),
  status: text('status').notNull().default('draft'), // draft/under_review/returned/active/reduced
  publishedScopeJson: text('published_scope_json'),
  workflowSnapshotJson: text('workflow_snapshot_json').notNull().default('{}'),
  createdBy: integer('created_by').notNull().references(() => appUser.id),
  createdAt: text('created_at').notNull(),
  approvedAt: text('approved_at'),
}, (t) => [
  check('ck_plan_entry_source_type', sql`source_type in ('annual','special')`),
  check('ck_plan_entry_status', sql`status in ('draft','under_review','returned','active','reduced')`),
  check('ck_plan_entry_source', sql`(source_type = 'annual' and batch_id is not null) or (source_type = 'special' and batch_id is null)`),
  check('ck_plan_entry_months', sql`planned_month_until >= planned_month_from`),
  check('ck_plan_entry_audit_type', sql`audit_type in ('FA','SA','SP','AO','AI')`),
  index('ix_plan_unit').on(t.auditedUnitId, t.status, t.plannedMonthFrom),
])

/** 计划预挂及有效检查范围（模板行转单行内转换、id 不变；完成率分母来源） */
export const planChecklist = sqliteTable('plan_checklist', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planEntryId: integer('plan_entry_id').notNull().references(() => auditPlanEntry.id),
  templateId: integer('template_id').references(() => checklistTemplate.id),
  checklistId: integer('checklist_id').references(() => checklist.id),
  checklistVersionId: integer('checklist_version_id'),
  originalSelectionJson: text('original_selection_json').notNull(), // 原发布选择，自动更新不覆盖
  status: text('status').notNull().default('active'), // active/reduced
  createdAt: text('created_at').notNull(),
}, (t) => [
  foreignKey({ columns: [t.checklistVersionId, t.checklistId], foreignColumns: [checklistVersion.id, checklistVersion.checklistId] }),
  check('ck_plan_checklist_status', sql`status in ('active','reduced')`),
  check('ck_plan_checklist_ref', sql`(checklist_id is null and checklist_version_id is null and template_id is not null) or (checklist_id is not null and checklist_version_id is not null)`),
  uniqueIndex('uq_plan_checklist').on(t.planEntryId, t.checklistId).where(sql`checklist_id is not null`),
  uniqueIndex('uq_plan_template').on(t.planEntryId, t.templateId).where(sql`checklist_id is null`),
])

/** 已发布计划受控变更（调减不物理删除，保护实施与问题来源） */
export const planChange = sqliteTable('plan_change', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planEntryId: integer('plan_entry_id').notNull().references(() => auditPlanEntry.id),
  changeType: text('change_type').notNull(), // adjust/reduce/other
  reason: text('reason').notNull(),
  beforeSnapshotJson: text('before_snapshot_json').notNull(),
  afterSnapshotJson: text('after_snapshot_json').notNull(),
  workflowSnapshotJson: text('workflow_snapshot_json').notNull().default('{}'),
  status: text('status').notNull().default('draft'), // draft/under_review/returned/approved/rejected
  requestedBy: integer('requested_by').notNull().references(() => appUser.id),
  requestedAt: text('requested_at').notNull(),
  approvedBy: integer('approved_by').references(() => appUser.id),
  approvedAt: text('approved_at'),
  appliedAt: text('applied_at'),
}, (t) => [
  check('ck_plan_change_type', sql`change_type in ('adjust','reduce','other')`),
  check('ck_plan_change_status', sql`status in ('draft','under_review','returned','approved','rejected')`),
])

/** 审计任务（一条计划安排一个任务——2026-11-23 用户确认；再次审计新建计划安排） */
export const auditTask = sqliteTable('audit_task', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planEntryId: integer('plan_entry_id').notNull().unique().references(() => auditPlanEntry.id),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  leaderId: integer('leader_id').references(() => appUser.id),
  startDate: text('start_date'),
  endDate: text('end_date'),
  preparationJson: text('preparation_json').notNull().default('{}'), // 审前准备（通知/资料/文审等演示归并）
  status: text('status').notNull().default('preparing'), // preparing/dispatched/in_progress/completed/withdrawn
  createdAt: text('created_at').notNull(),
  dispatchedAt: text('dispatched_at'),
}, (t) => [
  check('ck_task_dates', sql`end_date is null or start_date is null or end_date >= start_date`),
  check('ck_task_status', sql`status in ('preparing','dispatched','in_progress','completed','withdrawn')`),
])

/** 任务成员及业绩（实际工作量从执行记录计算） */
export const taskMember = sqliteTable('task_member', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  taskId: integer('task_id').notNull().references(() => auditTask.id),
  userId: integer('user_id').notNull().references(() => appUser.id),
  rolesJson: text('roles_json').notNull().default('[]'),
  performanceJson: text('performance_json').notNull().default('{}'),
  evaluatedBy: integer('evaluated_by').references(() => appUser.id),
  evaluatedAt: text('evaluated_at'),
}, (t) => [uniqueIndex('uq_task_member').on(t.taskId, t.userId)])

// ─────────────────────────── 检查实施 ───────────────────────────

/** 检查单执行实例（同任务同检查单唯一、键不含版本号——换版/退回/重复下发不建第二份） */
export const checklistExecution = sqliteTable('checklist_execution', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  taskId: integer('task_id').notNull().references(() => auditTask.id),
  planChecklistId: integer('plan_checklist_id').notNull().unique().references(() => planChecklist.id),
  checklistId: integer('checklist_id').notNull().references(() => checklist.id),
  checklistVersionId: integer('checklist_version_id').notNull(),
  ownerId: integer('owner_id').notNull().references(() => appUser.id), // 检查单负责人
  scheduledDate: text('scheduled_date'),
  originalScopeSnapshotJson: text('original_scope_snapshot_json').notNull(), // 首次下发快照，后续更新不覆盖
  status: text('status').notNull().default('not_started'), // not_started/filling/submitted/returned/approved/withdrawn
  scopeStatus: text('scope_status').notNull().default('active'), // active/reduced（已批准调减）
  firstFilledAt: text('first_filled_at'), // 首次成功保存实质填写=锁版起点
  firstSubmittedAt: text('first_submitted_at'), // 首次有效提交=完成统计依据
  dispatchedAt: text('dispatched_at').notNull(),
  updatedRevision: integer('updated_revision').notNull().default(1), // 并发校验修订号
}, (t) => [
  uniqueIndex('uq_execution_task_checklist').on(t.taskId, t.checklistId),
  foreignKey({ columns: [t.checklistVersionId, t.checklistId], foreignColumns: [checklistVersion.id, checklistVersion.checklistId] }),
  check('ck_execution_revision', sql`updated_revision > 0`),
  check('ck_execution_status', sql`status in ('not_started','filling','submitted','returned','approved','withdrawn')`),
  check('ck_execution_scope_status', sql`scope_status in ('active','reduced')`),
  check('ck_execution_reduce_guard', sql`scope_status <> 'reduced' or first_filled_at is null`), // 已填写实例不得调减
  index('ix_execution_queue').on(t.ownerId, t.status, t.scheduledDate),
])

/** 评估（执行位置+分工+当前评估合一；空行=待检查位置；结论按来源分域） */
export const assessment = sqliteTable('assessment', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  executionId: integer('execution_id').notNull().references(() => checklistExecution.id),
  itemKey: text('item_key').notNull(),
  checklistItemId: integer('checklist_item_id').references(() => checklistItem.id),
  sourceType: text('source_type').notNull(), // standard/internal/temporary
  standardItemId: integer('standard_item_id').references(() => auditItem.id),
  sourceSnapshotJson: text('source_snapshot_json').notNull(),
  sortOrder: integer('sort_order').notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true), // 是否属于当前执行范围
  assigneeId: integer('assignee_id').notNull().references(() => appUser.id), // 检查项分工
  assessedOn: text('assessed_on'), // 实际评估日期，不以提交日冒充
  conclusion: text('conclusion'), // 标准五态 documented_*；内部/临时三态 conforming/nonconforming/not_applicable；空=未评估
  comment: text('comment'),
  referenceDocumentsJson: text('reference_documents_json').notNull().default('[]'), // Table 1.2 (ii)
  actionsJson: text('actions_json').notNull().default('[]'), // Table 1.2 (v)
  maturityJson: text('maturity_json'), // 判据记录+人工档位+支撑说明
  notApplicableReason: text('not_applicable_reason'), // Table 1.2 (vii)
  appendedBy: integer('appended_by').references(() => appUser.id), // 临时项追加
  appendedAt: text('appended_at'),
  appendReason: text('append_reason'),
  firstFilledAt: text('first_filled_at'),
  updatedBy: integer('updated_by').references(() => appUser.id),
  updatedAt: text('updated_at').notNull(),
  updatedRevision: integer('updated_revision').notNull().default(1),
}, (t) => [
  uniqueIndex('uq_assessment_position').on(t.executionId, t.itemKey),
  check('ck_assessment_source_type', sql`source_type in ('standard','internal','temporary')`),
  check('ck_assessment_is_active', sql`is_active in (0,1)`),
  check('ck_assessment_conclusion_values', sql`conclusion is null or conclusion in ('documented_implemented','documented_only','implemented_only','neither','conforming','nonconforming','not_applicable')`),
  check('ck_assessment_standard_ref', sql`source_type <> 'standard' or standard_item_id is not null`),
  check('ck_assessment_internal_ref', sql`source_type <> 'internal' or standard_item_id is null`),
  check('ck_assessment_conclusion_domain', sql`conclusion is null or (source_type = 'standard' and conclusion in ('documented_implemented','documented_only','implemented_only','neither','not_applicable')) or (source_type in ('internal','temporary') and conclusion in ('conforming','nonconforming','not_applicable'))`),
  check('ck_assessment_na_reason', sql`conclusion <> 'not_applicable' or (not_applicable_reason is not null and length(trim(not_applicable_reason)) > 0)`),
  check('ck_assessment_revision', sql`updated_revision > 0`),
  index('ix_assessment_assignee').on(t.assigneeId, t.isActive),
  index('ix_assessment_coverage').on(t.standardItemId, t.assessedOn, t.executionId),
])

/** 历次提交及组长复核（每次提交冻结快照；同实例仅一份 pending、一份 approved） */
export const executionSubmission = sqliteTable('execution_submission', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  executionId: integer('execution_id').notNull().references(() => checklistExecution.id),
  submissionNo: integer('submission_no').notNull(),
  contentSnapshotJson: text('content_snapshot_json').notNull(),
  submittedBy: integer('submitted_by').notNull().references(() => appUser.id),
  submittedAt: text('submitted_at').notNull(),
  reviewStatus: text('review_status').notNull().default('pending'), // pending/returned/approved
  reviewedBy: integer('reviewed_by').references(() => appUser.id),
  reviewedAt: text('reviewed_at'),
  reviewComment: text('review_comment'),
}, (t) => [
  uniqueIndex('uq_submission_no').on(t.executionId, t.submissionNo),
  check('ck_submission_no', sql`submission_no > 0`),
  check('ck_submission_review_status', sql`review_status in ('pending','returned','approved')`),
  uniqueIndex('uq_submission_pending').on(t.executionId).where(sql`review_status = 'pending'`),
  uniqueIndex('uq_submission_approved').on(t.executionId).where(sql`review_status = 'approved'`),
])

/** 简单离线文件往返（导出不锁版；回传按基线拒绝过期内容，不自动三方合并） */
export const offlineTransfer = sqliteTable('offline_transfer', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  executionId: integer('execution_id').notNull().references(() => checklistExecution.id),
  transferKey: text('transfer_key').notNull().unique(),
  structureVersion: integer('structure_version').notNull().default(1),
  baselineSnapshotJson: text('baseline_snapshot_json').notNull(),
  exportFileId: integer('export_file_id').references(() => storedFile.id),
  exportedBy: integer('exported_by').notNull().references(() => appUser.id),
  exportedAt: text('exported_at').notNull(),
  returnFileId: integer('return_file_id').references(() => storedFile.id),
  returnedHash: text('returned_hash'),
  returnedBy: integer('returned_by').references(() => appUser.id),
  returnedAt: text('returned_at'),
  status: text('status').notNull().default('exported'), // exported/previewed/imported/conflict/rejected
  resultJson: text('result_json').notNull().default('{}'),
}, (t) => [
  check('ck_offline_status', sql`status in ('exported','previewed','imported','conflict','rejected')`),
  uniqueIndex('uq_offline_return').on(t.executionId, t.returnedHash).where(sql`returned_hash is not null and status = 'imported'`),
])

// ─────────────────────────── 问题整改 ───────────────────────────

/** 问题台账与整改总状态（一评估唯一派生；草稿→正式入账；风险/期限/根因审批/归档全在册） */
export const issue = sqliteTable('issue', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  assessmentId: integer('assessment_id').notNull().unique().references(() => assessment.id),
  number: text('number').notNull().unique(),
  ledgerStatus: text('ledger_status').notNull().default('draft'), // draft/registered/withdrawn
  registeredAt: text('registered_at'),
  discoveredOn: text('discovered_on').notNull(),
  sourceSnapshotJson: text('source_snapshot_json').notNull(),
  fact: text('fact'), // 草稿可未填完整；正式入账必须有事实
  category: text('category'), // finding/observation
  originalCategory: text('original_category'),
  severity: integer('severity'), // 严重度 1—5（RISK-01）
  likelihood: integer('likelihood'), // 可能性 1—5
  riskValue: integer('risk_value'),
  automaticRiskLevel: integer('automatic_risk_level'), // 1—4 级
  adjustedRiskLevel: integer('adjusted_risk_level'),
  riskAdjustmentReason: text('risk_adjustment_reason'),
  riskAdjustedBy: integer('risk_adjusted_by').references(() => appUser.id), // RISK-02：人工调整须记录人员
  riskAdjustedAt: text('risk_adjusted_at'), // RISK-02：人工调整须记录时间
  riskRuleSnapshotJson: text('risk_rule_snapshot_json'), // 当时矩阵及配置快照
  departmentId: integer('department_id').references(() => organization.id), // 唯一责任部门（domain-002）
  responsiblePersonId: integer('responsible_person_id').references(() => appUser.id),
  discoveredBy: integer('discovered_by').notNull().references(() => appUser.id), // 原发现审计员，默认验证人
  dueOn: text('due_on'), // 当前批准的统一完成日期
  originalDueOn: text('original_due_on'), // 确认生效后首次计算
  deadlineBasisSnapshotJson: text('deadline_basis_snapshot_json'), // 起算日/日历版本/采用工作日清单
  rootAnalysisJson: text('root_analysis_json').notNull().default('{}'),
  rootApprovalStatus: text('root_approval_status').notNull().default('draft'), // draft/submitted/returned/approved（整体审批）
  rootSubmittedBy: integer('root_submitted_by').references(() => appUser.id),
  rootSubmittedAt: text('root_submitted_at'),
  rootApprovedBy: integer('root_approved_by').references(() => appUser.id),
  rootApprovedAt: text('root_approved_at'), // 批准后锁定
  rootApprovalComment: text('root_approval_comment'),
  observationDisposition: text('observation_disposition'), // no_action/voluntary_action/upgrade
  dispositionReason: text('disposition_reason'),
  dispositionBy: integer('disposition_by').references(() => appUser.id),
  dispositionAt: text('disposition_at'),
  status: text('status').notNull().default('awaiting_confirmation'), // awaiting_confirmation/root_analysis/action_planning/rectifying/awaiting_verification/closed/withdrawn
  closedAt: text('closed_at'),
  archivedAt: text('archived_at'),
  retentionUntil: text('retention_until'), // 关闭归档日起至少三年
  archiveSnapshotJson: text('archive_snapshot_json'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  updatedRevision: integer('updated_revision').notNull().default(1),
}, (t) => [
  check('ck_issue_risk_product', sql`risk_value = severity * likelihood`),
  check('ck_issue_ledger_status', sql`ledger_status in ('draft','registered','withdrawn')`),
  check('ck_issue_category', sql`category is null or category in ('finding','observation')`),
  check('ck_issue_original_category', sql`original_category is null or original_category in ('finding','observation')`),
  check('ck_issue_root_approval_status', sql`root_approval_status in ('draft','submitted','returned','approved')`),
  check('ck_issue_observation_disposition', sql`observation_disposition is null or observation_disposition in ('no_action','voluntary_action','upgrade')`),
  check('ck_issue_status', sql`status in ('awaiting_confirmation','root_analysis','action_planning','rectifying','awaiting_verification','closed','withdrawn')`),
  check('ck_issue_risk_adjust_triple', sql`adjusted_risk_level is null or (risk_adjustment_reason is not null and length(trim(risk_adjustment_reason)) > 0 and risk_adjusted_by is not null and risk_adjusted_at is not null)`),
  check('ck_issue_severity_range', sql`severity is null or severity between 1 and 5`),
  check('ck_issue_likelihood_range', sql`likelihood is null or likelihood between 1 and 5`),
  check('ck_issue_auto_level_range', sql`automatic_risk_level is null or automatic_risk_level between 1 and 4`),
  check('ck_issue_adjusted_level_range', sql`adjusted_risk_level is null or adjusted_risk_level between 1 and 4`),
  check('ck_issue_registered_complete', sql`ledger_status <> 'registered' or (registered_at is not null and fact is not null and length(trim(fact)) > 0 and category is not null and original_category is not null and severity is not null and likelihood is not null and risk_value is not null and automatic_risk_level is not null and risk_rule_snapshot_json is not null and department_id is not null and responsible_person_id is not null)`),
  check('ck_issue_closed_at', sql`status <> 'closed' or closed_at is not null`),
  check('ck_issue_archive_complete', sql`archived_at is null or (closed_at is not null and retention_until is not null and archive_snapshot_json is not null)`),
  check('ck_issue_revision', sql`updated_revision > 0`),
  index('ix_issue_unit_state').on(t.departmentId, t.ledgerStatus, t.status, t.dueOn),
  index('ix_issue_closed').on(t.category, t.closedAt),
])

/** 现场问题确认单（一问题一单——domain-001；签认绑定内容版本） */
export const problemConfirmation = sqliteTable('problem_confirmation', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  issueId: integer('issue_id').notNull().unique().references(() => issue.id),
  number: text('number').notNull().unique(),
  contentSnapshotJson: text('content_snapshot_json').notNull(),
  contentRevision: integer('content_revision').notNull().default(1),
  workflowSnapshotJson: text('workflow_snapshot_json').notNull().default('{}'),
  status: text('status').notNull().default('draft'), // draft/checking/signing/returned/effective
  preparedBy: integer('prepared_by').notNull().references(() => appUser.id),
  preparedAt: text('prepared_at').notNull(),
  checkedBy: integer('checked_by').references(() => appUser.id), // 责任单位接口人
  checkedAt: text('checked_at'),
  signedBy: integer('signed_by').references(() => appUser.id), // 责任单位领导
  signedAt: text('signed_at'),
  signerSnapshotJson: text('signer_snapshot_json'), // 当时姓名/单位/授权/所签内容版本
  effectiveAt: text('effective_at'), // 生效后计算期限
}, (t) => [
  uniqueIndex('uq_confirmation_id_pair').on(t.id, t.issueId),
  check('ck_confirmation_revision', sql`content_revision > 0`),
  check('ck_confirmation_status', sql`status in ('draft','checking','signing','returned','effective')`),
  check('ck_confirmation_effective_complete', sql`status <> 'effective' or (checked_by is not null and checked_at is not null and signed_by is not null and signed_at is not null and effective_at is not null and signer_snapshot_json is not null)`),
])

/** 根因条目（一个问题多个根因，按问题整体审批，批准后锁定） */
export const rootCause = sqliteTable('root_cause', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  issueId: integer('issue_id').notNull().references(() => issue.id),
  sortOrder: integer('sort_order').notNull(),
  description: text('description').notNull(),
  basis: text('basis'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [index('ix_root_issue').on(t.issueId, t.sortOrder)])

/** 措施（每项只属一个根因；部门与期限继承问题，不独立保存） */
export const correctiveAction = sqliteTable('corrective_action', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  rootCauseId: integer('root_cause_id').notNull().references(() => rootCause.id),
  sortOrder: integer('sort_order').notNull(),
  actionType: text('action_type').notNull(), // corrective/preventive
  description: text('description').notNull(),
  executionStatus: text('execution_status').notNull().default('planned'), // planned/in_progress/completed
  executionNote: text('execution_note'),
  completedAt: text('completed_at'), // 实际完成时间，不是独立计划期限
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  check('ck_action_type', sql`action_type in ('corrective','preventive')`),
  check('ck_action_execution_status', sql`execution_status in ('planned','in_progress','completed')`),
  index('ix_action_root').on(t.rootCauseId, t.sortOrder),
])

/** 整改验证单（一问题一单；复合外键保证其确认单也属同一问题） */
export const problemVerification = sqliteTable('problem_verification', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  issueId: integer('issue_id').notNull().unique().references(() => issue.id),
  confirmationId: integer('confirmation_id').notNull().unique(),
  number: text('number').notNull().unique(),
  status: text('status').notNull().default('draft'), // draft/awaiting_verification/returned/passed
  createdBy: integer('created_by').notNull().references(() => appUser.id),
  createdAt: text('created_at').notNull(),
}, (t) => [
  check('ck_verification_status', sql`status in ('draft','awaiting_verification','returned','passed')`),
  foreignKey({ columns: [t.confirmationId, t.issueId], foreignColumns: [problemConfirmation.id, problemConfirmation.issueId] }),
])

/** 验证记录（一份验证单多次；结论针对问题整体；同刻仅一条待验证） */
export const verificationRecord = sqliteTable('verification_record', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  verificationId: integer('verification_id').notNull().references(() => problemVerification.id),
  attemptNo: integer('attempt_no').notNull(),
  materialsSnapshotJson: text('materials_snapshot_json').notNull(), // 本次采用的根因/措施/证据/期限快照
  submittedBy: integer('submitted_by').notNull().references(() => appUser.id),
  submittedAt: text('submitted_at').notNull(),
  verifiedBy: integer('verified_by').references(() => appUser.id),
  verifiedAt: text('verified_at'),
  method: text('method'), // onsite/document（VERIFY-01 两态）
  conclusion: text('conclusion'), // pass/fail；空=待验证
  comment: text('comment'),
  processingResult: text('processing_result'), // close/return
}, (t) => [
  uniqueIndex('uq_verification_attempt').on(t.verificationId, t.attemptNo),
  check('ck_verification_attempt', sql`attempt_no > 0`),
  check('ck_verification_method', sql`method is null or method in ('onsite','document')`),
  check('ck_verification_conclusion', sql`conclusion is null or conclusion in ('pass','fail')`),
  check('ck_verification_processing', sql`processing_result is null or processing_result in ('close','return')`),
  check('ck_verification_complete', sql`conclusion is null or (verified_by is not null and verified_at is not null and method is not null and processing_result is not null)`),
  check('ck_verification_fail_comment', sql`conclusion <> 'fail' or (comment is not null and length(trim(comment)) > 0)`),
  check('ck_verification_result_pair', sql`conclusion is null or (conclusion = 'pass' and processing_result = 'close') or (conclusion = 'fail' and processing_result = 'return')`),
  uniqueIndex('uq_verification_pending').on(t.verificationId).where(sql`conclusion is null`),
])

/** 问题级逐次延期（批准前不改当前期限；同一时刻一项待审批） */
export const extensionRequest = sqliteTable('extension_request', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  issueId: integer('issue_id').notNull().references(() => issue.id),
  oldDueOn: text('old_due_on').notNull(),
  requestedDueOn: text('requested_due_on').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('submitted'), // submitted/approved/rejected
  requestedBy: integer('requested_by').notNull().references(() => appUser.id),
  requestedAt: text('requested_at').notNull(),
  approvedBy: integer('approved_by').references(() => appUser.id),
  approvedAt: text('approved_at'),
  approvalComment: text('approval_comment'),
}, (t) => [
  check('ck_extension_forward', sql`requested_due_on > old_due_on`),
  check('ck_extension_status', sql`status in ('submitted','approved','rejected')`),
  check('ck_extension_decision', sql`status = 'submitted' or (approved_by is not null and approved_at is not null)`),
  uniqueIndex('uq_extension_pending').on(t.issueId).where(sql`status = 'submitted'`),
])

// ─────────────────────────── 报告 ───────────────────────────

/** 注册期（二十四个月；目标版本与汇编范围由公司维护） */
export const registrationPeriod = sqliteTable('registration_period', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  startsOn: text('starts_on').notNull(),
  endsOn: text('ends_on').notNull(),
  standardVersionId: integer('standard_version_id').notNull().references(() => standardVersion.id),
  scopeJson: text('scope_json').notNull().default('{}'),
  companyInfoJson: text('company_info_json').notNull().default('{}'),
  status: text('status').notNull().default('active'), // active/historical
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  check('ck_period_range', sql`ends_on > starts_on`),
  check('ck_period_status', sql`status in ('active','historical')`),
])

/** 报告模板版本（注册期 CR（符合性报告）与任务审计报告两类） */
export const reportTemplate = sqliteTable('report_template', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull(),
  revisionNo: integer('revision_no').notNull(),
  reportType: text('report_type').notNull(), // conformance/task
  name: text('name').notNull(),
  contentJson: text('content_json').notNull(),
  applicableStandardVersionId: integer('applicable_standard_version_id').references(() => standardVersion.id),
  sourceFileId: integer('source_file_id').references(() => storedFile.id),
  validationNote: text('validation_note'), // 内部校核说明，不冒充外部格式认证
  status: text('status').notNull().default('draft'), // draft/published/historical/inactive
  createdBy: integer('created_by').notNull().references(() => appUser.id),
  createdAt: text('created_at').notNull(),
  publishedAt: text('published_at'),
}, (t) => [
  uniqueIndex('uq_report_template_revision').on(t.code, t.revisionNo),
  uniqueIndex('uq_report_template_id_pair').on(t.id, t.reportType),
  check('ck_report_template_revision', sql`revision_no > 0`),
  check('ck_report_template_type', sql`report_type in ('conformance','task')`),
  check('ck_report_template_status', sql`status in ('draft','published','historical','inactive')`),
  uniqueIndex('uq_report_template_published').on(t.code).where(sql`status = 'published'`),
])

/** 报告修订（一行=一份报告的一个修订；注册期报告不进审批状态；每期/每任务仅一份 final） */
export const auditReport = sqliteTable('audit_report', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  reportType: text('report_type').notNull(), // conformance/task
  registrationPeriodId: integer('registration_period_id').references(() => registrationPeriod.id),
  taskId: integer('task_id').references(() => auditTask.id),
  revisionNo: integer('revision_no').notNull(),
  name: text('name').notNull(),
  language: text('language').notNull(), // zh/en（报告语言与界面语言分开）
  templateId: integer('template_id').notNull(),
  templateSnapshotJson: text('template_snapshot_json').notNull(),
  assessmentCutoffOn: text('assessment_cutoff_on').notNull(), // 评估取数截止日
  issueStateCapturedAt: text('issue_state_captured_at').notNull(), // 问题状态取数时间（与截止日分别表示）
  selectionParametersJson: text('selection_parameters_json').notNull(),
  selectionTraceJson: text('selection_trace_json').notNull().default('{}'), // 候选/排除原因/映射依据
  sourceFingerprint: text('source_fingerprint'),
  companySnapshotJson: text('company_snapshot_json').notNull().default('{}'),
  bodyJson: text('body_json').notNull().default('{}'), // 人工正文，不覆盖源评估
  warningsSnapshotJson: text('warnings_snapshot_json').notNull().default('[]'),
  coverageSnapshotJson: text('coverage_snapshot_json').notNull().default('{}'),
  outputParametersJson: text('output_parameters_json').notNull().default('{}'),
  workflowSnapshotJson: text('workflow_snapshot_json').notNull().default('{}'),
  status: text('status').notNull().default('draft'), // draft/under_review/returned/final/historical
  createdBy: integer('created_by').notNull().references(() => appUser.id),
  createdAt: text('created_at').notNull(),
  finalizedBy: integer('finalized_by').references(() => appUser.id),
  finalizedAt: text('finalized_at'),
  updatedRevision: integer('updated_revision').notNull().default(1),
}, (t) => [
  uniqueIndex('uq_audit_report_id_pair').on(t.id, t.reportType),
  foreignKey({ columns: [t.templateId, t.reportType], foreignColumns: [reportTemplate.id, reportTemplate.reportType] }),
  check('ck_audit_report_type', sql`report_type in ('conformance','task')`),
  check('ck_audit_report_language', sql`language in ('zh','en')`),
  check('ck_audit_report_status', sql`status in ('draft','under_review','returned','final','historical')`),
  check('ck_report_type_anchor', sql`(report_type = 'conformance' and registration_period_id is not null and task_id is null) or (report_type = 'task' and task_id is not null and registration_period_id is null)`),
  check('ck_report_conformance_no_review', sql`report_type <> 'conformance' or status not in ('under_review','returned')`),
  check('ck_report_final_complete', sql`status not in ('final','historical') or (finalized_by is not null and finalized_at is not null)`),
  check('ck_audit_report_revision_no', sql`revision_no > 0`),
  check('ck_audit_report_updated_revision', sql`updated_revision > 0`),
  uniqueIndex('uq_report_period_revision').on(t.registrationPeriodId, t.revisionNo).where(sql`report_type = 'conformance'`),
  uniqueIndex('uq_report_task_revision').on(t.taskId, t.revisionNo).where(sql`report_type = 'task'`),
  uniqueIndex('uq_report_period_final').on(t.registrationPeriodId).where(sql`report_type = 'conformance' and status = 'final'`),
  uniqueIndex('uq_report_task_final').on(t.taskId).where(sql`report_type = 'task' and status = 'final'`),
])

/** 报告采用行（注册期按目标条款去重；任务报告按评估保留；缺口条款可无评估） */
export const reportAssessment = sqliteTable('report_assessment', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  reportId: integer('report_id').notNull().references(() => auditReport.id),
  reportType: text('report_type').notNull(), // conformance/task
  entryKey: text('entry_key').notNull(), // 注册期=目标条款；任务报告=评估标识
  targetItemId: integer('target_item_id').references(() => auditItem.id),
  assessmentId: integer('assessment_id').references(() => assessment.id),
  submissionId: integer('submission_id').references(() => executionSubmission.id),
  mappingId: integer('mapping_id').references(() => standardItemMapping.id),
  sourceSnapshotJson: text('source_snapshot_json').notNull(),
  relatedIssuesSnapshotJson: text('related_issues_snapshot_json').notNull().default('[]'), // 关联未关闭问题，不因新符合隐藏
  supplementalNote: text('supplemental_note'),
}, (t) => [
  uniqueIndex('uq_report_assessment_entry').on(t.reportId, t.entryKey),
  foreignKey({ columns: [t.reportId, t.reportType], foreignColumns: [auditReport.id, auditReport.reportType] }),
  check('ck_report_assessment_type', sql`report_type in ('conformance','task')`),
  check('ck_report_assessment_conformance_target', sql`report_type <> 'conformance' or target_item_id is not null`),
  check('ck_report_assessment_pair', sql`(assessment_id is null and submission_id is null and mapping_id is null) or (assessment_id is not null and submission_id is not null)`),
  uniqueIndex('uq_report_target_item').on(t.reportId, t.targetItemId).where(sql`report_type = 'conformance'`),
])

// ─────────────────────────── 公共支持 ───────────────────────────

/** 文件与业务对象关联（对象类型白名单与归属由服务端校验；内容版本绑定） */
export const fileLink = sqliteTable('file_link', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fileId: integer('file_id').notNull().references(() => storedFile.id),
  objectType: text('object_type').notNull(),
  objectId: integer('object_id').notNull(),
  contentRevision: integer('content_revision').notNull().default(1),
  usage: text('usage').notNull(), // 源文件/证据/附件/输出
  sortOrder: integer('sort_order').notNull().default(0),
  createdBy: integer('created_by').references(() => appUser.id),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('uq_file_link').on(t.fileId, t.objectType, t.objectId, t.contentRevision, t.usage),
  check('ck_file_link_revision', sql`content_revision > 0`),
  index('ix_file_link_object').on(t.objectType, t.objectId, t.contentRevision),
])

/** 业务事件（提交/审批/签认/关键历史；待办从业务状态与未完成事件查询，不建通用流程引擎） */
export const businessEvent = sqliteTable('business_event', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  objectType: text('object_type').notNull(),
  objectId: integer('object_id').notNull(),
  action: text('action').notNull(),
  contentRevision: integer('content_revision'),
  actorId: integer('actor_id').references(() => appUser.id),
  actorSnapshotJson: text('actor_snapshot_json').notNull().default('{}'),
  occurredAt: text('occurred_at').notNull(),
  workflowSettingId: integer('workflow_setting_id').references(() => appSetting.id),
  workflowSnapshotJson: text('workflow_snapshot_json'),
  assignedTo: integer('assigned_to').references(() => appUser.id), // 当前待办办理人，历史事件可空
  state: text('state').notNull().default('completed'), // pending/completed/cancelled
  comment: text('comment'),
  contentSnapshotJson: text('content_snapshot_json'),
  dedupKey: text('dedup_key').unique(), // 动作去重键（空=不去重）
}, (t) => [
  check('ck_business_event_state', sql`state in ('pending','completed','cancelled')`),
  index('ix_business_event_object').on(t.objectType, t.objectId, t.id),
  index('ix_business_event_todo').on(t.assignedTo, t.state),
])

/** 操作日志（登录/敏感查看/导出/运维；与业务审批分开，脱敏不存凭据） */
export const operationLog = sqliteTable('operation_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  actorId: integer('actor_id').references(() => appUser.id),
  actorSnapshotJson: text('actor_snapshot_json').notNull().default('{}'),
  action: text('action').notNull(),
  objectType: text('object_type'),
  objectId: integer('object_id'),
  occurredAt: text('occurred_at').notNull(),
  result: text('result').notNull(), // success/failure
  detailsJson: text('details_json').notNull().default('{}'),
}, (t) => [
  check('ck_operation_log_result', sql`result in ('success','failure')`),
  index('ix_operation_time').on(t.occurredAt, t.actorId),
])

/** 站内通知（按收件人+事件键去重；已读只影响通知本身） */
export const notification = sqliteTable('notification', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  recipientId: integer('recipient_id').notNull().references(() => appUser.id),
  eventKey: text('event_key').notNull(),
  category: text('category').notNull(), // 分派/待办/临期/逾期等通知业务分类
  urgency: text('urgency').notNull().default('normal'),
  title: text('title').notNull(),
  content: text('content').notNull(),
  objectType: text('object_type').notNull(),
  objectId: integer('object_id').notNull(),
  createdAt: text('created_at').notNull(),
  readAt: text('read_at'),
}, (t) => [
  uniqueIndex('uq_notification_event').on(t.recipientId, t.eventKey),
  index('ix_notification_inbox').on(t.recipientId, t.readAt, t.createdAt),
])

/** 模拟外部集成（SMS（安全管理体系）关联与推送；本系统主控整改，外部响应不改写问题状态） */
export const integrationRecord = sqliteTable('integration_record', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  systemCode: text('system_code').notNull(),
  objectType: text('object_type').notNull(),
  objectId: integer('object_id').notNull(),
  externalId: text('external_id'),
  mode: text('mode').notNull().default('simulated'), // simulated/live（当前演示=simulated）
  status: text('status').notNull().default('pending'), // pending/success/failure
  sourceEventId: integer('source_event_id').references(() => businessEvent.id),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  requestSnapshotJson: text('request_snapshot_json').notNull().default('{}'),
  responseSnapshotJson: text('response_snapshot_json').notNull().default('{}'),
  attemptedAt: text('attempted_at'),
  retryCount: integer('retry_count').notNull().default(0),
}, (t) => [
  uniqueIndex('uq_integration_object').on(t.systemCode, t.objectType, t.objectId),
  check('ck_integration_mode', sql`mode in ('simulated','live')`),
  check('ck_integration_status', sql`status in ('pending','success','failure')`),
  check('ck_integration_retry', sql`retry_count >= 0`),
])
