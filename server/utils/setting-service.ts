// 配置版本的只读查询（M0（里程碑 0）工单 03）：全部配置编码的全部版本（草稿、当前生效、历史版本），按编码与修订号排序。
// 只读：新增、修改、启停与完整的参数管理界面不在本切片（规格「Out of Scope（不在本切片范围）」一节）。
// M4（里程碑 4，报告）工单 01 起加输出参数配置（report_output）的读写入口（D8——仓库首个配置写入口）：
// 写新修订号、旧版自动转 historical（历史——照 app_setting 版本化惯例），修改记操作日志动作 config.update
//（对象＝配置编码，记在日志详情；操作日志对象类型白名单不含配置，见 operation-log-service.ts）。
import { and, asc, desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { useDb } from '../db'
import { appSetting, appUser } from '../db/schema'
import { recordOperation } from './operation-log-service'
import { todayInChina } from '#shared/utils/china-date'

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

// ---------- 输出参数配置（report_output：M4（里程碑 4，报告）工单 01 的读写入口，D8） ----------

/** 输出参数取值里的一个可嵌入字体（字体清单——服务端可嵌入字体；字体文件自工单 06 起入 assets（资源目录）） */
export interface ReportOutputFont {
  family: string
  note?: string
}

/** 水印四参：内容、透明度（0—1）、位置（center 居中单排 / tile 平铺）、角度（0—360 度） */
export interface ReportOutputWatermark {
  content: string
  opacity: number
  position: 'center' | 'tile'
  angle: number
}

/** 页面参数：方向（portrait 纵向 / landscape 横向）、边距（毫米）、页码样式 */
export interface ReportOutputPage {
  orientation: 'portrait' | 'landscape'
  marginMm: { top: number; right: number; bottom: number; left: number }
  pageNumber: 'none' | 'bottom-center' | 'bottom-right'
}

/** report_output 配置取值的形状（种子默认值与此同一形状；工单 06 的文档输出按快照消费） */
export interface ReportOutputValue {
  fonts: ReportOutputFont[]
  watermark: ReportOutputWatermark
  page: ReportOutputPage
}

/** 输出参数配置编码（规格登记的键名） */
export const REPORT_OUTPUT_CODE = 'report_output'

/** 输出参数写入口的「被拒绝」（接口层转 400，原因放响应体 message） */
export class OutputSettingRejected extends Error {}

/** 校验输出参数取值：形状与逐项范围（种子默认值过同一份校验）；不合法给可读原因 */
export function validatedReportOutputValue(raw: unknown): ReportOutputValue {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new OutputSettingRejected('输出参数必须是 JSON（JavaScript 对象表示法）对象（fonts（字体清单）/watermark（水印）/page（页面））')
  const value = raw as Record<string, unknown>
  const unknownKeys = Object.keys(value).filter((key) => key !== 'fonts' && key !== 'watermark' && key !== 'page')
  if (unknownKeys.length)
    throw new OutputSettingRejected(`输出参数里有未知字段：${unknownKeys.join('、')}（只认 fonts（字体清单）、watermark（水印）、page（页面））`)

  if (!Array.isArray(value.fonts) || value.fonts.length === 0)
    throw new OutputSettingRejected('字体清单（fonts）必须是非空数组（至少一个服务端可嵌入字体）')
  const fonts: ReportOutputFont[] = value.fonts.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new OutputSettingRejected(`字体清单第 ${index + 1} 项必须是对象（family（字体名）必填，note（备注）可选）`)
    const font = entry as Record<string, unknown>
    const extra = Object.keys(font).filter((key) => key !== 'family' && key !== 'note')
    if (extra.length) throw new OutputSettingRejected(`字体清单第 ${index + 1} 项里有未知字段：${extra.join('、')}（只认 family（字体名）、note（备注））`)
    if (typeof font.family !== 'string' || !font.family.trim())
      throw new OutputSettingRejected(`字体清单第 ${index + 1} 项的字体名（family）必填`)
    if (font.family.trim().length > 100)
      throw new OutputSettingRejected(`字体清单第 ${index + 1} 项的字体名不能超过 100 字（当前 ${font.family.trim().length} 字）`)
    if (font.note !== undefined && font.note !== null && typeof font.note !== 'string')
      throw new OutputSettingRejected(`字体清单第 ${index + 1} 项的备注（note）必须是文本`)
    const note = typeof font.note === 'string' ? font.note.trim() : ''
    return note ? { family: font.family.trim(), note } : { family: font.family.trim() }
  })

  const watermarkRaw = value.watermark
  if (!watermarkRaw || typeof watermarkRaw !== 'object' || Array.isArray(watermarkRaw))
    throw new OutputSettingRejected('水印（watermark）必须是对象（content（内容）/opacity（透明度）/position（位置）/angle（角度））')
  const watermark = watermarkRaw as Record<string, unknown>
  const watermarkKeys = Object.keys(watermark).filter((key) => !['content', 'opacity', 'position', 'angle'].includes(key))
  if (watermarkKeys.length)
    throw new OutputSettingRejected(`水印里有未知字段：${watermarkKeys.join('、')}（只认 content（内容）、opacity（透明度）、position（位置）、angle（角度））`)
  if (typeof watermark.content !== 'string' || !watermark.content.trim())
    throw new OutputSettingRejected('水印内容（content）必填')
  if (watermark.content.trim().length > 100)
    throw new OutputSettingRejected(`水印内容不能超过 100 字（当前 ${watermark.content.trim().length} 字）`)
  const opacity = Number(watermark.opacity)
  if (!Number.isFinite(opacity) || opacity <= 0 || opacity > 1)
    throw new OutputSettingRejected(`水印透明度（opacity）必须是大于 0 且不超过 1 的数，收到「${String(watermark.opacity)}」`)
  if (watermark.position !== 'center' && watermark.position !== 'tile')
    throw new OutputSettingRejected(`水印位置（position）必须是 center（居中单排）或 tile（平铺），收到「${String(watermark.position)}」`)
  const angle = Number(watermark.angle)
  if (!Number.isFinite(angle) || angle < 0 || angle > 360)
    throw new OutputSettingRejected(`水印角度（angle）必须是 0—360 的度数，收到「${String(watermark.angle)}」`)

  const pageRaw = value.page
  if (!pageRaw || typeof pageRaw !== 'object' || Array.isArray(pageRaw))
    throw new OutputSettingRejected('页面参数（page）必须是对象（orientation（方向）/marginMm（边距）/pageNumber（页码样式））')
  const page = pageRaw as Record<string, unknown>
  const pageKeys = Object.keys(page).filter((key) => key !== 'orientation' && key !== 'marginMm' && key !== 'pageNumber')
  if (pageKeys.length)
    throw new OutputSettingRejected(`页面参数里有未知字段：${pageKeys.join('、')}（只认 orientation（方向）、marginMm（边距）、pageNumber（页码样式））`)
  if (page.orientation !== 'portrait' && page.orientation !== 'landscape')
    throw new OutputSettingRejected(`页面方向（orientation）必须是 portrait（纵向）或 landscape（横向），收到「${String(page.orientation)}」`)
  if (!page.pageNumber || !['none', 'bottom-center', 'bottom-right'].includes(page.pageNumber as string))
    throw new OutputSettingRejected(`页码样式（pageNumber）必须是 none（无页码）、bottom-center（页脚居中）或 bottom-right（页脚右侧），收到「${String(page.pageNumber)}」`)
  const marginRaw = page.marginMm
  if (!marginRaw || typeof marginRaw !== 'object' || Array.isArray(marginRaw))
    throw new OutputSettingRejected('页边距（marginMm）必须是对象（top/right/bottom/left 四边，单位毫米）')
  const margin = marginRaw as Record<string, unknown>
  const marginKeys = Object.keys(margin).filter((key) => !['top', 'right', 'bottom', 'left'].includes(key))
  if (marginKeys.length)
    throw new OutputSettingRejected(`页边距里有未知字段：${marginKeys.join('、')}（只认 top、right、bottom、left 四边）`)
  const marginMm = { top: 0, right: 0, bottom: 0, left: 0 }
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const mm = Number(margin[side])
    if (!Number.isFinite(mm) || mm < 0 || mm > 100)
      throw new OutputSettingRejected(`页边距的 ${side} 边必须是 0—100 的毫米数，收到「${String(margin[side])}」`)
    marginMm[side] = mm
  }

  return {
    fonts,
    watermark: {
      content: watermark.content.trim(),
      opacity,
      position: watermark.position as ReportOutputWatermark['position'],
      angle,
    },
    page: {
      orientation: page.orientation as ReportOutputPage['orientation'],
      marginMm,
      pageNumber: page.pageNumber as ReportOutputPage['pageNumber'],
    },
  }
}

/** 当前生效的输出参数：没有生效版本或取值坏时返回 null（页面如实显示「未装入配置」——不伪造默认值） */
export function readReportOutputSetting(db: Db): { revisionNo: number; value: ReportOutputValue } | null {
  const [row] = db.select({ revisionNo: appSetting.revisionNo, valueJson: appSetting.valueJson })
    .from(appSetting)
    .where(and(eq(appSetting.code, REPORT_OUTPUT_CODE), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!row) return null
  try {
    const parsed = JSON.parse(row.valueJson) as unknown
    return { revisionNo: row.revisionNo, value: validatedReportOutputValue(parsed) }
  } catch (error) {
    if (error instanceof OutputSettingRejected) return null // 取值坏按「未装入」处理（不抛——读接口不因坏值 500）
    throw error
  }
}

/** 写输出参数（D8——仓库首个配置写入口）：取值先过同一份校验（种子默认值同款），然后 app_setting 版本化写入
 *  ——新修订号＝当前最大修订号加一、旧 active（生效）版自动转 historical（历史）、新行 active（生效）；
 *  修改记操作日志动作 config.update（对象＝配置编码 report_output，记在日志详情）。单事务：行与日志一起成。
 *  全局设置变化不自动改变已定稿报告（PDF-03）——新报告创建时取当前值快照（工单 03 落地） */
export function saveReportOutputSetting(db: Db, actor: { id: number; account: string; displayName?: string | null }, raw: unknown, now: string)
  : { revisionNo: number } {
  const value = validatedReportOutputValue(raw)
  return db.transaction((tx) => {
    const d = tx as unknown as Db // 事务句柄与普通连接同构（照报告侧各服务的 asDb 收窄）
    const revisions = d.select({ id: appSetting.id, revisionNo: appSetting.revisionNo, status: appSetting.status })
      .from(appSetting).where(eq(appSetting.code, REPORT_OUTPUT_CODE))
      .orderBy(desc(appSetting.revisionNo)).all()
    const nextRevision = (revisions[0]?.revisionNo ?? 0) + 1
    // 旧生效版转历史（uq_setting_active 单生效兜底并发；按状态条件更新，撞状态时给可读原因）
    for (const revision of revisions.filter((r) => r.status === 'active')) {
      const demoted = d.update(appSetting).set({ status: 'historical' })
        .where(and(eq(appSetting.id, revision.id), eq(appSetting.status, 'active'))).run()
      if (demoted.changes === 0) throw new OutputSettingRejected('配置状态已变化，请刷新后重试')
    }
    d.insert(appSetting).values({
      code: REPORT_OUTPUT_CODE,
      revisionNo: nextRevision,
      name: '报告输出参数',
      valueJson: JSON.stringify(value),
      status: 'active',
      effectiveAt: todayInChina(),
      createdBy: actor.id,
      createdAt: now,
    }).run()
    // 修改配置记操作日志（动作 config.update——本票接入；对象＝配置编码，记在详情）
    recordOperation(d, {
      actorId: actor.id,
      actor: { account: actor.account, displayName: actor.displayName ?? undefined },
      action: 'config.update',
      objectType: undefined,
      objectId: undefined,
      result: 'success',
      details: { code: REPORT_OUTPUT_CODE, revisionNo: nextRevision },
      occurredAt: now,
    })
    return { revisionNo: nextRevision }
  })
}
