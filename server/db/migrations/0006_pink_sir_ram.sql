-- 重建表期间把外键检查推迟到提交：外键开关在事务内改不了，而删旧表时子表的行还引用着它
PRAGMA defer_foreign_keys = ON;
--> statement-breakpoint
CREATE TABLE `app_setting` (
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
	CONSTRAINT "ck_setting_revision_positive" CHECK(revision_no > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_setting_code_revision` ON `app_setting` (`code`,`revision_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_setting_active` ON `app_setting` (`code`) WHERE status = 'active';--> statement-breakpoint
CREATE TABLE `app_user` (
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
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_user_account_unique` ON `app_user` (`account`);--> statement-breakpoint
CREATE TABLE `assessment` (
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
	CONSTRAINT "ck_assessment_standard_ref" CHECK(source_type <> 'standard' or standard_item_id is not null),
	CONSTRAINT "ck_assessment_internal_ref" CHECK(source_type <> 'internal' or standard_item_id is null),
	CONSTRAINT "ck_assessment_conclusion_domain" CHECK(conclusion is null or (source_type = 'standard' and conclusion in ('documented_implemented','documented_only','implemented_only','neither','not_applicable')) or (source_type in ('internal','temporary') and conclusion in ('conforming','nonconforming','not_applicable'))),
	CONSTRAINT "ck_assessment_na_reason" CHECK(conclusion <> 'not_applicable' or (not_applicable_reason is not null and length(trim(not_applicable_reason)) > 0)),
	CONSTRAINT "ck_assessment_revision" CHECK(updated_revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_assessment_position` ON `assessment` (`execution_id`,`item_key`);--> statement-breakpoint
CREATE INDEX `ix_assessment_assignee` ON `assessment` (`assignee_id`,`is_active`);--> statement-breakpoint
CREATE INDEX `ix_assessment_coverage` ON `assessment` (`standard_item_id`,`assessed_on`,`execution_id`);--> statement-breakpoint
CREATE TABLE `audit_plan_batch` (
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
	CONSTRAINT "ck_plan_batch_revision" CHECK(revision_no > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_plan_batch_code_unique` ON `audit_plan_batch` (`code`);--> statement-breakpoint
CREATE TABLE `audit_plan_entry` (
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
	CONSTRAINT "ck_plan_entry_source" CHECK((source_type = 'annual' and batch_id is not null) or (source_type = 'special' and batch_id is null)),
	CONSTRAINT "ck_plan_entry_months" CHECK(planned_month_until >= planned_month_from),
	CONSTRAINT "ck_plan_entry_audit_type" CHECK(audit_type in ('FA','SA','SP','AO','AI'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_plan_entry_code_unique` ON `audit_plan_entry` (`code`);--> statement-breakpoint
CREATE INDEX `ix_plan_unit` ON `audit_plan_entry` (`audited_unit_id`,`status`,`planned_month_from`);--> statement-breakpoint
CREATE TABLE `audit_report` (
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
	CONSTRAINT "ck_report_type_anchor" CHECK((report_type = 'conformance' and registration_period_id is not null and task_id is null) or (report_type = 'task' and task_id is not null and registration_period_id is null)),
	CONSTRAINT "ck_report_conformance_no_review" CHECK(report_type <> 'conformance' or status not in ('under_review','returned')),
	CONSTRAINT "ck_report_final_complete" CHECK(status not in ('final','historical') or (finalized_by is not null and finalized_at is not null)),
	CONSTRAINT "ck_report_revision" CHECK(revision_no > 0 and updated_revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_audit_report_id_pair` ON `audit_report` (`id`,`report_type`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_period_revision` ON `audit_report` (`registration_period_id`,`revision_no`) WHERE report_type = 'conformance';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_task_revision` ON `audit_report` (`task_id`,`revision_no`) WHERE report_type = 'task';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_period_final` ON `audit_report` (`registration_period_id`) WHERE report_type = 'conformance' and status = 'final';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_task_final` ON `audit_report` (`task_id`) WHERE report_type = 'task' and status = 'final';--> statement-breakpoint
CREATE TABLE `audit_task` (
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
	CONSTRAINT "ck_task_dates" CHECK(end_date is null or start_date is null or end_date >= start_date)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `audit_task_plan_entry_id_unique` ON `audit_task` (`plan_entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `audit_task_code_unique` ON `audit_task` (`code`);--> statement-breakpoint
CREATE TABLE `auditor_authorization` (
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
	CONSTRAINT "ck_authorization_validity" CHECK(valid_until >= valid_from)
);
--> statement-breakpoint
CREATE INDEX `ix_authorization_user` ON `auditor_authorization` (`user_id`,`discipline_code`,`status`,`valid_until`);--> statement-breakpoint
CREATE TABLE `auditor_training` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`course_name` text NOT NULL,
	`institution` text,
	`trained_on` text NOT NULL,
	`result` text,
	`certificate_no` text,
	`valid_until` text,
	`certificate_file_id` integer,
	`notes` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`certificate_file_id`) REFERENCES `stored_file`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `business_event` (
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
	FOREIGN KEY (`assigned_to`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `business_event_dedup_key_unique` ON `business_event` (`dedup_key`);--> statement-breakpoint
CREATE INDEX `ix_business_event_object` ON `business_event` (`object_type`,`object_id`,`id`);--> statement-breakpoint
CREATE INDEX `ix_business_event_todo` ON `business_event` (`assigned_to`,`state`);--> statement-breakpoint
CREATE TABLE `calendar_day` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`setting_id` integer NOT NULL,
	`calendar_date` text NOT NULL,
	`is_workday` integer NOT NULL,
	`reason` text,
	FOREIGN KEY (`setting_id`) REFERENCES `app_setting`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_calendar_day` ON `calendar_day` (`setting_id`,`calendar_date`);--> statement-breakpoint
CREATE TABLE `checklist` (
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
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `checklist_code_unique` ON `checklist` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `checklist_auto_group_key_unique` ON `checklist` (`auto_group_key`);--> statement-breakpoint
CREATE TABLE `checklist_execution` (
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
	CONSTRAINT "ck_execution_reduce_guard" CHECK(scope_status <> 'reduced' or first_filled_at is null)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `checklist_execution_plan_checklist_id_unique` ON `checklist_execution` (`plan_checklist_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_execution_task_checklist` ON `checklist_execution` (`task_id`,`checklist_id`);--> statement-breakpoint
CREATE INDEX `ix_execution_queue` ON `checklist_execution` (`owner_id`,`status`,`scheduled_date`);--> statement-breakpoint
CREATE TABLE `checklist_item` (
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
	CONSTRAINT "ck_checklist_item_source" CHECK((source_type = 'standard' and standard_item_id is not null) or (source_type = 'internal' and standard_item_id is null and requirement_text is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_item_key` ON `checklist_item` (`checklist_version_id`,`item_key`);--> statement-breakpoint
CREATE TABLE `checklist_template` (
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
	CONSTRAINT "ck_checklist_template_revision" CHECK(revision_no > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_template_revision` ON `checklist_template` (`code`,`revision_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_template_published` ON `checklist_template` (`code`) WHERE status = 'published';--> statement-breakpoint
CREATE TABLE `checklist_version` (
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
	CONSTRAINT "ck_checklist_version_revision" CHECK(revision_no > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_version_revision` ON `checklist_version` (`checklist_id`,`revision_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_version_id_pair` ON `checklist_version` (`id`,`checklist_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_checklist_effective` ON `checklist_version` (`checklist_id`) WHERE status = 'effective';--> statement-breakpoint
CREATE TABLE `corrective_action` (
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
	FOREIGN KEY (`root_cause_id`) REFERENCES `root_cause`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_action_root` ON `corrective_action` (`root_cause_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `execution_submission` (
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
	CONSTRAINT "ck_submission_no" CHECK(submission_no > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_submission_no` ON `execution_submission` (`execution_id`,`submission_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_submission_pending` ON `execution_submission` (`execution_id`) WHERE review_status = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_submission_approved` ON `execution_submission` (`execution_id`) WHERE review_status = 'approved';--> statement-breakpoint
CREATE TABLE `extension_request` (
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
	CONSTRAINT "ck_extension_decision" CHECK(status = 'submitted' or (approved_by is not null and approved_at is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_extension_pending` ON `extension_request` (`issue_id`) WHERE status = 'submitted';--> statement-breakpoint
CREATE TABLE `file_link` (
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
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_file_link` ON `file_link` (`file_id`,`object_type`,`object_id`,`content_revision`,`usage`);--> statement-breakpoint
CREATE INDEX `ix_file_link_object` ON `file_link` (`object_type`,`object_id`,`content_revision`);--> statement-breakpoint
CREATE TABLE `integration_record` (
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
	CONSTRAINT "ck_integration_retry" CHECK(retry_count >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `integration_record_idempotency_key_unique` ON `integration_record` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_integration_object` ON `integration_record` (`system_code`,`object_type`,`object_id`);--> statement-breakpoint
CREATE TABLE `issue` (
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
CREATE UNIQUE INDEX `issue_assessment_id_unique` ON `issue` (`assessment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `issue_number_unique` ON `issue` (`number`);--> statement-breakpoint
CREATE INDEX `ix_issue_unit_state` ON `issue` (`department_id`,`ledger_status`,`status`,`due_on`);--> statement-breakpoint
CREATE INDEX `ix_issue_closed` ON `issue` (`category`,`closed_at`);--> statement-breakpoint
CREATE TABLE `notification` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`recipient_id` integer NOT NULL,
	`event_key` text NOT NULL,
	`category` text NOT NULL,
	`urgency` text DEFAULT 'normal' NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`object_type` text NOT NULL,
	`object_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`read_at` text,
	FOREIGN KEY (`recipient_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_notification_event` ON `notification` (`recipient_id`,`event_key`);--> statement-breakpoint
CREATE INDEX `ix_notification_inbox` ON `notification` (`recipient_id`,`read_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `offline_transfer` (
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
	FOREIGN KEY (`returned_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `offline_transfer_transfer_key_unique` ON `offline_transfer` (`transfer_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_offline_return` ON `offline_transfer` (`execution_id`,`returned_hash`) WHERE returned_hash is not null and status = 'imported';--> statement-breakpoint
CREATE TABLE `operation_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor_id` integer,
	`actor_snapshot_json` text DEFAULT '{}' NOT NULL,
	`action` text NOT NULL,
	`object_type` text,
	`object_id` integer,
	`occurred_at` text NOT NULL,
	`result` text NOT NULL,
	`details_json` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_operation_log_result" CHECK(result in ('success','failure'))
);
--> statement-breakpoint
CREATE INDEX `ix_operation_time` ON `operation_log` (`occurred_at`,`actor_id`);--> statement-breakpoint
CREATE TABLE `organization` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`parent_id` integer,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'department' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_organization_parent" CHECK(parent_id is null or parent_id <> id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_code_unique` ON `organization` (`code`);--> statement-breakpoint
CREATE TABLE `plan_change` (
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
	FOREIGN KEY (`approved_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `plan_checklist` (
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
	CONSTRAINT "ck_plan_checklist_ref" CHECK((checklist_id is null and checklist_version_id is null and template_id is not null) or (checklist_id is not null and checklist_version_id is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_plan_checklist` ON `plan_checklist` (`plan_entry_id`,`checklist_id`) WHERE checklist_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_plan_template` ON `plan_checklist` (`plan_entry_id`,`template_id`) WHERE checklist_id is null;--> statement-breakpoint
CREATE TABLE `problem_confirmation` (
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
	CONSTRAINT "ck_confirmation_effective_complete" CHECK(status <> 'effective' or (checked_by is not null and checked_at is not null and signed_by is not null and signed_at is not null and effective_at is not null and signer_snapshot_json is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `problem_confirmation_issue_id_unique` ON `problem_confirmation` (`issue_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `problem_confirmation_number_unique` ON `problem_confirmation` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_confirmation_id_pair` ON `problem_confirmation` (`id`,`issue_id`);--> statement-breakpoint
CREATE TABLE `problem_verification` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`issue_id` integer NOT NULL,
	`confirmation_id` integer NOT NULL,
	`number` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issue`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`confirmation_id`,`issue_id`) REFERENCES `problem_confirmation`(`id`,`issue_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `problem_verification_issue_id_unique` ON `problem_verification` (`issue_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `problem_verification_confirmation_id_unique` ON `problem_verification` (`confirmation_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `problem_verification_number_unique` ON `problem_verification` (`number`);--> statement-breakpoint
CREATE TABLE `registration_period` (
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
	CONSTRAINT "ck_period_range" CHECK(ends_on > starts_on)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `registration_period_code_unique` ON `registration_period` (`code`);--> statement-breakpoint
CREATE TABLE `report_assessment` (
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
	CONSTRAINT "ck_report_assessment_conformance_target" CHECK(report_type <> 'conformance' or target_item_id is not null),
	CONSTRAINT "ck_report_assessment_pair" CHECK((assessment_id is null and submission_id is null and mapping_id is null) or (assessment_id is not null and submission_id is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_assessment_entry` ON `report_assessment` (`report_id`,`entry_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_target_item` ON `report_assessment` (`report_id`,`target_item_id`) WHERE report_type = 'conformance';--> statement-breakpoint
CREATE TABLE `report_template` (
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
	CONSTRAINT "ck_report_template_revision" CHECK(revision_no > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_template_revision` ON `report_template` (`code`,`revision_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_template_id_pair` ON `report_template` (`id`,`report_type`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_report_template_published` ON `report_template` (`code`) WHERE status = 'published';--> statement-breakpoint
CREATE TABLE `role` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`permissions_json` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `role_code_unique` ON `role` (`code`);--> statement-breakpoint
CREATE TABLE `root_cause` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`issue_id` integer NOT NULL,
	`sort_order` integer NOT NULL,
	`description` text NOT NULL,
	`basis` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issue`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_root_issue` ON `root_cause` (`issue_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `standard_item_mapping` (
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
	CONSTRAINT "ck_item_mapping_pair" CHECK(source_item_id <> target_item_id),
	CONSTRAINT "ck_item_mapping_reuse" CHECK(allow_reuse = 0 or change_kind = 'unchanged')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_item_mapping_pair` ON `standard_item_mapping` (`source_item_id`,`target_item_id`);--> statement-breakpoint
CREATE TABLE `stored_file` (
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
	CONSTRAINT "ck_stored_file_size" CHECK(byte_size >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stored_file_storage_path_unique` ON `stored_file` (`storage_path`);--> statement-breakpoint
CREATE INDEX `ix_file_hash` ON `stored_file` (`file_hash`);--> statement-breakpoint
CREATE TABLE `task_member` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`roles_json` text DEFAULT '[]' NOT NULL,
	`performance_json` text DEFAULT '{}' NOT NULL,
	`evaluated_by` integer,
	`evaluated_at` text,
	FOREIGN KEY (`task_id`) REFERENCES `audit_task`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`evaluated_by`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_task_member` ON `task_member` (`task_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `user_role` (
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
	CONSTRAINT "ck_user_role_scope_org" CHECK((scope_mode = 'organization' and organization_id is not null) or (scope_mode <> 'organization' and organization_id is null)),
	CONSTRAINT "ck_user_role_validity" CHECK(valid_until is null or valid_until > valid_from)
);
--> statement-breakpoint
CREATE INDEX `ix_user_role_lookup` ON `user_role` (`user_id`,`status`,`valid_until`);--> statement-breakpoint
CREATE TABLE `verification_record` (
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
	CONSTRAINT "ck_verification_complete" CHECK(conclusion is null or (verified_by is not null and verified_at is not null and method is not null and processing_result is not null)),
	CONSTRAINT "ck_verification_fail_comment" CHECK(conclusion <> 'fail' or (comment is not null and length(trim(comment)) > 0)),
	CONSTRAINT "ck_verification_result_pair" CHECK(conclusion is null or (conclusion = 'pass' and processing_result = 'close') or (conclusion = 'fail' and processing_result = 'return'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_verification_attempt` ON `verification_record` (`verification_id`,`attempt_no`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_verification_pending` ON `verification_record` (`verification_id`) WHERE conclusion is null;--> statement-breakpoint
CREATE TABLE `__new_standard_subsection` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`discipline_code` text NOT NULL,
	`version_code` text NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL,
	FOREIGN KEY (`discipline_code`) REFERENCES `standard_discipline`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`version_code`) REFERENCES `standard_version`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_standard_subsection`("id", "discipline_code", "version_code", "code", "title") SELECT "id", "discipline_code", "version_code", "code", "title" FROM `standard_subsection`;--> statement-breakpoint
DROP TABLE `standard_subsection`;--> statement-breakpoint
ALTER TABLE `__new_standard_subsection` RENAME TO `standard_subsection`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_subsection_scope` ON `standard_subsection` (`version_code`,`discipline_code`,`code`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_audit_item` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`version_code` text NOT NULL,
	`discipline_code` text NOT NULL,
	`subsection_code` text NOT NULL,
	`text_en` text NOT NULL,
	`text_zh` text,
	`translation_status` text DEFAULT 'pending' NOT NULL,
	`nature` text NOT NULL,
	`markers_json` text DEFAULT '[]' NOT NULL,
	`actions_json` text DEFAULT '[]' NOT NULL,
	`guidance` text,
	`maturity_desired` text,
	`maturity_suitability` text,
	`source_result_id` integer,
	FOREIGN KEY (`version_code`) REFERENCES `standard_version`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`discipline_code`) REFERENCES `standard_discipline`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`version_code`,`discipline_code`,`subsection_code`) REFERENCES `standard_subsection`(`version_code`,`discipline_code`,`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_result_id`) REFERENCES `import_item_result`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_audit_item`("id", "code", "version_code", "discipline_code", "subsection_code", "text_en", "text_zh", "translation_status", "nature", "markers_json", "actions_json", "guidance", "maturity_desired", "maturity_suitability", "source_result_id") SELECT "id", "code", "version_code", "discipline_code", "subsection_code", "text_en", "text_zh", "translation_status", "nature", "markers_json", "actions_json", "guidance", "maturity_desired", "maturity_suitability", NULL FROM `audit_item`;--> statement-breakpoint
DROP TABLE `audit_item`;--> statement-breakpoint
ALTER TABLE `__new_audit_item` RENAME TO `audit_item`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_audit_item_code_version` ON `audit_item` (`code`,`version_code`);--> statement-breakpoint
CREATE INDEX `ix_item_scope` ON `audit_item` (`version_code`,`discipline_code`,`subsection_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_audit_item_source_result` ON `audit_item` (`source_result_id`);--> statement-breakpoint
ALTER TABLE `import_batch` ADD `importer_user_id` integer REFERENCES app_user(id);--> statement-breakpoint
ALTER TABLE `import_batch` ADD `cross_check_json` text;--> statement-breakpoint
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
	FOREIGN KEY (`reviewer_user_id`) REFERENCES `app_user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_import_item_result`("id", "batch_id", "code", "subsection_code", "confidence", "parsed_json", "revised_json", "source_json", "residual_dispositions_json", "has_annex", "review_status", "reviewer", "reviewed_at", "reviewer_user_id") SELECT "id", "batch_id", "code", "subsection_code", "confidence", "parsed_json", "revised_json", "source_json", "residual_dispositions_json", "has_annex", "review_status", "reviewer", "reviewed_at", NULL FROM `import_item_result`;--> statement-breakpoint
DROP TABLE `import_item_result`;--> statement-breakpoint
ALTER TABLE `__new_import_item_result` RENAME TO `import_item_result`;--> statement-breakpoint
CREATE TABLE `__new_maturity_criteria` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_code` text NOT NULL,
	`version_code` text NOT NULL,
	`tier_level` text NOT NULL,
	`seq` text NOT NULL,
	`text` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`item_code`,`version_code`) REFERENCES `audit_item`(`code`,`version_code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_maturity_criteria`("id", "item_code", "version_code", "tier_level", "seq", "text", "sort_order") SELECT "id", "item_code", "version_code", "tier_level", "seq", "text", "sort_order" FROM `maturity_criteria`;--> statement-breakpoint
DROP TABLE `maturity_criteria`;--> statement-breakpoint
ALTER TABLE `__new_maturity_criteria` RENAME TO `maturity_criteria`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_maturity_criteria` ON `maturity_criteria` (`item_code`,`version_code`,`tier_level`,`seq`);
--> statement-breakpoint
-- 关掉的同时清掉重建表攒下的未决计数：行已原样复制回去，否则提交时会被误拦
PRAGMA defer_foreign_keys = OFF;