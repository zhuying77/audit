// 对象类型登记（M3（里程碑 3，整改闭环）工单 01，规格必列义务⑩与「数据约定（跨工单）」节）：
// 本切片在五处既有对象类型清单里扩取值，这一份是整改侧的登记处——工单 02—08 的服务从这里取类型与取值，
// 不各自发明编码；登记的清单内容由 test/issue-ledger-service.test.ts 核对（登记处测试）。
// M4（里程碑 4，报告）工单 01 起：业务事件白名单（十七→二十）与 notification 对象类型（＋audit_report）
// 在本文件就地扩展（整册登记保持一处定义——M4 侧新增清单见 report-object-types.ts）。
// 五处登记的落位：
// - 操作日志对象类型：operation-log-service.ts 的 OperationObjectType（本票加 problem_confirmation、
//   corrective_action、problem_verification 三个，登记后连同 M2（里程碑 2，计划与执行）的 offline_transfer、
//   assessment 共五类业务对象）；
// - 业务事件对象类型白名单：十七个（M1（里程碑 1，检查单）三个＋M2（里程碑 2，计划与执行）八个＋本切片六个），
//   见下方 BUSINESS_EVENT_OBJECT_TYPES——M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行）各服务按自己的
//   联合类型写值，本文件把整份白名单收拢在一处供核对与后续票引用；
// - file_link 对象类型：新增三个（problem_confirmation 用途 attachment（附件）、corrective_action 与
//   problem_verification 用途 evidence（证据）），见 FILE_LINK_RECTIFICATION_USAGES；
// - notification 对象类型：新增 issue（工单 07 的整改预警与催办通知行挂在问题上），连同 M2（里程碑 2，
//   计划与执行）的 audit_task 见 NOTIFICATION_OBJECT_TYPES；
// - integration_record 取值：systemCode=SMS（安全管理体系）、objectType=issue（工单 08 的模拟推送行——
//   一问题一行，uq_integration_object 兜底），见 INTEGRATION_SYSTEM_CODES 与 INTEGRATION_ISSUE_OBJECT_TYPE。
// 这些清单做登记与类型收拢（写错编码类型检查会拦），不做运行时拦截——各表的对象类型列没有库级白名单约束，
// 实际写入方是工单 02—08 的服务层；本票（工单 01）只登记不使用。

/** 业务事件对象类型白名单（二十个）：M1（里程碑 1，检查单）的 checklist、checklist_version、checklist_template
 *  三个＋M2（里程碑 2，计划与执行）的八个＋M3（里程碑 3，整改闭环）的六个（RECTIFICATION_EVENT_OBJECT_TYPES）
 *  ＋M4（里程碑 4，报告）的三个（REPORT_EVENT_OBJECT_TYPES——registration_period、report_template、audit_report）。
 *  各服务实际写入时用自己的联合类型（如 recordExecutionEvent 的三种），这一份是整册登记——
 *  SMS（安全管理体系）推送事件挂在 issue 上、快照带集成行标识，不新增集成对象类型 */
export const BUSINESS_EVENT_OBJECT_TYPES = [
  // M1（里程碑 1，检查单）
  'checklist', 'checklist_version', 'checklist_template',
  // M2（里程碑 2，计划与执行）
  'audit_plan_batch', 'audit_plan_entry', 'plan_change', 'audit_task',
  'checklist_execution', 'execution_submission', 'issue', 'offline_transfer',
  // M3（里程碑 3，整改闭环）
  'problem_confirmation', 'root_cause', 'corrective_action', 'problem_verification',
  'verification_record', 'extension_request',
  // M4（里程碑 4，报告）
  'registration_period', 'report_template', 'audit_report',
] as const

/** 业务事件对象类型（十七个白名单的联合类型） */
export type BusinessEventObjectType = typeof BUSINESS_EVENT_OBJECT_TYPES[number]

/** M3（里程碑 3，整改闭环）新增的六个业务事件对象类型（问题确认单、根因、措施、验证单、验证记录、延期单） */
export const RECTIFICATION_EVENT_OBJECT_TYPES = [
  'problem_confirmation', 'root_cause', 'corrective_action', 'problem_verification',
  'verification_record', 'extension_request',
] as const

/** M3（里程碑 3，整改闭环）新增的业务事件对象类型（联合类型） */
export type RectificationEventObjectType = typeof RECTIFICATION_EVENT_OBJECT_TYPES[number]

/** file_link 新增的三个对象类型 → 各自允许的用途（规格「数据约定（跨工单）」）：
 *  problem_confirmation（现场问题确认单）用 attachment（附件）承载依据附件；
 *  corrective_action（整改措施）与 problem_verification（整改验证单）用 evidence（证据）承载执行证据与验证材料 */
export const FILE_LINK_RECTIFICATION_USAGES = {
  problem_confirmation: 'attachment',
  corrective_action: 'evidence',
  problem_verification: 'evidence',
} as const

/** file_link 新增对象类型（联合类型） */
export type FileLinkRectificationObjectType = keyof typeof FILE_LINK_RECTIFICATION_USAGES

/** notification 已登记的对象类型：M2（里程碑 2，计划与执行）的任务催办（audit_task）＋本切片的问题（issue，
 *  工单 07 的整改预警与催办通知行）＋M4（里程碑 4，报告）的审计报告（audit_report——工单 05 的 AR
 *  （审计报告）提审通知行） */
export const NOTIFICATION_OBJECT_TYPES = ['audit_task', 'issue', 'audit_report'] as const

/** notification 已登记对象类型（联合类型） */
export type NotificationObjectType = typeof NOTIFICATION_OBJECT_TYPES[number]

/** integration_record 已登记的系统编码（systemCode 取值）：SMS（安全管理体系）——本系统主控整改闭环，
 *  外部系统只接收推送（确认记录第 2 节第 19 项；真实协议属正式版） */
export const INTEGRATION_SYSTEM_CODES = { SMS: '安全管理体系' } as const

/** integration_record 已登记的系统编码（联合类型） */
export type IntegrationSystemCode = keyof typeof INTEGRATION_SYSTEM_CODES

/** integration_record 推送对象的类型（objectType 取值）：问题（工单 08 的模拟推送行——一问题一行） */
export const INTEGRATION_ISSUE_OBJECT_TYPE = 'issue'
