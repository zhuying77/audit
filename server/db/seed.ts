// 幂等种子数据（M0（里程碑 0）工单 02；角色权限与绑定、checklist_workflow 配置、配置键改名随 M1（里程碑 1）工单 02；
// M2（里程碑 2，计划与执行）工单 01 并入四个计划侧权限码与 plan_workflow 配置；M3（里程碑 3，整改闭环）工单 01
// 并入六个整改侧权限码、evidence.download 持码角色扩展、演示管理员追加三个单位侧角色绑定、
// confirmation_workflow 与 rectify_workflow 两个配置、numbering 修订号 1 就地扩 CF（现场问题确认单）/VR（整改验证单）种类键；
// M4（里程碑 4，报告）工单 01 并入五个报告侧权限码（report.template.manage/report.write/report.review/
// report.finalize 归质量审计管理人员，report.export 归质量审计管理人员与管理层/查询人员）与
// report_workflow、report_output 两个配置）：
// 组织树、审计员名册、业务角色与权限、用户角色绑定、专业字典与整专业授权、十三类配置、2026 年工作日历。
// 来源与边界：
// - 审计员名册逐行取自 CR（符合性报告）样例 `materials/sample/IOSAConformanceReport (2025年).pdf` 第 3 页
//   （姓名去掉排版空格）。样例没有「等级」与所属部门：等级留空、全部挂公司根节点，不替真人编造。
// - 业务角色取自需求说明书 4.1 节；权限集合按 M1（里程碑 1）规格「按人授权」的矩阵随工单 02 一次装齐
//   （八个权限码，中文名定义在 server/utils/permission-service.ts 一处）；用户角色绑定也随工单 02 装入
//   （演示管理员绑三个角色、22 名审计员各绑审计员，其余六个角色不绑人）；M3（里程碑 3，整改闭环）工单 01 起
//   六个整改侧权限码按 .scratch/rect-m3/spec.md「权限与菜单」的矩阵并入（evidence.download 的持码角色同步扩为
//   质量审计管理人员、审计员、整改责任人、验证人员、被审计单位授权签认人员五类），演示管理员追加绑定
//   unit_signer、rectifier、verifier 三个单位侧角色（兼演单位领导、整改责任人与验证人员，不替真人指派）；
//   M4（里程碑 4，报告）工单 01 起五个报告侧权限码按 .scratch/report-m4/spec.md「权限与菜单」的矩阵并入
//   （report.template.manage/report.write/report.review/report.finalize 归质量审计管理人员；report.export 归
//   质量审计管理人员与管理层/查询人员——导出权不随查询自动获得，须显式持码，D3）。
// - 配置取值是演示默认值（需求说明书 1.5 节：演示默认值不作为正式制度），正式值由公司维护。
// - 2026 年日历按国务院办公厅节假日安排摘录，只记例外日（工作日放假、非工作日补班）。
// 幂等：全部按稳定业务键写入——组织编码、账号、角色编码、专业编码、配置编码+修订号、日历日期；
// 授权表与用户角色表都没有唯一键，按（用户, 专业）、（用户, 角色）先查后插。重复执行不新增行：
// 组织、账号、角色、日历例外重置为本文件的值（状态列不动，已停用的不复活；角色的权限集合以种子为准，
// 重跑会把权限写进已有角色）；配置修订号 1、专业字典、已有授权与已有绑定已存在则不动（已撤销的不重建）；
// audit_frequency 各修订取值里的两个短风格键被就地改名为长风格键，改过一遍后再跑不变。
// 安全：命令行入口只认显式的 DATABASE_URL，不默认指向开发库 data/audit.db；目标正是开发库时还须另设
// SEED_ALLOW_REAL_DATA=1 才执行（运行手册硬约束：脚本不得触碰真实数据；该开关须经用户确认后才设置）。
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { useDb } from './index'
import { requireTargetUrl as requireGuardedTarget } from './target-guard'
import {
  appSetting,
  appUser,
  auditorAuthorization,
  calendarDay,
  organization,
  role,
  standardDiscipline,
  userRole,
} from './schema'
import { DISCIPLINE_CODES, DISCIPLINE_NAMES } from '../utils/disciplines'
import type { PermissionCode } from '../utils/permission-service'

type Db = BetterSQLite3Database<typeof import('./schema')>

/** 组织树：公司根节点 + 八个计划实证单位（规格 Implementation Decisions）。
 *  样例与需求都没有给出站点清单，站点暂不预置。 */
const SEED_ORGANIZATIONS = [
  { code: 'CPA', name: '中国邮政航空有限责任公司', kind: 'company', parentCode: null },
  { code: 'JWGC', name: '机务工程部', kind: 'department', parentCode: 'CPA' },
  { code: 'FJWX', name: '飞机维修部', kind: 'department', parentCode: 'CPA' },
  { code: 'FXJS', name: '飞行技术部', kind: 'department', parentCode: 'CPA' },
  { code: 'FXB', name: '飞行部', kind: 'department', parentCode: 'CPA' },
  { code: 'YXKZ', name: '运行控制中心', kind: 'department', parentCode: 'CPA' },
  { code: 'WLBZ', name: '网络保障部', kind: 'department', parentCode: 'CPA' },
  { code: 'BWB', name: '保卫部', kind: 'department', parentCode: 'CPA' },
  { code: 'NJFGS', name: '南京分公司', kind: 'branch', parentCode: 'CPA' },
] as const

/** 审计员名册（样例顺序）。checklists 是样例「Checklist」列原文（专业码+子部分号），授权按整专业折算 */
export const SEED_AUDITORS = [
  { account: 'yuxiaochen', name: '于晓晨', jobTitle: '内审员', checklists: ['FLT2'] },
  { account: 'hejia', name: '何佳', jobTitle: '内审员', checklists: ['FLT2'] },
  { account: 'heyi', name: '何羿', jobTitle: '内审员', checklists: ['FLT2'] },
  { account: 'shiguoxiang', name: '史国向', jobTitle: '内审员', checklists: ['ORG1', 'ORG2', 'ORG3'] },
  { account: 'zhouhaoyang', name: '周昊阳', jobTitle: '内审员', checklists: ['FLT2'] },
  { account: 'zhangzhiming', name: '张志明', jobTitle: '内审员', checklists: ['GRH2', 'GRH3', 'GRH4', 'ORG1', 'ORG2', 'ORG3', 'ORG4'] },
  { account: 'zhangyuanyi', name: '张远逸', jobTitle: '飞行员', checklists: ['FLT3', 'GRH4'] },
  { account: 'caojunying', name: '曹俊颖', jobTitle: '职员', checklists: ['FLT2'] },
  { account: 'liguozhen', name: '李国珍', jobTitle: '内审员', checklists: ['CGO1', 'CGO2', 'CGO3', 'GRH1', 'GRH2', 'GRH3'] },
  { account: 'liwenbin', name: '李文彬', jobTitle: '职员', checklists: ['MNT1', 'MNT2', 'MNT3', 'MNT4'] },
  { account: 'lixiaochun', name: '李晓春', jobTitle: '副经理', checklists: ['FLT2'] },
  { account: 'wangjingjing', name: '王晶晶', jobTitle: '职员', checklists: ['ORG3'] },
  { account: 'wangshanhua', name: '王珊华', jobTitle: '内审员', checklists: ['ORG2', 'ORG3'] },
  { account: 'wanglu', name: '王璐', jobTitle: '内审员', checklists: ['MNT1', 'MNT2', 'MNT3'] },
  { account: 'wangxin', name: '王鑫', jobTitle: '内审员', checklists: ['MNT1', 'MNT4'] },
  { account: 'wanghongwei', name: '王鸿威', jobTitle: '机长/内审员', checklists: ['FLT1', 'FLT4'] },
  { account: 'rujin', name: '茹金', jobTitle: '内审员', checklists: ['MNT1', 'MNT2'] },
  { account: 'xuexiaoqing', name: '薛晓青', jobTitle: '内审员', checklists: ['MNT1'] },
  { account: 'guohua', name: '郭华', jobTitle: '内审员', checklists: ['SEC1', 'SEC2', 'SEC3', 'SEC4'] },
  { account: 'guolei', name: '郭磊', jobTitle: '飞行员/内审员', checklists: ['FLT2'] },
  { account: 'chenwenxuan', name: '陈文轩', jobTitle: '内审员', checklists: ['DSP1', 'DSP2', 'DSP3', 'DSP4', 'GRH4', 'ORG1'] },
  { account: 'huanghuang', name: '黄皝', jobTitle: '内审员', checklists: ['MNT1', 'MNT2', 'MNT3'] },
] as const

/** 演示管理员：不代表真实人员，只作种子数据的录入人与授权人，并供演示登录选用 */
const DEMO_ADMIN = { account: 'admin', name: '演示管理员', jobTitle: '系统管理员' } as const

/** 业务角色（需求说明书 4.1 节十类）。permissions 是规格矩阵里该角色持有的权限码
 *  （M1（里程碑 1）工单 02 八个＋M2（里程碑 2，计划与执行）工单 01 并入四个——plan.write 给质量审计管理人员
 *  与计划编制人员、plan.approve 给审批人员、offline.transfer 与 evidence.download 给质量审计管理人员与审计员；
 *  M3（里程碑 3，整改闭环）工单 01 并入六个——confirmation.write 给质量审计管理人员与审计员、confirmation.sign
 *  与 rectify.approve 给被审计单位授权签认人员、rectify.execute 给整改责任人、rectify.verify 给审计员与验证人员、
 *  ledger.manage 给质量审计管理人员；evidence.download 的持码角色扩为五类（质量审计管理人员、审计员、整改责任人、
 *  验证人员、被审计单位授权签认人员）；M4（里程碑 4，报告）工单 01 并入五个——report.template.manage、
 *  report.write、report.review、report.finalize 给质量审计管理人员（D2），report.export 给质量审计管理人员
 *  与管理层/查询人员（D3——导出不随查询自动获得）；中文名与判定口径在 server/utils/permission-service.ts
 *  定义一处，写错编码这里类型检查会拦） */
export const SEED_ROLES = [
  { code: 'qa_manager', name: '质量审计管理人员', permissions: ['standard.import.write', 'standard.archive.download', 'standard.checklist.sync', 'checklist.custom.write', 'checklist.custom.disable', 'checklist.template.manage', 'plan.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'ledger.manage', 'report.template.manage', 'report.write', 'report.review', 'report.finalize', 'report.export'] },
  { code: 'planner', name: '计划编制人员', permissions: ['plan.write'] },
  { code: 'approver', name: '审批人员', permissions: ['checklist.custom.approve', 'plan.approve'] },
  { code: 'audit_lead', name: '审计组长', permissions: [] },
  { code: 'auditor', name: '审计员', permissions: ['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify'] },
  { code: 'unit_signer', name: '被审计单位授权签认人员', permissions: ['confirmation.sign', 'rectify.approve', 'evidence.download'] },
  { code: 'rectifier', name: '整改责任人', permissions: ['rectify.execute', 'evidence.download'] },
  { code: 'verifier', name: '验证人员', permissions: ['rectify.verify', 'evidence.download'] },
  { code: 'viewer', name: '管理层 / 查询人员', permissions: ['report.export'] },
  { code: 'sys_admin', name: '系统管理员', permissions: ['log.operation.view'] },
] as const satisfies readonly { code: string; name: string; permissions: readonly PermissionCode[] }[]

/** 十三类配置（键名在规格登记，后续模块统一引用）：修订号 1、当前生效；值为演示默认值 */
const SEED_SETTINGS = [
  {
    code: 'risk_matrix', name: '风险矩阵',
    // 区间与颜色取自需求说明书 10.3 节；类别映射只用于内部与临时项（确认记录第 2 节第 3 项），
    // 标准条款仍按强制/建议性质分类
    value: {
      axes: { severity: { min: 1, max: 5 }, likelihood: { min: 1, max: 5 } },
      levels: [
        { level: 1, name: '一级', color: 'green', min: 1, max: 3 },
        { level: 2, name: '二级', color: 'yellow', min: 4, max: 12 },
        { level: 3, name: '三级', color: 'orange', min: 15, max: 16 },
        { level: 4, name: '四级', color: 'red', min: 20, max: 25 },
      ],
      internalAndTemporaryCategory: [
        { minLevel: 1, maxLevel: 1, category: 'observation' },
        { minLevel: 2, maxLevel: 4, category: 'finding' },
      ],
    },
  },
  {
    code: 'deadline_rule', name: '期限规则',
    // D-02：统一十个工作日，自确认单生效次一工作日起算；延期由单位领导逐次审批，暂不设硬上限
    value: {
      defaultWorkdays: 10,
      startRule: 'next_workday_after_confirmation_effective',
      extensionApprover: 'unit_leader',
    },
  },
  {
    code: 'audit_frequency', name: '审计频次',
    // 三档间隔：年度十二个月、注册期二十四个月、三年三十六个月；
    // 审计的临期、逾期提醒阈值随频次配置存放（设计文档 8.4 节）：临期提醒的提前天数（由近及远）、
    // 逾期后第几天升级提醒；天数为演示值。
    // 键名采长风格（用户 2026-11-24 裁定；M1（里程碑 1）工单 02）：auditDueRemindDays、auditOverdueEscalationDays——
    // 带旧键（dueWarnDays、overdueEscalationDays）的库重跑种子时会在原修订号上就地改名，见 seed() 内的改名步骤
    value: {
      tiers: [
        { code: 'annual', name: '年度', intervalMonths: 12 },
        { code: 'registration_period', name: '注册期', intervalMonths: 24 },
        { code: 'triennial', name: '三年', intervalMonths: 36 },
      ],
      defaults: [
        { target: 'management_system', tier: 'annual', minTimes: 1 },
        { target: 'iosa_full_audit', tier: 'registration_period', minTimes: 1 },
        { target: 'office', tier: 'triennial', minTimes: 1 },
        { target: 'contractor', tier: 'triennial', minTimes: 1 },
      ],
      auditDueRemindDays: [60],
      auditOverdueEscalationDays: [3, 7],
    },
  },
  {
    code: 'numbering', name: '编号样式',
    // 类型码：FA（全面审计）/SA（系统审计）/SP（专项审计）/AO（航站外委审计）/AI（驻站机构审计）；
    // 种类码：AR（审计报告）/FO（问题编号，发现项与观察项）——不另设整改报告单（确认记录第 2 节第 21 项）；
    // M3（里程碑 3，整改闭环）工单 01 就地扩 CF（现场问题确认单）/VR（整改验证单）（规格「数据约定（跨工单）」
    // 编号条；序号分组键＝「年月＋类型＋单位＋种类」；延期单不编号）；正式编号样式待公司核对（同节第 22 项）
    value: {
      pattern: '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}',
      auditTypes: ['FA', 'SA', 'SP', 'AO', 'AI'],
      kinds: { AR: '审计报告', FO: '问题编号（发现项与观察项）', CF: '现场问题确认单', VR: '整改验证单' },
      sequenceWidth: 3,
    },
  },
  {
    code: 'notification_thresholds', name: '通知阈值',
    // 分级提醒的提前天数（由近及远）与整改逾期后的升级提醒天数；需求说明书 1.5 节：默认提醒天数不作为正式制度
    value: {
      taskDueRemindDays: [3, 7],
      rectificationDueRemindDays: [2, 5],
      rectificationOverdueEscalationDays: [3, 7],
      authorizationExpiryRemindDays: [30],
    },
  },
  {
    code: 'calendar', name: '工作日历',
    // 周末默认休息；例外日（休息日/补班日）记在 calendar_day 表并挂到本配置版本
    value: { year: 2026, weekendDays: ['saturday', 'sunday'] },
  },
  {
    code: 'company_profile', name: '公司资料',
    // 正式编号、证书等属阶段待办，不预置
    value: { nameZh: '中国邮政航空有限责任公司', nameEn: 'China Postal Airlines Co. Ltd', shortName: '邮航' },
  },
  {
    code: 'checklist_workflow', name: '自制检查单审批流程',
    // M1（里程碑 1）工单 02 新增（配置编码从此八个）。自制检查单的审批流程用配置驱动（架构决策记录第 1 号裁剪 2）：
    // 本切片是单节点——提交 → 审批人通过或退回（规格待用户裁定 D15，2026-11-25 裁定同意），
    // 审批权限由本配置指定（审批人员持有的 checklist.custom.approve），提交审批时把流程写进快照
    value: { nodes: [{ code: 'approve', name: '审批', permission: 'checklist.custom.approve' }] },
  },
  {
    code: 'plan_workflow', name: '计划审批流程（年度批次、专项立项与计划变更）',
    // M2（里程碑 2，计划与执行）工单 01 新增（配置编码从此九类）。计划审批流程同样配置驱动（D1，2026-11-25 裁定同意）：
    // 单节点——提交 → 审批人通过或退回 → 编制侧发布；审批权限由本配置指定（审批人员持有的 plan.approve），
    // 适用年度批次、专项立项与计划变更三类；提交审批时把流程写进批次（或条目、变更单）的流程快照
    value: { nodes: [{ code: 'approve', name: '审批', permission: 'plan.approve' }] },
  },
  {
    code: 'confirmation_workflow', name: '确认单流程（接口人核对与单位领导签认）',
    // M3（里程碑 3，整改闭环）工单 01 新增（配置编码从此十一类）。确认单流程配置驱动（ADR-0001（架构决策记录第 1 号）
    // 裁剪 2 与 M1（里程碑 1，检查单）checklist_workflow、M2（里程碑 2，计划与执行）plan_workflow 先例；义务⑪）：
    // 节点 check（核对）与 sign（签认），办理权限均为 confirmation.sign（被审计单位授权签认人员持有，
    // 另须与问题责任单位同树——D2）；首次提交核对时把配置标识、修订号、节点写进确认单的流程快照
    // （problem_confirmation.workflow_snapshot_json），此后按快照办理
    value: { nodes: [
      { code: 'check', name: '核对', permission: 'confirmation.sign' },
      { code: 'sign', name: '签认', permission: 'confirmation.sign' },
    ] },
  },
  {
    code: 'rectify_workflow', name: '根因与延期审批流程',
    // M3（里程碑 3，整改闭环）工单 01 新增。根因整体审批与延期审批共用单节点 approve（审批）（D1：单位领导＝
    // 被审计单位授权签认人员持 rectify.approve）；issue 与延期单没有流程快照列，流程快照记业务事件
    // （「字段撑不住」清单第 9 条；工单 03、04 提交时落地）
    value: { nodes: [{ code: 'approve', name: '审批', permission: 'rectify.approve' }] },
  },
  {
    code: 'report_workflow', name: '任务报告审核流程',
    // M4（里程碑 4，报告）工单 01 新增（配置编码从此十三类）。任务审计报告（AR）的审核流程配置驱动
    // （ADR-0001（架构决策记录第 1 号）裁剪 2 与 checklist_workflow/plan_workflow/confirmation_workflow/
    // rectify_workflow 先例；D1，2026-11-28 裁定同意）：单节点 review（审核）——提交审核 → 审核人
    // 通过即办结（办结＝签署留痕）或退回（意见必填）；审核权限由本配置指定（质量审计管理人员持有的
    // report.review）。CR（符合性报告）无流程（库层 ck_report_conformance_no_review 禁止进审批态）。
    // 工单 05 提交审核时把配置标识、修订号、节点写进 audit_report.workflow_snapshot_json，此后按快照办理
    value: { nodes: [{ code: 'review', name: '审核', permission: 'report.review' }] },
  },
  {
    code: 'report_output', name: '报告输出参数',
    // M4（里程碑 4，报告）工单 01 新增。输出参数默认值（PDF-02/PDF-03、D8）：字体（服务端可嵌入字体清单——
    // Noto Sans SC（思源黑体）等中文字体资产随工单 06 入 assets（资源目录））、水印四参（内容/透明度/位置/角度）、
    // 页面参数（方向/边距〔毫米〕/页码样式）。报告创建时取当前值快照进 audit_report.output_parameters_json；
    // 全局配置变化不自动改变已定稿报告（PDF-03）。写入口＝输出参数配置页（app_setting 版本化：写新修订号、
    // 旧版自动转 historical〔历史〕），修改记操作日志动作 config.update
    value: {
      fonts: [
        { family: 'Noto Sans SC（思源黑体）', note: '中英文正文（工单 06 起字体文件入 assets（资源目录）并嵌入 PDF（便携文档格式））' },
        { family: 'Noto Serif SC（思源宋体）', note: '封面与标题可选字体' },
      ],
      watermark: { content: '邮航质量审计内部资料', opacity: 0.12, position: 'center', angle: 45 },
      page: { orientation: 'portrait', marginMm: { top: 20, right: 18, bottom: 20, left: 18 }, pageNumber: 'bottom-center' },
    },
  },
] as const

/** 十三类配置键名（规格登记顺序） */
export const SEED_SETTING_CODES = SEED_SETTINGS.map((s) => s.code)

/** 配置生效日期与授权有效期、角色绑定生效日都是演示默认区间 */
const SETTING_EFFECTIVE_FROM = '2026-01-01'
const AUTHORIZATION_VALID_FROM = '2026-01-01'
/** 角色绑定的生效日：一律 2026-01-01、不设到期（规格待用户裁定 D4/D7，2026-11-25 裁定同意） */
const BINDING_VALID_FROM = '2026-01-01'
const AUTHORIZATION_VALID_UNTIL = '2027-12-31'
const AUTHORIZATION_BASIS = '演示种子：按符合性报告样例名册的检查单范围折算为整专业授权'

/** 2026 年放假区间（国务院办公厅节假日安排）；落在周末的日期本就休息，不另记例外 */
const HOLIDAY_RANGES_2026 = [
  { from: '2026-01-01', to: '2026-01-03', reason: '元旦' },
  { from: '2026-02-15', to: '2026-02-23', reason: '春节' },
  { from: '2026-04-04', to: '2026-04-06', reason: '清明节' },
  { from: '2026-05-01', to: '2026-05-05', reason: '劳动节' },
  { from: '2026-06-19', to: '2026-06-21', reason: '端午节' },
  { from: '2026-09-25', to: '2026-09-27', reason: '中秋节' },
  { from: '2026-10-01', to: '2026-10-07', reason: '国庆节' },
] as const

/** 2026 年调休上班日（非工作日补班） */
const MAKEUP_WORKDAYS_2026 = [
  { date: '2026-01-04', reason: '元旦调休上班' },
  { date: '2026-02-14', reason: '春节调休上班' },
  { date: '2026-02-28', reason: '春节调休上班' },
  { date: '2026-05-09', reason: '劳动节调休上班' },
  { date: '2026-09-20', reason: '国庆节调休上班' },
  { date: '2026-10-10', reason: '国庆节调休上班' },
] as const

export type CalendarException = { calendarDate: string; isWorkday: boolean; reason: string }

const isWeekend = (date: string): boolean => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 || day === 6
}

function datesBetween(from: string, to: string): string[] {
  const out: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += 24 * 60 * 60 * 1000) {
    out.push(new Date(t).toISOString().slice(0, 10))
  }
  return out
}

/** 2026 年例外日：放假区间里落在周一至周五的日期（休息日）+ 调休上班日（补班日），按日期排序 */
export function calendarExceptions2026(): CalendarException[] {
  const out: CalendarException[] = []
  for (const range of HOLIDAY_RANGES_2026) {
    for (const date of datesBetween(range.from, range.to)) {
      if (!isWeekend(date)) out.push({ calendarDate: date, isWorkday: false, reason: range.reason })
    }
  }
  for (const day of MAKEUP_WORKDAYS_2026) {
    out.push({ calendarDate: day.date, isWorkday: true, reason: day.reason })
  }
  return out.sort((a, b) => a.calendarDate.localeCompare(b.calendarDate))
}

/** 检查单范围（如 FLT2，飞行分册第 2 子部分）→ 专业码（FLT，飞行） */
const disciplineOf = (checklist: string): string => /^[A-Z]+/.exec(checklist)?.[0] ?? ''

/** 授权去重键：用户标识加专业码 */
const grantKey = (userId: number, disciplineCode: string): string => `${userId}|${disciplineCode}`

/** 名册一人折算出的整专业清单（去重，保持样例顺序）；出现字典外专业或客舱即视为名册抄录有误 */
function auditorDisciplines(auditor: { checklists: readonly string[] }): string[] {
  const codes = [...new Set(auditor.checklists.map(disciplineOf))]
  for (const code of codes) {
    const known = (DISCIPLINE_CODES as readonly string[]).includes(code)
    if (!known || code === 'CAB') {
      throw new Error(`名册专业码不合法：${auditor.checklists.join('/')}（专业码 ${code}）`)
    }
  }
  return codes
}

export type SeedSummary = {
  organizations: number
  users: number
  auditors: number
  roles: number
  roleBindings: number
  disciplines: number
  authorizations: number
  settings: number
  calendarExceptions: number
}

/** 写入全套种子数据并返回种子行数（授权数是种子审计员名下的授权行总数、绑定数是种子绑定对象名下的绑定行总数，
 *  都含库里已有的，已撤销的也算行）；同一库重复执行结果不变 */
export function seed(db: Db, now: string = new Date().toISOString()): SeedSummary {
  return db.transaction((tx) => {
    // 1. 组织树（数组顺序保证父节点先于子节点）
    const orgIds = new Map<string, number>()
    for (const org of SEED_ORGANIZATIONS) {
      const parentId = org.parentCode ? orgIds.get(org.parentCode) ?? null : null
      const row = tx.insert(organization).values({
        parentId,
        code: org.code,
        name: org.name,
        kind: org.kind,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: organization.code,
        set: { parentId, name: org.name, kind: org.kind },
      }).returning({ id: organization.id }).get()
      if (!row) throw new Error(`组织写入失败：${org.code}`)
      orgIds.set(org.code, row.id)
    }
    const companyId = orgIds.get(SEED_ORGANIZATIONS[0].code)
    if (companyId === undefined) throw new Error('公司根节点缺失')

    // 2. 业务角色：权限集合按 M1（里程碑 1）规格的矩阵写进 roles（工单 02）。本切片没有角色编辑界面，权限以种子为准——
    //    重跑会把权限写进已有角色；状态列照旧不动，已停用的角色不复活
    const roleIds = new Map<string, number>()
    for (const r of SEED_ROLES) {
      const permissionsJson = JSON.stringify(r.permissions)
      const row = tx.insert(role).values({
        code: r.code,
        name: r.name,
        permissionsJson,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: role.code,
        set: { name: r.name, permissionsJson },
      }).returning({ id: role.id, code: role.code }).get()
      if (!row) throw new Error(`角色写入失败：${r.code}`)
      roleIds.set(row.code, row.id)
    }

    // 3. 专业字典：与发布入库同一口径（只补缺失，不改已有行）
    for (const code of DISCIPLINE_CODES) {
      tx.insert(standardDiscipline).values({
        code,
        name: DISCIPLINE_NAMES[code],
        notApplicable: code === 'CAB',
      }).onConflictDoNothing({ target: standardDiscipline.code }).run()
    }

    // 4. 用户：演示管理员 + 22 名审计员
    const upsertUser = (u: { account: string; name: string; jobTitle: string; profile: Record<string, unknown> }): number => {
      const profileJson = JSON.stringify(u.profile)
      const row = tx.insert(appUser).values({
        organizationId: companyId,
        account: u.account,
        displayName: u.name,
        jobTitle: u.jobTitle,
        profileJson,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: appUser.account,
        set: { organizationId: companyId, displayName: u.name, jobTitle: u.jobTitle, profileJson },
      }).returning({ id: appUser.id }).get()
      if (!row) throw new Error(`用户写入失败：${u.account}`)
      return row.id
    }
    const adminId = upsertUser({
      ...DEMO_ADMIN,
      profile: { seedKind: 'demo_admin', note: '演示用账号，不代表真实人员；作种子数据的录入人与授权人' },
    })
    const auditorIds = SEED_AUDITORS.map((a) => ({
      auditor: a,
      id: upsertUser({
        account: a.account,
        name: a.name,
        jobTitle: a.jobTitle,
        profile: {
          seedKind: 'auditor',
          seedSource: '符合性报告样例（2025 年）第 3 页名册',
          employmentStatus: 'internal',
          sampleChecklists: a.checklists,
        },
      }),
    }))

    // 5. 用户角色绑定（M1（里程碑 1）工单 02；M3（里程碑 3，整改闭环）工单 01 扩展）：演示管理员绑质量审计管理人员、
    //    审批人员、系统管理员三个角色，并追加绑定被审计单位授权签认人员、整改责任人、验证人员三个单位侧角色
    //    （兼演单位领导、整改责任人与验证人员，不替真人指派——M1（里程碑 1，检查单）D4 口径，
    //    .scratch/rect-m3/spec.md「权限与菜单」）；档案里带种子审计员标记的用户各绑「审计员」；
    //    其余三个角色不绑人。数据范围一律记「全部」，本切片不生效（D7）；生效日 2026-01-01、不设到期；授权人记演示管理员。
    //    user_role 没有唯一键：按（用户, 角色）先查后插，已有记录（含已撤销的）不动——重跑不重复建、已撤销的绑定不重建
    const bindTargets: { userId: number; roleCode: string }[] = [
      { userId: adminId, roleCode: 'qa_manager' },
      { userId: adminId, roleCode: 'approver' },
      { userId: adminId, roleCode: 'sys_admin' },
      { userId: adminId, roleCode: 'unit_signer' },
      { userId: adminId, roleCode: 'rectifier' },
      { userId: adminId, roleCode: 'verifier' },
      ...auditorIds.map(({ id }) => ({ userId: id, roleCode: 'auditor' })),
    ]
    const bindKey = (userId: number, roleId: number): string => `${userId}|${roleId}`
    const boundUserIds = [...new Set(bindTargets.map((b) => b.userId))]
    const existingBindings = new Set<string>()
    for (const row of tx.select({ userId: userRole.userId, roleId: userRole.roleId }).from(userRole)
      .where(inArray(userRole.userId, boundUserIds)).all()) {
      existingBindings.add(bindKey(row.userId, row.roleId))
    }
    const bindings: { userId: number; roleId: number }[] = []
    for (const t of bindTargets) {
      const roleId = roleIds.get(t.roleCode)
      if (roleId === undefined) throw new Error(`角色不存在，无法绑定：${t.roleCode}`)
      if (!existingBindings.has(bindKey(t.userId, roleId))) bindings.push({ userId: t.userId, roleId })
    }
    if (bindings.length > 0) {
      tx.insert(userRole).values(bindings.map((b) => ({
        ...b,
        scopeMode: 'all',
        organizationId: null,
        validFrom: BINDING_VALID_FROM,
        validUntil: null,
        status: 'active',
        grantedBy: adminId,
        grantedAt: now,
      }))).run()
    }

    // 6. 十三类配置：修订号 1、当前生效。已有的修订号 1 不动（否则可能与已发布的更高修订撞「同编码仅一个生效版本」）
    const settingIds = new Map<string, number>()
    for (const s of SEED_SETTINGS) {
      tx.insert(appSetting).values({
        code: s.code,
        revisionNo: 1,
        name: s.name,
        valueJson: JSON.stringify(s.value),
        status: 'active',
        effectiveAt: SETTING_EFFECTIVE_FROM,
        createdBy: adminId,
        createdAt: now,
      }).onConflictDoNothing({ target: [appSetting.code, appSetting.revisionNo] }).run()
      const row = tx.select({ id: appSetting.id }).from(appSetting)
        .where(and(eq(appSetting.code, s.code), eq(appSetting.revisionNo, 1))).get()
      if (!row) throw new Error(`配置写入失败：${s.code}`)
      settingIds.set(s.code, row.id)
    }

    // 6b. 配置键改名（M1（里程碑 1）工单 02，规格待用户裁定 D9：在原修订号上就地改，不出新修订号）：
    //     audit_frequency 各个修订的取值里，两个短风格键改成长风格——dueWarnDays → auditDueRemindDays、
    //     overdueEscalationDays → auditOverdueEscalationDays。同一行、同一修订号，其余键不动；
    //     新旧键都在时以新键为准（旧键丢弃）；没有旧键的修订不动——重复执行不再改写。
    //     新装的库直接就是长风格键，本步对它没有可改的
    const LEGACY_FREQUENCY_KEYS = { dueWarnDays: 'auditDueRemindDays', overdueEscalationDays: 'auditOverdueEscalationDays' } as const
    for (const row of tx.select({ id: appSetting.id, valueJson: appSetting.valueJson })
      .from(appSetting).where(eq(appSetting.code, 'audit_frequency')).all()) {
      const value = JSON.parse(row.valueJson) as Record<string, unknown>
      let renamed = false
      for (const [legacyKey, modernKey] of Object.entries(LEGACY_FREQUENCY_KEYS)) {
        if (!(legacyKey in value)) continue
        if (!(modernKey in value)) value[modernKey] = value[legacyKey]
        delete value[legacyKey]
        renamed = true
      }
      if (renamed) {
        tx.update(appSetting).set({ valueJson: JSON.stringify(value) }).where(eq(appSetting.id, row.id)).run()
      }
    }

    // 6c. numbering 修订号 1 就地扩种类键（M3（里程碑 3，整改闭环）工单 01，规格「数据约定（跨工单）」编号条；
    //     M1（里程碑 1）工单 02 的 audit_frequency 就地改名同款先例）：把 CF（现场问题确认单）/VR（整改验证单）
    //     两个键并进 kinds——同一行、同一修订号，其余键不动；已有这两个键时不再改写（重复执行幂等）。
    //     新装的库直接就有这两个键，本步对它没有可改的
    const NUMBERING_KIND_EXTENSIONS = { CF: '现场问题确认单', VR: '整改验证单' } as const
    for (const row of tx.select({ id: appSetting.id, valueJson: appSetting.valueJson })
      .from(appSetting).where(and(eq(appSetting.code, 'numbering'), eq(appSetting.revisionNo, 1))).all()) {
      const value = JSON.parse(row.valueJson) as { kinds?: Record<string, string> }
      if (!value || typeof value !== 'object' || value.kinds === null || typeof value.kinds !== 'object') continue
      let extended = false
      for (const [kind, name] of Object.entries(NUMBERING_KIND_EXTENSIONS)) {
        if (!(kind in value.kinds)) { value.kinds[kind] = name; extended = true }
      }
      if (extended) {
        tx.update(appSetting).set({ valueJson: JSON.stringify(value) }).where(eq(appSetting.id, row.id)).run()
      }
    }

    // 7. 2026 年日历例外，挂到「工作日历」配置的修订号 1
    const calendarSettingId = settingIds.get('calendar')
    if (calendarSettingId === undefined) throw new Error('工作日历配置缺失')
    const exceptions = calendarExceptions2026()
    tx.insert(calendarDay).values(exceptions.map((e) => ({
      settingId: calendarSettingId,
      calendarDate: e.calendarDate,
      isWorkday: e.isWorkday,
      reason: e.reason,
    }))).onConflictDoUpdate({
      target: [calendarDay.settingId, calendarDay.calendarDate],
      // 冲突时取本次要插入的值（SQLite 的 excluded 行）
      set: { isWorkday: sql`excluded.is_workday`, reason: sql`excluded.reason` },
    }).run()

    // 8. 整专业授权：按（用户, 专业）先查后插，已有记录（含已撤销的）不重复建
    const userIds = auditorIds.map((a) => a.id)
    const existing = new Set<string>()
    for (const row of tx.select({ userId: auditorAuthorization.userId, disciplineCode: auditorAuthorization.disciplineCode })
      .from(auditorAuthorization).where(inArray(auditorAuthorization.userId, userIds)).all()) {
      existing.add(grantKey(row.userId, row.disciplineCode))
    }
    const grants: { userId: number; disciplineCode: string }[] = []
    for (const { auditor, id } of auditorIds) {
      for (const disciplineCode of auditorDisciplines(auditor)) {
        if (!existing.has(grantKey(id, disciplineCode))) grants.push({ userId: id, disciplineCode })
      }
    }
    if (grants.length > 0) {
      tx.insert(auditorAuthorization).values(grants.map((g) => ({
        ...g,
        validFrom: AUTHORIZATION_VALID_FROM,
        validUntil: AUTHORIZATION_VALID_UNTIL,
        status: 'active',
        basis: AUTHORIZATION_BASIS,
        grantedBy: adminId,
        grantedAt: now,
      }))).run()
    }

    return {
      organizations: SEED_ORGANIZATIONS.length,
      users: auditorIds.length + 1,
      auditors: auditorIds.length,
      roles: SEED_ROLES.length,
      roleBindings: existingBindings.size + bindings.length,
      disciplines: DISCIPLINE_CODES.length,
      authorizations: existing.size + grants.length,
      settings: SEED_SETTINGS.length,
      calendarExceptions: exceptions.length,
    }
  })
}

/** 目标库地址只认显式给出的 DATABASE_URL：不给出就不动任何库；目标正是开发库 data/audit.db 时，
 *  还要求显式给出 SEED_ALLOW_REAL_DATA=1（须经用户确认确属有意给开发库装演示数据时才设），否则同样不动任何库。
 *  判定与另外三个入口（账本基线化、受控升级、标准迁移命令）共用一份，见 target-guard.ts */
export function requireTargetUrl(databaseUrl: string | undefined, allowRealData: string | undefined): string {
  return requireGuardedTarget(databaseUrl, allowRealData === '1', {
    name: '种子脚本',
    allowEnvName: 'SEED_ALLOW_REAL_DATA',
    purpose: '确属有意给开发库装演示数据',
  })
}

/** 命令行入口（npm run db:seed）：目标库不合格时只打印原因并以退出码 2 结束，不动任何库 */
function main(): void {
  let url: string
  try {
    url = requireTargetUrl(process.env.DATABASE_URL, process.env.SEED_ALLOW_REAL_DATA)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
    return
  }
  const summary = seed(useDb(url))
  console.log(`种子数据已写入 ${url}：${JSON.stringify(summary)}`)
}

// 仅被直接执行时运行；被测试或应用导入时不触发
const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href.toLowerCase() : ''
if (entry === import.meta.url.toLowerCase()) main()
