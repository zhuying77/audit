// 权限判定（M1（里程碑 1）工单 02「按人授权」）：权限码与中文名在这里定义一处；种子按同一矩阵把权限写进角色
// （server/db/seed.ts 的 SEED_ROLES），规格的矩阵见 .scratch/checklist-m1/spec.md「按人授权」。
// M2（里程碑 2，计划与执行）工单 01 起扩为十二个：新增计划侧四个（plan.write、plan.approve、offline.transfer、
// evidence.download），矩阵见 .scratch/plan-m2/spec.md「权限与菜单」。
// M3（里程碑 3，整改闭环）工单 01 起扩为十八个：新增整改侧六个（confirmation.write、confirmation.sign、
// rectify.execute、rectify.approve、rectify.verify、ledger.manage），矩阵见 .scratch/rect-m3/spec.md「权限与菜单」。
// M4（里程碑 4，报告）工单 01 起扩为二十三个：新增报告侧五个（report.template.manage、report.write、
// report.review、report.finalize、report.export），矩阵见 .scratch/report-m4/spec.md「权限与菜单」。
// 判定口径（规格同节）：只认「在用的绑定＋当天在有效期内＋角色在用」——绑定已撤销、不在有效期内（生效日与截止日
// 当天都算在内）、角色已停用，都不计入；绑定上的数据范围与专业授权不参与判断（规格待用户裁定 D7，2026-11-25 裁定同意）。
// 库里还没有任何在用的角色绑定（开发库尚未重跑种子）时，受控操作一律 403 并在原因里提示重跑种子
// （规格待用户裁定 D8）；不设绕过开关，不在服务启动时自动写库。
// 与会话工具（session.ts）分开存放：会话工具要用这里的 permissionsOf 给当前用户补 roles 与 permissions，
// 而这里的 requirePermission 要用会话工具取当前用户——放在一起会互相引用。两个文件互相导入，
// 都只在函数体内引用对方、模块求值期不触碰，ESM（ECMAScript 模块）的循环导入按此成立。
import { createError, type H3Event } from 'h3'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { useDb } from '../db'
import { role, userRole } from '../db/schema'
import { currentUser, type SessionUser } from './session'
import { activeRoleBindingConditions } from './role-binding'
import { recordOperation, type OperationObjectType } from './operation-log-service'
import { todayInChina } from '#shared/utils/china-date'

type Db = BetterSQLite3Database<typeof import('../db/schema')>

/** 二十三个权限码与中文名（M1（里程碑 1）「按人授权」八个＋M2（里程碑 2，计划与执行）工单 01 四个＋
 *  M3（里程碑 3，整改闭环）工单 01 六个＋M4（里程碑 4，报告）工单 01 五个；种子的角色权限集合与
 *  403 原因文案都用这一份） */
export const PERMISSIONS = {
  'standard.import.write': '标准导入的上传、校核、发布与交叉校验',
  'standard.archive.download': '下载标准导入批次原件',
  'standard.checklist.sync': '生成与更新标准检查单',
  'checklist.custom.write': '新建、编制、提交自制检查单',
  'checklist.custom.approve': '审批自制检查单',
  'checklist.custom.disable': '停用与启用自制检查单',
  'checklist.template.manage': '维护检查单模板（新建、编辑、发布、停用、复制、导入导出）',
  'log.operation.view': '查看操作日志',
  'plan.write': '编制年度批次与条目、专项立项、月度排期与分工、转单、下发与撤回、调减申请、催办',
  'plan.approve': '审批年度批次、专项立项与计划变更',
  'offline.transfer': '离线导出与回传（另须为任务成员且在可编辑范围内）',
  'evidence.download': '下载与预览附件（评估证据另须为任务成员或持 plan.write——M2（里程碑 2，计划与执行）口径；确认单附件、措施证据、验证材料的下载随 M3（里程碑 3，整改闭环）工单 02/05/06 各自落地范围校验）',
  'confirmation.write': '编制与提交确认单、签认前受控补充事实/责任/风险、上传确认单附件',
  'confirmation.sign': '确认单核对与签认（另须与问题责任单位同树）',
  'rectify.execute': '根因填报与提交、措施制定与执行、延期申请、验证材料提交',
  'rectify.approve': '根因整体审批与延期审批',
  'rectify.verify': '验证办理（默认带出原发现审计员）',
  'ledger.manage': '台账管理动作：受控撤销、观察项处置、催办、SMS（安全管理体系）推送',
  'report.template.manage': '注册期维护、报告模板管理与输出参数配置',
  'report.write': 'CR（符合性报告）汇编与草稿编辑、AR（审计报告）起草与提交（AR（审计报告）另开放任务组长——任务角色）',
  'report.review': 'AR（审计报告）审核与办结',
  'report.finalize': 'CR（符合性报告）定稿',
  'report.export': '报告文件（Word（微软文字处理格式）/PDF（便携文档格式））与看板明细导出',
} as const

/** 权限码：PERMISSIONS 的键。种子里的角色权限集合以此为准，写错编码类型检查会拦 */
export type PermissionCode = keyof typeof PERMISSIONS

/** 一个用户当天实际持有的角色与权限 */
export interface EffectivePermissions {
  /** 持有的角色编码（判定口径内的绑定对应的角色，按绑定录入先后排序去重） */
  roles: string[]
  /** 权限码并集（去重） */
  permissions: string[]
  /** 库里在用（status=active）的角色绑定总数，全部用户合计——为零时 403 原因要追加「请重跑种子」的提示 */
  activeBindings: number
}

/** 库里在用（status=active）的角色绑定总数，全部用户合计——为零时受控接口要在原因里提示重跑种子：
 *  权限拒绝的 403 原因追加一句（requirePermission），名册接口在空清单上带可读提示 notice（M1（里程碑 1）工单 04）。
 *  不限用户、不限有效期与角色状态，只数「在用」的绑定行 */
export function activeBindingCount(db: Db): number {
  return db.select({ n: sql<number>`count(*)` }).from(userRole).where(eq(userRole.status, 'active')).get()?.n ?? 0
}

/** 查一个用户当天实际持有的角色与权限：绑定在用、当天在有效期内、角色在用，三者缺一不可。
 *  「今天」由调用方传入（一律用 shared/utils/china-date.ts 的 todayInChina），测试里可以给定日期 */
export function permissionsOf(db: Db, userId: number, today: string): EffectivePermissions {
  const rows = db.select({ roleCode: role.code, permissionsJson: role.permissionsJson })
    .from(userRole)
    .innerJoin(role, eq(userRole.roleId, role.id))
    .where(and(
      eq(userRole.userId, userId),
      // 「在用且当天有效」（绑定在用＋角色在用＋当天在有效期内）与名册共用一份条件（role-binding.ts，
      // M1（里程碑 1，检查单）工单 05 的附加任务：原先这里是一段 raw sql（结构化查询语言）比较片段，收拢后行为不变）
      ...activeRoleBindingConditions(today),
    ))
    .orderBy(asc(userRole.id)).all()
  const roles: string[] = []
  const permissions = new Set<string>()
  for (const row of rows) {
    if (!roles.includes(row.roleCode)) roles.push(row.roleCode)
    for (const code of JSON.parse(row.permissionsJson) as string[]) permissions.add(code)
  }
  // 在用的绑定总数按全库合计（不限这个用户）：开发库尚未重跑种子时它是零，403 原因据此提示重跑种子
  return { roles, permissions: [...permissions], activeBindings: activeBindingCount(db) }
}

/** 未登录调用受控接口的原因：与登录门（server/middleware/auth-gate.ts）同一句 */
const UNAUTHENTICATED_MESSAGE = '未登录或登录已失效，请重新登录'

/** 权限判定的对象信息（M1（里程碑 1，检查单）工单 05）：被访问对象的类型与标识——判无权时写进 permission.denied
 *  日志的对象列，日志查询里能看出「对哪个对象的访问被拒了」。不传则日志不带对象（登录页之外的多数接口没有天然对象） */
export interface PermissionTarget {
  objectType: OperationObjectType
  objectId: number
}

/** 受控接口的登录闸：只确认已登录（未登录 401，原因与登录门同一句），不做权限判定。
 *  给「要先确认登录、再按对象自身的规则判权」的接口用——如审批接口（R18 规格轴存疑 1）：
 *  流程快照里的权限码要先看过登录再看，未登录者不因坏快照码得到 403；
 *  判权（403 与拒绝日志）仍走 requirePermission，它内部也用本函数做这一步 */
export function requireLogin(event: H3Event): SessionUser {
  const user = currentUser(event)
  if (!user) throw createError({ statusCode: 401, statusMessage: 'Unauthorized', message: UNAUTHENTICATED_MESSAGE })
  return user
}

/** 受控接口的权限闸：未登录 401；无权 403——原因写「没有「某权限的中文名」权限」，库里还没有任何在用的角色绑定时
 *  追加「这个库还没有装入角色数据，请重跑种子后再试」（开发库尚未重跑种子的情形，见规格待用户裁定 D8）。
 *  判无权时先记一行 permission.denied 操作日志（M1（里程碑 1，检查单）工单 05，详情带被拒的权限码，
 *  传了对象信息时一并记对象类型与标识；未登录不记——没有可记的操作人），再抛 403。
 *  通过时返回当前用户：接口要记操作人或再写操作日志时直接接住返回值。
 *  第三个参数（对象信息）是可选的：既有调用不传时行为不变（只是拒绝日志不带对象） */
export function requirePermission(event: H3Event, code: PermissionCode, target?: PermissionTarget): SessionUser {
  const user = requireLogin(event)
  const { permissions, activeBindings } = permissionsOf(useDb(), user.id, todayInChina())
  if (!permissions.includes(code)) {
    recordOperation(useDb(), {
      actorId: user.id,
      actor: { account: user.account, displayName: user.displayName },
      action: 'permission.denied',
      objectType: target?.objectType,
      objectId: target?.objectId,
      result: 'failure',
      details: { permission: code },
    })
    const suffix = activeBindings === 0 ? '。这个库还没有装入角色数据，请重跑种子后再试' : ''
    throw createError({ statusCode: 403, statusMessage: 'Forbidden', message: `没有「${PERMISSIONS[code]}」权限${suffix}` })
  }
  return user
}
