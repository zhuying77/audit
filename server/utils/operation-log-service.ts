// 登录与敏感操作日志的写与查（M1（里程碑 1，检查单）工单 05，需求 SYS-08）：
// 登录成功、登录失败、退出、标准发布、批次原件下载、权限拒绝都写 operation_log 表；
// 以后的敏感入口（模板导出是工单 11、M2（里程碑 2，计划与执行）的离线导出与回传）调同一个 recordOperation。
// 与业务审批分开（设计文档第 9 节）：审批事实记在业务事件表，不在这里；日志脱敏，不存任何凭据与完整认证响应，
// 登录失败只记被尝试的账号（放操作人快照）与原因（放详情）。
// 写日志失败的处理（规格待用户裁定 D11，2026-11-25 裁定同意）：只有「库里没有操作日志表」这一种错误跳过不记
// （库还没有执行迁移时，登录门等基本功能照常工作，不该被日志拖垮）；其他错误照常抛出——库损坏或被锁时登录也会因此失败，
// 依据是需求说明书 16.2 节「不以成功提示掩盖实际失败」。
import { and, desc, eq, gte, isNotNull, lt, sql, type SQL } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { operationLog } from '../db/schema'
import { CHINA_OFFSET_MS } from '#shared/utils/china-date'

type Db = BetterSQLite3Database<typeof import('../db/schema')>

/** 动作清单与中文名，在这里定义一处（规格「操作日志」一节）。查询接口的动作筛选只认清单内的值；
 *  页面动作下拉的中文名是照这份清单独立抄录的显示副本（页面不导入服务端代码）。
 *  M2（里程碑 2，计划与执行）：工单 06 接入 evidence.download，工单 08 接入 offline.export 与
 *  offline.return（规格登记 M2（里程碑 2，计划与执行）侧三个动作，登记后共十个）。
 *  M4（里程碑 4，报告）工单 01 登记三个：report.export（报告文件导出，工单 06 接入）、
 *  analysis.export（看板明细导出，工单 08 接入）、config.update（输出参数配置修改——仓库首个配置
 *  写入口的留痕，D8；本票接入）——登记后共十三个 */
export const OPERATION_ACTIONS = {
  'login.success': '登录成功',
  'login.failure': '登录失败',
  'logout': '退出登录',
  'standard.publish': '标准发布',
  'archive.download': '批次原件下载',
  'permission.denied': '权限拒绝',
  'template.export': '模板导出', // 本票只登记，工单 11 接入
  'evidence.download': '证据附件下载（含预览）', // 工单 06 接入
  'offline.export': '离线导出', // 工单 08 接入
  'offline.return': '离线回传', // 工单 08 接入
  'report.export': '报告文件导出（Word（微软文字处理格式）/PDF（便携文档格式））', // M4（里程碑 4，报告）工单 01 登记，工单 06 接入
  'analysis.export': '看板明细导出（Excel（表格软件格式））', // M4（里程碑 4，报告）工单 01 登记，工单 08 接入
  'config.update': '配置修改', // M4（里程碑 4，报告）工单 01 接入：输出参数配置写新修订时留痕（对象配置编码记在详情，D8）
} as const

/** 动作码：OPERATION_ACTIONS 的键 */
export type OperationAction = keyof typeof OPERATION_ACTIONS

/** 操作日志的对象类型白名单（M1（里程碑 1，检查单）两个＋工单 06 加 assessment（证据附件下载与被拒日志）
 *  ＋工单 08 加 offline_transfer（离线导出与回传的成功日志）＋M3（里程碑 3，整改闭环）工单 01 加
 *  problem_confirmation（确认单附件）、corrective_action（措施证据）、problem_verification（验证材料）
 *  三类——下载与预览沿用 evidence.download 动作；M4（里程碑 4，报告）工单 01 加 registration_period、
 *  report_template、audit_report 三类——报告模板的 JSON（JavaScript 对象表示法）导出沿用 template.export
 *  动作（对象类型 report_template）、报告文件导出用 report.export（工单 06 接入，对象类型 audit_report）） */
export type OperationObjectType = 'import_batch' | 'checklist_template' | 'assessment' | 'offline_transfer'
  | 'problem_confirmation' | 'corrective_action' | 'problem_verification'
  | 'registration_period' | 'report_template' | 'audit_report'

/** 操作人快照：账号与姓名。登录失败取不到操作人时，account 记被尝试的账号（姓名缺省） */
export interface OperationActorSnapshot {
  account: string
  displayName?: string
}

/** 一条待写的操作日志。字段映射到 operation_log 表：
 *  操作人标识（actor_id）、操作人快照（账号与姓名）、动作、对象类型、对象标识、发生时间、结果、详情（已脱敏，由调用方保证） */
export interface OperationLogEntry {
  /** 操作人标识；登录失败（账号不存在或格式不对）时为空 */
  actorId?: number
  /** 操作人快照：成功路径取当前用户的账号与姓名；失败路径取不到人时记被尝试的账号 */
  actor: OperationActorSnapshot
  action: OperationAction
  objectType?: OperationObjectType
  objectId?: number
  /** 发生时间：零时区的时间串入库（与既有做法一致）；缺省记当前时刻，测试可传入固定时间 */
  occurredAt?: string
  result: 'success' | 'failure'
  /** 详情（已脱敏）：登录失败的原因、发布的入库与覆盖条数、被拒的权限码等；不给则是空对象 */
  details?: Record<string, unknown>
}

/** 查询条件：操作人、动作、起止日期（都可选）＋分页 */
export interface OperationLogFilter {
  actorId?: number
  action?: OperationAction
  /** 起始日期（含当天），「年-月-日」，按中国时区的日历日解释 */
  from?: string
  /** 截止日期（含当天），「年-月-日」 */
  to?: string
  page?: unknown
  size?: unknown
}

/** 查询结果的一行：快照与详情已解析成对象，动作带中文名 */
export interface OperationLogRow {
  id: number
  occurredAt: string
  action: OperationAction
  actionName: string
  actorId: number | null
  actor: OperationActorSnapshot
  objectType: string | null
  objectId: number | null
  result: 'success' | 'failure'
  details: Record<string, unknown>
}

/** 从错误里认出「库里没有 operation_log 表」；只有这一种错误会让写日志跳过（D11） */
function isOperationLogTableMissing(error: unknown): boolean {
  const message = error instanceof Error ? error.message : ''
  return /^no such table: operation_log$/.test(message)
}

/** 写一条操作日志。库里没有操作日志表时静默跳过（库还没执行迁移），其他错误原样抛出（D11） */
export function recordOperation(db: Db, entry: OperationLogEntry): void {
  try {
    db.insert(operationLog).values({
      actorId: entry.actorId ?? null,
      actorSnapshotJson: JSON.stringify(entry.actor),
      action: entry.action,
      objectType: entry.objectType ?? null,
      objectId: entry.objectId ?? null,
      occurredAt: entry.occurredAt ?? new Date().toISOString(),
      result: entry.result,
      detailsJson: JSON.stringify(entry.details ?? {}),
    }).run()
  } catch (error) {
    if (isOperationLogTableMissing(error)) return
    throw error
  }
}

/** 一个中国时区日历日的零时区下界（那天中国时间 00:00:00 对应的零时区时刻） */
const chinaDayStartUtc = (date: string): number => Date.parse(`${date}T00:00:00.000Z`) - CHINA_OFFSET_MS

/** 起止日期转成零时区时间串的筛选边界（含两端当天）。库里存零时区时间串、页面按中国时区显示
 *  （规格「数据约定」的时间口径），筛选日期也按中国日历日解释：中国某天覆盖零时区 [前一天16:00, 当天16:00) */
function occurredAtRange(from: string, to: string): [SQL, SQL] {
  return [
    gte(operationLog.occurredAt, new Date(chinaDayStartUtc(from)).toISOString()),
    lt(operationLog.occurredAt, new Date(chinaDayStartUtc(to) + 24 * 60 * 60 * 1000).toISOString()),
  ]
}

/** 分页参数夹取：页码不小于 1，页大小夹到 1—100（与批次逐条结果的 clampPage 同一口径，不引入对导入服务的依赖） */
function clampPage(rawPage: unknown, rawSize: unknown): { page: number; size: number } {
  const page = Math.floor(Number(rawPage)) || 1
  const size = Math.floor(Number(rawSize)) || 20
  return { page: Math.max(1, page), size: Math.min(100, Math.max(1, size)) }
}

function toRow(row: typeof operationLog.$inferSelect): OperationLogRow {
  return {
    id: row.id,
    occurredAt: row.occurredAt,
    action: row.action as OperationAction,
    actionName: OPERATION_ACTIONS[row.action as OperationAction] ?? row.action,
    actorId: row.actorId,
    actor: JSON.parse(row.actorSnapshotJson) as OperationActorSnapshot,
    objectType: row.objectType,
    objectId: row.objectId,
    result: row.result as 'success' | 'failure',
    details: JSON.parse(row.detailsJson) as Record<string, unknown>,
  }
}

/** 按条件查操作日志：按发生时间倒序（同一时刻再按标识倒序，后写的排前面），可筛操作人、动作、起止日期；分页夹取同上。
 *  注意按操作人筛只匹配有操作人标识的行——登录失败的行操作人标识为空，只能靠动作或日期筛到 */
export function listOperationLogs(db: Db, filter: OperationLogFilter): { total: number; items: OperationLogRow[] } {
  const conditions: SQL[] = []
  if (filter.actorId !== undefined) conditions.push(eq(operationLog.actorId, filter.actorId))
  if (filter.action !== undefined) conditions.push(eq(operationLog.action, filter.action))
  if (filter.from !== undefined && filter.to !== undefined) conditions.push(...occurredAtRange(filter.from, filter.to))
  const where = conditions.length ? and(...conditions) : undefined
  const total = db.select({ n: sql<number>`count(*)` }).from(operationLog).where(where).get()?.n ?? 0
  const { page, size } = clampPage(filter.page, filter.size)
  const rows = db.select().from(operationLog).where(where)
    .orderBy(desc(operationLog.occurredAt), desc(operationLog.id))
    .limit(size).offset((page - 1) * size).all()
  return { total, items: rows.map(toRow) }
}

/** 操作日志里实际出现过的操作人（页面的操作人下拉用）：按操作人标识去重，快照取最新一条的 */
export function listOperationLogActors(db: Db): { id: number; account: string; displayName: string }[] {
  const rows = db.select({ id: operationLog.actorId, snapshot: operationLog.actorSnapshotJson })
    .from(operationLog).where(isNotNull(operationLog.actorId))
    .orderBy(desc(operationLog.id)).all()
  const byId = new Map<number, { id: number; account: string; displayName: string }>()
  for (const row of rows) {
    if (row.id === null || byId.has(row.id)) continue // 倒序取最新一条
    const snapshot = JSON.parse(row.snapshot) as OperationActorSnapshot
    byId.set(row.id, { id: row.id, account: snapshot.account, displayName: snapshot.displayName ?? snapshot.account })
  }
  return [...byId.values()].sort((a, z) => a.id - z.id)
}
