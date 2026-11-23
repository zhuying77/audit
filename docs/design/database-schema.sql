-- 邮航运行质量审计系统：目标表结构参考，第 1.0 版，2026-11-23。
-- 仅供空白隔离数据库验证；不是现有开发库的迁移脚本。
-- 字段与关系设计依据同目录 database-design.md；状态转换和权限由业务服务验证。
pragma foreign_keys = on;

-- table: organization | 组织与被审计单位
create table organization (
  id integer primary key autoincrement, -- 稳定标识
  parent_id integer references organization(id), -- 上级组织
  code text not null unique, -- 组织编码
  name text not null, -- 组织名称
  kind text not null default 'department', -- 公司、部门、站点等分类
  status text not null default 'active' check (status in ('active','inactive')), -- 在用状态
  created_at text not null, -- 创建时间
  updated_at text not null, -- 更新时间
  check (parent_id is null or parent_id <> id)
);

-- table: app_user | 用户与审计员档案
create table app_user (
  id integer primary key autoincrement, -- 稳定人员标识
  organization_id integer not null references organization(id), -- 所属组织
  account text not null unique, -- 演示身份账号
  display_name text not null, -- 姓名
  job_title text, -- 岗位
  phone text, -- 电话
  email text, -- 邮件地址，仅档案
  auditor_grade text, -- 审计员等级，仅档案
  profile_json text not null default '{}', -- 其他基本档案
  status text not null default 'active' check (status in ('active','inactive')), -- 在岗可用状态
  created_at text not null,
  updated_at text not null
);

-- table: role | 业务角色与操作权限
create table role (
  id integer primary key autoincrement,
  code text not null unique, -- 角色编码
  name text not null, -- 角色名称
  permissions_json text not null default '[]', -- 菜单及操作权限码集合
  status text not null default 'active' check (status in ('active','inactive')),
  created_at text not null,
  updated_at text not null
);

-- table: user_role | 用户角色及数据范围授权
create table user_role (
  id integer primary key autoincrement,
  user_id integer not null references app_user(id),
  role_id integer not null references role(id),
  scope_mode text not null check (scope_mode in ('all','organization','self','task')), -- 数据范围
  organization_id integer references organization(id), -- 组织范围锚点
  valid_from text not null, -- 生效时间
  valid_until text, -- 到期时间，空表示不限定
  status text not null default 'active' check (status in ('active','revoked')),
  granted_by integer not null references app_user(id),
  granted_at text not null,
  check ((scope_mode = 'organization' and organization_id is not null) or (scope_mode <> 'organization' and organization_id is null)),
  check (valid_until is null or valid_until > valid_from)
);
create index ix_user_role_lookup on user_role(user_id,status,valid_until);

-- table: app_setting | 轻量配置及其历史版本
create table app_setting (
  id integer primary key autoincrement,
  code text not null, -- 流程、风险、日历、通知、公司资料等配置编码
  revision_no integer not null check (revision_no > 0),
  name text not null,
  value_json text not null, -- 经结构校验的配置内容
  status text not null default 'draft' check (status in ('draft','active','historical')),
  effective_at text,
  created_by integer references app_user(id),
  created_at text not null,
  unique (code,revision_no)
);
create unique index uq_setting_active on app_setting(code) where status = 'active';

-- table: calendar_day | 日历例外日期
create table calendar_day (
  id integer primary key autoincrement,
  setting_id integer not null references app_setting(id), -- 对应日历配置版本
  calendar_date text not null, -- 中国业务日历日期
  is_workday integer not null check (is_workday in (0,1)), -- 休息或补班
  reason text,
  unique (setting_id,calendar_date)
);

-- table: stored_file | 文件存档元数据
create table stored_file (
  id integer primary key autoincrement,
  storage_path text not null unique, -- 受控存档根目录内的相对路径
  original_name text not null,
  media_type text not null,
  byte_size integer not null check (byte_size >= 0),
  file_hash text not null, -- 内容哈希，不作为全局唯一键
  uploaded_by integer references app_user(id),
  uploaded_at text not null,
  retention_until text, -- 最早可受控处置日期，不自动删除
  status text not null default 'available' check (status in ('available','missing','retired'))
);
create index ix_file_hash on stored_file(file_hash);

-- table: app_meta | 现有迁移链验证及轻量元信息
create table app_meta (
  key text primary key,
  value text
);

-- table: standard_version | 标准版本
create table standard_version (
  id integer primary key autoincrement,
  code text not null unique, -- 版本显示编码
  name text not null,
  status text not null default 'draft' check (status in ('draft','published','historical'))
);

-- table: standard_discipline | 专业字典
create table standard_discipline (
  id integer primary key autoincrement,
  code text not null unique,
  name text not null,
  not_applicable integer not null default 0 check (not_applicable in (0,1)) -- 当前公司专业适用配置
);

-- table: standard_subsection | 标准子部分
create table standard_subsection (
  id integer primary key autoincrement,
  discipline_code text not null references standard_discipline(code),
  version_code text not null references standard_version(code),
  code text not null,
  title text not null,
  unique (version_code,discipline_code,code)
);

-- table: import_batch | 标准导入批次
create table import_batch (
  id integer primary key autoincrement,
  file_name text not null,
  file_hash text not null unique, -- 保持现有文件级重复识别
  version_code text not null, -- 导入时标准版本可尚未发布，不设版本外键
  importer text not null default '演示账号', -- 保留原显示姓名
  import_time text not null,
  status text not null default 'parsed' check (status in ('parsed','published')),
  upload_path text not null, -- 兼容已有存档定位字段
  stats_json text not null default '{}',
  importer_user_id integer references app_user(id), -- 身份体系接入后补充
  cross_check_json text, -- 条款号交叉校验的文件引用、结果及版本差异
  publish_time text, -- 发布时间（T4 已落地命名；原设计名 published_at 弃用）
  publish_residual_ack integer -- 发布时「已知悉未识别残余」勾选留痕（T4 已落地，D4）
);

-- table: import_item_result | 逐条解析及人工校核
create table import_item_result (
  id integer primary key autoincrement,
  batch_id integer not null references import_batch(id),
  code text not null,
  subsection_code text not null,
  confidence text not null default 'ok',
  parsed_json text not null,
  revised_json text,
  source_json text not null default '[]',
  residual_dispositions_json text not null default '[]',
  has_annex integer not null default 0 check (has_annex in (0,1)),
  review_status text not null default 'pending' check (review_status in ('pending','confirmed','corrected')),
  reviewer text,
  reviewed_at text,
  reviewer_user_id integer references app_user(id)
);
create index ix_import_result_batch on import_item_result(batch_id,review_status);

-- table: audit_item | 标准条款
create table audit_item (
  id integer primary key autoincrement,
  code text not null,
  version_code text not null references standard_version(code),
  discipline_code text not null references standard_discipline(code),
  subsection_code text not null,
  text_en text not null,
  text_zh text,
  translation_status text not null default 'pending',
  nature text not null, -- 沿用现有强制或建议性质编码
  markers_json text not null default '[]',
  actions_json text not null default '[]',
  guidance text,
  maturity_desired text,
  maturity_suitability text,
  source_result_id integer unique references import_item_result(id), -- 追溯校核结果及批次原件
  unique (code,version_code),
  foreign key (version_code,discipline_code,subsection_code) references standard_subsection(version_code,discipline_code,code)
);
create index ix_item_scope on audit_item(version_code,discipline_code,subsection_code);

-- table: maturity_criteria | 标准成熟度判据
create table maturity_criteria (
  id integer primary key autoincrement,
  item_code text not null,
  version_code text not null,
  tier_level text not null,
  seq text not null,
  text text not null,
  sort_order integer not null default 0,
  foreign key (item_code,version_code) references audit_item(code,version_code),
  unique (item_code,version_code,tier_level,seq)
);

-- table: standard_item_mapping | 经人工确认的新旧条款映射
create table standard_item_mapping (
  id integer primary key autoincrement,
  source_item_id integer not null references audit_item(id),
  target_item_id integer not null references audit_item(id),
  change_kind text not null check (change_kind in ('unchanged','substantive')),
  allow_reuse integer not null default 0 check (allow_reuse in (0,1)),
  basis text not null,
  confirmed_by integer not null references app_user(id),
  confirmed_at text not null,
  unique (source_item_id,target_item_id),
  check (source_item_id <> target_item_id),
  check (allow_reuse = 0 or change_kind = 'unchanged')
);

-- table: auditor_authorization | 整专业授权
create table auditor_authorization (
  id integer primary key autoincrement,
  user_id integer not null references app_user(id),
  discipline_code text not null references standard_discipline(code),
  valid_from text not null,
  valid_until text not null,
  status text not null default 'active' check (status in ('active','suspended','revoked')),
  basis text not null,
  certificate_file_id integer references stored_file(id),
  granted_by integer not null references app_user(id),
  granted_at text not null,
  check (valid_until >= valid_from)
);
create index ix_authorization_user on auditor_authorization(user_id,discipline_code,status,valid_until);

-- table: auditor_training | 培训与证书档案
create table auditor_training (
  id integer primary key autoincrement,
  user_id integer not null references app_user(id),
  course_name text not null,
  institution text,
  trained_on text not null,
  result text,
  certificate_no text,
  valid_until text,
  certificate_file_id integer references stored_file(id),
  notes text,
  created_at text not null
);

-- table: checklist_template | 检查单模板版本
create table checklist_template (
  id integer primary key autoincrement,
  code text not null, -- 同一模板的持续编码
  revision_no integer not null check (revision_no > 0),
  name text not null,
  kind text not null check (kind in ('standard','custom_standard','internal')),
  content_json text not null, -- 组成项、来源版本、说明及字段配置
  status text not null default 'draft' check (status in ('draft','published','historical','inactive')),
  applicable_scope_json text not null default '{}',
  source_file_id integer references stored_file(id),
  created_by integer not null references app_user(id),
  created_at text not null,
  published_at text,
  unique (code,revision_no)
);
create unique index uq_checklist_template_published on checklist_template(code) where status = 'published';

-- table: checklist | 业务检查单身份
create table checklist (
  id integer primary key autoincrement,
  code text not null unique,
  name text not null,
  kind text not null check (kind in ('standard','custom_standard','internal')),
  source_template_id integer references checklist_template(id), -- 衍生来源，后续独立维护
  auto_group_key text unique, -- 自动组标准单的稳定专业和子部分分组键
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_by integer references app_user(id),
  created_at text not null,
  updated_at text not null
);

-- table: checklist_version | 受控检查单版本
create table checklist_version (
  id integer primary key autoincrement,
  checklist_id integer not null references checklist(id),
  revision_no integer not null check (revision_no > 0),
  status text not null default 'draft' check (status in ('draft','under_review','returned','effective','historical','inactive')),
  applicable_scope_json text not null default '{}',
  field_config_json text not null default '{}',
  workflow_snapshot_json text not null default '{}',
  created_by integer references app_user(id),
  created_at text not null,
  submitted_at text,
  effective_at text,
  unique (checklist_id,revision_no),
  unique (id,checklist_id)
);
create unique index uq_checklist_effective on checklist_version(checklist_id) where status = 'effective';

-- table: checklist_item | 检查单版本组成项
create table checklist_item (
  id integer primary key autoincrement,
  checklist_version_id integer not null references checklist_version(id),
  item_key text not null, -- 同一检查单跨修订可匹配的组成项键
  sort_order integer not null,
  source_type text not null check (source_type in ('standard','internal')),
  standard_item_id integer references audit_item(id),
  requirement_text text, -- 自定义要求正文
  requirement_text_en text,
  check_instruction text,
  unique (checklist_version_id,item_key),
  check ((source_type = 'standard' and standard_item_id is not null) or (source_type = 'internal' and standard_item_id is null and requirement_text is not null))
);

-- table: audit_plan_batch | 年度计划整批编制审批发布
create table audit_plan_batch (
  id integer primary key autoincrement,
  code text not null unique,
  plan_year integer not null,
  name text not null,
  status text not null default 'draft' check (status in ('draft','under_review','returned','published')),
  revision_no integer not null default 1 check (revision_no > 0),
  workflow_snapshot_json text not null default '{}',
  published_snapshot_json text,
  created_by integer not null references app_user(id),
  created_at text not null,
  published_at text
);

-- table: audit_plan_entry | 年度条目及专项立项
create table audit_plan_entry (
  id integer primary key autoincrement,
  batch_id integer references audit_plan_batch(id),
  source_type text not null check (source_type in ('annual','special')),
  code text not null unique,
  name text not null,
  audited_unit_id integer not null references organization(id),
  audit_type text not null check (audit_type in ('FA','SA','SP','AO','AI')), -- 审计类型编码：FA 全面、SA 系统、SP 专项、AO 航站外委、AI 驻站机构
  discipline_codes_json text not null default '[]',
  planned_month_from text not null,
  planned_month_until text not null,
  proposed_leader_id integer references app_user(id),
  background text,
  status text not null default 'draft' check (status in ('draft','under_review','returned','active','reduced')),
  published_scope_json text,
  workflow_snapshot_json text not null default '{}',
  created_by integer not null references app_user(id),
  created_at text not null,
  approved_at text,
  check ((source_type = 'annual' and batch_id is not null) or (source_type = 'special' and batch_id is null)),
  check (planned_month_until >= planned_month_from)
);
create index ix_plan_unit on audit_plan_entry(audited_unit_id,status,planned_month_from);

-- table: plan_checklist | 计划预挂及有效检查范围
create table plan_checklist (
  id integer primary key autoincrement,
  plan_entry_id integer not null references audit_plan_entry(id),
  template_id integer references checklist_template(id),
  checklist_id integer references checklist(id),
  checklist_version_id integer,
  original_selection_json text not null, -- 原发布选择内容，自动更新不覆盖
  status text not null default 'active' check (status in ('active','reduced')),
  created_at text not null,
  foreign key (checklist_version_id,checklist_id) references checklist_version(id,checklist_id),
  check ((checklist_id is null and checklist_version_id is null and template_id is not null) or (checklist_id is not null and checklist_version_id is not null))
);
create unique index uq_plan_checklist on plan_checklist(plan_entry_id,checklist_id) where checklist_id is not null;
create unique index uq_plan_template on plan_checklist(plan_entry_id,template_id) where checklist_id is null;

-- table: plan_change | 已发布计划受控变更
create table plan_change (
  id integer primary key autoincrement,
  plan_entry_id integer not null references audit_plan_entry(id),
  change_type text not null check (change_type in ('adjust','reduce','other')),
  reason text not null,
  before_snapshot_json text not null,
  after_snapshot_json text not null,
  workflow_snapshot_json text not null default '{}',
  status text not null default 'draft' check (status in ('draft','under_review','returned','approved','rejected')),
  requested_by integer not null references app_user(id),
  requested_at text not null,
  approved_by integer references app_user(id),
  approved_at text,
  applied_at text
);

-- table: audit_task | 月度排期及一次审计任务
create table audit_task (
  id integer primary key autoincrement,
  plan_entry_id integer not null unique references audit_plan_entry(id), -- 当前简单方案一条安排形成一个任务
  code text not null unique,
  name text not null,
  leader_id integer references app_user(id),
  start_date text,
  end_date text,
  preparation_json text not null default '{}',
  status text not null default 'preparing' check (status in ('preparing','dispatched','in_progress','completed','withdrawn')),
  created_at text not null,
  dispatched_at text,
  check (end_date is null or start_date is null or end_date >= start_date)
);

-- table: task_member | 任务成员及参与业绩
create table task_member (
  id integer primary key autoincrement,
  task_id integer not null references audit_task(id),
  user_id integer not null references app_user(id),
  roles_json text not null default '[]',
  performance_json text not null default '{}', -- 工作评价和表现，实际工作量从执行记录计算
  evaluated_by integer references app_user(id),
  evaluated_at text,
  unique (task_id,user_id)
);

-- table: checklist_execution | 同任务同检查单唯一执行实例
create table checklist_execution (
  id integer primary key autoincrement,
  task_id integer not null references audit_task(id),
  plan_checklist_id integer not null unique references plan_checklist(id),
  checklist_id integer not null references checklist(id),
  checklist_version_id integer not null,
  owner_id integer not null references app_user(id),
  scheduled_date text,
  original_scope_snapshot_json text not null,
  status text not null default 'not_started' check (status in ('not_started','filling','submitted','returned','approved','withdrawn')),
  scope_status text not null default 'active' check (scope_status in ('active','reduced')),
  first_filled_at text,
  first_submitted_at text,
  dispatched_at text not null,
  updated_revision integer not null default 1,
  unique (task_id,checklist_id),
  foreign key (checklist_version_id,checklist_id) references checklist_version(id,checklist_id),
  check (updated_revision > 0),
  check (scope_status <> 'reduced' or first_filled_at is null)
);
create index ix_execution_queue on checklist_execution(owner_id,status,scheduled_date);

-- table: assessment | 执行检查项、分工与评估
create table assessment (
  id integer primary key autoincrement,
  execution_id integer not null references checklist_execution(id),
  item_key text not null,
  checklist_item_id integer references checklist_item(id),
  source_type text not null check (source_type in ('standard','internal','temporary')),
  standard_item_id integer references audit_item(id),
  source_snapshot_json text not null,
  sort_order integer not null,
  is_active integer not null default 1 check (is_active in (0,1)),
  assignee_id integer not null references app_user(id),
  assessed_on text, -- 实际评估日期，不以提交日冒充
  conclusion text check (conclusion in ('documented_implemented','documented_only','implemented_only','neither','conforming','nonconforming','not_applicable')),
  comment text,
  reference_documents_json text not null default '[]',
  actions_json text not null default '[]',
  maturity_json text, -- 判据记录、人工档位及支撑说明
  not_applicable_reason text,
  appended_by integer references app_user(id),
  appended_at text,
  append_reason text,
  first_filled_at text,
  updated_by integer references app_user(id),
  updated_at text not null,
  updated_revision integer not null default 1 check (updated_revision > 0),
  unique (execution_id,item_key),
  check (source_type <> 'standard' or standard_item_id is not null),
  check (source_type <> 'internal' or standard_item_id is null),
  check (conclusion is null or (source_type = 'standard' and conclusion in ('documented_implemented','documented_only','implemented_only','neither','not_applicable')) or (source_type in ('internal','temporary') and conclusion in ('conforming','nonconforming','not_applicable'))),
  check (conclusion <> 'not_applicable' or (not_applicable_reason is not null and length(trim(not_applicable_reason)) > 0))
);
create index ix_assessment_assignee on assessment(assignee_id,is_active);
create index ix_assessment_coverage on assessment(standard_item_id,assessed_on,execution_id);

-- table: execution_submission | 历次提交及组长复核
create table execution_submission (
  id integer primary key autoincrement,
  execution_id integer not null references checklist_execution(id),
  submission_no integer not null check (submission_no > 0),
  content_snapshot_json text not null, -- 提交范围、评估内容与每条修订号
  submitted_by integer not null references app_user(id),
  submitted_at text not null,
  review_status text not null default 'pending' check (review_status in ('pending','returned','approved')),
  reviewed_by integer references app_user(id),
  reviewed_at text,
  review_comment text,
  unique (execution_id,submission_no)
);
create unique index uq_submission_pending on execution_submission(execution_id) where review_status = 'pending';
create unique index uq_submission_approved on execution_submission(execution_id) where review_status = 'approved';

-- table: offline_transfer | 简单离线文件往返
create table offline_transfer (
  id integer primary key autoincrement,
  execution_id integer not null references checklist_execution(id),
  transfer_key text not null unique,
  structure_version integer not null default 1,
  baseline_snapshot_json text not null, -- 实例版本、逐项修订与人员范围
  export_file_id integer references stored_file(id),
  exported_by integer not null references app_user(id),
  exported_at text not null,
  return_file_id integer references stored_file(id),
  returned_hash text,
  returned_by integer references app_user(id),
  returned_at text,
  status text not null default 'exported' check (status in ('exported','previewed','imported','conflict','rejected')),
  result_json text not null default '{}'
);
create unique index uq_offline_return on offline_transfer(execution_id,returned_hash) where returned_hash is not null and status = 'imported';

-- table: issue | 问题台账与整改总状态
create table issue (
  id integer primary key autoincrement,
  assessment_id integer not null unique references assessment(id),
  number text not null unique,
  ledger_status text not null default 'draft' check (ledger_status in ('draft','registered','withdrawn')),
  registered_at text,
  discovered_on text not null,
  source_snapshot_json text not null,
  fact text, -- 草稿可未填完整，正式入账必须有事实
  category text check (category in ('finding','observation')),
  original_category text check (original_category in ('finding','observation')),
  severity integer check (severity between 1 and 5),
  likelihood integer check (likelihood between 1 and 5),
  risk_value integer,
  automatic_risk_level integer check (automatic_risk_level between 1 and 4),
  adjusted_risk_level integer check (adjusted_risk_level between 1 and 4),
  risk_adjustment_reason text,
  risk_adjusted_by integer references app_user(id), -- 风险等级人工调整人员
  risk_adjusted_at text, -- 风险等级人工调整时间
  risk_rule_snapshot_json text,
  department_id integer references organization(id),
  responsible_person_id integer references app_user(id),
  discovered_by integer not null references app_user(id),
  due_on text,
  original_due_on text,
  deadline_basis_snapshot_json text, -- 起算日、日历版本及实际采用工作日清单
  root_analysis_json text not null default '{}',
  root_approval_status text not null default 'draft' check (root_approval_status in ('draft','submitted','returned','approved')),
  root_submitted_by integer references app_user(id),
  root_submitted_at text,
  root_approved_by integer references app_user(id),
  root_approved_at text,
  root_approval_comment text,
  observation_disposition text check (observation_disposition in ('no_action','voluntary_action','upgrade')),
  disposition_reason text,
  disposition_by integer references app_user(id),
  disposition_at text,
  status text not null default 'awaiting_confirmation' check (status in ('awaiting_confirmation','root_analysis','action_planning','rectifying','awaiting_verification','closed','withdrawn')),
  closed_at text,
  archived_at text,
  retention_until text,
  archive_snapshot_json text,
  created_at text not null,
  updated_at text not null,
  updated_revision integer not null default 1 check (updated_revision > 0),
  check (risk_value = severity * likelihood),
  check (adjusted_risk_level is null or (risk_adjustment_reason is not null and length(trim(risk_adjustment_reason)) > 0 and risk_adjusted_by is not null and risk_adjusted_at is not null)),
  check (ledger_status <> 'registered' or (registered_at is not null and fact is not null and length(trim(fact)) > 0 and category is not null and original_category is not null and severity is not null and likelihood is not null and risk_value is not null and automatic_risk_level is not null and risk_rule_snapshot_json is not null and department_id is not null and responsible_person_id is not null)),
  check (status <> 'closed' or closed_at is not null),
  check (archived_at is null or (closed_at is not null and retention_until is not null and archive_snapshot_json is not null))
);
create index ix_issue_unit_state on issue(department_id,ledger_status,status,due_on);
create index ix_issue_closed on issue(category,closed_at);

-- table: problem_confirmation | 一问题一确认单
create table problem_confirmation (
  id integer primary key autoincrement,
  issue_id integer not null unique references issue(id),
  number text not null unique,
  content_snapshot_json text not null,
  content_revision integer not null default 1 check (content_revision > 0),
  workflow_snapshot_json text not null default '{}',
  status text not null default 'draft' check (status in ('draft','checking','signing','returned','effective')),
  prepared_by integer not null references app_user(id),
  prepared_at text not null,
  checked_by integer references app_user(id),
  checked_at text,
  signed_by integer references app_user(id),
  signed_at text,
  signer_snapshot_json text, -- 当时姓名、单位、授权及所签内容版本
  effective_at text,
  unique (id,issue_id),
  check (status <> 'effective' or (checked_by is not null and checked_at is not null and signed_by is not null and signed_at is not null and effective_at is not null and signer_snapshot_json is not null))
);

-- table: root_cause | 多个根因，按问题整体审批
create table root_cause (
  id integer primary key autoincrement,
  issue_id integer not null references issue(id),
  sort_order integer not null,
  description text not null,
  basis text,
  created_at text not null,
  updated_at text not null
);
create index ix_root_issue on root_cause(issue_id,sort_order);

-- table: corrective_action | 单一根因下的措施
create table corrective_action (
  id integer primary key autoincrement,
  root_cause_id integer not null references root_cause(id),
  sort_order integer not null,
  action_type text not null check (action_type in ('corrective','preventive')),
  description text not null,
  execution_status text not null default 'planned' check (execution_status in ('planned','in_progress','completed')),
  execution_note text,
  completed_at text, -- 实际执行完成时间，不是独立计划期限
  created_at text not null,
  updated_at text not null
);
create index ix_action_root on corrective_action(root_cause_id,sort_order);

-- table: problem_verification | 一问题一验证单
create table problem_verification (
  id integer primary key autoincrement,
  issue_id integer not null unique references issue(id),
  confirmation_id integer not null unique,
  number text not null unique,
  status text not null default 'draft' check (status in ('draft','awaiting_verification','returned','passed')),
  created_by integer not null references app_user(id),
  created_at text not null,
  foreign key (confirmation_id,issue_id) references problem_confirmation(id,issue_id)
);

-- table: verification_record | 一次问题整体验证记录
create table verification_record (
  id integer primary key autoincrement,
  verification_id integer not null references problem_verification(id),
  attempt_no integer not null check (attempt_no > 0),
  materials_snapshot_json text not null,
  submitted_by integer not null references app_user(id),
  submitted_at text not null,
  verified_by integer references app_user(id),
  verified_at text,
  method text check (method in ('onsite','document')),
  conclusion text check (conclusion in ('pass','fail')),
  comment text,
  processing_result text check (processing_result in ('close','return')),
  unique (verification_id,attempt_no),
  check (conclusion is null or (verified_by is not null and verified_at is not null and method is not null and processing_result is not null)),
  check (conclusion <> 'fail' or (comment is not null and length(trim(comment)) > 0)),
  check (conclusion is null or (conclusion = 'pass' and processing_result = 'close') or (conclusion = 'fail' and processing_result = 'return'))
);
create unique index uq_verification_pending on verification_record(verification_id) where conclusion is null;

-- table: extension_request | 统一问题期限的逐次延期
create table extension_request (
  id integer primary key autoincrement,
  issue_id integer not null references issue(id),
  old_due_on text not null,
  requested_due_on text not null,
  reason text not null,
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  requested_by integer not null references app_user(id),
  requested_at text not null,
  approved_by integer references app_user(id),
  approved_at text,
  approval_comment text,
  check (requested_due_on > old_due_on),
  check (status = 'submitted' or (approved_by is not null and approved_at is not null))
);
create unique index uq_extension_pending on extension_request(issue_id) where status = 'submitted';

-- table: registration_period | 二十四个月注册期及汇编范围
create table registration_period (
  id integer primary key autoincrement,
  code text not null unique,
  name text not null,
  starts_on text not null,
  ends_on text not null,
  standard_version_id integer not null references standard_version(id),
  scope_json text not null default '{}', -- 专业及条款范围配置，不增加不适用层级
  company_info_json text not null default '{}',
  status text not null default 'active' check (status in ('active','historical')),
  created_at text not null,
  updated_at text not null,
  check (ends_on > starts_on)
);

-- table: report_template | 报告模板版本
create table report_template (
  id integer primary key autoincrement,
  code text not null,
  revision_no integer not null check (revision_no > 0),
  report_type text not null check (report_type in ('conformance','task')),
  name text not null,
  content_json text not null, -- 章节、版式和基础必填规则
  applicable_standard_version_id integer references standard_version(id),
  source_file_id integer references stored_file(id),
  validation_note text, -- 内部校核说明，不冒充外部格式认证
  status text not null default 'draft' check (status in ('draft','published','historical','inactive')),
  created_by integer not null references app_user(id),
  created_at text not null,
  published_at text,
  unique (code,revision_no),
  unique (id,report_type)
);
create unique index uq_report_template_published on report_template(code) where status = 'published';

-- table: audit_report | 两类报告及其逐次修订
create table audit_report (
  id integer primary key autoincrement, -- 一行代表一份报告的一个修订
  report_type text not null check (report_type in ('conformance','task')),
  registration_period_id integer references registration_period(id),
  task_id integer references audit_task(id),
  revision_no integer not null check (revision_no > 0),
  name text not null,
  language text not null check (language in ('zh','en')),
  template_id integer not null references report_template(id),
  template_snapshot_json text not null,
  assessment_cutoff_on text not null,
  issue_state_captured_at text not null, -- 与评估截止日分别表示
  selection_parameters_json text not null,
  selection_trace_json text not null default '{}', -- 候选、排除原因及映射依据
  source_fingerprint text,
  company_snapshot_json text not null default '{}',
  body_json text not null default '{}', -- 人工正文和补充说明，不覆盖源评估
  warnings_snapshot_json text not null default '[]',
  coverage_snapshot_json text not null default '{}',
  output_parameters_json text not null default '{}',
  workflow_snapshot_json text not null default '{}',
  status text not null default 'draft' check (status in ('draft','under_review','returned','final','historical')),
  created_by integer not null references app_user(id),
  created_at text not null,
  finalized_by integer references app_user(id),
  finalized_at text,
  updated_revision integer not null default 1 check (updated_revision > 0),
  unique (id,report_type),
  foreign key (template_id,report_type) references report_template(id,report_type),
  check ((report_type = 'conformance' and registration_period_id is not null and task_id is null) or (report_type = 'task' and task_id is not null and registration_period_id is null)),
  check (report_type <> 'conformance' or status not in ('under_review','returned')),
  check (status not in ('final','historical') or (finalized_by is not null and finalized_at is not null))
);
create unique index uq_report_period_revision on audit_report(registration_period_id,revision_no) where report_type = 'conformance';
create unique index uq_report_task_revision on audit_report(task_id,revision_no) where report_type = 'task';
create unique index uq_report_period_final on audit_report(registration_period_id) where report_type = 'conformance' and status = 'final';
create unique index uq_report_task_final on audit_report(task_id) where report_type = 'task' and status = 'final';

-- table: report_assessment | 报告采用的评估来源与冻结内容
create table report_assessment (
  id integer primary key autoincrement,
  report_id integer not null references audit_report(id),
  report_type text not null check (report_type in ('conformance','task')), -- 用于约束两类报告不同的去重规则
  entry_key text not null, -- 注册期按目标条款，任务报告按评估标识去重
  target_item_id integer references audit_item(id),
  assessment_id integer references assessment(id), -- 缺口条款可无评估
  submission_id integer references execution_submission(id),
  mapping_id integer references standard_item_mapping(id),
  source_snapshot_json text not null,
  related_issues_snapshot_json text not null default '[]', -- 包含关联未关闭问题，不因新符合结论隐藏
  supplemental_note text,
  unique (report_id,entry_key),
  foreign key (report_id,report_type) references audit_report(id,report_type),
  check (report_type <> 'conformance' or target_item_id is not null),
  check ((assessment_id is null and submission_id is null and mapping_id is null) or (assessment_id is not null and submission_id is not null))
);
create unique index uq_report_target_item on report_assessment(report_id,target_item_id) where report_type = 'conformance';

-- table: file_link | 文件与业务内容版本的关联
create table file_link (
  id integer primary key autoincrement,
  file_id integer not null references stored_file(id),
  object_type text not null, -- 允许的业务表名由服务端白名单限定
  object_id integer not null,
  content_revision integer not null default 1 check (content_revision > 0),
  usage text not null, -- 源文件、证据、附件、输出等
  sort_order integer not null default 0,
  created_by integer references app_user(id),
  created_at text not null,
  unique (file_id,object_type,object_id,content_revision,usage)
);
create index ix_file_link_object on file_link(object_type,object_id,content_revision);

-- table: business_event | 提交审批签认及关键业务历史
create table business_event (
  id integer primary key autoincrement,
  object_type text not null,
  object_id integer not null,
  action text not null,
  content_revision integer,
  actor_id integer references app_user(id),
  actor_snapshot_json text not null default '{}',
  occurred_at text not null,
  workflow_setting_id integer references app_setting(id),
  workflow_snapshot_json text,
  assigned_to integer references app_user(id), -- 当前审批待办办理人，历史事件可空
  state text not null default 'completed' check (state in ('pending','completed','cancelled')),
  comment text,
  content_snapshot_json text,
  dedup_key text unique
);
create index ix_business_event_object on business_event(object_type,object_id,id);
create index ix_business_event_todo on business_event(assigned_to,state);

-- table: operation_log | 登录敏感查看导出及运维日志
create table operation_log (
  id integer primary key autoincrement,
  actor_id integer references app_user(id),
  actor_snapshot_json text not null default '{}',
  action text not null,
  object_type text,
  object_id integer,
  occurred_at text not null,
  result text not null check (result in ('success','failure')),
  details_json text not null default '{}' -- 脱敏内容，不存凭据
);
create index ix_operation_time on operation_log(occurred_at,actor_id);

-- table: notification | 每个收件人的站内通知
create table notification (
  id integer primary key autoincrement,
  recipient_id integer not null references app_user(id),
  event_key text not null,
  category text not null,
  urgency text not null default 'normal',
  title text not null,
  content text not null,
  object_type text not null,
  object_id integer not null,
  created_at text not null,
  read_at text,
  unique (recipient_id,event_key)
);
create index ix_notification_inbox on notification(recipient_id,read_at,created_at);

-- table: integration_record | 模拟外部关联及状态推送结果
create table integration_record (
  id integer primary key autoincrement,
  system_code text not null,
  object_type text not null,
  object_id integer not null,
  external_id text,
  mode text not null default 'simulated' check (mode in ('simulated','live')),
  status text not null default 'pending' check (status in ('pending','success','failure')),
  source_event_id integer references business_event(id),
  idempotency_key text not null unique,
  request_snapshot_json text not null default '{}',
  response_snapshot_json text not null default '{}',
  attempted_at text,
  retry_count integer not null default 0 check (retry_count >= 0),
  unique (system_code,object_type,object_id)
);
