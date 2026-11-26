// 计划推导模块（M2（里程碑 2，计划与执行）工单 01 建，跟踪页（工单 09）后续消费）：频次与到期按**事实推导**，
// 全部只读、不回写业务表（必列义务③；设计文档 8.4 节）。口径：
// - 上次审计日期：实例首次提交事实（checklist_execution.first_submitted_at）按被审计单位×专业聚合——
//   联任务、条目取单位；专业取实例所引用检查单版本的适用范围；专项（SP（专项审计））条目的实例不计入
//   （D13：专项不作为周期审计事实，不更新上次审计日期）；
// - 下次到期日＝上次审计日期＋适用间隔（档位映射 D13：FA（全面审计）→注册期档 24 个月、SA（系统审计）→年度档
//   12 个月、AO（航站外委审计）/AI（驻站机构审计）→三年档 36 个月、SP（专项审计）不计），档位与临期/逾期阈值
//   读 audit_frequency 配置（长风格键 auditDueRemindDays、auditOverdueEscalationDays）；
// - 覆盖预演（coveragePreview）：对批次内条目按单位×专业给出推导行（上次审计、下次到期、本批是否已安排）、
//   缺项与逾期提示、拟派组长月份冲突提醒；无实施记录如实显示、不伪造；
// - 完成率（completionRate）：口径唯一全列处见 .scratch/plan-m2/spec.md「提交复核与完成口径」节——
//   分子＝有效计划范围内 first_submitted_at 非空的实例数；分母＝当前有效 plan_checklist（挂已发布年度批次或
//   已批准专项的 active 条目、行状态 active，调减转 reduced 的退出）；各检查单等权；本票先建函数与测试，页面消费在工单 09。
//   工单 09 追加：completionRateByEntry（同一份分母行按条目聚合——跟踪页「按条目」口径）与
//   lastAuditFacts 的 auditType 字段（最近一次事实的条目审计类型，频次预警区的档位映射用）——口径不变，只加薄查询层。
// 「今天」全部可传参（shared/utils/china-date.ts 的偏移换算），测试里可给定日期。
import { and, eq, isNotNull } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appSetting, auditPlanBatch, auditPlanEntry, auditTask, checklistExecution, checklistVersion,
  organization, planChecklist, appUser,
} from '../db/schema'
import { chinaDateOf } from '#shared/utils/china-date'
import { DISCIPLINE_CODES } from './disciplines'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

// ---------- 配置与档位 ----------

/** audit_frequency 配置取值的形状（种子默认；键名长风格——M1（里程碑 1）工单 02 改名裁定） */
export interface AuditFrequencyConfig {
  tiers?: { code: string; name: string; intervalMonths: number }[]
  defaults?: unknown
  /** 临期提醒的提前天数（由近及远）；推导取最外档（最大天数）作「临期」窗口 */
  auditDueRemindDays?: number[]
  /** 逾期后第几天升级提醒 */
  auditOverdueEscalationDays?: number[]
}

/** 审计类型 → 频次档位编码（D13，2026-11-25 裁定同意）：FA（全面审计）→注册期档、SA（系统审计）→年度档、AO（航站外委审计）/AI（驻站机构审计）→三年档、SP（专项审计）不计（null） */
export function tierCodeOfAuditType(auditType: string): 'annual' | 'registration_period' | 'triennial' | null {
  switch (auditType) {
    case 'FA': return 'registration_period'
    case 'SA': return 'annual'
    case 'AO':
    case 'AI': return 'triennial'
    default: return null // SP（专项审计）与其余值不计周期
  }
}

/** 读当前生效的 audit_frequency 配置；没有生效配置或取值坏时返回 null（调用方按「—」显示，不抛错） */
export function loadAuditFrequency(db: Dbx): AuditFrequencyConfig | null {
  const [row] = db.select({ valueJson: appSetting.valueJson })
    .from(appSetting)
    .where(and(eq(appSetting.code, 'audit_frequency'), eq(appSetting.status, 'active')))
    .limit(1).all()
  if (!row) return null
  try {
    const value = JSON.parse(row.valueJson) as AuditFrequencyConfig
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

// 零时区时间串或日期 → 中国时区的「年-月-日」（chinaDateOf）的实现已收进 shared/utils/china-date.ts
// （R09 判断题，里程碑末专项清理：编号服务的年/年月提取与服务端日期换算三处并行合一）——本模块内部
// 使用与各服务的导入都直接走 shared 那一份，不再从本模块转出（避免 Nuxt（前端框架）自动导入报重名）。

/** 日期加月份（按日历月推，月内日超出时夹到月末）：'YYYY-MM-DD' + months → 'YYYY-MM-DD' */
export function addMonths(date: string, months: number): string {
  const parts = date.split('-').map((p) => Number(p))
  const y = parts[0]
  const m = parts[1]
  const d = parts[2]
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return date
  const total = ((y as number) * 12 + ((m as number) - 1)) + months
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  // 目标月的天数：用下月第 0 日（即本月最后一天）的 UTC（协调世界时）表示取
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  const nd = Math.min(d as number, lastDay)
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`
}

/**
 * 下次到期日（D13）：上次审计日期＋适用间隔；档位间隔从 audit_frequency 配置的 tiers 里按档位编码取，
 * 配置缺该档或类型不计周期（SP（专项审计））时返回 null（页面显示「—」）。lastOn 是「年-月-日」。
 */
export function nextDueDate(lastOn: string, auditType: string, config: AuditFrequencyConfig | null): string | null {
  const tierCode = tierCodeOfAuditType(auditType)
  if (!tierCode) return null
  const tier = config?.tiers?.find((t) => t.code === tierCode)
  if (!tier || !Number.isInteger(tier.intervalMonths) || (tier.intervalMonths as number) <= 0) return null
  return addMonths(lastOn, tier.intervalMonths as number)
}

/** 两个「年-月-日」之间的天数（a−b；零时区口径取整）——dueHint（到期临期窗口）与跟踪服务
 *  （任务临期/逾期天数）原先各写一份公式，收在这一份（R15（第 15 轮）判断题，里程碑末专项清理） */
export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000)

/** 到期提示档位（预演与预警共用）：已逾期（到期日早于今天）/ 临期（今天起至最外档提前天数内）/ 正常；
 *  没有到期日或没有配置时返回 null（页面显示「—」） */
export function dueHint(nextDueOn: string | null, today: string, config: AuditFrequencyConfig | null): 'overdue' | 'dueSoon' | 'ok' | null {
  if (!nextDueOn) return null
  if (nextDueOn < today) return 'overdue'
  const remindDays = (config?.auditDueRemindDays ?? []).filter((n) => Number.isInteger(n) && (n as number) > 0) as number[]
  if (remindDays.length) {
    const window = Math.max(...remindDays)
    const daysLeft = daysBetween(nextDueOn, today)
    if (daysLeft <= window) return 'dueSoon'
  }
  return 'ok'
}

// ---------- 上次审计事实 ----------

/** 一条「单位×专业」的上次审计事实 */
export interface LastAuditFact {
  unitId: number
  unitName: string
  discipline: string
  /** 该单位×专业最近一次实例首次提交的零时区时间串 */
  lastAt: string
  /** 同上的中国时区日期（「年-月-日」） */
  lastOn: string
  /** 最近一次事实所在条目的审计类型（频次档位映射 D13 用——工单 09 预警区消费） */
  auditType: string
  /** 聚合的实例数（同一单位×专业多次提交取最近，计数供核对） */
  samples: number
}

/** 检查单版本适用范围（applicable_scope_json 的形状，取专业清单） */
interface VersionScope { disciplines?: string[] }

const parseScopeDisciplines = (json: string): string[] => {
  try {
    const parsed = JSON.parse(json) as VersionScope
    return parsed && typeof parsed === 'object' && Array.isArray(parsed.disciplines) ? parsed.disciplines : []
  } catch {
    return []
  }
}

/**
 * 上次审计事实（8.4 节推导 1）：实例首次提交事实按被审计单位×专业聚合——
 * 联任务、条目取单位；专业取实例所引用检查单版本的适用范围（applicable_scope_json 的 disciplines）；
 * 专项（source_type='special'）条目的实例不计（D13）；未提交过（first_submitted_at 空）的实例不计；
 * 同一单位×专业多条事实取最近一次（时间串字典序即时间序）。只读，不回写任何表。
 */
export function lastAuditFacts(db: Dbx): LastAuditFact[] {
  const rows = db.select({
    unitId: auditPlanEntry.auditedUnitId,
    unitName: organization.name,
    auditType: auditPlanEntry.auditType,
    submittedAt: checklistExecution.firstSubmittedAt,
    scopeJson: checklistVersion.applicableScopeJson,
  }).from(checklistExecution)
    .innerJoin(auditTask, eq(checklistExecution.taskId, auditTask.id))
    .innerJoin(auditPlanEntry, eq(auditTask.planEntryId, auditPlanEntry.id))
    .innerJoin(organization, eq(auditPlanEntry.auditedUnitId, organization.id))
    .innerJoin(checklistVersion, eq(checklistExecution.checklistVersionId, checklistVersion.id))
    .where(and(isNotNull(checklistExecution.firstSubmittedAt), eq(auditPlanEntry.sourceType, 'annual')))
    .all()
  // 聚合：单位×专业 → 最近一次（时间串字典序即时间序；审计类型随最近一次事实走——它决定下次到期日的档位）
  const best = new Map<string, { unitId: number; unitName: string; discipline: string; lastAt: string; auditType: string; samples: number }>()
  for (const row of rows) {
    if (!row.submittedAt) continue
    for (const discipline of new Set(parseScopeDisciplines(row.scopeJson))) {
      const key = `${row.unitId}|${discipline}`
      const current = best.get(key)
      if (!current) {
        best.set(key, { unitId: row.unitId, unitName: row.unitName, discipline, lastAt: row.submittedAt, auditType: row.auditType, samples: 1 })
        continue
      }
      current.samples += 1
      if (row.submittedAt > current.lastAt) {
        current.lastAt = row.submittedAt
        current.auditType = row.auditType
      }
    }
  }
  return [...best.values()].map((f) => ({ ...f, lastOn: chinaDateOf(f.lastAt) }))
}

// ---------- 覆盖预演（工单 01 预演面板） ----------

/** 预演面板的一行（单位×专业） */
export interface CoveragePreviewRow {
  /** 来源条目（事实行没有条目时为空） */
  entryId: number | null
  entryCode: string | null
  entryName: string | null
  auditType: string | null
  unitId: number
  unitName: string
  discipline: string
  plannedMonthFrom: string | null
  plannedMonthUntil: string | null
  /** 上次审计的零时区时间串（无实施记录为 null——如实显示，不伪造） */
  lastAuditAt: string | null
  /** 上次审计的中国时区日期 */
  lastAuditOn: string | null
  /** 下次到期日（无事实或类型不计周期为 null） */
  nextDueOn: string | null
  /** 到期提示：overdue（已逾期）/ dueSoon（临期）/ ok / no_record（本批已安排但无实施记录）/ null（事实行无类型可比） */
  hint: 'overdue' | 'dueSoon' | 'ok' | 'no_record' | null
  /** 本批覆盖该单位×专业的条目数（1＝已安排一次，>1＝重复安排） */
  arrangementsInBatch: number
}

/** 预演面板数据 */
export interface CoveragePreview {
  generatedAt: string
  /** 推导行：本批各条目的单位×专业（arranged）＋这些单位在事实里有、本批没安排的专业（缺项行） */
  rows: CoveragePreviewRow[]
  /** 缺项：单位在事实里有实施记录、但本批没安排的专业（按单位归组） */
  gaps: { unitId: number; unitName: string; disciplines: string[] }[]
  /** 本批重复安排的单位×专业（同一单位×专业被本批多条目覆盖） */
  duplicateArrangements: { unitId: number; unitName: string; discipline: string; entryCodes: string[] }[]
  /** 条目级提示：未预挂检查单（提交审批前每条至少一张） */
  entryWarnings: { entryId: number; entryCode: string; message: string }[]
  /** 拟派组长月份冲突：同一条目清单里拟派组长相同且计划月份区间有重叠的条目对 */
  leaderConflicts: { leaderId: number; leaderName: string; entryCodes: string[] }[]
}

/** 计划月份区间是否重叠（'YYYY-MM' 字典序比较即时间比较） */
const monthsOverlap = (aFrom: string, aUntil: string, bFrom: string, bUntil: string) =>
  aFrom <= bUntil && bFrom <= aUntil

/**
 * 覆盖预演（PLAN-07）：对批次内条目按单位×专业推导——上次审计日期（实例首次提交事实）、下次到期日
 * （档位映射见 D13）、本批是否已安排（该单位×专业被本批几个条目覆盖）、缺项与逾期提示、
 * 拟派组长月份冲突提醒。全部只读（推导不回写库——义务③），批次不存在返回 null（接口层 404）。
 * 缺项的口径（本票的演示取舍，记录在工单 Comments）：单位在本批出现、且事实里有该单位其他专业的实施记录、
 * 但本批没安排该专业——即「有实施历史却不在本批计划里」的专业；本批已安排但无实施记录的行以 no_record 提示。
 */
export function coveragePreview(db: Dbx, batchId: number, now: string): CoveragePreview | null {
  const [batch] = db.select({ id: auditPlanBatch.id }).from(auditPlanBatch)
    .where(eq(auditPlanBatch.id, batchId)).limit(1).all()
  if (!batch) return null
  const entries = db.select({
    id: auditPlanEntry.id, code: auditPlanEntry.code, name: auditPlanEntry.name,
    auditType: auditPlanEntry.auditType, disciplineCodesJson: auditPlanEntry.disciplineCodesJson,
    plannedMonthFrom: auditPlanEntry.plannedMonthFrom, plannedMonthUntil: auditPlanEntry.plannedMonthUntil,
    proposedLeaderId: auditPlanEntry.proposedLeaderId,
    unitId: auditPlanEntry.auditedUnitId, unitName: organization.name,
  }).from(auditPlanEntry)
    .innerJoin(organization, eq(auditPlanEntry.auditedUnitId, organization.id))
    .where(eq(auditPlanEntry.batchId, batchId)).all()
  const unitIds = [...new Set(entries.map((e) => e.unitId))]
  const unitNameById = new Map(entries.map((e) => [e.unitId, e.unitName]))
  const planRowCounts = db.select({ planEntryId: planChecklist.planEntryId })
    .from(planChecklist).all()
    .reduce((acc, r) => acc.set(r.planEntryId, (acc.get(r.planEntryId) ?? 0) + 1), new Map<number, number>())

  const facts = lastAuditFacts(db)
  const factKey = (unitId: number, discipline: string) => `${unitId}|${discipline}`
  const factsByKey = new Map(facts.map((f) => [factKey(f.unitId, f.discipline), f]))

  // 本批覆盖矩阵：单位×专业 → 覆盖它的条目清单
  const covered = new Map<string, typeof entries>()
  for (const entry of entries) {
    const disciplines = JSON.parse(entry.disciplineCodesJson) as string[]
    for (const discipline of disciplines) {
      const key = factKey(entry.unitId, discipline)
      const list = covered.get(key) ?? []
      list.push(entry)
      covered.set(key, list)
    }
  }

  const config = loadAuditFrequency(db)
  const today = chinaDateOf(now)

  // 行：本批已安排的（每条目×专业一行）＋ 本批单位的「有事实但未安排」专业行
  const rows: CoveragePreviewRow[] = []
  for (const [key, list] of covered) {
    const unitId = Number(key.split('|')[0])
    const discipline = key.split('|')[1] ?? ''
    const entry = list[0]!
    const fact = factsByKey.get(key)
    const lastAuditOn = fact?.lastOn ?? null
    const nextDueOn = lastAuditOn ? nextDueDate(lastAuditOn, entry.auditType, config) : null
    const hint = !fact
      ? 'no_record'
      : dueHint(nextDueOn, today, config)
    rows.push({
      entryId: entry.id, entryCode: entry.code, entryName: entry.name, auditType: entry.auditType,
      unitId: entry.unitId, unitName: entry.unitName, discipline,
      plannedMonthFrom: entry.plannedMonthFrom, plannedMonthUntil: entry.plannedMonthUntil,
      lastAuditAt: fact?.lastAt ?? null, lastAuditOn,
      nextDueOn, hint, arrangementsInBatch: list.length,
    })
  }
  for (const fact of facts) {
    if (!unitIds.includes(fact.unitId)) continue
    if (covered.has(factKey(fact.unitId, fact.discipline))) continue
    rows.push({
      entryId: null, entryCode: null, entryName: null, auditType: null,
      unitId: fact.unitId, unitName: fact.unitName, discipline: fact.discipline,
      plannedMonthFrom: null, plannedMonthUntil: null,
      lastAuditAt: fact.lastAt, lastAuditOn: fact.lastOn,
      nextDueOn: null, hint: null, arrangementsInBatch: 0,
    })
  }

  // 缺项：单位在本批出现、事实里有该单位其他专业、本批没安排
  const gaps: CoveragePreview['gaps'] = []
  for (const unitId of unitIds) {
    const disciplines = facts
      .filter((f) => f.unitId === unitId && !covered.has(factKey(unitId, f.discipline)))
      .map((f) => f.discipline)
    if (disciplines.length) gaps.push({ unitId, unitName: unitNameById.get(unitId) ?? '', disciplines })
  }

  // 重复安排：同一单位×专业被本批多条目覆盖
  const duplicateArrangements: CoveragePreview['duplicateArrangements'] = []
  for (const [key, list] of covered) {
    if (list.length < 2) continue
    const unitId = Number(key.split('|')[0])
    const discipline = key.split('|')[1] ?? ''
    duplicateArrangements.push({
      unitId, unitName: unitNameById.get(unitId) ?? '', discipline,
      entryCodes: list.map((e) => e.code),
    })
  }

  // 条目级提示：未预挂检查单
  const entryWarnings: CoveragePreview['entryWarnings'] = []
  for (const entry of entries) {
    if ((planRowCounts.get(entry.id) ?? 0) === 0)
      entryWarnings.push({ entryId: entry.id, entryCode: entry.code, message: '未预挂检查单（提交审批前每条至少一张）' })
  }

  // 拟派组长月份冲突：同组长、月份区间有重叠的条目对（本批内）
  const leaderNameById = new Map(
    db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).all()
      .map((u) => [u.id, u.displayName]),
  )
  const leaderConflicts: CoveragePreview['leaderConflicts'] = []
  const withLeader = entries.filter((e) => e.proposedLeaderId !== null)
  for (let i = 0; i < withLeader.length; i += 1) {
    for (let j = i + 1; j < withLeader.length; j += 1) {
      const a = withLeader[i]!
      const b = withLeader[j]!
      if (a.proposedLeaderId !== b.proposedLeaderId) continue
      if (!monthsOverlap(a.plannedMonthFrom, a.plannedMonthUntil, b.plannedMonthFrom, b.plannedMonthUntil)) continue
      leaderConflicts.push({
        leaderId: a.proposedLeaderId as number,
        leaderName: leaderNameById.get(a.proposedLeaderId as number) ?? '',
        entryCodes: [a.code, b.code],
      })
    }
  }
  return { generatedAt: now, rows, gaps, duplicateArrangements, entryWarnings, leaderConflicts }
}

// ---------- 完成率 ----------

/** 完成率筛选：年度（年度条目经批次）、被审计单位；都不给＝全量切片 */
export interface CompletionFilter {
  planYear?: number
  unitId?: number
}

/** 完成率结果：分子、分母与比率；空分母 rate 为 null（界面显示「—」，不冒充 0%） */
export interface CompletionRate {
  numerator: number
  denominator: number
  rate: number | null
}

/** 完成率分母的一行事实（completionRate 与按条目聚合共用同一份查询——工单 09 加的薄查询层，口径不变） */
export interface CompletionRowFact {
  planChecklistId: number
  planChecklistStatus: string
  planEntryId: number
  entryCode: string
  entryName: string
  entryStatus: string
  unitId: number
  sourceType: string
  batchId: number | null
  batchStatus: string | null
  batchYear: number | null
  submittedAt: string | null
}

/**
 * 完成率口径的分母行（口径唯一全列处见 .scratch/plan-m2/spec.md「提交复核与完成口径」节）：
 * 当前有效 plan_checklist——挂在 active 条目（年度条目随整批发布转 active、专项条目批准转 active）、
 * 行状态 active（调减转 reduced 的退出）的预挂检查单行（检查单引用行与模板行都算——模板行在月度工作区
 * 转单后行 id 不变、仍是同一条有效计划行），带出实例的首次提交事实（分子依据）。只读。
 */
function completionRowFacts(db: Dbx): CompletionRowFact[] {
  const rows = db.select({
    planChecklistId: planChecklist.id,
    planChecklistStatus: planChecklist.status,
    planEntryId: planChecklist.planEntryId,
    entryCode: auditPlanEntry.code,
    entryName: auditPlanEntry.name,
    entryStatus: auditPlanEntry.status,
    unitId: auditPlanEntry.auditedUnitId,
    sourceType: auditPlanEntry.sourceType,
    batchId: auditPlanEntry.batchId,
    batchStatus: auditPlanBatch.status,
    batchYear: auditPlanBatch.planYear,
    submittedAt: checklistExecution.firstSubmittedAt,
  }).from(planChecklist)
    .innerJoin(auditPlanEntry, eq(planChecklist.planEntryId, auditPlanEntry.id))
    .leftJoin(auditPlanBatch, eq(auditPlanEntry.batchId, auditPlanBatch.id))
    .leftJoin(checklistExecution, eq(checklistExecution.planChecklistId, planChecklist.id))
    .all()
  return rows.filter((row) => {
    if (row.planChecklistStatus !== 'active') return false // 调减转 reduced 的退出分母
    if (row.entryStatus !== 'active') return false
    if (row.sourceType === 'annual' && row.batchStatus !== 'published') return false
    return true
  })
}

/** 行是否落入完成率切片：年度切片经批次（专项条目不挂批次、不进年度切片）；单位切片按条目单位 */
const inCompletionSlice = (row: CompletionRowFact, filter: CompletionFilter): boolean =>
  (filter.planYear === undefined || row.batchYear === filter.planYear)
  && (filter.unitId === undefined || row.unitId === filter.unitId)

/**
 * 检查完成率（口径唯一全列处见 .scratch/plan-m2/spec.md「提交复核与完成口径」节，工单与页面引用不复述）：
 * 分母＝当前有效 plan_checklist（completionRowFacts 的口径）；分子＝其中已有实例且 first_submitted_at 非空的行数。
 * 各检查单等权、退回不扣减、重提不重复（首次提交事实只记一次）。推导只读、不回写库。
 * 「今天」参数为签名预留（当前口径不依赖时间），带下划线以免未使用告警。
 */
export function completionRate(db: Dbx, filter: CompletionFilter, _now: string): CompletionRate {
  const rows = completionRowFacts(db).filter((row) => inCompletionSlice(row, filter))
  const numerator = rows.filter((row) => row.submittedAt !== null).length
  const denominator = rows.length
  return { numerator, denominator, rate: denominator === 0 ? null : numerator / denominator }
}

/** 按条目的完成率（工单 09 跟踪页「按条目」口径）：同一份分母行集合按条目聚合，切片规则与总体同一套 */
export interface EntryCompletionRow {
  entryId: number
  entryCode: string
  entryName: string
  numerator: number
  denominator: number
  rate: number | null
}

/**
 * 按条目的完成率（工单 09）：completionRowFacts 的同一份行集合按条目分组——分子＝该条目下
 * first_submitted_at 非空的有效行数、分母＝该条目下的有效行数；空分母 rate 为 null（「—」）。
 * 推导只读、不回写库。「今天」参数为签名预留（口径不依赖时间）。
 */
export function completionRateByEntry(db: Dbx, filter: CompletionFilter, _now: string): EntryCompletionRow[] {
  const byEntry = new Map<number, EntryCompletionRow>()
  for (const row of completionRowFacts(db)) {
    if (!inCompletionSlice(row, filter)) continue
    const entry = byEntry.get(row.planEntryId) ?? {
      entryId: row.planEntryId, entryCode: row.entryCode, entryName: row.entryName,
      numerator: 0, denominator: 0, rate: null as number | null,
    }
    entry.denominator += 1
    if (row.submittedAt !== null) entry.numerator += 1
    byEntry.set(row.planEntryId, entry)
  }
  return [...byEntry.values()]
    .map((entry) => ({ ...entry, rate: entry.denominator === 0 ? null : entry.numerator / entry.denominator }))
    .sort((a, z) => a.entryCode.localeCompare(z.entryCode, undefined, { numeric: true }))
}
