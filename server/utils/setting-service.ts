// 配置版本的只读查询（M0（里程碑 0）工单 03）：全部配置编码的全部版本（草稿、当前生效、历史版本），按编码与修订号排序。
// 只读：新增、修改、启停与完整的参数管理界面不在本切片（规格「Out of Scope（不在本切片范围）」一节）。
import { and, asc, desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { useDb } from '../db'
import { appSetting, appUser } from '../db/schema'

type Db = BetterSQLite3Database<typeof import('../db/schema')>

/** 一个配置版本 */
export interface SettingVersion {
  id: number
  /** 配置编码（规格登记的键名，如 risk_matrix） */
  code: string
  name: string
  /** 修订号，从 1 起 */
  revisionNo: number
  /** draft=草稿 / active=当前生效 / historical=历史版本 */
  status: 'draft' | 'active' | 'historical'
  /** 生效日期；草稿可以为空 */
  effectiveAt: string | null
  /** 录入人姓名；录入人账号已不存在时为空 */
  createdBy: string | null
  /** 录入时间 */
  createdAt: string
  /** 配置取值（已解析；结构由各类配置自行约定） */
  value: unknown
}

/** 全部配置版本：同一编码的修订号从大到小，编码按字母序 */
export function listSettingVersions(db: Db = useDb()): SettingVersion[] {
  const rows = db.select({
    id: appSetting.id,
    code: appSetting.code,
    name: appSetting.name,
    revisionNo: appSetting.revisionNo,
    status: appSetting.status,
    effectiveAt: appSetting.effectiveAt,
    createdBy: appUser.displayName,
    createdAt: appSetting.createdAt,
    valueJson: appSetting.valueJson,
  }).from(appSetting)
    .leftJoin(appUser, eq(appSetting.createdBy, appUser.id))
    .orderBy(asc(appSetting.code), desc(appSetting.revisionNo)).all()
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    revisionNo: row.revisionNo,
    status: row.status as SettingVersion['status'],
    effectiveAt: row.effectiveAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    value: JSON.parse(row.valueJson),
  }))
}

// ---------- 流程配置的共用装载（M3（里程碑 3，整改闭环）R10 判断题②收拢） ----------
// 确认单服务（confirmation_workflow）与延期服务（rectify_workflow）原先各写一段同构的「读生效配置→
// 解析节点→核对期望节点」，工单 04 的根因审批马上第三处消费 rectify_workflow——单一来源先立在这里。
// 参数化三样：配置编码、报错用的配置中文名与用途短语、期望节点（编码＋报错用的中文名）；报错文案
// 的拼接式与收拢前逐字一致（缺节点一条统一带「带权限的」字样——两处原文各有一版，统一取更准确的那版）。

/** 流程配置快照（app_setting 里的 nodes 形状）：配置标识、修订号与节点清单（照 M2（里程碑 2，计划与执行）
 *  PlanWorkflowSnapshot 先例；确认单落 workflow_snapshot_json 列，延期记业务事件——「字段撑不住」清单第 9 条） */
export interface WorkflowNodesSnapshot {
  settingId: number
  revisionNo: number
  nodes: { code: string; name: string; permission: string }[]
}

/** 装载参数：配置编码、报错用的配置中文名与用途短语、期望节点（每个都须在取值里出现且带权限码） */
export interface WorkflowSettingLoad {
  code: string
  /** 配置的中文称呼（报错文案用，如「确认单流程配置」） */
  name: string
  /** 用途短语（报错文案用，如「提交核对」「申请延期」——拼在「无法」与「再」之后） */
  purpose: string
  /** 期望节点：编码＋报错用的中文名（如 check（核对）） */
  expectedNodes: { code: string; label: string }[]
}

/** 读一条当前生效的流程配置并核对期望节点（共用装载）：没有生效配置、取值不是合法的 JSON（JavaScript
 *  对象表示法）或缺少带权限的期望节点时返回可读原因（调用方转 400）；成功返回快照，节点权限由调用方
 *  从 snapshot.nodes 里取（按快照办理的回退逻辑各服务自管） */
export function loadActiveWorkflowSetting(db: Db, load: WorkflowSettingLoad): { snapshot: WorkflowNodesSnapshot } | { reason: string } {
  const [setting] = db.select({ id: appSetting.id, revisionNo: appSetting.revisionNo, valueJson: appSetting.valueJson })
    .from(appSetting)
    .where(and(eq(appSetting.code, load.code), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!setting) return { reason: `还没有生效的${load.name}（${load.code}）：请重跑种子装入流程配置后再${load.purpose}` }
  let nodes: WorkflowNodesSnapshot['nodes'] = []
  try {
    const value = JSON.parse(setting.valueJson) as { nodes?: WorkflowNodesSnapshot['nodes'] }
    nodes = Array.isArray(value.nodes) ? value.nodes : []
  } catch {
    return { reason: `${load.name}（${load.code} 修订 ${setting.revisionNo}）的取值不是合法的 JSON（JavaScript 对象表示法），无法${load.purpose}` }
  }
  const missing = load.expectedNodes.filter((expected) => !nodes.some((n) => n?.code === expected.code && !!n.permission))
  if (missing.length > 0)
    return { reason: `${load.name}（${load.code} 修订 ${setting.revisionNo}）缺少带权限的 ${missing.map((m) => m.label).join('或')}节点，无法${load.purpose}` }
  return { snapshot: { settingId: setting.id, revisionNo: setting.revisionNo, nodes } }
}

/** 读当前生效的根因与延期审批流程配置 rectify_workflow（根因审批与延期审批共用同一配置——第三处消费
 *  起从 root-cause-service 与 extension-service 的两份收拢成这一份，R12（第 12 轮）判断题②）：
 *  没有生效配置或缺少带权限的 approve（审批）节点时给可读原因。purpose（用途短语）由调用侧传入拼报错
 *  文案（根因审批＝「提交根因审批」、延期申请＝「申请延期」——两处用途不同、其余口径一致）；
 *  节点权限从快照取（approve 节点的权限核对已在期望节点拦过，末位回退 rectify.approve 只是兜底不猜） */
export function loadActiveRectifyWorkflow(db: Db, purpose: string): { snapshot: WorkflowNodesSnapshot; permission: string } | { reason: string } {
  const loaded = loadActiveWorkflowSetting(db, {
    code: 'rectify_workflow',
    name: '根因与延期审批流程配置',
    purpose,
    expectedNodes: [{ code: 'approve', label: 'approve（审批）' }],
  })
  if ('reason' in loaded) return { reason: loaded.reason }
  return {
    snapshot: loaded.snapshot,
    permission: loaded.snapshot.nodes.find((n) => n?.code === 'approve')?.permission ?? 'rectify.approve',
  }
}

// ---------- 生效配置取值与正整数日列表的共用提取（M3（里程碑 3，整改闭环）里程碑末清理收拢） ----------
// 「查当前生效配置→解析→坏值回空」与「取键→正整数过滤→升序」两段原先在预警（notification_thresholds
// 的整改两键）、任务跟踪（同配置的任务临期键）、计划推导（audit_frequency 及其临期/升级键的过滤）三处
// 同构——参数化配置编码与取值键收在这一份，行为逐字保持（判空谓词照旧：非对象取值与解析失败同样回空）。

/** 读一条当前生效配置并解析取值：没有生效配置、取值不是合法的 JSON（JavaScript 对象表示法）或不是
 *  对象时返回 null（调用方按各自口径回空/回 null，不抛错——沿三处装载的原有行为） */
export function parseActiveSettingValue(db: Db, code: string): Record<string, unknown> | null {
  const [row] = db.select({ valueJson: appSetting.valueJson }).from(appSetting)
    .where(and(eq(appSetting.code, code), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!row) return null
  try {
    const value = JSON.parse(row.valueJson) as unknown
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** 取值键里的正整数日列表：过滤非正整数并升序；键缺失、不是数组或装载失败（undefined）时返回空数组 */
export function positiveIntListOf(raw: unknown): number[] {
  return (Array.isArray(raw) ? raw : []).filter((n) => Number.isInteger(n) && (n as number) > 0)
    .sort((a, b) => (a as number) - (b as number)) as number[]
}
