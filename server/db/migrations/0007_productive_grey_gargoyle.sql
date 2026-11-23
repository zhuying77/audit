-- 重建表期间把外键检查推迟到提交：外键开关在事务内改不了，而删旧表时子表的行还引用着它
PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_audit_report` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`report_type` text NOT NULL,
	`registration_period_id` integer,
	`task_id` integer,
	`revision_no` integer NOT NULL,
	`name` text NOT NULL,
	`language` text NOT NULL,
	`template_id` integer NOT NULL,
	`template_snapshot_json` text NOT NULL,
	`assessment_cutoff_on` text NOT NULL,
	`issue_state_captured_at` text NOT NULL,
	`selection_parameters_json` text NOT NULL,
	`selection_trace_json` text DEFAULT '{}' NOT NULL,
	`source_fingerprint` text,
	`company_snapshot_json` text DEFAULT '{}' NOT NULL,
	`body_json` text DEFAULT '{}' NOT NULL,
	`warnings_snapshot_json` text DEFAULT '[]' NOT NULL,
	`coverage_snapshot_json` text DEFAULT '{}' NOT NULL,
	`output_parameters_json` text DEFAULT '{}' NOT NULL,
	`workflow_snapshot_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	`finalized_by` integer,
	`finalized_at` text,
	`updated_revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`registration_period_id`) REFERENCES `registration_period`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `audit_task`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`finalized_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`template_id`,`report_type`) REFERENCES `report_template`(`id`,`report_type`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_audit_report_type" CHECK(report_type in ('conformance','task')),
	CONSTRAINT "ck_audit_report_language" CHECK(language in ('zh','en')),
	CONSTRAINT "ck_audit_report_status" CHECK(status in ('draft','under_review','returned','final','historical')),
	CONSTRAINT "ck_report_type_anchor" CHECK((report_type = 'conformance' and registration_period_id is not null and task_id is null) or (report_type = 'task' and task_id is not null and registration_period_id is null)),
	CONSTRAINT "ck_report_conformance_no_review" CHECK(report_type <> 'conformance' or status not in ('under_review','returned')),
	CONSTRAINT "ck_report_final_complete" CHECK(status not in ('final','historical') or (finalized_by is not null and finalized_at is not null)),
	CONSTRAINT "ck_audit_report_revision_no" CHECK(revision_no > 0),
	CONSTRAINT "ck_audit_report_updated_revision" CHECK(updated_revision > 0)
);
--> statement-breakpoint
INSERT INTO `__new_audit_report`("id", "report_type", "registration_period_id", "task_id", "revision_no", "name", "language", "template_id", "template_snapshot_json", "assessment_cutoff_on", "issue_state_captured_at", "selection_parameters_json", "selection_trace_json", "source_fingerprint", "company_snapshot_json", "body_json", "warnings_snapshot_json", "coverage_snapshot_json", "output_parameters_json", "workflow_snapshot_json", "status", "created_by", "created_at", "finalized_by", "finalized_at", "updated_revision") SELECT "id", "report_type", "registration_period_id", "task_id", "revision_no", "name", "language", "template_id", "template_snapshot_json", "assessment_cutoff_on", "issue_state_captured_at", "selection_parameters_json", "selection_trace_json", "source_fingerprint", "company_snapshot_json", "body_json", "warnings_snapshot_json", "coverage_snapshot_json", "output_parameters_json", "workflow_snapshot_json", "status", "created_by", "created_at", "finalized_by", "finalized_at", "updated_revision" FROM `audit_report`;--> statement-breakpoint
DROP TABLE `audit_report`;--> statement-breakpoint
ALTER TABLE `__new_audit_report` RENAME TO `audit_report`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_audit_report_id_pair` ON `audit_report` (`id`,`report_type`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_period_revision` ON `audit_report` (`registration_period_id`,`revision_no`) WHERE report_type = 'conformance';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_task_revision` ON `audit_report` (`task_id`,`revision_no`) WHERE report_type = 'task';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_period_final` ON `audit_report` (`registration_period_id`) WHERE report_type = 'conformance' and status = 'final';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_task_final` ON `audit_report` (`task_id`) WHERE report_type = 'task' and status = 'final';--> statement-breakpoint
CREATE TABLE `__new_import_item_result` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`batch_id` integer NOT NULL,
	`code` text NOT NULL,
	`subsection_code` text NOT NULL,
	`confidence` text DEFAULT 'ok' NOT NULL,
	`parsed_json` text NOT NULL,
	`revised_json` text,
	`source_json` text DEFAULT '[]' NOT NULL,
	`residual_dispositions_json` text DEFAULT '[]' NOT NULL,
	`has_annex` integer DEFAULT false NOT NULL,
	`review_status` text DEFAULT 'pending' NOT NULL,
	`reviewer` text,
	`reviewed_at` text,
	`reviewer_user_id` integer,
	FOREIGN KEY (`batch_id`) REFERENCES `import_batch`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reviewer_user_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_import_result_review_status" CHECK(review_status in ('pending','confirmed','corrected')),
	CONSTRAINT "ck_import_result_has_annex" CHECK(has_annex in (0,1))
);
--> statement-breakpoint
INSERT INTO `__new_import_item_result`("id", "batch_id", "code", "subsection_code", "confidence", "parsed_json", "revised_json", "source_json", "residual_dispositions_json", "has_annex", "review_status", "reviewer", "reviewed_at", "reviewer_user_id") SELECT "id", "batch_id", "code", "subsection_code", "confidence", "parsed_json", "revised_json", "source_json", "residual_dispositions_json", "has_annex", "review_status", "reviewer", "reviewed_at", "reviewer_user_id" FROM `import_item_result`;--> statement-breakpoint
DROP TABLE `import_item_result`;--> statement-breakpoint
ALTER TABLE `__new_import_item_result` RENAME TO `import_item_result`;--> statement-breakpoint
CREATE INDEX `ix_import_result_batch` ON `import_item_result` (`batch_id`,`review_status`);--> statement-breakpoint
CREATE TABLE `__new_app_setting` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`revision_no` integer NOT NULL,
	`name` text NOT NULL,
	`value_json` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`effective_at` text,
	`created_by` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_setting_revision_positive" CHECK(revision_no > 0),
	CONSTRAINT "ck_setting_status" CHECK(status in ('draft','active','historical'))
);
--> statement-breakpoint
INSERT INTO `__new_app_setting`("id", "code", "revision_no", "name", "value_json", "status", "effective_at", "created_by", "created_at") SELECT "id", "code", "revision_no", "name", "value_json", "status", "effective_at", "created_by", "created_at" FROM `app_setting`;--> statement-breakpoint
DROP TABLE `app_setting`;--> statement-breakpoint
ALTER TABLE `__new_app_setting` RENAME TO `app_setting`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_setting_code_revision` ON `app_setting` (`code`,`revision_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_setting_active` ON `app_setting` (`code`) WHERE status = 'active';--> statement-breakpoint
CREATE TABLE `__new_app_user` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`organization_id` integer NOT NULL,
	`account` text NOT NULL,
	`display_name` text NOT NULL,
	`job_title` text,
	`phone` text,
	`email` text,
	`auditor_grade` text,
	`profile_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_app_user_status" CHECK(status in ('active','inactive'))
);
--> statement-breakpoint
INSERT INTO `__new_app_user`("id", "organization_id", "account", "display_name", "job_title", "phone", "email", "auditor_grade", "profile_json", "status", "created_at", "updated_at") SELECT "id", "organization_id", "account", "display_name", "job_title", "phone", "email", "auditor_grade", "profile_json", "status", "created_at", "updated_at" FROM `app_user`;--> statement-breakpoint
DROP TABLE `app_user`;--> statement-breakpoint
ALTER TABLE `__new_app_user` RENAME TO `app_user`;--> statement-breakpoint
CREATE UNIQUE INDEX `app_user_account_unique` ON `app_user` (`account`);--> statement-breakpoint
CREATE TABLE `__new_assessment` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`execution_id` integer NOT NULL,
	`item_key` text NOT NULL,
	`checklist_item_id` integer,
	`source_type` text NOT NULL,
	`standard_item_id` integer,
	`source_snapshot_json` text NOT NULL,
	`sort_order` integer NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`assignee_id` integer NOT NULL,
	`assessed_on` text,
	`conclusion` text,
	`comment` text,
	`reference_documents_json` text DEFAULT '[]' NOT NULL,
	`actions_json` text DEFAULT '[]' NOT NULL,
	`maturity_json` text,
	`not_applicable_reason` text,
	`appended_by` integer,
	`appended_at` text,
	`append_reason` text,
	`first_filled_at` text,
	`updated_by` integer,
	`updated_at` text NOT NULL,
	`updated_revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`execution_id`) REFERENCES `checklist_execution`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checklist_item_id`) REFERENCES `checklist_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`standard_item_id`) REFERENCES `audit_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignee_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`appended_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_assessment_source_type" CHECK(source_type in ('standard','internal','temporary')),
	CONSTRAINT "ck_assessment_is_active" CHECK(is_active in (0,1)),
	CONSTRAINT "ck_assessment_conclusion_values" CHECK(conclusion is null or conclusion in ('documented_implemented','documented_only','implemented_only','neither','conforming','nonconforming','not_applicable')),
	CONSTRAINT "ck_assessment_standard_ref" CHECK(source_type <> 'standard' or standard_item_id is not null),
	CONSTRAINT "ck_assessment_internal_ref" CHECK(source_type <> 'internal' or standard_item_id is null),
	CONSTRAINT "ck_assessment_conclusion_domain" CHECK(conclusion is null or (source_type = 'standard' and conclusion in ('documented_implemented','documented_only','implemented_only','neither','not_applicable')) or (source_type in ('internal','temporary') and conclusion in ('conforming','nonconforming','not_applicable'))),
	CONSTRAINT "ck_assessment_na_reason" CHECK(conclusion <> 'not_applicable' or (not_applicable_reason is not null and length(trim(not_applicable_reason)) > 0)),
	CONSTRAINT "ck_assessment_revision" CHECK(updated_revision > 0)
);
--> statement-breakpoint
INSERT INTO `__new_assessment`("id", "execution_id", "item_key", "checklist_item_id", "source_type", "standard_item_id", "source_snapshot_json", "sort_order", "is_active", "assignee_id", "assessed_on", "conclusion", "comment", "reference_documents_json", "actions_json", "maturity_json", "not_applicable_reason", "appended_by", "appended_at", "append_reason", "first_filled_at", "updated_by", "updated_at", "updated_revision") SELECT "id", "execution_id", "item_key", "checklist_item_id", "source_type", "standard_item_id", "source_snapshot_json", "sort_order", "is_active", "assignee_id", "assessed_on", "conclusion", "comment", "reference_documents_json", "actions_json", "maturity_json", "not_applicable_reason", "appended_by", "appended_at", "append_reason", "first_filled_at", "updated_by", "updated_at", "updated_revision" FROM `assessment`;--> statement-breakpoint
DROP TABLE `assessment`;--> statement-breakpoint
ALTER TABLE `__new_assessment` RENAME TO `assessment`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_assessment_position` ON `assessment` (`execution_id`,`item_key`);--> statement-breakpoint
CREATE INDEX `ix_assessment_assignee` ON `assessment` (`assignee_id`,`is_active`);--> statement-breakpoint
CREATE INDEX `ix_assessment_coverage` ON `assessment` (`standard_item_id`,`assessed_on`,`execution_id`);--> statement-breakpoint
CREATE TABLE `__new_audit_plan_batch` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`plan_year` integer NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`revision_no` integer DEFAULT 1 NOT NULL,
	`workflow_snapshot_json` text DEFAULT '{}' NOT NULL,
	`published_snapshot_json` text,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	`published_at` text,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_plan_batch_revision" CHECK(revision_no > 0),
	CONSTRAINT "ck_plan_batch_status" CHECK(status in ('draft','under_review','returned','published'))
);
--> statement-breakpoint
INSERT INTO `__new_audit_plan_batch`("id", "code", "plan_year", "name", "status", "revision_no", "workflow_snapshot_json", "published_snapshot_json", "created_by", "created_at", "published_at") SELECT "id", "code", "plan_year", "name", "status", "revision_no", "workflow_snapshot_json", "published_snapshot_json", "created_by", "created_at", "published_at" FROM `audit_plan_batch`;--> statement-breakpoint
DROP TABLE `audit_plan_batch`;--> statement-breakpoint
ALTER TABLE `__new_audit_plan_batch` RENAME TO `audit_plan_batch`;--> statement-breakpoint
CREATE UNIQUE INDEX `audit_plan_batch_code_unique` ON `audit_plan_batch` (`code`);--> statement-breakpoint
CREATE TABLE `__new_audit_plan_entry` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`batch_id` integer,
	`source_type` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`audited_unit_id` integer NOT NULL,
	`audit_type` text NOT NULL,
	`discipline_codes_json` text DEFAULT '[]' NOT NULL,
	`planned_month_from` text NOT NULL,
	`planned_month_until` text NOT NULL,
	`proposed_leader_id` integer,
	`background` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`published_scope_json` text,
	`workflow_snapshot_json` text DEFAULT '{}' NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	`approved_at` text,
	FOREIGN KEY (`batch_id`) REFERENCES `audit_plan_batch`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`audited_unit_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`proposed_leader_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_plan_entry_source_type" CHECK(source_type in ('annual','special')),
	CONSTRAINT "ck_plan_entry_status" CHECK(status in ('draft','under_review','returned','active','reduced')),
	CONSTRAINT "ck_plan_entry_source" CHECK((source_type = 'annual' and batch_id is not null) or (source_type = 'special' and batch_id is null)),
	CONSTRAINT "ck_plan_entry_months" CHECK(planned_month_until >= planned_month_from),
	CONSTRAINT "ck_plan_entry_audit_type" CHECK(audit_type in ('FA','SA','SP','AO','AI'))
);
--> statement-breakpoint
INSERT INTO `__new_audit_plan_entry`("id", "batch_id", "source_type", "code", "name", "audited_unit_id", "audit_type", "discipline_codes_json", "planned_month_from", "planned_month_until", "proposed_leader_id", "background", "status", "published_scope_json", "workflow_snapshot_json", "created_by", "created_at", "approved_at") SELECT "id", "batch_id", "source_type", "code", "name", "audited_unit_id", "audit_type", "discipline_codes_json", "planned_month_from", "planned_month_until", "proposed_leader_id", "background", "status", "published_scope_json", "workflow_snapshot_json", "created_by", "created_at", "approved_at" FROM `audit_plan_entry`;--> statement-breakpoint
DROP TABLE `audit_plan_entry`;--> statement-breakpoint
ALTER TABLE `__new_audit_plan_entry` RENAME TO `audit_plan_entry`;--> statement-breakpoint
CREATE UNIQUE INDEX `audit_plan_entry_code_unique` ON `audit_plan_entry` (`code`);--> statement-breakpoint
CREATE INDEX `ix_plan_unit` ON `audit_plan_entry` (`audited_unit_id`,`status`,`planned_month_from`);--> statement-breakpoint
CREATE TABLE `__new_audit_task` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_entry_id` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`leader_id` integer,
	`start_date` text,
	`end_date` text,
	`preparation_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'preparing' NOT NULL,
	`created_at` text NOT NULL,
	`dispatched_at` text,
	FOREIGN KEY (`plan_entry_id`) REFERENCES `audit_plan_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leader_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_task_dates" CHECK(end_date is null or start_date is null or end_date >= start_date),
	CONSTRAINT "ck_task_status" CHECK(status in ('preparing','dispatched','in_progress','completed','withdrawn'))
);
--> statement-breakpoint
INSERT INTO `__new_audit_task`("id", "plan_entry_id", "code", "name", "leader_id", "start_date", "end_date", "preparation_json", "status", "created_at", "dispatched_at") SELECT "id", "plan_entry_id", "code", "name", "leader_id", "start_date", "end_date", "preparation_json", "status", "created_at", "dispatched_at" FROM `audit_task`;--> statement-breakpoint
DROP TABLE `audit_task`;--> statement-breakpoint
ALTER TABLE `__new_audit_task` RENAME TO `audit_task`;--> statement-breakpoint
CREATE UNIQUE INDEX `audit_task_plan_entry_id_unique` ON `audit_task` (`plan_entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `audit_task_code_unique` ON `audit_task` (`code`);--> statement-breakpoint
CREATE TABLE `__new_auditor_authorization` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`discipline_code` text NOT NULL,
	`valid_from` text NOT NULL,
	`valid_until` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`basis` text NOT NULL,
	`certificate_file_id` integer,
	`granted_by` integer NOT NULL,
	`granted_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`discipline_code`) REFERENCES `standard_discipline`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`certificate_file_id`) REFERENCES `stored_file`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`granted_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_authorization_validity" CHECK(valid_until >= valid_from),
	CONSTRAINT "ck_authorization_status" CHECK(status in ('active','suspended','revoked'))
);
--> statement-breakpoint
INSERT INTO `__new_auditor_authorization`("id", "user_id", "discipline_code", "valid_from", "valid_until", "status", "basis", "certificate_file_id", "granted_by", "granted_at") SELECT "id", "user_id", "discipline_code", "valid_from", "valid_until", "status", "basis", "certificate_file_id", "granted_by", "granted_at" FROM `auditor_authorization`;--> statement-breakpoint
DROP TABLE `auditor_authorization`;--> statement-breakpoint
ALTER TABLE `__new_auditor_authorization` RENAME TO `auditor_authorization`;--> statement-breakpoint
CREATE INDEX `ix_authorization_user` ON `auditor_authorization` (`user_id`,`discipline_code`,`status`,`valid_until`);--> statement-breakpoint
CREATE TABLE `__new_business_event` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`object_type` text NOT NULL,
	`object_id` integer NOT NULL,
	`action` text NOT NULL,
	`content_revision` integer,
	`actor_id` integer,
	`actor_snapshot_json` text DEFAULT '{}' NOT NULL,
	`occurred_at` text NOT NULL,
	`workflow_setting_id` integer,
	`workflow_snapshot_json` text,
	`assigned_to` integer,
	`state` text DEFAULT 'completed' NOT NULL,
	`comment` text,
	`content_snapshot_json` text,
	`dedup_key` text,
	FOREIGN KEY (`actor_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`workflow_setting_id`) REFERENCES `app_setting`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_to`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_business_event_state" CHECK(state in ('pending','completed','cancelled'))
);
--> statement-breakpoint
INSERT INTO `__new_business_event`("id", "object_type", "object_id", "action", "content_revision", "actor_id", "actor_snapshot_json", "occurred_at", "workflow_setting_id", "workflow_snapshot_json", "assigned_to", "state", "comment", "content_snapshot_json", "dedup_key") SELECT "id", "object_type", "object_id", "action", "content_revision", "actor_id", "actor_snapshot_json", "occurred_at", "workflow_setting_id", "workflow_snapshot_json", "assigned_to", "state", "comment", "content_snapshot_json", "dedup_key" FROM `business_event`;--> statement-breakpoint
DROP TABLE `business_event`;--> statement-breakpoint
ALTER TABLE `__new_business_event` RENAME TO `business_event`;--> statement-breakpoint
CREATE UNIQUE INDEX `business_event_dedup_key_unique` ON `business_event` (`dedup_key`);--> statement-breakpoint
CREATE INDEX `ix_business_event_object` ON `business_event` (`object_type`,`object_id`,`id`);--> statement-breakpoint
CREATE INDEX `ix_business_event_todo` ON `business_event` (`assigned_to`,`state`);--> statement-breakpoint
CREATE TABLE `__new_calendar_day` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`setting_id` integer NOT NULL,
	`calendar_date` text NOT NULL,
	`is_workday` integer NOT NULL,
	`reason` text,
	FOREIGN KEY (`setting_id`) REFERENCES `app_setting`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_calendar_day_workday" CHECK(is_workday in (0,1))
);
--> statement-breakpoint
INSERT INTO `__new_calendar_day`("id", "setting_id", "calendar_date", "is_workday", "reason") SELECT "id", "setting_id", "calendar_date", "is_workday", "reason" FROM `calendar_day`;--> statement-breakpoint
DROP TABLE `calendar_day`;--> statement-breakpoint
ALTER TABLE `__new_calendar_day` RENAME TO `calendar_day`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_calendar_day` ON `calendar_day` (`setting_id`,`calendar_date`);--> statement-breakpoint
CREATE TABLE `__new_checklist` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`source_template_id` integer,
	`auto_group_key` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_by` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`source_template_id`) REFERENCES `checklist_template`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_checklist_kind" CHECK(kind in ('standard','custom_standard','internal')),
	CONSTRAINT "ck_checklist_status" CHECK(status in ('active','inactive','archived'))
);
--> statement-breakpoint
INSERT INTO `__new_checklist`("id", "code", "name", "kind", "source_template_id", "auto_group_key", "status", "created_by", "created_at", "updated_at") SELECT "id", "code", "name", "kind", "source_template_id", "auto_group_key", "status", "created_by", "created_at", "updated_at" FROM `checklist`;--> statement-breakpoint
DROP TABLE `checklist`;--> statement-breakpoint
ALTER TABLE `__new_checklist` RENAME TO `checklist`;--> statement-breakpoint
CREATE UNIQUE INDEX `checklist_code_unique` ON `checklist` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `checklist_auto_group_key_unique` ON `checklist` (`auto_group_key`);--> statement-breakpoint
CREATE TABLE `__new_checklist_execution` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` integer NOT NULL,
	`plan_checklist_id` integer NOT NULL,
	`checklist_id` integer NOT NULL,
	`checklist_version_id` integer NOT NULL,
	`owner_id` integer NOT NULL,
	`scheduled_date` text,
	`original_scope_snapshot_json` text NOT NULL,
	`status` text DEFAULT 'not_started' NOT NULL,
	`scope_status` text DEFAULT 'active' NOT NULL,
	`first_filled_at` text,
	`first_submitted_at` text,
	`dispatched_at` text NOT NULL,
	`updated_revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `audit_task`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_checklist_id`) REFERENCES `plan_checklist`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checklist_id`) REFERENCES `checklist`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checklist_version_id`,`checklist_id`) REFERENCES `checklist_version`(`id`,`checklist_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_execution_revision" CHECK(updated_revision > 0),
	CONSTRAINT "ck_execution_status" CHECK(status in ('not_started','filling','submitted','returned','approved','withdrawn')),
	CONSTRAINT "ck_execution_scope_status" CHECK(scope_status in ('active','reduced')),
	CONSTRAINT "ck_execution_reduce_guard" CHECK(scope_status <> 'reduced' or first_filled_at is null)
);
--> statement-breakpoint
INSERT INTO `__new_checklist_execution`("id", "task_id", "plan_checklist_id", "checklist_id", "checklist_version_id", "owner_id", "scheduled_date", "original_scope_snapshot_json", "status", "scope_status", "first_filled_at", "first_submitted_at", "dispatched_at", "updated_revision") SELECT "id", "task_id", "plan_checklist_id", "checklist_id", "checklist_version_id", "owner_id", "scheduled_date", "original_scope_snapshot_json", "status", "scope_status", "first_filled_at", "first_submitted_at", "dispatched_at", "updated_revision" FROM `checklist_execution`;--> statement-breakpoint
DROP TABLE `checklist_execution`;--> statement-breakpoint
ALTER TABLE `__new_checklist_execution` RENAME TO `checklist_execution`;--> statement-breakpoint
CREATE UNIQUE INDEX `checklist_execution_plan_checklist_id_unique` ON `checklist_execution` (`plan_checklist_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_execution_task_checklist` ON `checklist_execution` (`task_id`,`checklist_id`);--> statement-breakpoint
CREATE INDEX `ix_execution_queue` ON `checklist_execution` (`owner_id`,`status`,`scheduled_date`);--> statement-breakpoint
CREATE TABLE `__new_checklist_item` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`checklist_version_id` integer NOT NULL,
	`item_key` text NOT NULL,
	`sort_order` integer NOT NULL,
	`source_type` text NOT NULL,
	`standard_item_id` integer,
	`requirement_text` text,
	`requirement_text_en` text,
	`check_instruction` text,
	FOREIGN KEY (`checklist_version_id`) REFERENCES `checklist_version`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`standard_item_id`) REFERENCES `audit_item`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_checklist_item_source_type" CHECK(source_type in ('standard','internal')),
	CONSTRAINT "ck_checklist_item_source" CHECK((source_type = 'standard' and standard_item_id is not null) or (source_type = 'internal' and standard_item_id is null and requirement_text is not null))
);
--> statement-breakpoint
INSERT INTO `__new_checklist_item`("id", "checklist_version_id", "item_key", "sort_order", "source_type", "standard_item_id", "requirement_text", "requirement_text_en", "check_instruction") SELECT "id", "checklist_version_id", "item_key", "sort_order", "source_type", "standard_item_id", "requirement_text", "requirement_text_en", "check_instruction" FROM `checklist_item`;--> statement-breakpoint
DROP TABLE `checklist_item`;--> statement-breakpoint
ALTER TABLE `__new_checklist_item` RENAME TO `checklist_item`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_item_key` ON `checklist_item` (`checklist_version_id`,`item_key`);--> statement-breakpoint
CREATE TABLE `__new_checklist_template` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`revision_no` integer NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`content_json` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`applicable_scope_json` text DEFAULT '{}' NOT NULL,
	`source_file_id` integer,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	`published_at` text,
	FOREIGN KEY (`source_file_id`) REFERENCES `stored_file`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_checklist_template_revision" CHECK(revision_no > 0),
	CONSTRAINT "ck_checklist_template_kind" CHECK(kind in ('standard','custom_standard','internal')),
	CONSTRAINT "ck_checklist_template_status" CHECK(status in ('draft','published','historical','inactive'))
);
--> statement-breakpoint
INSERT INTO `__new_checklist_template`("id", "code", "revision_no", "name", "kind", "content_json", "status", "applicable_scope_json", "source_file_id", "created_by", "created_at", "published_at") SELECT "id", "code", "revision_no", "name", "kind", "content_json", "status", "applicable_scope_json", "source_file_id", "created_by", "created_at", "published_at" FROM `checklist_template`;--> statement-breakpoint
DROP TABLE `checklist_template`;--> statement-breakpoint
ALTER TABLE `__new_checklist_template` RENAME TO `checklist_template`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_template_revision` ON `checklist_template` (`code`,`revision_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_template_published` ON `checklist_template` (`code`) WHERE status = 'published';--> statement-breakpoint
CREATE TABLE `__new_checklist_version` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`checklist_id` integer NOT NULL,
	`revision_no` integer NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`applicable_scope_json` text DEFAULT '{}' NOT NULL,
	`field_config_json` text DEFAULT '{}' NOT NULL,
	`workflow_snapshot_json` text DEFAULT '{}' NOT NULL,
	`created_by` integer,
	`created_at` text NOT NULL,
	`submitted_at` text,
	`effective_at` text,
	FOREIGN KEY (`checklist_id`) REFERENCES `checklist`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_checklist_version_revision" CHECK(revision_no > 0),
	CONSTRAINT "ck_checklist_version_status" CHECK(status in ('draft','under_review','returned','effective','historical','inactive'))
);
--> statement-breakpoint
INSERT INTO `__new_checklist_version`("id", "checklist_id", "revision_no", "status", "applicable_scope_json", "field_config_json", "workflow_snapshot_json", "created_by", "created_at", "submitted_at", "effective_at") SELECT "id", "checklist_id", "revision_no", "status", "applicable_scope_json", "field_config_json", "workflow_snapshot_json", "created_by", "created_at", "submitted_at", "effective_at" FROM `checklist_version`;--> statement-breakpoint
DROP TABLE `checklist_version`;--> statement-breakpoint
ALTER TABLE `__new_checklist_version` RENAME TO `checklist_version`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_version_revision` ON `checklist_version` (`checklist_id`,`revision_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_version_id_pair` ON `checklist_version` (`id`,`checklist_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_effective` ON `checklist_version` (`checklist_id`) WHERE status = 'effective';--> statement-breakpoint
CREATE TABLE `__new_corrective_action` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`root_cause_id` integer NOT NULL,
	`sort_order` integer NOT NULL,
	`action_type` text NOT NULL,
	`description` text NOT NULL,
	`execution_status` text DEFAULT 'planned' NOT NULL,
	`execution_note` text,
	`completed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`root_cause_id`) REFERENCES `root_cause`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_action_type" CHECK(action_type in ('corrective','preventive')),
	CONSTRAINT "ck_action_execution_status" CHECK(execution_status in ('planned','in_progress','completed'))
);
--> statement-breakpoint
INSERT INTO `__new_corrective_action`("id", "root_cause_id", "sort_order", "action_type", "description", "execution_status", "execution_note", "completed_at", "created_at", "updated_at") SELECT "id", "root_cause_id", "sort_order", "action_type", "description", "execution_status", "execution_note", "completed_at", "created_at", "updated_at" FROM `corrective_action`;--> statement-breakpoint
DROP TABLE `corrective_action`;--> statement-breakpoint
ALTER TABLE `__new_corrective_action` RENAME TO `corrective_action`;--> statement-breakpoint
CREATE INDEX `ix_action_root` ON `corrective_action` (`root_cause_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `__new_execution_submission` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`execution_id` integer NOT NULL,
	`submission_no` integer NOT NULL,
	`content_snapshot_json` text NOT NULL,
	`submitted_by` integer NOT NULL,
	`submitted_at` text NOT NULL,
	`review_status` text DEFAULT 'pending' NOT NULL,
	`reviewed_by` integer,
	`reviewed_at` text,
	`review_comment` text,
	FOREIGN KEY (`execution_id`) REFERENCES `checklist_execution`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`submitted_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reviewed_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_submission_no" CHECK(submission_no > 0),
	CONSTRAINT "ck_submission_review_status" CHECK(review_status in ('pending','returned','approved'))
);
--> statement-breakpoint
INSERT INTO `__new_execution_submission`("id", "execution_id", "submission_no", "content_snapshot_json", "submitted_by", "submitted_at", "review_status", "reviewed_by", "reviewed_at", "review_comment") SELECT "id", "execution_id", "submission_no", "content_snapshot_json", "submitted_by", "submitted_at", "review_status", "reviewed_by", "reviewed_at", "review_comment" FROM `execution_submission`;--> statement-breakpoint
DROP TABLE `execution_submission`;--> statement-breakpoint
ALTER TABLE `__new_execution_submission` RENAME TO `execution_submission`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_submission_no` ON `execution_submission` (`execution_id`,`submission_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_submission_pending` ON `execution_submission` (`execution_id`) WHERE review_status = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_submission_approved` ON `execution_submission` (`execution_id`) WHERE review_status = 'approved';--> statement-breakpoint
CREATE TABLE `__new_extension_request` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`issue_id` integer NOT NULL,
	`old_due_on` text NOT NULL,
	`requested_due_on` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'submitted' NOT NULL,
	`requested_by` integer NOT NULL,
	`requested_at` text NOT NULL,
	`approved_by` integer,
	`approved_at` text,
	`approval_comment` text,
	FOREIGN KEY (`issue_id`) REFERENCES `issue`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requested_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_extension_forward" CHECK(requested_due_on > old_due_on),
	CONSTRAINT "ck_extension_status" CHECK(status in ('submitted','approved','rejected')),
	CONSTRAINT "ck_extension_decision" CHECK(status = 'submitted' or (approved_by is not null and approved_at is not null))
);
--> statement-breakpoint
INSERT INTO `__new_extension_request`("id", "issue_id", "old_due_on", "requested_due_on", "reason", "status", "requested_by", "requested_at", "approved_by", "approved_at", "approval_comment") SELECT "id", "issue_id", "old_due_on", "requested_due_on", "reason", "status", "requested_by", "requested_at", "approved_by", "approved_at", "approval_comment" FROM `extension_request`;--> statement-breakpoint
DROP TABLE `extension_request`;--> statement-breakpoint
ALTER TABLE `__new_extension_request` RENAME TO `extension_request`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_extension_pending` ON `extension_request` (`issue_id`) WHERE status = 'submitted';--> statement-breakpoint
CREATE TABLE `__new_file_link` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`file_id` integer NOT NULL,
	`object_type` text NOT NULL,
	`object_id` integer NOT NULL,
	`content_revision` integer DEFAULT 1 NOT NULL,
	`usage` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_by` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `stored_file`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_file_link_revision" CHECK(content_revision > 0)
);
--> statement-breakpoint
INSERT INTO `__new_file_link`("id", "file_id", "object_type", "object_id", "content_revision", "usage", "sort_order", "created_by", "created_at") SELECT "id", "file_id", "object_type", "object_id", "content_revision", "usage", "sort_order", "created_by", "created_at" FROM `file_link`;--> statement-breakpoint
DROP TABLE `file_link`;--> statement-breakpoint
ALTER TABLE `__new_file_link` RENAME TO `file_link`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_file_link` ON `file_link` (`file_id`,`object_type`,`object_id`,`content_revision`,`usage`);--> statement-breakpoint
CREATE INDEX `ix_file_link_object` ON `file_link` (`object_type`,`object_id`,`content_revision`);--> statement-breakpoint
CREATE TABLE `__new_import_batch` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`file_name` text NOT NULL,
	`file_hash` text NOT NULL,
	`version_code` text NOT NULL,
	`importer` text DEFAULT '演示账号' NOT NULL,
	`import_time` text NOT NULL,
	`status` text DEFAULT 'parsed' NOT NULL,
	`upload_path` text NOT NULL,
	`stats_json` text DEFAULT '{}' NOT NULL,
	`publish_time` text,
	`publish_residual_ack` integer,
	`importer_user_id` integer,
	`cross_check_json` text,
	FOREIGN KEY (`importer_user_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_import_batch_status" CHECK(status in ('parsed','published'))
);
--> statement-breakpoint
INSERT INTO `__new_import_batch`("id", "file_name", "file_hash", "version_code", "importer", "import_time", "status", "upload_path", "stats_json", "publish_time", "publish_residual_ack", "importer_user_id", "cross_check_json") SELECT "id", "file_name", "file_hash", "version_code", "importer", "import_time", "status", "upload_path", "stats_json", "publish_time", "publish_residual_ack", "importer_user_id", "cross_check_json" FROM `import_batch`;--> statement-breakpoint
DROP TABLE `import_batch`;--> statement-breakpoint
ALTER TABLE `__new_import_batch` RENAME TO `import_batch`;--> statement-breakpoint
CREATE UNIQUE INDEX `import_batch_file_hash_unique` ON `import_batch` (`file_hash`);--> statement-breakpoint
CREATE TABLE `__new_integration_record` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`system_code` text NOT NULL,
	`object_type` text NOT NULL,
	`object_id` integer NOT NULL,
	`external_id` text,
	`mode` text DEFAULT 'simulated' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`source_event_id` integer,
	`idempotency_key` text NOT NULL,
	`request_snapshot_json` text DEFAULT '{}' NOT NULL,
	`response_snapshot_json` text DEFAULT '{}' NOT NULL,
	`attempted_at` text,
	`retry_count` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`source_event_id`) REFERENCES `business_event`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_integration_mode" CHECK(mode in ('simulated','live')),
	CONSTRAINT "ck_integration_status" CHECK(status in ('pending','success','failure')),
	CONSTRAINT "ck_integration_retry" CHECK(retry_count >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_integration_record`("id", "system_code", "object_type", "object_id", "external_id", "mode", "status", "source_event_id", "idempotency_key", "request_snapshot_json", "response_snapshot_json", "attempted_at", "retry_count") SELECT "id", "system_code", "object_type", "object_id", "external_id", "mode", "status", "source_event_id", "idempotency_key", "request_snapshot_json", "response_snapshot_json", "attempted_at", "retry_count" FROM `integration_record`;--> statement-breakpoint
DROP TABLE `integration_record`;--> statement-breakpoint
ALTER TABLE `__new_integration_record` RENAME TO `integration_record`;--> statement-breakpoint
CREATE UNIQUE INDEX `integration_record_idempotency_key_unique` ON `integration_record` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_integration_object` ON `integration_record` (`system_code`,`object_type`,`object_id`);--> statement-breakpoint
CREATE TABLE `__new_issue` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`assessment_id` integer NOT NULL,
	`number` text NOT NULL,
	`ledger_status` text DEFAULT 'draft' NOT NULL,
	`registered_at` text,
	`discovered_on` text NOT NULL,
	`source_snapshot_json` text NOT NULL,
	`fact` text,
	`category` text,
	`original_category` text,
	`severity` integer,
	`likelihood` integer,
	`risk_value` integer,
	`automatic_risk_level` integer,
	`adjusted_risk_level` integer,
	`risk_adjustment_reason` text,
	`risk_adjusted_by` integer,
	`risk_adjusted_at` text,
	`risk_rule_snapshot_json` text,
	`department_id` integer,
	`responsible_person_id` integer,
	`discovered_by` integer NOT NULL,
	`due_on` text,
	`original_due_on` text,
	`deadline_basis_snapshot_json` text,
	`root_analysis_json` text DEFAULT '{}' NOT NULL,
	`root_approval_status` text DEFAULT 'draft' NOT NULL,
	`root_submitted_by` integer,
	`root_submitted_at` text,
	`root_approved_by` integer,
	`root_approved_at` text,
	`root_approval_comment` text,
	`observation_disposition` text,
	`disposition_reason` text,
	`disposition_by` integer,
	`disposition_at` text,
	`status` text DEFAULT 'awaiting_confirmation' NOT NULL,
	`closed_at` text,
	`archived_at` text,
	`retention_until` text,
	`archive_snapshot_json` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`assessment_id`) REFERENCES `assessment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`risk_adjusted_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`department_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`responsible_person_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`discovered_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`root_submitted_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`root_approved_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`disposition_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_issue_risk_product" CHECK(risk_value = severity * likelihood),
	CONSTRAINT "ck_issue_ledger_status" CHECK(ledger_status in ('draft','registered','withdrawn')),
	CONSTRAINT "ck_issue_category" CHECK(category is null or category in ('finding','observation')),
	CONSTRAINT "ck_issue_original_category" CHECK(original_category is null or original_category in ('finding','observation')),
	CONSTRAINT "ck_issue_root_approval_status" CHECK(root_approval_status in ('draft','submitted','returned','approved')),
	CONSTRAINT "ck_issue_observation_disposition" CHECK(observation_disposition is null or observation_disposition in ('no_action','voluntary_action','upgrade')),
	CONSTRAINT "ck_issue_status" CHECK(status in ('awaiting_confirmation','root_analysis','action_planning','rectifying','awaiting_verification','closed','withdrawn')),
	CONSTRAINT "ck_issue_risk_adjust_triple" CHECK(adjusted_risk_level is null or (risk_adjustment_reason is not null and length(trim(risk_adjustment_reason)) > 0 and risk_adjusted_by is not null and risk_adjusted_at is not null)),
	CONSTRAINT "ck_issue_severity_range" CHECK(severity is null or severity between 1 and 5),
	CONSTRAINT "ck_issue_likelihood_range" CHECK(likelihood is null or likelihood between 1 and 5),
	CONSTRAINT "ck_issue_auto_level_range" CHECK(automatic_risk_level is null or automatic_risk_level between 1 and 4),
	CONSTRAINT "ck_issue_adjusted_level_range" CHECK(adjusted_risk_level is null or adjusted_risk_level between 1 and 4),
	CONSTRAINT "ck_issue_registered_complete" CHECK(ledger_status <> 'registered' or (registered_at is not null and fact is not null and length(trim(fact)) > 0 and category is not null and original_category is not null and severity is not null and likelihood is not null and risk_value is not null and automatic_risk_level is not null and risk_rule_snapshot_json is not null and department_id is not null and responsible_person_id is not null)),
	CONSTRAINT "ck_issue_closed_at" CHECK(status <> 'closed' or closed_at is not null),
	CONSTRAINT "ck_issue_archive_complete" CHECK(archived_at is null or (closed_at is not null and retention_until is not null and archive_snapshot_json is not null)),
	CONSTRAINT "ck_issue_revision" CHECK(updated_revision > 0)
);
--> statement-breakpoint
INSERT INTO `__new_issue`("id", "assessment_id", "number", "ledger_status", "registered_at", "discovered_on", "source_snapshot_json", "fact", "category", "original_category", "severity", "likelihood", "risk_value", "automatic_risk_level", "adjusted_risk_level", "risk_adjustment_reason", "risk_adjusted_by", "risk_adjusted_at", "risk_rule_snapshot_json", "department_id", "responsible_person_id", "discovered_by", "due_on", "original_due_on", "deadline_basis_snapshot_json", "root_analysis_json", "root_approval_status", "root_submitted_by", "root_submitted_at", "root_approved_by", "root_approved_at", "root_approval_comment", "observation_disposition", "disposition_reason", "disposition_by", "disposition_at", "status", "closed_at", "archived_at", "retention_until", "archive_snapshot_json", "created_at", "updated_at", "updated_revision") SELECT "id", "assessment_id", "number", "ledger_status", "registered_at", "discovered_on", "source_snapshot_json", "fact", "category", "original_category", "severity", "likelihood", "risk_value", "automatic_risk_level", "adjusted_risk_level", "risk_adjustment_reason", "risk_adjusted_by", "risk_adjusted_at", "risk_rule_snapshot_json", "department_id", "responsible_person_id", "discovered_by", "due_on", "original_due_on", "deadline_basis_snapshot_json", "root_analysis_json", "root_approval_status", "root_submitted_by", "root_submitted_at", "root_approved_by", "root_approved_at", "root_approval_comment", "observation_disposition", "disposition_reason", "disposition_by", "disposition_at", "status", "closed_at", "archived_at", "retention_until", "archive_snapshot_json", "created_at", "updated_at", "updated_revision" FROM `issue`;--> statement-breakpoint
DROP TABLE `issue`;--> statement-breakpoint
ALTER TABLE `__new_issue` RENAME TO `issue`;--> statement-breakpoint
CREATE UNIQUE INDEX `issue_assessment_id_unique` ON `issue` (`assessment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `issue_number_unique` ON `issue` (`number`);--> statement-breakpoint
CREATE INDEX `ix_issue_unit_state` ON `issue` (`department_id`,`ledger_status`,`status`,`due_on`);--> statement-breakpoint
CREATE INDEX `ix_issue_closed` ON `issue` (`category`,`closed_at`);--> statement-breakpoint
CREATE TABLE `__new_offline_transfer` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`execution_id` integer NOT NULL,
	`transfer_key` text NOT NULL,
	`structure_version` integer DEFAULT 1 NOT NULL,
	`baseline_snapshot_json` text NOT NULL,
	`export_file_id` integer,
	`exported_by` integer NOT NULL,
	`exported_at` text NOT NULL,
	`return_file_id` integer,
	`returned_hash` text,
	`returned_by` integer,
	`returned_at` text,
	`status` text DEFAULT 'exported' NOT NULL,
	`result_json` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`execution_id`) REFERENCES `checklist_execution`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`export_file_id`) REFERENCES `stored_file`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exported_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`return_file_id`) REFERENCES `stored_file`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`returned_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_offline_status" CHECK(status in ('exported','previewed','imported','conflict','rejected'))
);
--> statement-breakpoint
INSERT INTO `__new_offline_transfer`("id", "execution_id", "transfer_key", "structure_version", "baseline_snapshot_json", "export_file_id", "exported_by", "exported_at", "return_file_id", "returned_hash", "returned_by", "returned_at", "status", "result_json") SELECT "id", "execution_id", "transfer_key", "structure_version", "baseline_snapshot_json", "export_file_id", "exported_by", "exported_at", "return_file_id", "returned_hash", "returned_by", "returned_at", "status", "result_json" FROM `offline_transfer`;--> statement-breakpoint
DROP TABLE `offline_transfer`;--> statement-breakpoint
ALTER TABLE `__new_offline_transfer` RENAME TO `offline_transfer`;--> statement-breakpoint
CREATE UNIQUE INDEX `offline_transfer_transfer_key_unique` ON `offline_transfer` (`transfer_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_offline_return` ON `offline_transfer` (`execution_id`,`returned_hash`) WHERE returned_hash is not null and status = 'imported';--> statement-breakpoint
CREATE TABLE `__new_organization` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`parent_id` integer,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'department' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_organization_parent" CHECK(parent_id is null or parent_id <> id),
	CONSTRAINT "ck_organization_status" CHECK(status in ('active','inactive'))
);
--> statement-breakpoint
INSERT INTO `__new_organization`("id", "parent_id", "code", "name", "kind", "status", "created_at", "updated_at") SELECT "id", "parent_id", "code", "name", "kind", "status", "created_at", "updated_at" FROM `organization`;--> statement-breakpoint
DROP TABLE `organization`;--> statement-breakpoint
ALTER TABLE `__new_organization` RENAME TO `organization`;--> statement-breakpoint
CREATE UNIQUE INDEX `organization_code_unique` ON `organization` (`code`);--> statement-breakpoint
CREATE TABLE `__new_plan_change` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_entry_id` integer NOT NULL,
	`change_type` text NOT NULL,
	`reason` text NOT NULL,
	`before_snapshot_json` text NOT NULL,
	`after_snapshot_json` text NOT NULL,
	`workflow_snapshot_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`requested_by` integer NOT NULL,
	`requested_at` text NOT NULL,
	`approved_by` integer,
	`approved_at` text,
	`applied_at` text,
	FOREIGN KEY (`plan_entry_id`) REFERENCES `audit_plan_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requested_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_plan_change_type" CHECK(change_type in ('adjust','reduce','other')),
	CONSTRAINT "ck_plan_change_status" CHECK(status in ('draft','under_review','returned','approved','rejected'))
);
--> statement-breakpoint
INSERT INTO `__new_plan_change`("id", "plan_entry_id", "change_type", "reason", "before_snapshot_json", "after_snapshot_json", "workflow_snapshot_json", "status", "requested_by", "requested_at", "approved_by", "approved_at", "applied_at") SELECT "id", "plan_entry_id", "change_type", "reason", "before_snapshot_json", "after_snapshot_json", "workflow_snapshot_json", "status", "requested_by", "requested_at", "approved_by", "approved_at", "applied_at" FROM `plan_change`;--> statement-breakpoint
DROP TABLE `plan_change`;--> statement-breakpoint
ALTER TABLE `__new_plan_change` RENAME TO `plan_change`;--> statement-breakpoint
CREATE TABLE `__new_plan_checklist` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_entry_id` integer NOT NULL,
	`template_id` integer,
	`checklist_id` integer,
	`checklist_version_id` integer,
	`original_selection_json` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`plan_entry_id`) REFERENCES `audit_plan_entry`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`template_id`) REFERENCES `checklist_template`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checklist_id`) REFERENCES `checklist`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checklist_version_id`,`checklist_id`) REFERENCES `checklist_version`(`id`,`checklist_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_plan_checklist_status" CHECK(status in ('active','reduced')),
	CONSTRAINT "ck_plan_checklist_ref" CHECK((checklist_id is null and checklist_version_id is null and template_id is not null) or (checklist_id is not null and checklist_version_id is not null))
);
--> statement-breakpoint
INSERT INTO `__new_plan_checklist`("id", "plan_entry_id", "template_id", "checklist_id", "checklist_version_id", "original_selection_json", "status", "created_at") SELECT "id", "plan_entry_id", "template_id", "checklist_id", "checklist_version_id", "original_selection_json", "status", "created_at" FROM `plan_checklist`;--> statement-breakpoint
DROP TABLE `plan_checklist`;--> statement-breakpoint
ALTER TABLE `__new_plan_checklist` RENAME TO `plan_checklist`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_plan_checklist` ON `plan_checklist` (`plan_entry_id`,`checklist_id`) WHERE checklist_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_plan_template` ON `plan_checklist` (`plan_entry_id`,`template_id`) WHERE checklist_id is null;--> statement-breakpoint
CREATE TABLE `__new_problem_confirmation` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`issue_id` integer NOT NULL,
	`number` text NOT NULL,
	`content_snapshot_json` text NOT NULL,
	`content_revision` integer DEFAULT 1 NOT NULL,
	`workflow_snapshot_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`prepared_by` integer NOT NULL,
	`prepared_at` text NOT NULL,
	`checked_by` integer,
	`checked_at` text,
	`signed_by` integer,
	`signed_at` text,
	`signer_snapshot_json` text,
	`effective_at` text,
	FOREIGN KEY (`issue_id`) REFERENCES `issue`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`prepared_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checked_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`signed_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_confirmation_revision" CHECK(content_revision > 0),
	CONSTRAINT "ck_confirmation_status" CHECK(status in ('draft','checking','signing','returned','effective')),
	CONSTRAINT "ck_confirmation_effective_complete" CHECK(status <> 'effective' or (checked_by is not null and checked_at is not null and signed_by is not null and signed_at is not null and effective_at is not null and signer_snapshot_json is not null))
);
--> statement-breakpoint
INSERT INTO `__new_problem_confirmation`("id", "issue_id", "number", "content_snapshot_json", "content_revision", "workflow_snapshot_json", "status", "prepared_by", "prepared_at", "checked_by", "checked_at", "signed_by", "signed_at", "signer_snapshot_json", "effective_at") SELECT "id", "issue_id", "number", "content_snapshot_json", "content_revision", "workflow_snapshot_json", "status", "prepared_by", "prepared_at", "checked_by", "checked_at", "signed_by", "signed_at", "signer_snapshot_json", "effective_at" FROM `problem_confirmation`;--> statement-breakpoint
DROP TABLE `problem_confirmation`;--> statement-breakpoint
ALTER TABLE `__new_problem_confirmation` RENAME TO `problem_confirmation`;--> statement-breakpoint
CREATE UNIQUE INDEX `problem_confirmation_issue_id_unique` ON `problem_confirmation` (`issue_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `problem_confirmation_number_unique` ON `problem_confirmation` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_confirmation_id_pair` ON `problem_confirmation` (`id`,`issue_id`);--> statement-breakpoint
CREATE TABLE `__new_problem_verification` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`issue_id` integer NOT NULL,
	`confirmation_id` integer NOT NULL,
	`number` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issue`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`confirmation_id`,`issue_id`) REFERENCES `problem_confirmation`(`id`,`issue_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_verification_status" CHECK(status in ('draft','awaiting_verification','returned','passed'))
);
--> statement-breakpoint
INSERT INTO `__new_problem_verification`("id", "issue_id", "confirmation_id", "number", "status", "created_by", "created_at") SELECT "id", "issue_id", "confirmation_id", "number", "status", "created_by", "created_at" FROM `problem_verification`;--> statement-breakpoint
DROP TABLE `problem_verification`;--> statement-breakpoint
ALTER TABLE `__new_problem_verification` RENAME TO `problem_verification`;--> statement-breakpoint
CREATE UNIQUE INDEX `problem_verification_issue_id_unique` ON `problem_verification` (`issue_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `problem_verification_confirmation_id_unique` ON `problem_verification` (`confirmation_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `problem_verification_number_unique` ON `problem_verification` (`number`);--> statement-breakpoint
CREATE TABLE `__new_registration_period` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`starts_on` text NOT NULL,
	`ends_on` text NOT NULL,
	`standard_version_id` integer NOT NULL,
	`scope_json` text DEFAULT '{}' NOT NULL,
	`company_info_json` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`standard_version_id`) REFERENCES `standard_version`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_period_range" CHECK(ends_on > starts_on),
	CONSTRAINT "ck_period_status" CHECK(status in ('active','historical'))
);
--> statement-breakpoint
INSERT INTO `__new_registration_period`("id", "code", "name", "starts_on", "ends_on", "standard_version_id", "scope_json", "company_info_json", "status", "created_at", "updated_at") SELECT "id", "code", "name", "starts_on", "ends_on", "standard_version_id", "scope_json", "company_info_json", "status", "created_at", "updated_at" FROM `registration_period`;--> statement-breakpoint
DROP TABLE `registration_period`;--> statement-breakpoint
ALTER TABLE `__new_registration_period` RENAME TO `registration_period`;--> statement-breakpoint
CREATE UNIQUE INDEX `registration_period_code_unique` ON `registration_period` (`code`);--> statement-breakpoint
CREATE TABLE `__new_report_assessment` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`report_id` integer NOT NULL,
	`report_type` text NOT NULL,
	`entry_key` text NOT NULL,
	`target_item_id` integer,
	`assessment_id` integer,
	`submission_id` integer,
	`mapping_id` integer,
	`source_snapshot_json` text NOT NULL,
	`related_issues_snapshot_json` text DEFAULT '[]' NOT NULL,
	`supplemental_note` text,
	FOREIGN KEY (`report_id`) REFERENCES `audit_report`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_item_id`) REFERENCES `audit_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assessment_id`) REFERENCES `assessment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`submission_id`) REFERENCES `execution_submission`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`mapping_id`) REFERENCES `standard_item_mapping`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`report_id`,`report_type`) REFERENCES `audit_report`(`id`,`report_type`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_report_assessment_type" CHECK(report_type in ('conformance','task')),
	CONSTRAINT "ck_report_assessment_conformance_target" CHECK(report_type <> 'conformance' or target_item_id is not null),
	CONSTRAINT "ck_report_assessment_pair" CHECK((assessment_id is null and submission_id is null and mapping_id is null) or (assessment_id is not null and submission_id is not null))
);
--> statement-breakpoint
INSERT INTO `__new_report_assessment`("id", "report_id", "report_type", "entry_key", "target_item_id", "assessment_id", "submission_id", "mapping_id", "source_snapshot_json", "related_issues_snapshot_json", "supplemental_note") SELECT "id", "report_id", "report_type", "entry_key", "target_item_id", "assessment_id", "submission_id", "mapping_id", "source_snapshot_json", "related_issues_snapshot_json", "supplemental_note" FROM `report_assessment`;--> statement-breakpoint
DROP TABLE `report_assessment`;--> statement-breakpoint
ALTER TABLE `__new_report_assessment` RENAME TO `report_assessment`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_assessment_entry` ON `report_assessment` (`report_id`,`entry_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_target_item` ON `report_assessment` (`report_id`,`target_item_id`) WHERE report_type = 'conformance';--> statement-breakpoint
CREATE TABLE `__new_report_template` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`revision_no` integer NOT NULL,
	`report_type` text NOT NULL,
	`name` text NOT NULL,
	`content_json` text NOT NULL,
	`applicable_standard_version_id` integer,
	`source_file_id` integer,
	`validation_note` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	`published_at` text,
	FOREIGN KEY (`applicable_standard_version_id`) REFERENCES `standard_version`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_file_id`) REFERENCES `stored_file`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_report_template_revision" CHECK(revision_no > 0),
	CONSTRAINT "ck_report_template_type" CHECK(report_type in ('conformance','task')),
	CONSTRAINT "ck_report_template_status" CHECK(status in ('draft','published','historical','inactive'))
);
--> statement-breakpoint
INSERT INTO `__new_report_template`("id", "code", "revision_no", "report_type", "name", "content_json", "applicable_standard_version_id", "source_file_id", "validation_note", "status", "created_by", "created_at", "published_at") SELECT "id", "code", "revision_no", "report_type", "name", "content_json", "applicable_standard_version_id", "source_file_id", "validation_note", "status", "created_by", "created_at", "published_at" FROM `report_template`;--> statement-breakpoint
DROP TABLE `report_template`;--> statement-breakpoint
ALTER TABLE `__new_report_template` RENAME TO `report_template`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_template_revision` ON `report_template` (`code`,`revision_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_template_id_pair` ON `report_template` (`id`,`report_type`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_template_published` ON `report_template` (`code`) WHERE status = 'published';--> statement-breakpoint
CREATE TABLE `__new_role` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`permissions_json` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "ck_role_status" CHECK(status in ('active','inactive'))
);
--> statement-breakpoint
INSERT INTO `__new_role`("id", "code", "name", "permissions_json", "status", "created_at", "updated_at") SELECT "id", "code", "name", "permissions_json", "status", "created_at", "updated_at" FROM `role`;--> statement-breakpoint
DROP TABLE `role`;--> statement-breakpoint
ALTER TABLE `__new_role` RENAME TO `role`;--> statement-breakpoint
CREATE UNIQUE INDEX `role_code_unique` ON `role` (`code`);--> statement-breakpoint
CREATE TABLE `__new_standard_discipline` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`not_applicable` integer DEFAULT false NOT NULL,
	CONSTRAINT "ck_discipline_not_applicable" CHECK(not_applicable in (0,1))
);
--> statement-breakpoint
INSERT INTO `__new_standard_discipline`("id", "code", "name", "not_applicable") SELECT "id", "code", "name", "not_applicable" FROM `standard_discipline`;--> statement-breakpoint
DROP TABLE `standard_discipline`;--> statement-breakpoint
ALTER TABLE `__new_standard_discipline` RENAME TO `standard_discipline`;--> statement-breakpoint
CREATE UNIQUE INDEX `standard_discipline_code_unique` ON `standard_discipline` (`code`);--> statement-breakpoint
CREATE TABLE `__new_standard_item_mapping` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_item_id` integer NOT NULL,
	`target_item_id` integer NOT NULL,
	`change_kind` text NOT NULL,
	`allow_reuse` integer DEFAULT false NOT NULL,
	`basis` text NOT NULL,
	`confirmed_by` integer NOT NULL,
	`confirmed_at` text NOT NULL,
	FOREIGN KEY (`source_item_id`) REFERENCES `audit_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_item_id`) REFERENCES `audit_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`confirmed_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_item_mapping_change_kind" CHECK(change_kind in ('unchanged','substantive')),
	CONSTRAINT "ck_item_mapping_allow_reuse" CHECK(allow_reuse in (0,1)),
	CONSTRAINT "ck_item_mapping_pair" CHECK(source_item_id <> target_item_id),
	CONSTRAINT "ck_item_mapping_reuse" CHECK(allow_reuse = 0 or change_kind = 'unchanged')
);
--> statement-breakpoint
INSERT INTO `__new_standard_item_mapping`("id", "source_item_id", "target_item_id", "change_kind", "allow_reuse", "basis", "confirmed_by", "confirmed_at") SELECT "id", "source_item_id", "target_item_id", "change_kind", "allow_reuse", "basis", "confirmed_by", "confirmed_at" FROM `standard_item_mapping`;--> statement-breakpoint
DROP TABLE `standard_item_mapping`;--> statement-breakpoint
ALTER TABLE `__new_standard_item_mapping` RENAME TO `standard_item_mapping`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_item_mapping_pair` ON `standard_item_mapping` (`source_item_id`,`target_item_id`);--> statement-breakpoint
CREATE TABLE `__new_standard_version` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	CONSTRAINT "ck_standard_version_status" CHECK(status in ('draft','published','historical'))
);
--> statement-breakpoint
INSERT INTO `__new_standard_version`("id", "code", "name", "status") SELECT "id", "code", "name", "status" FROM `standard_version`;--> statement-breakpoint
DROP TABLE `standard_version`;--> statement-breakpoint
ALTER TABLE `__new_standard_version` RENAME TO `standard_version`;--> statement-breakpoint
CREATE UNIQUE INDEX `standard_version_code_unique` ON `standard_version` (`code`);--> statement-breakpoint
CREATE TABLE `__new_stored_file` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`storage_path` text NOT NULL,
	`original_name` text NOT NULL,
	`media_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`file_hash` text NOT NULL,
	`uploaded_by` integer,
	`uploaded_at` text NOT NULL,
	`retention_until` text,
	`status` text DEFAULT 'available' NOT NULL,
	FOREIGN KEY (`uploaded_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_stored_file_size" CHECK(byte_size >= 0),
	CONSTRAINT "ck_stored_file_status" CHECK(status in ('available','missing','retired'))
);
--> statement-breakpoint
INSERT INTO `__new_stored_file`("id", "storage_path", "original_name", "media_type", "byte_size", "file_hash", "uploaded_by", "uploaded_at", "retention_until", "status") SELECT "id", "storage_path", "original_name", "media_type", "byte_size", "file_hash", "uploaded_by", "uploaded_at", "retention_until", "status" FROM `stored_file`;--> statement-breakpoint
DROP TABLE `stored_file`;--> statement-breakpoint
ALTER TABLE `__new_stored_file` RENAME TO `stored_file`;--> statement-breakpoint
CREATE UNIQUE INDEX `stored_file_storage_path_unique` ON `stored_file` (`storage_path`);--> statement-breakpoint
CREATE INDEX `ix_file_hash` ON `stored_file` (`file_hash`);--> statement-breakpoint
CREATE TABLE `__new_user_role` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`role_id` integer NOT NULL,
	`scope_mode` text NOT NULL,
	`organization_id` integer,
	`valid_from` text NOT NULL,
	`valid_until` text,
	`status` text DEFAULT 'active' NOT NULL,
	`granted_by` integer NOT NULL,
	`granted_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`role_id`) REFERENCES `role`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`granted_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_user_role_scope_mode" CHECK(scope_mode in ('all','organization','self','task')),
	CONSTRAINT "ck_user_role_status" CHECK(status in ('active','revoked')),
	CONSTRAINT "ck_user_role_scope_org" CHECK((scope_mode = 'organization' and organization_id is not null) or (scope_mode <> 'organization' and organization_id is null)),
	CONSTRAINT "ck_user_role_validity" CHECK(valid_until is null or valid_until > valid_from)
);
--> statement-breakpoint
INSERT INTO `__new_user_role`("id", "user_id", "role_id", "scope_mode", "organization_id", "valid_from", "valid_until", "status", "granted_by", "granted_at") SELECT "id", "user_id", "role_id", "scope_mode", "organization_id", "valid_from", "valid_until", "status", "granted_by", "granted_at" FROM `user_role`;--> statement-breakpoint
DROP TABLE `user_role`;--> statement-breakpoint
ALTER TABLE `__new_user_role` RENAME TO `user_role`;--> statement-breakpoint
CREATE INDEX `ix_user_role_lookup` ON `user_role` (`user_id`,`status`,`valid_until`);--> statement-breakpoint
CREATE TABLE `__new_verification_record` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`verification_id` integer NOT NULL,
	`attempt_no` integer NOT NULL,
	`materials_snapshot_json` text NOT NULL,
	`submitted_by` integer NOT NULL,
	`submitted_at` text NOT NULL,
	`verified_by` integer,
	`verified_at` text,
	`method` text,
	`conclusion` text,
	`comment` text,
	`processing_result` text,
	FOREIGN KEY (`verification_id`) REFERENCES `problem_verification`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`submitted_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`verified_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_verification_attempt" CHECK(attempt_no > 0),
	CONSTRAINT "ck_verification_method" CHECK(method is null or method in ('onsite','document')),
	CONSTRAINT "ck_verification_conclusion" CHECK(conclusion is null or conclusion in ('pass','fail')),
	CONSTRAINT "ck_verification_processing" CHECK(processing_result is null or processing_result in ('close','return')),
	CONSTRAINT "ck_verification_complete" CHECK(conclusion is null or (verified_by is not null and verified_at is not null and method is not null and processing_result is not null)),
	CONSTRAINT "ck_verification_fail_comment" CHECK(conclusion <> 'fail' or (comment is not null and length(trim(comment)) > 0)),
	CONSTRAINT "ck_verification_result_pair" CHECK(conclusion is null or (conclusion = 'pass' and processing_result = 'close') or (conclusion = 'fail' and processing_result = 'return'))
);
--> statement-breakpoint
INSERT INTO `__new_verification_record`("id", "verification_id", "attempt_no", "materials_snapshot_json", "submitted_by", "submitted_at", "verified_by", "verified_at", "method", "conclusion", "comment", "processing_result") SELECT "id", "verification_id", "attempt_no", "materials_snapshot_json", "submitted_by", "submitted_at", "verified_by", "verified_at", "method", "conclusion", "comment", "processing_result" FROM `verification_record`;--> statement-breakpoint
DROP TABLE `verification_record`;--> statement-breakpoint
ALTER TABLE `__new_verification_record` RENAME TO `verification_record`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_verification_attempt` ON `verification_record` (`verification_id`,`attempt_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_verification_pending` ON `verification_record` (`verification_id`) WHERE conclusion is null;
--> statement-breakpoint
-- 关掉的同时清掉重建表攒下的未决计数：行已原样复制回去，否则提交时会被误拦
PRAGMA defer_foreign_keys = OFF;