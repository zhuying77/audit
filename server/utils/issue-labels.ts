// 不符合项台账侧的中文词表（issue 的办理状态 / 台账状态 / 类别）——单一来源。
// 原先服务端（issue-ledger-service 的视图标签与筛选校验）与页面（app/pages/issues/index.vue）各抄一份，
// R04（第 4 轮）评审规范轴判断题①收在这里一份（先例 server/utils/execution-labels.ts，页面经 ~~/server/utils 直导——
// monthly.vue 的写法）。本文件保持零依赖（不引 schema 与其他服务），服务端与页面都可安全导入
//（同 disciplines.ts / execution-labels.ts 的口径）。

/** 问题办理状态（issue.status 词表——.scratch/rect-m3/spec.md「办理状态映射」）的中文标签：
 *  服务端视图的 statusLabel、筛选校验的合法取值与页面展示共用 */
export const ISSUE_STATUS_LABELS: Record<string, string> = {
  awaiting_confirmation: '待确认',
  root_analysis: '根因分析',
  action_planning: '措施计划',
  rectifying: '整改中',
  awaiting_verification: '待验证',
  closed: '已关闭',
  withdrawn: '已撤销',
}

/** 台账状态（issue.ledger_status 词表；draft 不入台账，这里只列台账里见得到的两个）的中文标签 */
export const LEDGER_STATUS_LABELS: Record<string, string> = {
  registered: '已入账',
  withdrawn: '已撤销',
}

/** 类别（issue.category 词表——RULE-05 类别独立记录，升级前后分列展示）的中文标签 */
export const ISSUE_CATEGORY_LABELS: Record<string, string> = {
  finding: '发现项',
  observation: '观察项',
}

/** 现场问题确认单状态（problem_confirmation.status 词表，M3（里程碑 3，整改闭环）工单 02——
 *  CONFIRM-02 的流程：编制 → 提交核对 → 接口人核对（通过/退回）→ 单位领导签认生效）的中文标签：
 *  确认单服务视图与台账详情「确认单」区块共用 */
export const CONFIRMATION_STATUS_LABELS: Record<string, string> = {
  draft: '编制中',
  checking: '待核对',
  signing: '待签认',
  returned: '已退回',
  effective: '已生效',
}

/** 现场问题确认单状态的中文标签（词表外的编码照原样显示，不猜） */
export function confirmationStatusLabel(status: string): string {
  return CONFIRMATION_STATUS_LABELS[status] ?? status
}

/** 延期申请状态（extension_request.status 词表，M3（里程碑 3，整改闭环）工单 03——
 *  整改责任人申请（submitted（待审批））→ 单位领导批准（approved）/驳回（rejected））的中文标签：
 *  延期服务视图与整改办理页的延期历史共用 */
export const EXTENSION_STATUS_LABELS: Record<string, string> = {
  submitted: '待审批',
  approved: '已批准',
  rejected: '已驳回',
}

/** 延期申请状态的中文标签（词表外的编码照原样显示，不猜） */
export function extensionStatusLabel(status: string): string {
  return EXTENSION_STATUS_LABELS[status] ?? status
}

/** 根因整体审批状态（issue.root_approval_status 词表，M3（里程碑 3，整改闭环）工单 04——RCA-02：
 *  填报（draft（草稿））→ 提交审批（submitted（待审批））→ 单位领导通过（approved（已批准））/
 *  退回（returned（已退回），意见必填、可补充后重提）；批准后分析内容与条目锁定）的中文标签：
 *  根因服务视图、台账详情根因区块与整改办理页共用 */
export const ROOT_APPROVAL_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  submitted: '待审批',
  returned: '已退回',
  approved: '已批准',
}

/** 根因整体审批状态的中文标签（词表外的编码照原样显示，不猜） */
export function rootApprovalStatusLabel(status: string): string {
  return ROOT_APPROVAL_STATUS_LABELS[status] ?? status
}

/** 根因审批状态的配色（根因区块的状态标签用；词表外的编码用 info（信息）不猜） */
export const ROOT_APPROVAL_STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  draft: 'info',
  submitted: 'primary',
  returned: 'danger',
  approved: 'success',
}

/** 根因审批状态标签的配色（词表外的编码用 info（信息）——不猜） */
export function rootApprovalStatusType(status: string): 'success' | 'info' | 'warning' | 'danger' | 'primary' {
  return ROOT_APPROVAL_STATUS_TYPE[status] ?? 'info'
}

/** 根因分析方法（issue.root_analysis_json 的 method 词表，M3（里程碑 3，整改闭环）工单 04——RCA-01：
 *  辅助方式与指引，人工判断为准，不做画板）的中文标签 */
export const ROOT_CAUSE_METHOD_LABELS: Record<string, string> = {
  five_why: '5Why（五问法）',
  fishbone: '鱼骨图',
  free: '自由分析',
}

/** 根因分析方法的中文标签（词表外的编码照原样显示，不猜） */
export function rootCauseMethodLabel(method: string): string {
  return ROOT_CAUSE_METHOD_LABELS[method] ?? method
}

/** 观察项处置路径（issue.observation_disposition 词表，M3（里程碑 3，整改闭环）工单 04——OBS-01、OBS-02、
 *  确认记录第 2 节第 7 项：根因批准后三选一——no_action（不整改关闭）/voluntary_action（自愿整改）/
 *  upgrade（升级为发现项））的中文标签：观察项处置视图、台账详情与整改办理页共用 */
export const OBSERVATION_DISPOSITION_LABELS: Record<string, string> = {
  no_action: '不整改关闭',
  voluntary_action: '自愿整改',
  upgrade: '升级为发现项',
}

/** 观察项处置路径的中文标签（词表外的编码照原样显示，不猜） */
export function observationDispositionStatusLabel(disposition: string): string {
  return OBSERVATION_DISPOSITION_LABELS[disposition] ?? disposition
}

/** 根因侧与关闭归档的业务事件动作中文（M3（里程碑 3，整改闭环）工单 04——root_ 前缀四条＋观察项处置
 *  与关闭归档两条；R12（第 12 轮）判断题③收拢：整改办理页根因区块事件轨迹与台账页办理时间线原先各抄
 *  一份，收进这一份单一来源） */
export const ROOT_CAUSE_ACTION_LABELS: Record<string, string> = {
  root_analysis_saved: '保存根因分析', root_submitted: '提交根因审批',
  root_approved: '根因审批通过', root_returned: '根因退回',
  observation_disposed: '观察项处置', closed_archived: '关闭归档',
}

/** 根因侧与关闭归档动作的中文标签（词表外的编码照原样显示，不猜） */
export function rootCauseActionLabel(action: string): string {
  return ROOT_CAUSE_ACTION_LABELS[action] ?? action
}

/** 措施类型（corrective_action.action_type 词表，M3（里程碑 3，整改闭环）工单 05——ACTION-01：纠正/预防
 *  两类；ck_action_type 约束兜底）的中文标签：措施服务视图、台账详情措施区块与整改办理页共用 */
export const ACTION_TYPE_LABELS: Record<string, string> = {
  corrective: '纠正措施',
  preventive: '预防措施',
}

/** 措施类型的中文标签（词表外的编码照原样显示，不猜） */
export function actionTypeLabel(type: string): string {
  return ACTION_TYPE_LABELS[type] ?? type
}

/** 措施类型标签的配色（R14（第 14 轮）判断题⑤收拢：原先整改办理页措施行的内联三元——与执行状态配色
 *  ACTION_EXECUTION_STATUS_TYPE 同模式收进单一来源；词表外的编码用 info（信息）不猜） */
export const ACTION_TYPE_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  corrective: 'warning',
  preventive: 'primary',
}

/** 措施类型标签的配色（词表外的编码用 info（信息）——不猜） */
export function actionTypeType(type: string): 'success' | 'info' | 'warning' | 'danger' | 'primary' {
  return ACTION_TYPE_TYPE[type] ?? 'info'
}

/** 措施执行状态（corrective_action.execution_status 词表，M3（里程碑 3，整改闭环）工单 05——ACTION-03：
 *  planned（待执行）→in_progress（执行中）→completed（已完成）不可跳级；ck_action_execution_status 约束
 *  限枚举）的中文标签：措施服务视图、台账详情措施区块与整改办理页共用 */
export const ACTION_EXECUTION_STATUS_LABELS: Record<string, string> = {
  planned: '待执行',
  in_progress: '执行中',
  completed: '已完成',
}

/** 措施执行状态的中文标签（词表外的编码照原样显示，不猜） */
export function actionExecutionStatusLabel(status: string): string {
  return ACTION_EXECUTION_STATUS_LABELS[status] ?? status
}

/** 措施执行状态标签的配色（词表外的编码用 info（信息）——不猜） */
export const ACTION_EXECUTION_STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  planned: 'info',
  in_progress: 'primary',
  completed: 'success',
}

/** 措施执行状态标签的配色（词表外的编码用 info（信息）——不猜） */
export function actionExecutionStatusType(status: string): 'success' | 'info' | 'warning' | 'danger' | 'primary' {
  return ACTION_EXECUTION_STATUS_TYPE[status] ?? 'info'
}

/** 整改验证单状态（problem_verification.status 词表，M3（里程碑 3，整改闭环）工单 06——domain-001 第 5 条：
 *  建单即待验证（awaiting_verification（待验证））→ 验证通过 passed（已通过、问题关闭归档）／失败 returned
 *  （已退回、问题回整改中，可重新提交材料追加记录）；draft（草稿）为约束词表保留值，服务不产生）的中文标签：
 *  验证服务视图、整改验证页与台账详情验证区块共用 */
export const VERIFICATION_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  awaiting_verification: '待验证',
  returned: '已退回',
  passed: '已通过',
}

/** 整改验证单状态的中文标签（词表外的编码照原样显示，不猜） */
export function verificationStatusLabel(status: string): string {
  return VERIFICATION_STATUS_LABELS[status] ?? status
}

/** 整改验证单状态的配色（词表外的编码用 info（信息）不猜——与措施执行状态配色同模式） */
export const VERIFICATION_STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  draft: 'info',
  awaiting_verification: 'primary',
  returned: 'danger',
  passed: 'success',
}

/** 整改验证单状态标签的配色（词表外的编码用 info（信息）——不猜） */
export function verificationStatusType(status: string): 'success' | 'info' | 'warning' | 'danger' | 'primary' {
  return VERIFICATION_STATUS_TYPE[status] ?? 'info'
}

/** 验证方式（verification_record.method 词表，M3（里程碑 3，整改闭环）工单 06——VERIFY-01 两态：
 *  onsite（现场验证）/document（文件审核）；ck_verification_method 约束限枚举）的中文标签 */
export const VERIFICATION_METHOD_LABELS: Record<string, string> = {
  onsite: '现场验证',
  document: '文件审核',
}

/** 验证方式的中文标签（未验证（空）返回「—」由调用方定；词表外的编码照原样显示，不猜） */
export function verificationMethodLabel(method: string | null): string {
  return method === null ? '—' : VERIFICATION_METHOD_LABELS[method] ?? method
}

/** 验证结论（verification_record.conclusion 词表，M3（里程碑 3，整改闭环）工单 06——VERIFY-01：
 *  针对问题整体 pass（通过）/fail（不通过），空＝待验证；ck_verification_conclusion 限枚举、
 *  ck_verification_result_pair 钉住结论与处理结果配对）的中文标签 */
export const VERIFICATION_CONCLUSION_LABELS: Record<string, string> = {
  pass: '通过',
  fail: '不通过',
}

/** 验证结论的中文标签（待验证（空）返回「—」由调用方定；词表外的编码照原样显示，不猜） */
export function verificationConclusionLabel(conclusion: string | null): string {
  return conclusion === null ? '—' : VERIFICATION_CONCLUSION_LABELS[conclusion] ?? conclusion
}

/** 验证结论的配色（待验证（空）info（信息）；词表外的编码用 info（信息）不猜） */
export const VERIFICATION_CONCLUSION_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  pass: 'success',
  fail: 'danger',
}

/** 验证结论标签的配色（空与词表外用 info（信息）——不猜） */
export function verificationConclusionType(conclusion: string | null): 'success' | 'info' | 'warning' | 'danger' | 'primary' {
  if (conclusion === null) return 'info'
  return VERIFICATION_CONCLUSION_TYPE[conclusion] ?? 'info'
}

/** 验证侧业务事件动作中文（M3（里程碑 3，整改闭环）工单 06——对象类型 problem_verification 与
 *  verification_record 名下四条：建验证单/提交验证材料/上传验证材料/验证结论；整改验证页与台账详情
 *  验证区块的事件展示共用这份单一来源，词表外照原样显示不猜） */
export const VERIFICATION_ACTION_LABELS: Record<string, string> = {
  created: '建验证单', materials_submitted: '提交验证材料',
  material_uploaded: '上传验证材料', verification_concluded: '验证结论',
}

/** 验证侧动作的中文标签（词表外的编码照原样显示，不猜） */
export function verificationActionLabel(action: string): string {
  return VERIFICATION_ACTION_LABELS[action] ?? action
}

/** 措施侧业务事件动作中文（M3（里程碑 3，整改闭环）工单 05——对象类型 corrective_action 名下六条：
 *  制定/修改/转执行中/转完成四条＋证据上传/移除两条〔沿 evidence-service（评估证据服务）的既有动作名〕；
 *  整改办理页措施区块的事件轨迹用这份单一来源，词表外照原样显示不猜） */
export const ACTION_EVENT_LABELS: Record<string, string> = {
  action_created: '制定措施', action_updated: '修改措施',
  action_started: '转执行中', action_completed: '转完成',
  evidence_uploaded: '上传执行证据', evidence_removed: '移除执行证据',
}

/** 措施侧动作的中文标签（词表外的编码照原样显示，不猜） */
export function actionEventLabel(action: string): string {
  return ACTION_EVENT_LABELS[action] ?? action
}

/** 整改预警档位（预警行的 kind 词表，M3（里程碑 3，整改闭环）工单 07——ARCH-01）的中文标签：
 *  due_soon＝临期（剩余天数命中 rectificationDueRemindDays 档）、overdue_normal＝普通逾期
 *  （未越任何升级阈值）、overdue_escalated＝逾期升级（已越过 rectificationOverdueEscalationDays 阈值）。
 *  预警推导视图、预警页与催办结果共用 */
export const ALERT_KIND_LABELS: Record<string, string> = {
  due_soon: '临期',
  overdue_normal: '普通逾期',
  overdue_escalated: '逾期升级',
}

/** 整改预警档位的中文标签（词表外的编码照原样显示，不猜） */
export function alertKindLabel(kind: string): string {
  return ALERT_KIND_LABELS[kind] ?? kind
}

/** 整改预警档位标签的配色（逾期升级 danger（危险红）最醒目、普通逾期 warning（警告橙）次之、临期 primary（主题蓝）
 *  ——预警页的档位标注用；词表外的编码用 info（信息）不猜） */
export const ALERT_KIND_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  due_soon: 'primary',
  overdue_normal: 'warning',
  overdue_escalated: 'danger',
}

/** 整改预警档位标签的配色（词表外的编码用 info（信息）——不猜） */
export function alertKindType(kind: string): 'success' | 'info' | 'warning' | 'danger' | 'primary' {
  return ALERT_KIND_TYPE[kind] ?? 'info'
}

/** 完整档位标注（档位＋命中的档位天数）：临期带命中的最小档（如「临期·2 日档」）、逾期升级带越过的最大阈值
 *  （如「逾期升级·7 日档」）、普通逾期不带天数——预警推导视图与预警页共用 */
export function alertLevelLabel(kind: string, windowDays: number | null, escalationDays: number | null): string {
  const base = alertKindLabel(kind)
  if (kind === 'due_soon' && windowDays !== null) return `${base}·${windowDays} 日档`
  if (kind === 'overdue_escalated' && escalationDays !== null) return `${base}·${escalationDays} 日档`
  return base
}

/** 预警侧业务事件动作中文（M3（里程碑 3，整改闭环）工单 07——对象类型 issue 名下三条：逾期首次出现、
 *  逾期升级、整改催办；预警页与台账页办理时间线的事件展示共用这份单一来源，词表外照原样显示不猜） */
export const ALERT_ACTION_LABELS: Record<string, string> = {
  overdue_detected: '逾期首次出现', overdue_escalated: '逾期升级', reminded: '整改催办',
}

/** 预警侧动作的中文标签（词表外的编码照原样显示，不猜） */
export function alertActionLabel(action: string): string {
  return ALERT_ACTION_LABELS[action] ?? action
}

/** 问题办理状态的中文标签（词表外的编码照原样显示，不猜） */
export function issueStatusLabel(status: string): string {
  return ISSUE_STATUS_LABELS[status] ?? status
}

/** 办理状态标签的配色（Element Plus（Vue（渐进式前端框架）生态组件库）的 tag（标签）类型取值；R10 判断题①收拢：
 *  原先台账页与整改办理页各抄一份逐字相同的映射——两页同引这一份，词表外的编码用 info（信息）不猜） */
export const ISSUE_STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  awaiting_confirmation: 'primary',
  root_analysis: 'warning',
  action_planning: 'warning',
  rectifying: 'warning',
  awaiting_verification: 'warning',
  closed: 'success',
  withdrawn: 'info',
}

/** 办理状态标签的配色（词表外的编码用 info（信息）——不猜） */
export function issueStatusType(status: string): 'success' | 'info' | 'warning' | 'danger' | 'primary' {
  return ISSUE_STATUS_TYPE[status] ?? 'info'
}

/** 台账状态的中文标签（词表外的编码照原样显示） */
export function ledgerStatusLabel(status: string): string {
  return LEDGER_STATUS_LABELS[status] ?? status
}

/** 类别的中文标签（空值显示「—」由调用方定，这里只管编码→中文） */
export function issueCategoryLabel(category: string): string {
  return ISSUE_CATEGORY_LABELS[category] ?? category
}

/** SMS（安全管理体系）推送集成行的状态（integration_record.status 词表，M3（里程碑 3，整改闭环）工单 08——
 *  推送与回执在进程内模拟端点同步完成：pending（待回执）只是落行前的瞬态，行上只见 success（已成功）/
 *  failure（已失败））的中文标签：集成服务视图与台账详情 SMS（安全管理体系）推送区块共用 */
export const SMS_INTEGRATION_STATUS_LABELS: Record<string, string> = {
  pending: '待回执',
  success: '已成功',
  failure: '已失败',
}

/** SMS（安全管理体系）推送集成行状态的中文标签（词表外的编码照原样显示，不猜） */
export function smsIntegrationStatusLabel(status: string): string {
  return SMS_INTEGRATION_STATUS_LABELS[status] ?? status
}

/** SMS（安全管理体系）推送集成行状态的配色（已成功 success（成功绿）、已失败 danger（危险红）、
 *  待回执 info（信息）——台账详情推送区块的状态标签用；词表外的编码用 info（信息）不猜） */
export const SMS_INTEGRATION_STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  pending: 'info',
  success: 'success',
  failure: 'danger',
}

/** SMS（安全管理体系）推送集成行状态标签的配色（词表外的编码用 info（信息）——不猜） */
export function smsIntegrationStatusType(status: string): 'success' | 'info' | 'warning' | 'danger' | 'primary' {
  return SMS_INTEGRATION_STATUS_TYPE[status] ?? 'info'
}

/** SMS（安全管理体系）推送集成行的推送方式（integration_record.mode 词表，M3（里程碑 3，整改闭环）工单 08——
 *  本切片 mode 恒 simulated（模拟）；约束允许 live（真实），不提供切换）的中文标签 */
export const SMS_INTEGRATION_MODE_LABELS: Record<string, string> = {
  simulated: '模拟',
  live: '真实',
}

/** SMS（安全管理体系）推送集成行推送方式的中文标签（词表外的编码照原样显示，不猜） */
export function smsIntegrationModeLabel(mode: string): string {
  return SMS_INTEGRATION_MODE_LABELS[mode] ?? mode
}

/** SMS（安全管理体系）推送侧业务事件动作中文（M3（里程碑 3，整改闭环）工单 08——对象类型 issue 名下两条：
 *  首推、重试；推送与回执在进程内模拟端点是同一原子动作，回执结果并入事件快照。台账页办理时间线与
 *  推送区块共用这份单一来源，词表外照原样显示不猜） */
export const SMS_ACTION_LABELS: Record<string, string> = {
  sms_pushed: 'SMS（安全管理体系）推送',
  sms_retried: 'SMS（安全管理体系）重试',
}

/** SMS（安全管理体系）推送侧动作的中文标签（词表外的编码照原样显示，不猜） */
export function smsActionLabel(action: string): string {
  return SMS_ACTION_LABELS[action] ?? action
}
