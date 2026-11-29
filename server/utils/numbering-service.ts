// 编号服务（M2（里程碑 2，计划与执行）工单 01）：批次、条目、任务、问题四类编号各一个函数。
// 规则（唯一全列处在 .scratch/plan-m2/spec.md「数据约定（跨工单）」，工单引用不复述）：
// - 批次 PB（计划批次）-<年>-<三位序号>、条目 PE（计划条目）-<年>-<四位序号>、任务 AP（审计项目）-<年>-<三位序号>
//   ——「年」各自取：批次与条目取业务年度（批次的计划年度、条目的所属年度），任务按中国时区取「今天」的年；
// - 问题编号按 numbering 配置的模式 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ} 生成（TYPE＝条目审计类型、
//   KIND＝FO（问题编号，发现项与观察项）、SITE＝被审计单位编码、SEQ 按「年月＋类型＋单位」分组递增）；
// - 四类编号全部系统生成不可改；序号按本表当年（分组）已有最大序号加一；
// - 编号列都有唯一约束：插入撞唯一索引时由 insertWithCodeRetry 重算一次再插（并发下的兜底，重算仍撞则放行原错误）。
// M3（里程碑 3，整改闭环）工单 01 加 CF（现场问题确认单）/VR（整改验证单）两类单据编号（nextDocumentNumber）：
// 模式与问题编号同一套（规格「数据约定（跨工单）」编号条——.scratch/rect-m3/spec.md），序号分组键加种类
// （「年月＋类型＋单位＋种类」）；TYPE＝问题所属条目审计类型、SITE＝被审计单位编码，与问题编号同源取数
// （评估→实例→任务→条目，由调用方从问题链路取来）；延期单不编号。
// M4（里程碑 4，报告）工单 01 接入 AR（审计报告）种类（nextAuditReportNumber——.scratch/report-m4/spec.md
// 「数据约定（跨工单）」编号条为唯一全列处）：模式同一套 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}，TYPE＝任务所属
// 条目审计类型、KIND＝AR（审计报告）、SITE＝被审计单位编码（同源取数：任务→条目→单位，由调用方取来）、
// 序号按「年月＋类型＋单位＋种类」分组递增；numbering 种类键 AR（审计报告）自 M0（里程碑 0，地基）种子即有、不扩 kinds；
// 编号写 audit_report.name 列（audit_report 无独立编号列——「字段撑不住」清单第 1 条）；本票只做函数与测试，
// 建单消费在工单 05。
// 「今天」的年月一律可传参（shared/utils/china-date.ts 的时间偏移），测试里可给定时间。
import { like } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { appSetting, auditPlanBatch, auditPlanEntry, auditReport, auditTask, issue, problemConfirmation, problemVerification } from '../db/schema'
import { chinaDateOf } from '#shared/utils/china-date'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

// ---------- 「今天」的年与年月（中国时区） ----------

/** 零时区时间串 → 中国时区的「年」（如 2026）；换算共用 shared/utils/china-date.ts 的 chinaDateOf
 *  （R09 判断题，里程碑末专项清理——原先这里的偏移换算与 plan-derivation、shared 三处并行） */
function chinaYearPart(now: string): string {
  return chinaDateOf(now).slice(0, 4)
}

/** 零时区时间串 → 中国时区的「年月」（如 202611）；换算同上共用 chinaDateOf */
function chinaYearMonthPart(now: string): string {
  return chinaDateOf(now).slice(0, 7).replaceAll('-', '') // 'YYYY-MM' → 'YYYYMM'
}

// ---------- 序号扫描的共用骨架 ----------

/** 从一批编号里取已用的最大序号；不是纯数字尾巴的编号不计（不冒充序号） */
function maxSeqOf(codes: string[], prefix: string): number {
  let maxSeq = 0
  for (const code of codes) {
    const tail = code.slice(prefix.length)
    const seq = Number(tail)
    if (/^\d+$/.test(tail) && Number.isInteger(seq) && seq > maxSeq) maxSeq = seq
  }
  return maxSeq
}

/**
 * 带编号的插入：先按 compute() 算编号执行 insert，撞唯一索引（并发编号已被人占用）时重算一次再插；
 * 重算仍撞则放行原错误（让调用方的事务回滚）。返回最终写入的编号。
 * 编号唯一性由表上的唯一索引兜底（设计文档第 10 节），服务层的重试只兜并发一撞——不引入编号表。
 */
export function insertWithCodeRetry(insert: (code: string) => void, compute: () => string): string {
  let code = compute()
  try {
    insert(code)
    return code
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('UNIQUE constraint failed')) throw error
    code = compute()
    insert(code)
    return code
  }
}

// ---------- 批次编号 ----------

/** 下一个批次编号 PB（计划批次）-<年>-<三位序号>：年＝计划年度，序号同年递增（按 audit_plan_batch 已有最大序号加一） */
export function nextBatchCode(db: Dbx, planYear: number): string {
  const prefix = `PB-${planYear}-`
  const codes = db.select({ code: auditPlanBatch.code }).from(auditPlanBatch)
    .where(like(auditPlanBatch.code, `${prefix}%`)).all().map((r) => r.code)
  return `${prefix}${String(maxSeqOf(codes, prefix) + 1).padStart(3, '0')}`
}

// ---------- 条目编号 ----------

/** 下一个条目编号 PE（计划条目）-<年>-<四位序号>：年＝条目所属年度（年度条目取批次计划年度、专项条目取计划起始月的年），
 *  序号同年递增（按 audit_plan_entry 已有最大序号加一） */
export function nextEntryCode(db: Dbx, year: number): string {
  const prefix = `PE-${year}-`
  const codes = db.select({ code: auditPlanEntry.code }).from(auditPlanEntry)
    .where(like(auditPlanEntry.code, `${prefix}%`)).all().map((r) => r.code)
  return `${prefix}${String(maxSeqOf(codes, prefix) + 1).padStart(4, '0')}`
}

// ---------- 任务编号 ----------

/** 下一个任务编号 AP（审计项目）-<年>-<三位序号>：年按中国时区取「今天」的年，序号同年递增
 *  （按 audit_task 已有最大序号加一；工单 04 月度排期创建任务时调用，本票先备好） */
export function nextTaskCode(db: Dbx, now: string): string {
  const prefix = `AP-${chinaYearPart(now)}-`
  const codes = db.select({ code: auditTask.code }).from(auditTask)
    .where(like(auditTask.code, `${prefix}%`)).all().map((r) => r.code)
  return `${prefix}${String(maxSeqOf(codes, prefix) + 1).padStart(3, '0')}`
}

// ---------- 问题编号 ----------

/** numbering 配置取值的形状（种子默认；正式样式待公司核对——COMMON-04） */
export interface NumberingConfig {
  /** 编号模式，占位符 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ} */
  pattern?: string
  /** 序号宽度（位数，不足补零） */
  sequenceWidth?: number
  /** 种类码表（FO（问题编号，发现项与观察项）等） */
  kinds?: Record<string, string>
  auditTypes?: string[]
}

/** 读当前生效的 numbering 配置；没有生效配置或取值不是合法 JSON（JavaScript 对象表示法）时给出可读原因 */
export function loadNumberingConfig(db: Dbx): { config: NumberingConfig } | { error: string } {
  const rows = db.select({ valueJson: appSetting.valueJson, status: appSetting.status, revisionNo: appSetting.revisionNo })
    .from(appSetting).where(like(appSetting.code, 'numbering')).all()
  const active = rows.find((row) => row.status === 'active')
  if (!active) return { error: '还没有生效的编号配置（numbering）：请重跑种子装入配置后再派生问题编号' }
  let value: NumberingConfig
  try {
    value = JSON.parse(active.valueJson) as NumberingConfig
  } catch {
    return { error: `编号配置（numbering 修订 ${active.revisionNo}）的取值不是合法的 JSON（JavaScript 对象表示法），无法生成问题编号` }
  }
  if (!value || typeof value !== 'object') return { error: `编号配置（numbering 修订 ${active.revisionNo}）的取值不是对象，无法生成问题编号` }
  return { config: value }
}

/** 问题编号的入参：条目审计类型（TYPE 段）与被审计单位编码（SITE 段） */
export interface IssueNumberSeed { auditType: string; siteCode: string }

/**
 * 下一个问题编号（工单 07 的草稿问题派生在派生时调用、正式入账沿用）：按 numbering 配置的模式
 * {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ} 生成——年月按中国时区取「今天」；TYPE＝条目审计类型；
 * KIND＝FO（问题编号，发现项与观察项，不另设整改报告单）；SITE＝被审计单位编码；
 * SEQ 按「年月＋类型＋单位」分组递增（按 issue 表同前缀已有最大序号加一），宽度取配置的 sequenceWidth（默认 3）。
 * 配置不可用（没有生效配置、取值坏）时抛出带可读原因的错误——编号不能编出来（不伪造）。
 */
export function nextIssueNumber(db: Dbx, seedValue: IssueNumberSeed, now: string): string {
  const loaded = loadNumberingConfig(db)
  if ('error' in loaded) throw new Error(loaded.error)
  const { config } = loaded
  const pattern = typeof config.pattern === 'string' && config.pattern ? config.pattern : '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}'
  if (pattern !== '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}')
    throw new Error(`编号配置（numbering）的模式不是当前支持的 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}，无法生成问题编号（当前：${pattern}）`)
  const width = Number.isInteger(config.sequenceWidth) && (config.sequenceWidth as number) > 0 ? config.sequenceWidth as number : 3
  const prefix = `${chinaYearMonthPart(now)}-${seedValue.auditType}-FO-${seedValue.siteCode}-`
  const numbers = db.select({ number: issue.number }).from(issue)
    .where(like(issue.number, `${prefix}%`)).all().map((r) => r.number)
  const seq = maxSeqOf(numbers, prefix) + 1
  return `${prefix}${String(seq).padStart(width, '0')}`
}

// ---------- 单据编号（CF（现场问题确认单）/VR（整改验证单），M3（里程碑 3，整改闭环）工单 01） ----------

/** 单据编号的种类码：CF（现场问题确认单，工单 02 建单时取号）、VR（整改验证单，工单 06 建单时取号） */
export type DocumentNumberKind = 'CF' | 'VR'

/** 单据编号的入参：与问题编号同源的 TYPE/SITE 段（评估→实例→任务→条目取来）＋种类码 KIND */
export interface DocumentNumberSeed extends IssueNumberSeed {
  kind: DocumentNumberKind
}

/** 某类单据表里已用的编号清单（序号扫描用；CF（现场问题确认单）扫确认单表、VR（整改验证单）扫验证单表——序号按各表已有最大序号加一） */
function existingDocumentNumbers(db: Dbx, kind: DocumentNumberKind, prefix: string): string[] {
  if (kind === 'CF') {
    return db.select({ number: problemConfirmation.number }).from(problemConfirmation)
      .where(like(problemConfirmation.number, `${prefix}%`)).all().map((r) => r.number)
  }
  return db.select({ number: problemVerification.number }).from(problemVerification)
    .where(like(problemVerification.number, `${prefix}%`)).all().map((r) => r.number)
}

/**
 * 下一个单据编号（M3（里程碑 3，整改闭环）义务⑨——CF（现场问题确认单）/VR（整改验证单））：
 * 模式与问题编号同一套 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}——年月按中国时区取「今天」；TYPE＝问题所属条目
 * 审计类型、SITE＝被审计单位编码（与问题编号同源取数，由调用方传入）；KIND＝CF（现场问题确认单）/VR（整改验证单）；序号 SEQ 按
 * 「年月＋类型＋单位＋种类」分组递增（按对应单据表同前缀已有最大序号加一），宽度取配置 sequenceWidth（默认 3）。
 * 种类码必须在 numbering 配置的 kinds 里登记（重跑种子装入）——配置不可用（没有生效配置、取值坏、种类未登记）
 * 时抛出带可读原因的错误（编号不能编出来——不伪造）。插入撞唯一索引时由调用方套 insertWithCodeRetry 重算一次。
 */
export function nextDocumentNumber(db: Dbx, seedValue: DocumentNumberSeed, now: string): string {
  const loaded = loadNumberingConfig(db)
  if ('error' in loaded) throw new Error(loaded.error)
  const { config } = loaded
  const pattern = typeof config.pattern === 'string' && config.pattern ? config.pattern : '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}'
  if (pattern !== '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}')
    throw new Error(`编号配置（numbering）的模式不是当前支持的 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}，无法生成单据编号（当前：${pattern}）`)
  if (!config.kinds || typeof config.kinds !== 'object' || !(seedValue.kind in config.kinds))
    throw new Error(`编号配置（numbering）的 kinds 里没有种类码「${seedValue.kind}」：请重跑种子装入 CF（现场问题确认单）/VR（整改验证单）种类后再生成单据编号`)
  const width = Number.isInteger(config.sequenceWidth) && (config.sequenceWidth as number) > 0 ? config.sequenceWidth as number : 3
  const prefix = `${chinaYearMonthPart(now)}-${seedValue.auditType}-${seedValue.kind}-${seedValue.siteCode}-`
  const numbers = existingDocumentNumbers(db, seedValue.kind, prefix)
  const seq = maxSeqOf(numbers, prefix) + 1
  return `${prefix}${String(seq).padStart(width, '0')}`
}

// ---------- AR（审计报告）编号（M4（里程碑 4，报告）工单 01——只做函数与测试，建单消费在工单 05） ----------

/** AR（审计报告）编号的入参：与任务同源的 TYPE/SITE 段（任务→条目→单位取来） */
export interface AuditReportNumberSeed {
  /** 任务所属条目的审计类型（TYPE 段） */
  auditType: string
  /** 被审计单位编码（SITE 段） */
  siteCode: string
}

/**
 * 下一个 AR（审计报告）编号（M4（里程碑 4，报告）工单 01；规则唯一全列处＝.scratch/report-m4/spec.md
 * 「数据约定（跨工单）」编号条）：按 numbering 配置的模式 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ} 生成——
 * 年月按中国时区取「今天」（可传参固定）；TYPE＝任务所属条目审计类型、KIND＝AR（审计报告，种子 M0
 * （里程碑 0，地基）即有的种类键、不扩 kinds）、SITE＝被审计单位编码；序号 SEQ 按「年月＋类型＋单位＋种类」
 * 分组递增（按 audit_report.name 同前缀已有最大序号加一——AR（审计报告）编号写 name 列，无独立编号列），
 * 宽度取配置 sequenceWidth（默认 3）。种类码 AR（审计报告）未在 kinds 登记（配置坏）时抛出带可读原因的错误
 * （编号不能编出来——不伪造）。插入撞唯一索引时由调用方套 insertWithCodeRetry 重算一次。
 */
export function nextAuditReportNumber(db: Dbx, seedValue: AuditReportNumberSeed, now: string): string {
  const loaded = loadNumberingConfig(db)
  if ('error' in loaded) throw new Error(loaded.error)
  const { config } = loaded
  const pattern = typeof config.pattern === 'string' && config.pattern ? config.pattern : '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}'
  if (pattern !== '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}')
    throw new Error(`编号配置（numbering）的模式不是当前支持的 {YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}，无法生成审计报告编号（当前：${pattern}）`)
  if (!config.kinds || typeof config.kinds !== 'object' || !('AR' in config.kinds))
    throw new Error(`编号配置（numbering）的 kinds 里没有种类码「AR（审计报告）」：请重跑种子装入审计报告种类后再生成审计报告编号`)
  const width = Number.isInteger(config.sequenceWidth) && (config.sequenceWidth as number) > 0 ? config.sequenceWidth as number : 3
  const prefix = `${chinaYearMonthPart(now)}-${seedValue.auditType}-AR-${seedValue.siteCode}-`
  const numbers = db.select({ name: auditReport.name }).from(auditReport)
    .where(like(auditReport.name, `${prefix}%`)).all().map((r) => r.name)
  const seq = maxSeqOf(numbers, prefix) + 1
  return `${prefix}${String(seq).padStart(width, '0')}`
}
