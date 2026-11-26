// 期限服务（M3（里程碑 3，整改闭环）工单 03，义务④⑧、设计 7.3、确认记录第 2 节第 10、11 项）：
// 口径唯一全列处＝.scratch/rect-m3/spec.md「期限计算与延期（工单 03）」节，此处只摘服务侧行为：
// - 推算（computeDeadline，纯函数、不写库）：生效日按中国时区取日历日（chinaDateOf——零时区时间串或日期串都收）；
//   起算日＝生效日的次一工作日；届满日＝起算日（含）起的第 defaultWorkdays（deadline_rule 配置，演示值 10）个工作日；
//   工作日判断＝按 calendar 配置的 weekendDays 排除周末，再按 calendar_day 例外日修正（放假转休、补班转班）；
//   日历未覆盖的年份（超出 calendar.year）按周末规则推算并在快照注明「超出日历覆盖年份」；
// - 落值（applyOnEffective）：供确认单生效事务调用（工单 02 预留的调用位 ConfirmationDeadlineCalculator），
//   同一事务写 issue 期限三列——original_due_on（初始期限）、due_on（当前期限）、deadline_basis_snapshot_json
//   （计算依据快照：生效日、起算规则取值、工作日数取值、日历配置标识与修订号、实际采用的工作日清单、届满日）；
// - 配置变化不静默重算历史（确认记录「既有期限保留当时规则和结果」）：期限三列一经落值不改写——
//   applyOnEffective 对已有期限的问题拒绝再次落值（整个生效事务随之回滚）；本服务不提供任何重算入口，
//   配置变化后只有后续新确认按当时生效配置计算（computeDeadline 每次现读配置）。
// 报错：配置缺失/取值不合法/按当前日历找不到足够工作日时抛 DeadlineRejected——确认单服务把它转成可读的
// 400（被拒绝）并回滚生效事务；直接调用方（测试）按异常消息断言。
import { and, eq, isNull } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { appSetting, calendarDay, issue } from '../db/schema'
import {
  chinaDateOf, isValidCalendarDate, nextDay, WEEKDAY_NAMES, weekdayNameOf,
} from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

/** 期限计算被拒（配置缺失或取值不合法；确认单服务转 400 并回滚生效事务，原因放消息） */
export class DeadlineRejected extends Error {}

/** 目标问题不存在（接口层转 404；R10 判断题④——getDeadlineView 照确认单服务的 Rejected/NotFound 模式
 *  抛类型化异常，接口与其余四个期限/延期接口同走 domainResult 共用映射） */
export class DeadlineNotFound extends Error {}

function rejectDeadline(message: string): never {
  throw new DeadlineRejected(message)
}

// ---------- 配置装载（义务⑧：消费 calendar＋calendar_day＋deadline_rule 三配置） ----------

/** 一行生效配置（app_setting）：标识、修订号与取值原文 */
interface ActiveSetting {
  id: number
  revisionNo: number
  valueJson: string
}

/** 读一条当前生效的配置；没有生效版本时返回 undefined（调用方给可读原因） */
function loadActiveSetting(db: Dbx, code: string): ActiveSetting | undefined {
  return db.select({ id: appSetting.id, revisionNo: appSetting.revisionNo, valueJson: appSetting.valueJson })
    .from(appSetting)
    .where(and(eq(appSetting.code, code), eq(appSetting.status, 'active')))
    .limit(1).all()[0]
}

/** deadline_rule 取值（种子的形状）：统一工作日数、起算规则与延期审批人 */
interface DeadlineRuleValue {
  defaultWorkdays: number
  startRule: string
}

/** calendar 取值（种子的形状）：覆盖年份与周末天数 */
interface CalendarValue {
  year: number
  weekendDays: string[]
}

/** 本切片实现的唯一起算规则（deadline_rule.startRule 的演示值） */
const START_RULE_NEXT_WORKDAY = 'next_workday_after_confirmation_effective'

/** 游标守卫的每工作日自然日上限：一年 365—366 天，全休的极端配置下按双倍裕量取 400——
 *  正常配置（周末双休＋法定节假日）找一个工作日最多翻十几个自然日，守卫只是防死循环，不是业务边界 */
const WORKDAY_SEARCH_DAYS_PER_WORKDAY = 400
/** 游标守卫的基础自然日裕量：覆盖生效日紧邻超长假期（如春节＋国庆相连的极端排班）时窗口整体后移的情形 */
const WORKDAY_SEARCH_BASE_DAYS = 800

function parseDeadlineRule(setting: ActiveSetting): DeadlineRuleValue {
  let value: Partial<DeadlineRuleValue> = {}
  try {
    value = JSON.parse(setting.valueJson) as Partial<DeadlineRuleValue>
  } catch {
    rejectDeadline(`期限规则配置（deadline_rule 修订 ${setting.revisionNo}）的取值不是合法的 JSON（JavaScript 对象表示法），无法计算期限`)
  }
  const workdays = value.defaultWorkdays
  if (!Number.isInteger(workdays) || (workdays as number) < 1)
    rejectDeadline(`期限规则配置（deadline_rule 修订 ${setting.revisionNo}）的 defaultWorkdays 必须是正整数，收到「${String(workdays)}」——请先修正配置`)
  const startRule = value.startRule
  if (startRule !== START_RULE_NEXT_WORKDAY)
    rejectDeadline(`期限规则配置（deadline_rule 修订 ${setting.revisionNo}）的 startRule 取值「${String(startRule)}」不是本切片实现的起算规则（${START_RULE_NEXT_WORKDAY}：确认单生效次一工作日起算），请先修正配置`)
  return { defaultWorkdays: workdays as number, startRule }
}

function parseCalendar(setting: ActiveSetting): CalendarValue {
  let value: Partial<CalendarValue> = {}
  try {
    value = JSON.parse(setting.valueJson) as Partial<CalendarValue>
  } catch {
    rejectDeadline(`工作日历配置（calendar 修订 ${setting.revisionNo}）的取值不是合法的 JSON（JavaScript 对象表示法），无法计算期限`)
  }
  if (!Number.isInteger(value.year))
    rejectDeadline(`工作日历配置（calendar 修订 ${setting.revisionNo}）的 year 必须是整数年份，收到「${String(value.year)}」`)
  const weekendDays = value.weekendDays
  if (!Array.isArray(weekendDays) || weekendDays.length === 0 || weekendDays.some((d) => !(WEEKDAY_NAMES as readonly string[]).includes(d)))
    rejectDeadline(`工作日历配置（calendar 修订 ${setting.revisionNo}）的 weekendDays 必须是星期名的非空清单（${WEEKDAY_NAMES.join('、')}），收到「${String(weekendDays)}」`)
  return { year: value.year as number, weekendDays: weekendDays as string[] }
}

// ---------- 推算（纯函数：只读配置与例外日，不写任何表；日期运算三件〔次一自然日、星期名、
// ---------- 日历日往返校验〕收在 shared/utils/china-date.ts——R10 判断题③，「今天/生效时刻」由调用方传入） ----------

/** 计算依据快照（issue.deadline_basis_snapshot_json 的形状）：起算日、规则取值、日历配置标识与修订号、工作日清单、届满日 */
export interface DeadlineBasisSnapshot {
  /** 计算时刻（零时区时间串） */
  computedAt: string
  /** 生效日（中国时区日历日——确认单生效那一刻） */
  effectiveOn: string
  /** 起算规则取值（deadline_rule.startRule） */
  startRule: string
  /** 工作日数取值（deadline_rule.defaultWorkdays） */
  defaultWorkdays: number
  /** 日历配置标识与修订号（calendar 生效行；例外日挂在该行上） */
  calendar: { settingId: number; revisionNo: number; year: number; weekendDays: string[] }
  /** 起算日＝生效日的次一工作日 */
  startOn: string
  /** 实际采用的工作日清单（起算日起第 1..defaultWorkdays 个工作日，末位即届满日——对照核对用） */
  workdays: string[]
  /** 届满日＝第 defaultWorkdays 个工作日（期限值） */
  dueOn: string
  /** 窗口跨出日历覆盖年份时的注明（未跨出为 null） */
  beyondCalendarNote: string | null
}

/** 一次推算的结果：生效日、起算日、工作日清单、届满日与快照 */
export interface DeadlineComputation {
  effectiveOn: string
  startOn: string
  workdays: string[]
  dueOn: string
  snapshot: DeadlineBasisSnapshot
}

/**
 * 按三配置推算期限（工单 03 验收「工作日推算」条）：生效时刻由调用方传入（「今天」可固定日期——测试口径），
 * 生效日按中国时区取日历日；起算日＝生效日的次一工作日；届满日＝起算日（含）起的第 defaultWorkdays 个工作日。
 * 工作日判断：先按 weekendDays 排周末，再按 calendar_day 例外日修正；日历未覆盖年份按周末规则推算并注明。
 * 纯函数：只读配置，不写任何表；配置缺失或取值不合法抛 DeadlineRejected（可读原因）。
 */
export function computeDeadline(db: Dbx, effectiveAt: string): DeadlineComputation {
  const effectiveOn = chinaDateOf(effectiveAt)
  // 日历日往返校验（isValidCalendarDate——R10 判断题③收进 shared/utils/china-date.ts）：日历上不存在的日子
  // （如 2026-11-31）会被 JS（JavaScript）引擎静默滚到下一天，必须拦住
  if (!isValidCalendarDate(effectiveOn))
    rejectDeadline(`生效时刻「${effectiveAt}」换不出合法的中国时区日历日（年-月-日的真实日期），无法计算期限`)

  const ruleSetting = loadActiveSetting(db, 'deadline_rule')
  if (!ruleSetting) rejectDeadline('还没有生效的期限规则配置（deadline_rule）：请重跑种子装入配置后再办理签认生效')
  const rule = parseDeadlineRule(ruleSetting)

  const calendarSetting = loadActiveSetting(db, 'calendar')
  if (!calendarSetting) rejectDeadline('还没有生效的工作日历配置（calendar）：请重跑种子装入配置后再办理签认生效')
  const calendar = parseCalendar(calendarSetting)

  // 例外日（放假转休、补班转班）挂在日历配置行上：整表读入后按日期建映射（种子规模一年几十行）
  const exceptions = new Map<string, boolean>(
    db.select({ calendarDate: calendarDay.calendarDate, isWorkday: calendarDay.isWorkday })
      .from(calendarDay).where(eq(calendarDay.settingId, calendarSetting.id)).all()
      .map((row) => [row.calendarDate, row.isWorkday]),
  )

  /** 工作日判断：覆盖年份内例外日优先（放假转休、补班转班），其余与未覆盖年份按周末规则 */
  const isWorkday = (date: string): boolean => {
    if (date.slice(0, 4) === String(calendar.year)) {
      const exception = exceptions.get(date)
      if (exception !== undefined) return exception
    }
    return !calendar.weekendDays.includes(weekdayNameOf(date))
  }

  // 起算日＝生效日的次一工作日；从起算日（含）数满 defaultWorkdays 个工作日，末位即届满日。
  // 游标上限兜底（具名常量——R10 判断题⑤后半：取值依据见常量注释）：配置把一周七天全排成休息日时
  // 数不满，给可读原因而不是死循环。
  const workdays: string[] = []
  let cursor = effectiveOn
  const guard = rule.defaultWorkdays * WORKDAY_SEARCH_DAYS_PER_WORKDAY + WORKDAY_SEARCH_BASE_DAYS
  for (let step = 0; workdays.length < rule.defaultWorkdays && step < guard; step++) {
    cursor = nextDay(cursor)
    if (isWorkday(cursor)) workdays.push(cursor)
  }
  if (workdays.length < rule.defaultWorkdays)
    rejectDeadline(`按当前工作日历配置（calendar 修订 ${calendarSetting.revisionNo}，weekendDays=${calendar.weekendDays.join('、')}）找不到 ${rule.defaultWorkdays} 个工作日——请修正配置（一周至少要有一个工作日）`)

  const dueOn = workdays[workdays.length - 1]!
  const beyondCalendarNote = workdays.some((date) => date.slice(0, 4) !== String(calendar.year))
    ? `超出日历覆盖年份（calendar 覆盖 ${calendar.year} 年）：未覆盖年份按周末规则推算，例外日不生效`
    : null
  return {
    effectiveOn,
    startOn: workdays[0]!,
    workdays,
    dueOn,
    snapshot: {
      computedAt: effectiveAt,
      effectiveOn,
      startRule: rule.startRule,
      defaultWorkdays: rule.defaultWorkdays,
      calendar: { settingId: calendarSetting.id, revisionNo: calendarSetting.revisionNo, year: calendar.year, weekendDays: calendar.weekendDays },
      startOn: workdays[0]!,
      workdays,
      dueOn,
      beyondCalendarNote,
    },
  }
}

// ---------- 落值（供确认单生效事务调用；不提供重算入口） ----------

/**
 * 确认单生效时落期限三列（工单 03 验收「生效事务落值」条；ConfirmationDeadlineCalculator 的真实现）：
 * 在生效事务内调用——按生效时刻推算并把 original_due_on（初始期限）、due_on（当前期限）、
 * deadline_basis_snapshot_json（计算依据快照）写进 issue 行（updated_revision 随写递增）。
 * 期限三列一经落值不改写（配置变化不静默重算历史）：对已有期限的问题拒绝再次落值（抛 DeadlineRejected，
 * 整个生效事务随之回滚）；本模块不提供任何重算入口——历史问题的期限与快照保留当时的规则和结果。
 */
export function applyOnEffective(db: Dbx, issueId: number, effectiveAt: string): void {
  if (!Number.isInteger(issueId) || issueId <= 0) rejectDeadline(`问题标识必须是正整数，收到「${String(issueId)}」`)
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) rejectDeadline(`问题 ${issueId} 不存在，期限无法落值（异常状态——生效事务里的问题读不到）`)
  if (row.dueOn !== null || row.originalDueOn !== null || row.deadlineBasisSnapshotJson !== null)
    rejectDeadline(`问题 ${row.number} 的期限已计算过（期限三列一经落值不改写、不提供重算入口——既有期限保留当时规则和结果），不能再次落值`)
  const computation = computeDeadline(db, effectiveAt)
  const updated = db.update(issue).set({
    dueOn: computation.dueOn,
    originalDueOn: computation.dueOn,
    deadlineBasisSnapshotJson: JSON.stringify(computation.snapshot),
    updatedAt: effectiveAt,
    updatedRevision: row.updatedRevision + 1,
  }).where(and(eq(issue.id, issueId), isNull(issue.dueOn))).run()
  if (updated.changes === 0)
    rejectDeadline(`问题 ${row.number} 的期限刚被他人改动，本次落值未生效（异常并发——生效事务将回滚，请重试）`)
}

// ---------- 只读视图（GET /api/issues/[id]/deadline 的数据源；快照展示用） ----------

/** 期限视图：问题定位与三列现值（快照解析后给页面；坏快照如实给 null，不猜） */
export interface DeadlineView {
  issueId: number
  number: string
  status: string
  /** 当前期限（due_on——延期批准会改写这一列；初始期限不动） */
  dueOn: string | null
  /** 初始期限（original_due_on——确认生效时首次计算，此后不改写） */
  originalDueOn: string | null
  /** 计算依据快照（解析后的 DeadlineBasisSnapshot；未生效为 null） */
  basisSnapshot: DeadlineBasisSnapshot | null
}

/** 读一条问题的期限视图；标识不合法抛「被拒绝」（接口层转 400）、问题不存在抛「找不到」（接口层转 404）
 *  ——R10 判断题④：与其余四个期限/延期接口同走 domainResult 共用映射，不再由接口手写分支 */
export function getDeadlineView(db: Dbx, issueId: number): DeadlineView {
  if (!Number.isInteger(issueId) || issueId <= 0) rejectDeadline(`问题标识必须是正整数，收到「${String(issueId)}」`)
  const [row] = db.select().from(issue).where(eq(issue.id, issueId)).limit(1).all()
  if (!row) throw new DeadlineNotFound(`问题 ${issueId} 不存在`)
  let basisSnapshot: DeadlineBasisSnapshot | null = null
  if (row.deadlineBasisSnapshotJson) {
    try {
      basisSnapshot = JSON.parse(row.deadlineBasisSnapshotJson) as DeadlineBasisSnapshot
    } catch {
      basisSnapshot = null
    }
  }
  return {
    issueId: row.id,
    number: row.number,
    status: row.status,
    dueOn: row.dueOn,
    originalDueOn: row.originalDueOn,
    basisSnapshot,
  }
}
