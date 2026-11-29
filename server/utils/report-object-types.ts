// 对象类型登记（M4（里程碑 4，报告）工单 01，规格必列义务⑨与「数据约定（跨工单）」节）：
// 本切片在四处既有对象类型清单里扩取值，这一份是报告侧的登记处——工单 02—08 的服务从这里取类型与取值，
// 不各自发明编码；登记的清单内容由 test/report-foundation.test.ts 核对（登记处测试）。
// 四处登记的落位（沿 M3（里程碑 3，整改闭环）rectification-object-types.ts 的先例）：
// - 操作日志对象类型：operation-log-service.ts 的 OperationObjectType（本票加 registration_period、
//   report_template、audit_report 三个——报告模板 JSON（JavaScript 对象表示法）导出记 template.export
//   动作、对象类型 report_template；report.export/analysis.export 两个动作本票只登记、工单 06/08 接入）；
// - 业务事件对象类型白名单：二十个（M3（里程碑 3，整改闭环）十七个＋本切片三个）——整册清单保持在
//   rectification-object-types.ts 的 BUSINESS_EVENT_OBJECT_TYPES 一处定义（本文件就地扩了它，不另立重名清单
//   ——Nuxt（Vue（渐进式前端框架）官方全栈框架）自动导入遇重名导出会静默取其一，重名清单是隐患）；
// - file_link 对象类型：新增 audit_report（三种用途），见 REPORT_FILE_LINK_USAGES；
// - notification 对象类型：新增 audit_report（工单 05 的 AR（审计报告）提审通知行）——同样在
//   rectification-object-types.ts 的 NOTIFICATION_OBJECT_TYPES 一处定义。
// 这些清单做登记与类型收拢（写错编码类型检查会拦），不做运行时拦截——各表的对象类型列没有库级白名单约束，
// 实际写入方是工单 01—08 的服务层；audit_report 的报告行本票一行不写（工单 03/05 起消费）。

/** M4（里程碑 4，报告）新增的三个业务事件对象类型（注册期、报告模板、审计报告） */
export const REPORT_EVENT_OBJECT_TYPES = [
  'registration_period', 'report_template', 'audit_report',
] as const

/** M4（里程碑 4，报告）新增的业务事件对象类型（联合类型） */
export type ReportEventObjectType = typeof REPORT_EVENT_OBJECT_TYPES[number]

/** file_link 新增的对象类型与用途：审计报告（audit_report）承载三种材料——declaration（声明图片，
 *  CR（符合性报告）符合性声明的图片附件）、scan（扫描件）、attachment（材料附件）。
 *  本票只登记；写入方是工单 03（CR（符合性报告）章节附件）与工单 05（AR（审计报告）材料） */
export const REPORT_FILE_LINK_USAGES = {
  audit_report: ['declaration', 'scan', 'attachment'],
} as const

/** file_link 新增对象类型（联合类型） */
export type FileLinkReportObjectType = keyof typeof REPORT_FILE_LINK_USAGES

/** 审计报告（audit_report）在 file_link 里允许的用途（声明图片/扫描件/材料附件） */
export type ReportFileLinkUsage = typeof REPORT_FILE_LINK_USAGES['audit_report'][number]
