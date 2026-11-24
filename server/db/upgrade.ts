// 开发库受控升级（里程碑 0 工单 04）。
// 用法：DATABASE_URL=<目标库> npm run db:upgrade；目标正是开发库 data/audit.db 时还须另设 UPGRADE_ALLOW_REAL_DATA=1
//（与种子脚本的 SEED_ALLOW_REAL_DATA 同一口径；须经用户确认后才设置）。两者缺一就不动任何库。
// 步骤：① 判定（结构证据与账本；在临时副本上做，目标库本身不被打开）→ ② 备份（主文件、预写日志、共享内存三个文件
//       复制到带时间戳的目录，附清单）→ ③ 读写打开目标库，一个事务内：基线化 → 应用尚未应用的迁移 → 提交前校验
//       → ④ 打印迁移前后的表数与各表行数。
// 任何一步失败都整体回滚，目标库仍是升级前的内容；需要回到升级前时用备份目录。
// 库已是最新时目标库全程不被打开——一族文件的大小与修改时间都不变——但照样做一遍检查（结构、外键、完整性、账本）
// 并打印结果，有问题以退出码 1 结束——所以它可以当「复核」用：标准命令跑完之后再跑一次本载体。
//
// 与标准命令 npm run db:migrate 的分工：工单 05 修好迁移文件之后，标准命令对带数据的库也能走通（外键保持开启），
// 日常迁移用它即可。本载体多出四样，给不能出错的库用：
// 1. 先备份，再动库。备份是逐个文件复制，期间不持有数据库的读锁：别的进程正在使用这个库时复制可能拿到不一致的一组
//    文件，而「复制前后比对大小与修改时间」只能发现「复制那一刻文件在变」。所以运行前必须停掉所有使用该库的进程；
// 2. 账本不准时顺手基线化；
// 3. 提交前校验：结构与「空库跑完整条迁移链」一致、外键无违例、完整性检查通过、账本正确、存量数据按升级前的列
//    逐行比对没有变化（迁移确实要改数据的，另设 UPGRADE_ALLOW_DATA_CHANGE=1）——任何一项不过都整体回滚。
//    其中外键一项是必要的补位：迁移文件靠「推迟外键检查、结尾清掉计数」走通重建表，数据库引擎在提交时不再替它把关；
// 4. 失败时打印原因（标准命令失败时不打印，直接以退出码 1 结束）。
// 本载体在一个事务里按迁移器同样的方式应用迁移，而不是直接调迁移器：迁移器自己开启和提交事务，包不进外层事务，
// 第 3 条的校验就没法和迁移同进同退。这里用同样的语句切分、同样的散列与时间戳（都取自迁移器自己的 readMigrationFiles），
// 写出的账本行与迁移器写的逐行相同。测试守着这一点，也守着「升级之后再跑迁移器，它发现无事可做」。
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import {
  DB_FILE_SUFFIXES,
  LEDGER_TABLE,
  BaselineRefused,
  buildChainSteps,
  ledgerFor,
  ledgerMatches,
  planBaseline,
  readLedger,
  readMigrationChain,
  structureShape,
  withJudgementCopy,
  writeLedger,
} from './baseline'
import type { BaselinePlan, ChainMigration, ChainStep, LedgerStatus } from './baseline'
import { TargetRefused, requireTargetUrl } from './target-guard'

export const UPGRADE_ALLOW_REAL_DATA = 'UPGRADE_ALLOW_REAL_DATA'
export const UPGRADE_ALLOW_DATA_CHANGE = 'UPGRADE_ALLOW_DATA_CHANGE'
/** 备份根目录的环境变量；不设时用 data/backups（.gitignore 里的 data/ 规则忽略了它，测试守着这一点） */
export const UPGRADE_BACKUP_DIR = 'UPGRADE_BACKUP_DIR'

/** 本入口在目标库防护里的登记：只接文件型数据库（不新建库、不接内存库）；目标是开发库时须另设确认环境变量 */
const UPGRADE_TOOL = {
  name: '升级载体',
  allowEnvName: UPGRADE_ALLOW_REAL_DATA,
  purpose: '确属有意升级开发库',
  fileOnly: true,
}

export type UpgradeOptions = {
  /** 迁移目录；缺省是本仓库的 server/db/migrations */
  migrationsFolder?: string
  /** 备份根目录；每次升级在其下建一个带时间戳的子目录 */
  backupRoot: string
  /** 目标是开发库 data/audit.db 时必须显式置真（命令行入口由 UPGRADE_ALLOW_REAL_DATA=1 转成它） */
  allowRealData?: boolean
  /** 允许迁移改动存量数据；缺省不允许——发现改动就整体回滚 */
  allowDataChange?: boolean
}

export type UpgradeErrorKind = 'refused' | 'failed' | 'unhealthy'
/** refused＝前置条件不满足，目标库没被改动；failed＝升级中途出错，已整体回滚；
 *  unhealthy＝库已是最新、没有做任何改动，但检查（结构、外键、完整性、账本）发现了问题 */
export class UpgradeError extends Error {
  constructor(message: string, readonly kind: UpgradeErrorKind) {
    super(message)
  }
}

type TableSnapshot = { columns: string[]; rows: number; digest: string }

export type UpgradeReport = {
  target: string
  /** up-to-date＝已是最新，什么都没做（但做了一遍检查）；upgraded＝做了升级 */
  status: 'up-to-date' | 'upgraded'
  /** 升级前：结构证据认定的步骤 */
  step: ChainStep
  ledgerStatus: LedgerStatus
  ledgerRowsBefore: number
  /** 基线化是否改写了账本 */
  ledgerRewritten: boolean
  /** 升级前账本里「时间戳对得上、散列对不上」的行号：迁移文件在应用之后被改过的迹象 */
  ledgerDrifted: number[]
  /** 本次应用的迁移名 */
  applied: string[]
  backup: { dir: string; files: string[] } | null
  tablesBefore: string[]
  tablesAfter: string[]
  /** 升级前就有的表：行数前后对比，以及按升级前的列逐行比对的结果 */
  existing: { table: string; rowsBefore: number; rowsAfter: number; dataIntact: boolean }[]
}

export const defaultBackupRoot = (): string => join(import.meta.dirname, '..', '..', 'data', 'backups')

const pad = (n: number): string => String(n).padStart(2, '0')
const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex')

/** 备份：把目标库一族文件复制到「备份根目录/库名-时间戳」。只复制目标库旁边当时存在的文件，不打开任何库。
 *  只复制主文件会漏掉还没写回主文件的内容，所以预写日志与共享内存文件一并复制。
 *  复制前后比对源文件的大小与修改时间、再比对源与副本的内容散列，任何一项对不上就报错（此时目标库尚未改动） */
export function backupDatabaseFiles(target: string, root: string): { dir: string; files: string[] } {
  const now = new Date()
  const name = basename(target)
  const dir = join(resolve(root), `${name.replace(/\.[^.]+$/, '')}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${String(now.getMilliseconds()).padStart(3, '0')}`)
  if (existsSync(dir)) throw new UpgradeError(`备份目录已存在：${dir}`, 'failed')
  mkdirSync(dir, { recursive: true })
  try {
    const files: string[] = []
    for (const suffix of DB_FILE_SUFFIXES) {
      const source = `${target}${suffix}`
      if (!existsSync(source)) continue
      const before = statSync(source)
      copyFileSync(source, join(dir, `${name}${suffix}`))
      const after = statSync(source)
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
        throw new UpgradeError(
          `备份期间目标库文件 ${name}${suffix} 在变化——是否有开发服务器或别的进程正在使用这个库？请先停掉再重试（目标库尚未改动）`,
          'failed',
        )
      }
      if (sha256(readFileSync(source)) !== sha256(readFileSync(join(dir, `${name}${suffix}`)))) {
        throw new UpgradeError(`备份副本与目标库文件 ${name}${suffix} 内容不一致，已中止（目标库尚未改动）`, 'failed')
      }
      files.push(`${name}${suffix}`)
    }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ target, createdAt: now.toISOString(), files }, null, 2))
    return { dir, files }
  } catch (error) {
    // 没备完整就不要留半个备份目录，免得日后被当成可用的备份
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`

/** 业务表清单：不含账本表与数据库内部表（以 sqlite_ 开头） */
const businessTables = (sqlite: Database.Database): string[] =>
  (sqlite.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> ? order by name")
    .all(LEDGER_TABLE) as Array<{ name: string }>).map((r) => r.name)

/** 一个值规范化成文本：带上类型前缀，避免 1 与 '1'、空值与空串混同 */
function canonicalCell(value: unknown): string {
  if (value === null || value === undefined) return 'n'
  if (typeof value === 'number' || typeof value === 'bigint') return `d:${String(value)}`
  if (typeof value === 'string') return `s:${value}`
  if (Buffer.isBuffer(value)) return `b:${value.toString('hex')}`
  return `o:${JSON.stringify(value)}`
}

/** 一张表在给定列上的内容摘要：每行规范化成一行文本，排序后求散列——与行的物理顺序无关，表重建后行号变了也不受影响 */
export function tableDigest(sqlite: Database.Database, table: string, columns: string[]): { rows: number; digest: string } {
  const rows = columns.length
    ? sqlite.prepare(`select ${columns.map(quote).join(', ')} from ${quote(table)}`).raw().all() as unknown[][]
    : []
  const lines = rows.map((row) => row.map(canonicalCell).join('\u0000')).sort()
  return { rows: rows.length, digest: sha256(Buffer.from(lines.join('\u0001'))) }
}

function snapshotTables(sqlite: Database.Database): Map<string, TableSnapshot> {
  const out = new Map<string, TableSnapshot>()
  for (const table of businessTables(sqlite)) {
    const columns = (sqlite.prepare(`pragma table_info(${quote(table)})`).all() as Array<{ name: string }>).map((c) => c.name)
    const { rows, digest } = tableDigest(sqlite, table, columns)
    out.set(table, { columns, rows, digest })
  }
  return out
}

/** 按迁移器同样的方式应用迁移：逐条执行断点标记切出的语句（空块不是语句），再记一行账本（散列与时间戳同迁移器） */
function applyMigrations(sqlite: Database.Database, migrations: ChainMigration[]): void {
  const record = sqlite.prepare(`insert into ${LEDGER_TABLE} (hash, created_at) values (?, ?)`)
  for (const migration of migrations) {
    try {
      for (const statement of migration.sql) {
        if (statement.trim()) sqlite.prepare(statement).run()
      }
    } catch (error) {
      const reason = error instanceof Error ? `${error.message}${'code' in error ? `（${String(error.code)}）` : ''}` : String(error)
      throw new UpgradeError(`迁移 ${migration.tag} 执行失败：${reason}。已整体回滚，目标库仍是升级前的内容`, 'failed')
    }
    record.run(migration.hash, migration.created_at)
  }
}

/** 库的健康检查：结构与迁移链末端一致、外键无违例、完整性检查通过、账本与迁移器生成的一致。
 *  任何一项不过都抛 UpgradeError，kind 由调用方给：升级中途是 failed（随后回滚），库已是最新的复核是 unhealthy。
 *  库文件损坏时，检查语句本身可能直接报错——原样带进报错信息，不当成通过 */
function checkHealth(sqlite: Database.Database, chain: ChainMigration[], steps: ChainStep[], kind: 'failed' | 'unhealthy'): void {
  const lead = kind === 'failed' ? '迁移后' : '库已是最新、没有做任何改动，但'
  const tail = kind === 'failed' ? '，已整体回滚' : ''
  const tailStep = steps[steps.length - 1]
  if (!tailStep) throw new Error('迁移链为空')
  const fail = (message: string): UpgradeError => new UpgradeError(`${lead}${message}${tail}`, kind)
  const attempt = (what: string, run: () => void): void => {
    try {
      run()
    } catch (error) {
      if (error instanceof UpgradeError) throw error
      throw fail(`${what}没能完成：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  attempt('结构核对', () => {
    if (JSON.stringify(structureShape(sqlite)) !== JSON.stringify(tailStep.shape)) {
      throw fail('结构与「空库跑完整条迁移链」的结果不一致')
    }
  })
  attempt('外键检查', () => {
    const violations = sqlite.pragma('foreign_key_check') as unknown[]
    if (violations.length > 0) throw fail(`外键检查发现 ${violations.length} 条违例（如 ${JSON.stringify(violations.slice(0, 3))}）`)
  })
  attempt('完整性检查', () => {
    const integrity = String(sqlite.pragma('integrity_check', { simple: true }))
    if (integrity !== 'ok') throw fail(`完整性检查未通过：${integrity}`)
  })
  attempt('账本核对', () => {
    if (!ledgerMatches(readLedger(sqlite) ?? [], ledgerFor(chain, chain.length))) {
      throw fail('账本与迁移器自己生成的不一致')
    }
  })
}

/** 存量数据核对（在事务内调用，紧随健康检查）：升级前就有的表，按升级前的列逐行比对；
 *  不允许改动而有变化就抛错，由调用方回滚 */
function verifyExistingData(sqlite: Database.Database, before: Map<string, TableSnapshot>, allowDataChange: boolean): UpgradeReport['existing'] {
  const existing: UpgradeReport['existing'] = []
  const changed: string[] = []
  const present = new Set(businessTables(sqlite))
  for (const [table, snapshot] of before) {
    const columnsNow = present.has(table)
      ? new Set((sqlite.prepare(`pragma table_info(${quote(table)})`).all() as Array<{ name: string }>).map((c) => c.name))
      : new Set<string>()
    const comparable = snapshot.columns.every((c) => columnsNow.has(c))
    const after = comparable ? tableDigest(sqlite, table, snapshot.columns) : null
    const dataIntact = after !== null && after.digest === snapshot.digest
    if (!dataIntact) {
      changed.push(comparable ? `${table}（${snapshot.rows} 行 → ${after?.rows ?? '?'} 行，或内容有变）` : `${table}（表或列被迁移删除）`)
    }
    existing.push({ table, rowsBefore: snapshot.rows, rowsAfter: after?.rows ?? 0, dataIntact })
  }
  if (changed.length > 0 && !allowDataChange) {
    throw new UpgradeError(
      `迁移改动了存量数据：${changed.join('；')}。如属迁移有意为之，另设 ${UPGRADE_ALLOW_DATA_CHANGE}=1 后重试。已整体回滚`,
      'failed',
    )
  }
  return existing
}

/** 判定阶段的结论：库已是最新（报告已备好，目标库不必再打开），或有事可做（带上方案、升级前的表清单与取样） */
type Judgement =
  | { kind: 'up-to-date'; report: Omit<UpgradeReport, 'target'> }
  | { kind: 'pending'; plan: BaselinePlan; tablesBefore: string[]; before: Map<string, TableSnapshot> }

/** 判定（在副本的连接上跑，全是读操作）：目标库停在哪一步、账本是什么状态。已是最新就把检查做完、报告备好。
 *  结构判不出时抛 BaselineRefused，由 upgradeDatabase 换成 UpgradeError（kind＝refused） */
function judge(sqlite: Database.Database, chain: ChainMigration[], steps: ChainStep[], migrationsFolder: string): Judgement {
  const plan = planBaseline(sqlite, migrationsFolder)
  const tablesBefore = businessTables(sqlite)
  const base = { step: plan.step, ledgerStatus: plan.ledgerStatus, ledgerRowsBefore: plan.ledgerBefore.length, ledgerDrifted: plan.drifted }
  if (plan.pending.length === 0 && plan.ledgerStatus === 'match') {
    // 已是最新：不动库，但把检查做完——标准命令迁移过的库正是靠这一步补上提交时没做的外键把关
    checkHealth(sqlite, chain, steps, 'unhealthy')
    return {
      kind: 'up-to-date',
      report: { ...base, status: 'up-to-date', ledgerRewritten: false, applied: [], backup: null, tablesBefore, tablesAfter: tablesBefore, existing: [] },
    }
  }
  return { kind: 'pending', plan, tablesBefore, before: snapshotTables(sqlite) }
}

/** 升级一个库：判定 → 备份 → 读写打开，一个事务内基线化、应用未应用的迁移、提交前校验。
 *  判定阶段只在副本上打开目标库（见 baseline.ts 的 withJudgementCopy）：目标库不存在、目标是开发库而未经确认、
 *  结构判不出、复制期间目标库文件在变，都抛 UpgradeError（kind＝refused）；库已是最新时返回 status＝up-to-date。
 *  这两种情况目标库全程不被打开。
 *  库已是最新时照样做一遍检查；检查发现问题抛 UpgradeError（kind＝unhealthy），同样没有改动任何东西 */
export function upgradeDatabase(url: string, options: UpgradeOptions): UpgradeReport {
  try {
    requireTargetUrl(url, options.allowRealData ?? false, UPGRADE_TOOL)
  } catch (error) {
    if (error instanceof TargetRefused) throw new UpgradeError(error.message, 'refused')
    throw error
  }
  const target = resolve(url)
  if (!existsSync(target)) throw new UpgradeError(`目标库不存在：${target}（本工具不新建数据库）`, 'refused')
  const migrationsFolder = options.migrationsFolder ?? join(import.meta.dirname, 'migrations')
  const chain = readMigrationChain(migrationsFolder)
  const steps = buildChainSteps(chain)
  let judged: Judgement
  try {
    judged = withJudgementCopy(target, (copy) => judge(copy, chain, steps, migrationsFolder))
  } catch (error) {
    if (error instanceof BaselineRefused) throw new UpgradeError(error.message, 'refused')
    throw error
  }
  if (judged.kind === 'up-to-date') return { ...judged.report, target }

  // 有事可做。判定与取样来自刚才那份副本：副本与写入之间库若被别的进程改过，提交前校验（结构、账本、存量数据按升级前
  // 的列逐行比对）会不过而整体回滚
  const backup = backupDatabaseFiles(target, options.backupRoot)
  const sqlite = new Database(target, { fileMustExist: true })
  try {
    const { plan, tablesBefore, before } = judged
    let existing: UpgradeReport['existing']
    try {
      existing = sqlite.transaction(() => {
        if (plan.ledgerStatus !== 'match') writeLedger(sqlite, plan.ledgerExpected)
        applyMigrations(sqlite, chain.slice(plan.step.index))
        checkHealth(sqlite, chain, steps, 'failed')
        return verifyExistingData(sqlite, before, options.allowDataChange ?? false)
      })()
    } catch (error) {
      // 走到这里时目标库已经整体回滚：语句失败、提交前校验不过、提交本身被数据库拒绝，都算；升级前的备份仍在
      const reason = error instanceof UpgradeError
        ? error.message
        : `升级失败：${error instanceof Error ? error.message : String(error)}；已整体回滚，目标库仍是升级前的内容`
      throw new UpgradeError(`${reason}。升级前的备份在 ${backup.dir}（目标库已回滚，通常用不到它）`, 'failed')
    }
    return {
      target,
      step: plan.step,
      ledgerStatus: plan.ledgerStatus,
      ledgerRowsBefore: plan.ledgerBefore.length,
      ledgerDrifted: plan.drifted,
      status: 'upgraded',
      ledgerRewritten: plan.ledgerStatus !== 'match',
      applied: plan.pending,
      backup,
      tablesBefore,
      tablesAfter: businessTables(sqlite),
      existing,
    }
  } finally {
    sqlite.close()
  }
}

/** 检查结果的文字（两种场合打印的是同一组检查，措辞前缀不同） */
const HEALTH_TEXT = '结构与「空库跑完整条迁移链」一致；外键检查无违例；完整性检查通过；账本与迁移器生成的一致'

/** 命令行输出：结构证据与账本现状、迁移前后的表数与各表行数、校验结果，以及回退办法 */
export function formatReport(report: UpgradeReport): string[] {
  const stepText = report.step.index === 0 ? '空库' : `第 ${report.step.index} 步（已应用 ${report.step.index} 个迁移，最后一个是 ${report.step.tag}）`
  const ledgerText = report.ledgerStatus === 'missing'
    ? '没有账本表'
    : report.ledgerStatus === 'match' ? `账本 ${report.ledgerRowsBefore} 行，与迁移器生成的一致` : `账本 ${report.ledgerRowsBefore} 行，但与迁移器生成的不一致`
  const lines = [
    `目标库：${report.target}`,
    `结构证据：与迁移链${stepText}的结构一致；业务表 ${report.tablesBefore.length} 张`,
    ledgerText,
  ]
  if (report.status === 'up-to-date') {
    lines.push('迁移已全部应用、账本正确：已是最新，没有做任何改动。')
    lines.push(`检查结果（全部通过）：${HEALTH_TEXT}。`)
    return lines
  }
  lines.push(`备份目录：${report.backup?.dir ?? ''}（${report.backup?.files.join('、') ?? ''}）`)
  const drift = report.ledgerDrifted.length
    ? `（原账本第 ${report.ledgerDrifted.join('、')} 行的散列与当前迁移文件不同：文件在应用之后被改过，已按当前文件改写）`
    : ''
  lines.push(`基线化：${report.ledgerRewritten ? `账本已补成与迁移器生成的一致${drift}` : '账本本来就一致，未动'}`)
  lines.push(report.applied.length
    ? `本次应用的迁移（${report.applied.length} 个）：${report.applied.join('、')}`
    : '本次应用的迁移：无（库已是最新，只补齐了账本）')
  lines.push(`表数：${report.tablesBefore.length} → ${report.tablesAfter.length}`)
  for (const row of report.existing) {
    lines.push(`  存量表 ${row.table}：${row.rowsBefore} 行 → ${row.rowsAfter} 行，按升级前的列逐行比对${row.dataIntact ? '一致' : '有变化'}`)
  }
  const fresh = report.tablesAfter.filter((t) => !report.tablesBefore.includes(t))
  lines.push(`  新增 ${fresh.length} 张表：${fresh.join('、') || '无'}`)
  lines.push(`提交前校验通过：${HEALTH_TEXT}`)
  const backupFiles = report.backup?.files.join('、') ?? ''
  lines.push(
    `回退办法（需要回到升级前时）：先停掉所有使用该库的进程；把目标位置的 ${report.target}、${report.target}-wal、` +
      `${report.target}-shm（存在哪几个就哪几个）全部移到别处——必须先移走，残留的预写日志会盖到恢复回去的主文件上；` +
      `再把备份目录里的文件（${backupFiles}）复制回目标位置。`,
  )
  return lines
}

/** 命令行入口（npm run db:upgrade）：前置条件不满足时只打印原因并以退出码 2 结束，不动任何库；
 *  升级失败（已回滚）与「已是最新但检查发现问题」都以退出码 1 结束 */
function main(): void {
  const allowRealData = process.env[UPGRADE_ALLOW_REAL_DATA] === '1'
  try {
    const url = requireTargetUrl(process.env.DATABASE_URL, allowRealData, UPGRADE_TOOL)
    const report = upgradeDatabase(url, {
      backupRoot: process.env[UPGRADE_BACKUP_DIR] || defaultBackupRoot(),
      allowRealData,
      allowDataChange: process.env[UPGRADE_ALLOW_DATA_CHANGE] === '1',
    })
    for (const line of formatReport(report)) console.log(line)
    if (report.applied.length > 0) console.log('升级完成。')
    else if (report.status === 'upgraded') console.log('账本已补齐，没有需要应用的迁移。')
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = error instanceof TargetRefused || (error instanceof UpgradeError && error.kind === 'refused') ? 2 : 1
  }
}

// 仅被直接执行时运行；被测试或应用导入时不触发
const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href.toLowerCase() : ''
if (entry === import.meta.url.toLowerCase()) main()
