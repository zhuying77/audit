"""在内存中校验数据库设计；可同步生成字段字典，不连接业务数据库。"""

import argparse
import re
import sqlite3
from pathlib import Path


repo = Path(__file__).resolve().parents[1]
schema_path = repo / "docs/design/database-schema.sql"
dictionary_path = repo / "docs/design/database-dictionary.md"


def verify(conn):
    checks = []
    now = "2026-11-23T08:00:00.000Z"

    def insert(table, **values):
        columns = ",".join(values)
        placeholders = ",".join("?" for _ in values)
        return conn.execute(
            f"insert into {table} ({columns}) values ({placeholders})", tuple(values.values())
        ).lastrowid

    def rejects(label, action):
        conn.execute("savepoint constraint_case")
        try:
            action()
        except sqlite3.IntegrityError:
            checks.append(label)
        else:
            raise AssertionError(f"应拒绝但被接受：{label}")
        finally:
            conn.execute("rollback to constraint_case")
            conn.execute("release constraint_case")

    organization = insert("organization", code="company", name="演示组织", created_at=now, updated_at=now)
    user = insert("app_user", organization_id=organization, account="demo", display_name="演示人员", created_at=now, updated_at=now)
    setting = insert("app_setting", code="calendar", revision_no=1, name="工作日历", value_json="{}", status="active", created_at=now)
    rejects("同一配置仅一个当前有效版本", lambda: insert("app_setting", code="calendar", revision_no=2, name="日历新版", value_json="{}", status="active", created_at=now))
    insert("calendar_day", setting_id=setting, calendar_date="2026-11-23", is_workday=1)
    rejects("日历日期不重复", lambda: insert("calendar_day", setting_id=setting, calendar_date="2026-11-23", is_workday=0))

    insert("standard_version", code="edition-a", name="版本甲", status="published")
    insert("standard_version", code="edition-b", name="版本乙", status="published")
    insert("standard_discipline", code="专业甲", name="专业甲")
    for version in ("edition-a", "edition-b"):
        insert("standard_subsection", discipline_code="专业甲", version_code=version, code="1.1", title="子部分甲")
    item = insert("audit_item", code="clause.1", version_code="edition-a", discipline_code="专业甲", subsection_code="1.1", text_en="requirement", nature="强制")
    item_new = insert("audit_item", code="clause.1", version_code="edition-b", discipline_code="专业甲", subsection_code="1.1", text_en="requirement", nature="强制")
    rejects("同版本同条款号不重复", lambda: insert("audit_item", code="clause.1", version_code="edition-a", discipline_code="专业甲", subsection_code="1.1", text_en="other", nature="强制"))
    rejects("不存在的专业不能引用", lambda: insert("audit_item", code="clause.2", version_code="edition-a", discipline_code="不存在专业", subsection_code="1.1", text_en="requirement", nature="强制"))
    rejects("实质变化不能标记允许沿用", lambda: insert("standard_item_mapping", source_item_id=item, target_item_id=item_new, change_kind="substantive", allow_reuse=1, basis="差异", confirmed_by=user, confirmed_at=now))

    checklist = insert("checklist", code="check-1", name="检查单甲", kind="standard", created_at=now, updated_at=now)
    version = insert("checklist_version", checklist_id=checklist, revision_no=1, status="effective", created_at=now)
    old_version = insert("checklist_version", checklist_id=checklist, revision_no=2, status="historical", created_at=now)
    rejects("同检查单仅一个最新有效版本", lambda: insert("checklist_version", checklist_id=checklist, revision_no=3, status="effective", created_at=now))
    rejects("标准来源项必须引用标准条款", lambda: insert("checklist_item", checklist_version_id=version, item_key="invalid", sort_order=1, source_type="standard"))

    batch = insert("audit_plan_batch", code="plan-1", plan_year=2026, name="年度计划", created_by=user, created_at=now)
    entries, scopes, tasks = [], [], []
    for number in (1, 2):
        entry = insert("audit_plan_entry", batch_id=batch, source_type="annual", code=f"entry-{number}", name="计划安排", audited_unit_id=organization, audit_type="FA", planned_month_from="2026-01", planned_month_until="2026-12", created_by=user, created_at=now)
        entries.append(entry)
        scopes.append(insert("plan_checklist", plan_entry_id=entry, checklist_id=checklist, checklist_version_id=version, original_selection_json="{}", created_at=now))
        tasks.append(insert("audit_task", plan_entry_id=entry, code=f"task-{number}", name="审计任务", created_at=now))
    execution = insert("checklist_execution", task_id=tasks[0], plan_checklist_id=scopes[0], checklist_id=checklist, checklist_version_id=version, owner_id=user, original_scope_snapshot_json="{}", dispatched_at=now)
    rejects("同任务同检查单不能因换版再执行", lambda: insert("checklist_execution", task_id=tasks[0], plan_checklist_id=scopes[1], checklist_id=checklist, checklist_version_id=old_version, owner_id=user, original_scope_snapshot_json="{}", dispatched_at=now))
    insert("checklist_execution", task_id=tasks[1], plan_checklist_id=scopes[1], checklist_id=checklist, checklist_version_id=version, owner_id=user, original_scope_snapshot_json="{}", dispatched_at=now)
    checks.append("同检查单在不同任务可各自执行")
    rejects("已填写实例不得调减", lambda: conn.execute("update checklist_execution set first_filled_at=?,scope_status='reduced' where id=?", (now, execution)))

    assessments = []
    for number in (1, 2):
        assessments.append(insert("assessment", execution_id=execution, item_key=f"item-{number}", source_type="standard", standard_item_id=item, source_snapshot_json="{}", sort_order=number, assignee_id=user, updated_at=now))
    rejects("同执行位置不重复评估", lambda: insert("assessment", execution_id=execution, item_key="item-1", source_type="standard", standard_item_id=item, source_snapshot_json="{}", sort_order=1, assignee_id=user, updated_at=now))
    rejects("不适用必须有理由", lambda: conn.execute("update assessment set conclusion='not_applicable' where id=?", (assessments[0],)))
    rejects("标准项不能使用内部项三态结论", lambda: conn.execute("update assessment set conclusion='conforming' where id=?", (assessments[0],)))
    submission = insert("execution_submission", execution_id=execution, submission_no=1, content_snapshot_json="{}", submitted_by=user, submitted_at=now, review_status="approved", reviewed_by=user, reviewed_at=now)
    rejects("同实例仅保留一份通过复核的提交", lambda: insert("execution_submission", execution_id=execution, submission_no=2, content_snapshot_json="{}", submitted_by=user, submitted_at=now, review_status="approved"))

    def new_issue(assessment_id, number):
        return insert("issue", assessment_id=assessment_id, number=number, discovered_on="2026-11-23", source_snapshot_json="{}", fact="事实说明", category="finding", original_category="finding", severity=1, likelihood=2, risk_value=2, automatic_risk_level=1, risk_rule_snapshot_json="{}", department_id=organization, responsible_person_id=user, discovered_by=user, created_at=now, updated_at=now)

    issue = new_issue(assessments[0], "issue-1")
    issue_two = new_issue(assessments[1], "issue-2")
    draft_assessment = insert("assessment", execution_id=execution, item_key="draft-item", source_type="internal", source_snapshot_json="{}", sort_order=3, assignee_id=user, updated_at=now)
    draft_issue = insert("issue", assessment_id=draft_assessment, number="issue-draft", discovered_on="2026-11-23", source_snapshot_json="{}", discovered_by=user, created_at=now, updated_at=now)
    checks.append("草稿问题可在风险责任尚未填完整时保存")
    rejects("资料不完整的草稿不得正式入账", lambda: conn.execute("update issue set ledger_status='registered',registered_at=? where id=?", (now, draft_issue)))
    rejects("一评估只派生唯一问题", lambda: new_issue(assessments[0], "issue-duplicate"))
    rejects("风险乘积必须一致", lambda: conn.execute("update issue set risk_value=9 where id=?", (issue,)))
    rejects("人工调整风险必须记录理由人员和时间", lambda: conn.execute("update issue set adjusted_risk_level=2,risk_adjustment_reason='情节调整' where id=?", (issue,)))
    confirms = []
    for number, owner in enumerate((issue, issue_two), 1):
        confirms.append(insert("problem_confirmation", issue_id=owner, number=f"confirm-{number}", content_snapshot_json="{}", prepared_by=user, prepared_at=now))
    rejects("一问题只有一份确认单", lambda: insert("problem_confirmation", issue_id=issue, number="confirm-duplicate", content_snapshot_json="{}", prepared_by=user, prepared_at=now))
    rejects("验证单不能引用其他问题的确认单", lambda: insert("problem_verification", issue_id=issue, confirmation_id=confirms[1], number="verify-invalid", created_by=user, created_at=now))
    verification = insert("problem_verification", issue_id=issue, confirmation_id=confirms[0], number="verify-1", created_by=user, created_at=now)
    rejects("一问题只有一份验证单", lambda: insert("problem_verification", issue_id=issue, confirmation_id=confirms[0], number="verify-duplicate", created_by=user, created_at=now))
    for number, result in ((1, "fail"), (2, "pass")):
        insert("verification_record", verification_id=verification, attempt_no=number, materials_snapshot_json="{}", submitted_by=user, submitted_at=now, verified_by=user, verified_at=now, method="document", conclusion=result, comment="本次验证说明", processing_result="return" if result == "fail" else "close")
    checks.append("同验证单保留失败及后续通过记录")
    rejects("验证失败必须填写原因", lambda: insert("verification_record", verification_id=verification, attempt_no=3, materials_snapshot_json="{}", submitted_by=user, submitted_at=now, verified_by=user, verified_at=now, method="document", conclusion="fail", processing_result="return"))
    root = insert("root_cause", issue_id=issue, sort_order=1, description="根因", created_at=now, updated_at=now)
    insert("corrective_action", root_cause_id=root, sort_order=1, action_type="corrective", description="措施", created_at=now, updated_at=now)
    rejects("措施必须关联存在的单一根因", lambda: insert("corrective_action", root_cause_id=999999, sort_order=1, action_type="corrective", description="措施", created_at=now, updated_at=now))

    period = insert("registration_period", code="period-1", name="注册期", starts_on="2026-01-01", ends_on="2027-12-31", standard_version_id=1, created_at=now, updated_at=now)
    templates = {}
    for kind in ("conformance", "task"):
        templates[kind] = insert("report_template", code=f"template-{kind}", revision_no=1, report_type=kind, name="报告模板", content_json="{}", created_by=user, created_at=now)

    def report(kind, revision, status):
        return insert("audit_report", report_type=kind, registration_period_id=period if kind == "conformance" else None, task_id=tasks[0] if kind == "task" else None, revision_no=revision, name="报告", language="en", template_id=templates[kind], template_snapshot_json="{}", assessment_cutoff_on="2026-11-23", issue_state_captured_at=now, selection_parameters_json="{}", status=status, created_by=user, created_at=now, finalized_by=user if status == "final" else None, finalized_at=now if status == "final" else None)

    finalized = report("conformance", 1, "final")
    draft = report("conformance", 2, "draft")
    rejects("同注册期仅一份有效报告修订", lambda: conn.execute("update audit_report set status='final',finalized_by=?,finalized_at=? where id=?", (user, now, draft)))
    rejects("注册期报告不进入审批状态", lambda: conn.execute("update audit_report set status='under_review' where id=?", (draft,)))
    rejects("报告类型须与模板匹配", lambda: conn.execute("update audit_report set template_id=? where id=?", (templates['task'], draft)))
    insert("report_assessment", report_id=finalized, report_type="conformance", entry_key="clause-1", target_item_id=item, assessment_id=assessments[0], submission_id=submission, source_snapshot_json="{}")
    rejects("注册期报告按目标条款去重", lambda: insert("report_assessment", report_id=finalized, report_type="conformance", entry_key="clause-duplicate", target_item_id=item, assessment_id=assessments[1], submission_id=submission, source_snapshot_json="{}"))
    task_report = report("task", 1, "draft")
    for number, assessment in enumerate(assessments, 1):
        insert("report_assessment", report_id=task_report, report_type="task", entry_key=f"assessment-{number}", target_item_id=item, assessment_id=assessment, submission_id=submission, source_snapshot_json="{}")
    checks.append("任务报告可保留同条款多个执行位置的评估")
    rejects("报告来源行类型须与报告一致", lambda: insert("report_assessment", report_id=finalized, report_type="task", entry_key="wrong-kind", source_snapshot_json="{}"))
    for number in (1, 2):
        insert("stored_file", storage_path=f"file-{number}", original_name="材料", media_type="application/octet-stream", byte_size=1, file_hash="same-content", uploaded_at=now)
    checks.append("相同内容文件允许独立业务存档")
    insert("notification", recipient_id=user, event_key="assigned-1", category="assignment", title="任务", content="已分派", object_type="audit_task", object_id=tasks[0], created_at=now)
    rejects("同收件人同业务通知去重", lambda: insert("notification", recipient_id=user, event_key="assigned-1", category="assignment", title="任务", content="已分派", object_type="audit_task", object_id=tasks[0], created_at=now))
    assert not conn.execute("pragma foreign_key_check").fetchall()
    assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
    return checks


def write_dictionary(conn, source):
    table_names = re.findall(r"^-- table: (\w+) \| (.+)$", source, re.M)
    common = {
        "id": "稳定内部标识", "key": "元信息键", "value": "元信息值", "code": "业务编码", "name": "名称", "status": "当前业务状态，合法值见建表约束", "created_at": "创建时间", "updated_at": "最后修改时间", "created_by": "创建人员", "revision_no": "受控修订号", "source_type": "来源分类", "sort_order": "显示或执行顺序", "basis": "依据或证明说明", "description": "内容描述", "reason": "原因", "comment": "补充说明或办理意见", "number": "唯一业务编号", "kind": "业务分类", "valid_from": "有效期开始", "valid_until": "有效期结束", "granted_by": "授权人员", "granted_at": "授权时间", "submitted_by": "提交人员", "submitted_at": "提交时间", "reviewed_by": "复核人员", "reviewed_at": "复核时间", "review_comment": "复核意见", "approved_by": "批准人员", "approved_at": "批准时间", "requested_by": "申请人员", "requested_at": "申请时间", "effective_at": "生效时间", "published_at": "发布时间", "finalized_by": "定稿人员", "finalized_at": "定稿时间", "updated_revision": "并发校验修订号", "uploaded_by": "上传人员", "uploaded_at": "上传时间", "content_revision": "对应业务内容版本", "workflow_snapshot_json": "当次采用的流程配置快照", "source_snapshot_json": "来源内容及版本快照", "content_snapshot_json": "当次内容快照", "applicable_scope_json": "适用范围配置", "content_json": "模板内容配置", "source_file_id": "模板来源文件", "field_config_json": "自定义字段配置", "media_type": "文件媒体类型", "byte_size": "文件字节数", "original_name": "原文件名", "profile_json": "其他人员档案", "permissions_json": "权限码集合", "planned_month_from": "计划开始月份", "planned_month_until": "计划结束月份", "plan_year": "计划年度", "background": "立项背景及目的", "start_date": "任务开始日期", "end_date": "任务结束日期", "scheduled_date": "检查单排期日期", "preparation_json": "审前准备事项", "dispatched_at": "下发时间", "first_filled_at": "首次成功保存实质填写的时间", "first_submitted_at": "首次有效提交时间，完成统计依据", "scope_status": "有效或批准调减的范围状态", "updated_by": "最后修改人员", "is_active": "是否属于当前执行范围", "check_instruction": "检查说明", "requirement_text": "自定义检查要求", "requirement_text_en": "自定义检查要求英文内容", "appended_by": "临时项追加人员", "appended_at": "临时项追加时间", "append_reason": "临时项追加依据", "review_status": "校核或复核状态，依所属表区分", "submission_no": "本实例第几次提交", "structure_version": "离线文件结构版本", "return_file_id": "离线回传文件", "returned_hash": "回传文件内容哈希", "returned_by": "回传操作人员", "returned_at": "回传时间", "exported_by": "离线导出人员", "exported_at": "离线导出时间", "result_json": "采用、冲突、拒绝记录及原因", "ledger_status": "草稿、正式入账或撤销分类", "registered_at": "正式入账时间", "discovered_on": "实际发现日期", "fact": "问题事实描述", "category": "发现项或观察项类别", "original_category": "问题最初类别", "severity": "严重度一至五", "likelihood": "可能性一至五", "risk_value": "严重度与可能性的乘积", "automatic_risk_level": "按当时矩阵计算的等级", "adjusted_risk_level": "人工受控调整后的等级", "risk_adjustment_reason": "人工风险调整理由", "risk_rule_snapshot_json": "当时风险矩阵及配置快照", "responsible_person_id": "同一责任部门内的整改责任人", "discovered_by": "原发现审计员，默认验证人", "due_on": "问题当前批准的统一完成日期", "original_due_on": "确认生效后首次计算的完成日期", "root_analysis_json": "根因分析方法、过程及支撑材料", "root_approval_status": "同一问题全部根因的整体审批状态", "root_submitted_by": "根因整体提交人员", "root_submitted_at": "根因整体提交时间", "root_approved_by": "根因整体审批人员", "root_approved_at": "根因整体批准时间，批准后锁定", "root_approval_comment": "根因审批意见", "observation_disposition": "观察项不整改、自愿整改或升级的决定", "disposition_reason": "观察项处置理由或升级理由", "disposition_by": "处置决定人员", "disposition_at": "处置决定时间", "closed_at": "问题关闭时间", "archived_at": "问题归档时间", "archive_snapshot_json": "归档时的全过程内容和文件引用快照", "prepared_by": "确认单编制人员", "prepared_at": "确认单编制时间", "checked_by": "责任单位接口人", "checked_at": "接口人核对时间", "signed_by": "责任单位领导签认人员", "signed_at": "领导签认时间", "action_type": "纠正或预防措施分类", "execution_status": "措施实际执行状态", "execution_note": "措施完成情况说明", "attempt_no": "同验证单第几次验证", "materials_snapshot_json": "本次采用的根因、措施、证据及期限快照", "verified_by": "本次验证人员", "verified_at": "本次验证时间", "method": "现场验证或文件审核方式", "conclusion": "评估结论或验证整体结论，依所属表区分", "processing_result": "验证关闭或退回结果", "old_due_on": "申请时的现行完成日期", "requested_due_on": "本次申请的新完成日期", "approval_comment": "延期审批意见", "applied_at": "批准变更实际应用时间", "starts_on": "注册期起始日期", "ends_on": "注册期结束日期", "company_info_json": "当前公司及运行资料", "report_type": "注册期符合性报告或任务审计报告", "language": "报告语言，与界面语言分开", "template_snapshot_json": "当时采用的模板内容快照", "assessment_cutoff_on": "评估取数截止日期", "selection_parameters_json": "当时注册期起止、目标标准版本、范围及取数参数", "source_fingerprint": "源变化比较用的内容指纹", "supplemental_note": "报告独立补充说明", "actor_id": "操作人员", "occurred_at": "发生时间", "workflow_setting_id": "关联的流程配置版本", "state": "业务事件待办或完成状态", "dedup_key": "动作去重键", "result": "培训考核结果或操作结果，依所属表区分", "recipient_id": "通知收件人员", "event_key": "通知业务事件去重键", "urgency": "通知紧急程度", "title": "通知标题或子部分标题", "content": "通知内容", "read_at": "通知已读时间，与任务完成无关", "system_code": "外部系统编码", "external_id": "外部关联编号", "idempotency_key": "推送动作防重复标识", "request_snapshot_json": "脱敏请求内容快照", "response_snapshot_json": "脱敏响应或失败信息", "attempted_at": "最近推送尝试时间", "retry_count": "累计重试次数", "course_name": "培训课程名称", "institution": "培训机构", "trained_on": "培训日期", "certificate_no": "证书编号", "notes": "档案备注", "evaluated_by": "任务业绩评价人员", "evaluated_at": "任务业绩评价时间", "roles_json": "该人员在任务中的业务角色", "audit_type": "任务审计类型编码", "discipline_codes_json": "计划专业范围", "change_type": "调整、调减或其他变更", "before_snapshot_json": "变更前内容", "after_snapshot_json": "申请变更后内容", "plan_entry_id": "对应的同源计划安排", "template_id": "所引用模板的具体版本", "parent_id": "上级组织", "organization_id": "所属或授权范围组织", "department_id": "问题唯一责任部门", "role_id": "所授权业务角色", "user_id": "所关联人员", "setting_id": "所采用配置版本", "checklist_version_id": "具体业务检查单版本", "checklist_id": "业务检查单持续身份", "checklist_item_id": "对应版本中的组成项", "standard_item_id": "具体版本的标准条款", "source_item_id": "旧版来源条款", "target_item_id": "新版目标条款", "batch_id": "所属导入批次或年度计划批次，依所属表区分", "task_id": "所属审计任务", "issue_id": "所属审计问题", "root_cause_id": "所属唯一根因", "execution_id": "所属检查单执行实例", "assessment_id": "来源评估记录", "submission_id": "实际采用的通过复核提交记录", "verification_id": "所属问题验证单", "confirmation_id": "同问题现场确认单", "report_id": "所属报告具体修订", "registration_period_id": "所属注册期", "standard_version_id": "所采用目标标准版本", "certificate_file_id": "证书存档文件", "export_file_id": "导出存档文件", "source_event_id": "最近推送对应的业务事件", "file_id": "所关联不可变文件", "plan_checklist_id": "来源计划范围选择记录", "leader_id": "任务组长", "proposed_leader_id": "年度拟派组长", "audited_unit_id": "被审计单位", "owner_id": "检查单负责人", "assignee_id": "该检查项实际分工人员", "mapping_id": "采用的人工条款映射依据", "object_type": "业务对象表名，由服务端白名单校验", "object_id": "业务对象稳定标识，由服务端校验归属", "applicable_standard_version_id": "模板适用标准版本", "source_template_id": "复制衍生检查单的模板版本", "entry_key": "当前报告行去重键", "item_key": "组成项或执行位置的稳定键", "text_en": "标准英文正文", "text_zh": "标准中文正文，可待翻译", "translation_status": "中文翻译状态", "version_code": "标准版本显示编码", "discipline_code": "所属专业编码", "subsection_code": "所属子部分编码", "markers_json": "标准标记集合", "actions_json": "标准审计行动要求或实际行动记录，依所属表区分", "guidance": "标准指导材料", "maturity_desired": "成熟度期望结果", "maturity_suitability": "成熟度适用性考虑", "tier_level": "成熟度判据档位", "seq": "档内判据显示序号", "text": "判据正文", "file_name": "导入原文件名", "import_time": "导入发生时间", "stats_json": "解析统计及摘要", "code": "业务或条款显示编码", "confidence": "解析质量分类标记", "parsed_json": "不可覆盖的解析原值", "revised_json": "人工校核修正后的值", "source_json": "源文段落内容", "residual_dispositions_json": "未识别残余的处置及理由", "has_annex": "源条款是否包含图片或嵌入对象", "reviewer": "原校核人员显示姓名", "reviewed_at": "校核或复核时间", "reviewer_user_id": "关联校核人员身份", "change_kind": "要求不变或实质变化的映射分类", "allow_reuse": "是否允许沿用原有效评估", "confirmed_by": "人工映射确认人员", "confirmed_at": "人工映射确认时间", "assessed_on": "实际逐项评估日期", "not_applicable_reason": "统一不适用理由", "scope_json": "本次注册期统计范围", "transfer_key": "离线往返唯一标识", "storage_path": "受控存档相对路径"
    }
    common.update({
        "item_code": "对应标准条款的显示编码",
        "published_snapshot_json": "年度批次发布时的整批内容快照",
        "published_scope_json": "该计划安排原发布或立项批准时的范围快照",
        "original_scope_snapshot_json": "首次下发范围及来源版本快照，后续更新不覆盖",
        "reference_documents_json": "评估采用的参考文件名称、版本及章节",
        "retention_until": "自关闭归档日起至少三年的最早受控处置日期",
        "company_snapshot_json": "当时公司、运行概况、机队及相关资料快照",
        "warnings_snapshot_json": "预览及定稿当时的缺口和来源变化提示",
        "coverage_snapshot_json": "当时覆盖计算结果及统计口径",
        "output_parameters_json": "版式、字体、水印及输出参数快照",
        "action": "业务动作或操作类型",
        "actor_snapshot_json": "当时操作者姓名、组织及必要授权信息",
        "mode": "模拟或真实接口模式，当前使用模拟模式",
        "risk_adjusted_by": "风险等级人工调整人员",
        "risk_adjusted_at": "风险等级人工调整时间",
    })
    # 同名字段在不同表含义不同的，按“表名.字段名”覆盖公共说明
    per_table = {
        "notification.category": "通知业务分类，如分派、待办、临期、逾期",
        "import_item_result.batch_id": "所属标准导入批次",
        "audit_plan_entry.batch_id": "所属年度计划批次",
        "audit_item.actions_json": "标准条款的审计行动要求",
    }
    lines = ["# 数据库字段字典", "", "日期：2026-11-23。由目标建表参考脚本在内存数据库中解析生成；字段约束以[建表参考脚本](database-schema.sql)为准，业务规则见[全流程设计](database-design.md)。", "", f"共 {len(table_names)} 张业务及支持表。`id` 为整型稳定标识；日期和时间规则见设计说明。空值表示尚未发生或不适用，不以零值或空字符串冒充业务事实。", ""]
    missing = []
    sections = re.split(r"^-- table: (\w+) \| (.+)$", source, flags=re.M)
    definitions = {sections[i]: sections[i + 2] for i in range(1, len(sections), 3)}
    for table, title in table_names:
        notes = {}
        for line in definitions[table].splitlines():
            match = re.match(r"\s+(\w+)\s+(?:integer|text)\b.*?--\s*(.+)$", line)
            if match:
                notes[match[1]] = match[2]
        lines.extend([f"## {table}：{title}", "", "| 字段 | 类型 | 可空 | 默认值 | 含义 |", "| --- | --- | --- | --- | --- |"])
        for _, name, kind, not_null, default, primary in conn.execute(f"pragma table_info('{table}')"):
            meaning = notes.get(name) or per_table.get(f"{table}.{name}") or common.get(name)
            if meaning is None:
                missing.append(f"{table}.{name}")
                meaning = "待补字段说明"
            lines.append(f"| `{name}` | `{kind.lower()}` | {'否' if not_null or primary else '是'} | {('`' + str(default) + '`') if default is not None else '—'} | {meaning}{'；主键' if primary else ''} |")
        lines.append("")
        foreign = {}
        for group, seq, parent, local, remote, *_ in conn.execute(f"pragma foreign_key_list('{table}')"):
            foreign.setdefault((group, parent), []).append((seq, local, remote))
        if foreign:
            lines.append("外键：")
            lines.append("")
            for (_, parent), parts in sorted(foreign.items()):
                parts.sort()
                local = ", ".join(x[1] for x in parts)
                remote = ", ".join(x[2] for x in parts)
                lines.append(f"- `({local})` → `{parent}({remote})`。")
            lines.append("")
        unique_rules = []
        for _, index, unique, _, partial in conn.execute(f"pragma index_list('{table}')"):
            if not unique:
                continue
            columns = ", ".join(row[2] for row in conn.execute(f"pragma index_info('{index}')"))
            index_sql = conn.execute("select sql from sqlite_master where name=?", (index,)).fetchone()[0]
            condition = re.search(r"\bwhere\s+(.+)$", index_sql or "", re.I)
            unique_rules.append(f"- `({columns})` 唯一" + (f"，条件：`{condition.group(1)}`" if partial and condition else "") + "。")
        if unique_rules:
            lines.extend(["唯一约束：", "", *unique_rules, ""])
    if missing:
        raise AssertionError("缺少字段说明：" + ", ".join(missing))
    dictionary_path.write_text("\n".join(lines), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write-dictionary", action="store_true", help="生成或更新数据库字段字典")
    args = parser.parse_args()
    source = schema_path.read_text(encoding="utf-8")
    conn = sqlite3.connect(":memory:")
    conn.executescript(source)
    if args.write_dictionary:
        write_dictionary(conn, source)
    checks = verify(conn)
    tables = conn.execute("select count(*) from sqlite_master where type='table' and name not like 'sqlite_%'").fetchone()[0]
    print(f"目标表创建成功：{tables} 张；隔离约束检查通过：{len(checks)} 项。")
    for label in checks:
        print(f"通过：{label}")
    print("外键与完整性检查通过；仅使用内存数据库，没有连接开发库或附件目录。")
    print("业务状态转换、人员权限和报告取数服务尚未实现，本校验不代表这些能力通过验收。")


if __name__ == "__main__":
    main()
