// 注册期管理服务（M4（里程碑 4，报告）工单 01，CR-01、义务⑤⑨⑩）：口径唯一全列处＝
// .scratch/report-m4/spec.md「报告地基（工单 01）」节，此处只摘服务侧行为：
// - 新建：编码唯一（系统不代编，由维护者给出）、名称必填、起止日期（止须晚于起——服务层给可读原因，
//   ck_period_range 库层兜底）、目标标准版本限已发布版本、专业范围默认全部适用专业（货运七专业，
//   CAB（客舱）不适用）可收窄、公司信息（自由对象）；状态建为 active（在用）；
// - 期间重叠校验（「字段撑不住」清单第 4 条——SQL（结构化查询语言）约束表达不了区间重叠，服务层校验）：
//   新建/编辑时与既有各期（含 historical〔历史〕）的起止区间不得重叠——同一天至多属于一个注册期
//   （首尾两端都算在期内）；撞期给可读原因（带既有期的编码、名称与区间）；
// - 编辑：未被报告引用时可改（名称、起止、目标版本、专业范围、公司信息；编码是身份不可改）；
//   已被 audit_report 引用后只读（纠错另建新期）；状态流转（active→historical）不属内容编辑，
//   引用与否不限（被替代的旧期往往已有报告引用）；
// - 创建/变更（编辑、转历史）记业务事件（对象类型 registration_period——白名单见 report-object-types.ts）；
// - 本票只落注册期维护区块（页面 app/pages/reports/cr.vue），CR（符合性报告）本体是工单 03；
//   报告行一行不写（audit_report 由工单 03 起）。
// 报错走共用映射口径：被拒绝 400（PeriodRejected）、找不到 404（PeriodNotFound）；原因放消息。
import { and, desc, eq, ne, sql } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { auditReport, businessEvent, registrationPeriod, standardVersion } from '../db/schema'
import { DISCIPLINE_CODES } from './disciplines'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 操作被业务规则拒绝（接口层转 400，原因放响应体 message） */
export class PeriodRejected extends Error {}
/** 目标注册期不存在（接口层转 404） */
export class PeriodNotFound extends Error {}

function reject(message: string): never {
  throw new PeriodRejected(message)
}

/** 服务层操作人（报告侧各服务共用；接口层从会话用户组装） */
export interface ReportActor {
  id: number
  account: string
  displayName?: string | null
}

/** 适用专业（货运七专业——CAB（客舱）不适用，ITEM-05 口径）：注册期专业范围的候选集。
 *  模块内私有——plan-service.ts 已有一份同名的适用专业清单（PLAN-03 全面审计联动用），导出重名会被
 *  Nuxt（Vue（渐进式前端框架）官方全栈框架）自动导入静默取其一；页面的显示副本自带（app/pages/reports/cr.vue） */
const APPLICABLE_DISCIPLINES = DISCIPLINE_CODES.filter((code) => code !== 'CAB') as readonly string[]

/** 注册期编码与名称的长度上限 */
const CODE_MAX = 60
const NAME_MAX = 100

/** 「年-月-日」形状校验（起止日期用；不做日历合法性判断——对照格式与库层约束兜底） */
const isDateString = (raw: unknown): raw is string =>
  typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)

// ---------- 输入校验 ----------

/** 校验注册期编码：必填、长度上限、去掉首尾空白；返回清洗后的编码 */
function validatedCode(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) reject('注册期编码必填')
  const code = raw.trim()
  if (code.length > CODE_MAX) reject(`注册期编码不能超过 ${CODE_MAX} 字（当前 ${code.length} 字）`)
  return code
}

/** 校验注册期名称：必填且不超过 100 字；返回去首尾空白后的名称 */
function validatedName(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) reject('注册期名称必填')
  const name = raw.trim()
  if (name.length > NAME_MAX) reject(`注册期名称不能超过 ${NAME_MAX} 字（当前 ${name.length} 字）`)
  return name
}

/** 校验起止日期：形状合法且止日晚于起始日（起止倒挂/同日给可读原因；ck_period_range 库层兜底） */
function validatedRange(startsOn: unknown, endsOn: unknown): { startsOn: string; endsOn: string } {
  if (!isDateString(startsOn)) reject('起始日期必须是「年-月-日」形状（如 2026-01-01）')
  if (!isDateString(endsOn)) reject('截止日期必须是「年-月-日」形状（如 2027-12-31）')
  if ((endsOn as string) <= (startsOn as string))
    reject(`注册期截止日期必须晚于起始日期（收到 ${startsOn as string} 至 ${endsOn as string}）`)
  return { startsOn: startsOn as string, endsOn: endsOn as string }
}

/** 编辑入参里的可选日期：缺省沿用当前值；给了但形状不对给可读原因 */
function optionalDate(raw: unknown, current: string, label: string): string {
  if (raw === undefined) return current
  if (!isDateString(raw)) reject(`${label}必须是「年-月-日」形状（如 2026-01-01）`)
  return raw
}

/** 校验目标标准版本：必须是正整数且指向已发布版本（限已发布——CR（符合性报告）按版本取条款集） */
function validatedPublishedVersion(db: Dbx, raw: unknown): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) reject(`目标标准版本标识必须是正整数，收到「${String(raw)}」`)
  const [version] = db.select().from(standardVersion).where(eq(standardVersion.id, id)).limit(1).all()
  if (!version) throw new PeriodNotFound(`目标标准版本 ${id} 不存在`)
  if (version.status !== 'published')
    reject(`目标标准版本 ${version.code} 不是已发布版本（当前「${version.status}」）——注册期只能对准已发布版本`)
  return id
}

/** 校验专业范围：缺省＝全部适用专业（默认全部、可收窄）；给定时须是适用专业的非空子集（去重保持给出顺序） */
function validatedDisciplines(raw: unknown | undefined): string[] {
  if (raw === undefined || raw === null) return [...APPLICABLE_DISCIPLINES]
  if (!Array.isArray(raw)) reject('专业范围必须是专业编码数组（缺省为全部适用专业）')
  const picked: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string' || !(APPLICABLE_DISCIPLINES as readonly string[]).includes(entry))
      reject(`专业范围里的「${String(entry)}」不是适用专业（候选：${APPLICABLE_DISCIPLINES.join('、')}——CAB（客舱）不适用）`)
    if (!picked.includes(entry)) picked.push(entry)
  }
  if (picked.length === 0) reject('专业范围不能为空（缺省为全部适用专业）')
  return picked
}

/** 校验公司信息：必须是对象（自由形状——正式编号、证书等属阶段待办，不预置键） */
function validatedCompanyInfo(raw: unknown | undefined): Record<string, unknown> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) reject('公司信息必须是 JSON（JavaScript 对象表示法）对象')
  return raw as Record<string, unknown>
}

// ---------- 期间重叠校验（「字段撑不住」清单第 4 条：服务层校验，SQL（结构化查询语言）表达不了） ----------

/** 两个闭区间 [s1,e1] 与 [s2,e2] 是否重叠（首尾两端都算在期内——同一天至多属于一个注册期） */
function rangesOverlap(s1: string, e1: string, s2: string, e2: string): boolean {
  return s1 <= e2 && s2 <= e1
}

/** 与既有各期（含 historical〔历史〕）核对重叠：撞期给可读原因（带既有期的编码、名称与区间）。
 *  excludeId 用于编辑时排除自身 */
function assertNoOverlap(db: Dbx, startsOn: string, endsOn: string, excludeId?: number): void {
  const others = db.select().from(registrationPeriod)
    .where(excludeId === undefined ? undefined : ne(registrationPeriod.id, excludeId)).all()
  for (const other of others) {
    if (rangesOverlap(startsOn, endsOn, other.startsOn, other.endsOn)) {
      reject(`期间与既有注册期 ${other.code}（${other.name}，${other.startsOn} 至 ${other.endsOn}，${other.status === 'historical' ? '历史' : '在用'}）重叠——各注册期（含历史）的起止区间不得重叠，请调整起止日期或另择期间`)
    }
  }
}

// ---------- 业务事件（对象类型 registration_period——义务⑨） ----------

/** 记一条注册期业务事件（创建/变更；快照带变更前后的可读摘要） */
function recordPeriodEvent(db: Dbx, event: {
  objectId: number
  action: string
  actor: ReportActor
  now: string
  snapshot?: unknown
}): void {
  db.insert(businessEvent).values({
    objectType: 'registration_period',
    objectId: event.objectId,
    action: event.action,
    contentRevision: null,
    actorId: event.actor.id,
    actorSnapshotJson: JSON.stringify({ account: event.actor.account, displayName: event.actor.displayName ?? event.actor.account }),
    occurredAt: event.now,
    state: 'completed',
    comment: null,
    assignedTo: null,
    workflowSettingId: null,
    workflowSnapshotJson: null,
    contentSnapshotJson: event.snapshot === undefined ? null : JSON.stringify(event.snapshot),
  }).run()
}

// ---------- 装载 ----------

/** 加载一条注册期；不存在抛「找不到」 */
function loadPeriodOrThrow(db: Dbx, id: number): typeof registrationPeriod.$inferSelect {
  if (!Number.isInteger(id) || id <= 0) reject('注册期标识必须是正整数')
  const [row] = db.select().from(registrationPeriod).where(eq(registrationPeriod.id, id)).limit(1).all()
  if (!row) throw new PeriodNotFound(`注册期 ${id} 不存在`)
  return row
}

/** 该注册期是否已被报告引用（audit_report.registration_period_id——CR（符合性报告）行挂在期上） */
function reportReferenceCount(db: Dbx, periodId: number): number {
  return db.select({ n: sql<number>`count(*)` }).from(auditReport)
    .where(eq(auditReport.registrationPeriodId, periodId)).get()?.n ?? 0
}

// ---------- 新建 ----------

/** 新建注册期的入参（接口层透传 body；形状校验在这里） */
export interface PeriodCreateInput {
  code?: unknown
  name?: unknown
  startsOn?: unknown
  endsOn?: unknown
  standardVersionId?: unknown
  /** 专业范围（编码数组）；缺省＝全部适用专业 */
  disciplines?: unknown
  /** 公司信息（自由对象）；缺省＝空对象 */
  companyInfo?: unknown
}

/** 新建注册期：编码查重、起止与重叠校验、目标版本限已发布；建为 active；记 created 业务事件。
 *  单事务：注册期行与事件一起写成，中途出错全部回滚 */
export function createRegistrationPeriod(db: Dbx, actor: ReportActor, input: PeriodCreateInput, now: string)
  : { periodId: number; code: string } {
  const code = validatedCode(input.code)
  const name = validatedName(input.name)
  const { startsOn, endsOn } = validatedRange(input.startsOn, input.endsOn)
  const standardVersionId = validatedPublishedVersion(db, input.standardVersionId)
  const disciplines = validatedDisciplines(input.disciplines)
  const companyInfo = validatedCompanyInfo(input.companyInfo)

  const [existing] = db.select().from(registrationPeriod).where(eq(registrationPeriod.code, code)).limit(1).all()
  if (existing) reject(`注册期编码 ${code} 已被占用（${existing.name}，${existing.startsOn} 至 ${existing.endsOn}）——编码须唯一`)
  assertNoOverlap(db, startsOn, endsOn)

  return db.transaction((tx) => {
    const d = asDb(tx)
    const inserted = d.insert(registrationPeriod).values({
      code,
      name,
      startsOn,
      endsOn,
      standardVersionId,
      scopeJson: JSON.stringify({ disciplines }),
      companyInfoJson: JSON.stringify(companyInfo),
      status: 'active',
      createdAt: now,
      updatedAt: now,
    }).run()
    const periodId = Number(inserted.lastInsertRowid)
    recordPeriodEvent(d, {
      objectId: periodId,
      action: 'created',
      actor,
      now,
      snapshot: { code, name, startsOn, endsOn, standardVersionId, disciplines, status: 'active' },
    })
    return { periodId, code }
  })
}

// ---------- 编辑（未被报告引用时可改；已被引用只读——纠错另建新期） ----------

/** 编辑注册期的入参（省略的键＝本次不动） */
export interface PeriodUpdateInput {
  name?: unknown
  startsOn?: unknown
  endsOn?: unknown
  standardVersionId?: unknown
  disciplines?: unknown
  companyInfo?: unknown
}

/** 编辑注册期：已被报告引用后只读（引用事实保护——新报告保留旧快照的同族口径）；未被引用时可改
 *  名称、起止（重新过重叠校验）、目标版本、专业范围与公司信息；编码是身份不可改（给了不同值时给可读原因）。
 *  记 updated 业务事件（快照带变更前后的可读摘要） */
export function updateRegistrationPeriod(db: Dbx, actor: ReportActor, periodId: number, input: PeriodUpdateInput & { code?: unknown }, now: string)
  : { periodId: number; code: string } {
  const row = loadPeriodOrThrow(db, periodId)
  if (input.code !== undefined && input.code !== null && String(input.code).trim() !== row.code)
    reject(`注册期编码不可修改（${row.code} 是身份标识——纠错请另建新期）`)
  const references = reportReferenceCount(db, row.id)
  if (references > 0)
    reject(`注册期 ${row.code} 已被 ${references} 份报告引用，内容只读（纠错请另建新期；历史保护——已引用的期间不得改起止与范围）`)

  const before = {
    name: row.name,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    standardVersionId: row.standardVersionId,
    disciplines: (JSON.parse(row.scopeJson) as { disciplines?: string[] }).disciplines ?? [],
    companyInfo: JSON.parse(row.companyInfoJson) as Record<string, unknown>,
  }
  const name = input.name === undefined ? before.name : validatedName(input.name)
  const startsOn = optionalDate(input.startsOn, before.startsOn, '起始日期')
  const endsOn = optionalDate(input.endsOn, before.endsOn, '截止日期')
  validatedRange(startsOn, endsOn)
  const standardVersionId = input.standardVersionId === undefined ? before.standardVersionId : validatedPublishedVersion(db, input.standardVersionId)
  const disciplines = input.disciplines === undefined ? before.disciplines : validatedDisciplines(input.disciplines)
  const companyInfo = input.companyInfo === undefined ? before.companyInfo : validatedCompanyInfo(input.companyInfo)

  assertNoOverlap(db, startsOn, endsOn, row.id)

  return db.transaction((tx) => {
    const d = asDb(tx)
    d.update(registrationPeriod).set({
      name,
      startsOn,
      endsOn,
      standardVersionId,
      scopeJson: JSON.stringify({ disciplines }),
      companyInfoJson: JSON.stringify(companyInfo),
      updatedAt: now,
    }).where(eq(registrationPeriod.id, row.id)).run()
    recordPeriodEvent(d, {
      objectId: row.id,
      action: 'updated',
      actor,
      now,
      snapshot: { before: { name: before.name, startsOn: before.startsOn, endsOn: before.endsOn, standardVersionId: before.standardVersionId, disciplines: before.disciplines }, after: { name, startsOn, endsOn, standardVersionId, disciplines } },
    })
    return { periodId: row.id, code: row.code }
  })
}

// ---------- 转历史（状态流转；内容编辑之外的独立动作——引用与否不限） ----------

/** 把注册期转为 historical（历史）：新期接续时旧期归档；已在历史态再转给可读原因。
 *  记 status_changed 业务事件 */
export function archiveRegistrationPeriod(db: Dbx, actor: ReportActor, periodId: number, now: string)
  : { periodId: number; code: string; status: 'historical' } {
  const row = loadPeriodOrThrow(db, periodId)
  if (row.status === 'historical') reject(`注册期 ${row.code} 已是历史期，无需再转`)
  return db.transaction((tx) => {
    const d = asDb(tx)
    const updated = d.update(registrationPeriod).set({ status: 'historical', updatedAt: now })
      .where(and(eq(registrationPeriod.id, row.id), eq(registrationPeriod.status, 'active'))).run()
    if (updated.changes === 0) reject('注册期状态已变化，请刷新后重试')
    recordPeriodEvent(d, {
      objectId: row.id,
      action: 'status_changed',
      actor,
      now,
      snapshot: { before: 'active', after: 'historical' },
    })
    return { periodId: row.id, code: row.code, status: 'historical' as const }
  })
}

// ---------- 读模型 ----------

/** 注册期列表的一行（维护区块与汇编向导共用）：身份、区间、目标版本、专业范围、引用数与状态 */
export interface PeriodListRow {
  id: number
  code: string
  name: string
  startsOn: string
  endsOn: string
  status: 'active' | 'historical'
  standardVersionId: number
  standardVersionCode: string
  standardVersionName: string
  disciplines: string[]
  companyInfo: Record<string, unknown>
  /** 引用它的报告行数（audit_report.registration_period_id——大于 0 时内容只读） */
  reportCount: number
  createdAt: string
  updatedAt: string
}

/** 注册期列表：按起始日期倒序（新期在前），带目标版本与引用计数 */
export function listRegistrationPeriods(db: Dbx): PeriodListRow[] {
  const rows = db.select({ period: registrationPeriod, version: standardVersion })
    .from(registrationPeriod)
    .leftJoin(standardVersion, eq(registrationPeriod.standardVersionId, standardVersion.id))
    .orderBy(desc(registrationPeriod.startsOn)).all()
  const counts = new Map<number, number>(db.select({ periodId: auditReport.registrationPeriodId, n: sql<number>`count(*)` })
    .from(auditReport)
    .where(sql`registration_period_id is not null`)
    .groupBy(auditReport.registrationPeriodId).all()
    .map((r) => [r.periodId as number, Number(r.n)]))
  return rows.map(({ period, version }) => ({
    id: period.id,
    code: period.code,
    name: period.name,
    startsOn: period.startsOn,
    endsOn: period.endsOn,
    status: period.status as 'active' | 'historical',
    standardVersionId: period.standardVersionId,
    standardVersionCode: version?.code ?? '—',
    standardVersionName: version?.name ?? '（版本不存在，异常状态）',
    disciplines: (JSON.parse(period.scopeJson) as { disciplines?: string[] }).disciplines ?? [],
    companyInfo: JSON.parse(period.companyInfoJson) as Record<string, unknown>,
    reportCount: counts.get(period.id) ?? 0,
    createdAt: period.createdAt,
    updatedAt: period.updatedAt,
  }))
}
