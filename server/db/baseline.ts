// 迁移账本基线化（里程碑 0 工单 04）。
// 用途：给「结构停在迁移链某一步、账本缺失或不准」的库，把账本行补成与迁移器自己生成的一致（散列与时间戳逐行相同），
// 让之后的迁移只应用尚未应用的那些。只改账本表 `__drizzle_migrations`，不改任何表结构、不动业务数据。
// 判定依据是结构证据，不是账本：在空库上用迁移器自己的实现逐步跑迁移链，取每一步的结构指纹（表、列、索引、外键、
// 检查约束）与目标库比对；恰好等于其中一步才继续。对不上——不属于任何一步、比链尾还多出东西、或链上有两步结构
// 完全相同而分不清——就明确拒绝并说明原因，不猜。
// 复跑安全：账本已经一致时什么都不写；重复执行结果不变。
// 账本的真实形态（2026-11-24 在开发库副本上实测，见工单 04）：表由迁移器建立，`id` 列的类型写作 `SERIAL`（迁移器
// 建账本表时用的列类型名）——在 SQLite（嵌入式单文件数据库）里它不是自增类型，迁移器插行时不给 `id`，所以 `id`
// 全是空值，属正常现象。迁移器只读 `created_at` 最大的那一行来决定从哪个迁移继续，不看 `id`，也不核对散列。
// 散列是按当前迁移文件现算的（取自迁移器自己的 readMigrationFiles），没有写死的值：迁移文件改了，这里认的散列跟着变。
// 安全：命令行入口只认显式的 DATABASE_URL，不默认指向开发库 data/audit.db；目标正是开发库时还须另设
// BASELINE_ALLOW_REAL_DATA=1 才执行（与种子脚本的 SEED_ALLOW_REAL_DATA 同一口径；须经用户确认后才设置）。
// 命令行入口分两个阶段：判定阶段只在临时副本上打开目标库（见 withJudgementCopy），账本已经一致时到此为止、
// 目标库全程不被打开；确有东西要写，才读写打开目标库。
// 给真实开发库升级请用 upgrade.ts（先备份、再基线化、再迁移、提交前校验），本入口用于只想修账本、不迁移的场合。
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { BetterSQLiteSession } from 'drizzle-orm/better-sqlite3/session'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import type { MigrationMeta } from 'drizzle-orm/migrator'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { TargetRefused, requireTargetUrl } from './target-guard'

export const LEDGER_TABLE = '__drizzle_migrations'

/** 账本表的建表语句：与迁移器（Drizzle（对象关系映射工具）的 SQLiteSyncDialect.migrate）用的逐字相同，连缩进都一样，
 *  这样基线化建出来的账本表与迁移器自己建的没有差别（测试逐字比对库里存下来的建表语句） */
const LEDGER_TABLE_DDL = `
			CREATE TABLE IF NOT EXISTS "${LEDGER_TABLE}" (
				id SERIAL PRIMARY KEY,
				hash text NOT NULL,
				created_at numeric
			)
		`

/** 迁移链上的一个迁移：迁移名取自账本日志；散列、时间戳与语句切分取自迁移器自己的读法，保证与它写进账本的值一致 */
export type ChainMigration = { tag: string; hash: string; created_at: number; sql: string[] }

/** 迁移链上的一步：index 个迁移已应用（0 = 空库），此时的结构指纹是 shape */
export type ChainStep = { index: number; tag: string | null; shape: StructureShape }

export type LedgerRow = { hash: string; created_at: number }
export type LedgerStatus = 'missing' | 'match' | 'mismatch'

export type BaselinePlan = {
  /** 结构证据认定的步骤 */
  step: ChainStep
  ledgerStatus: LedgerStatus
  /** 当前账本行（账本表缺失时为空数组） */
  ledgerBefore: LedgerRow[]
  /** 截至该步骤应有的账本行（与迁移器自己生成的逐行一致） */
  ledgerExpected: LedgerRow[]
  /** 原账本里「时间戳对得上、散列对不上」的行号（从 1 数）：说明迁移文件在应用之后被改过——换行符变了也会这样 */
  drifted: number[]
  /** 尚未应用的迁移名 */
  pending: string[]
}

/** 拒绝基线化：目标库不是「停在迁移链某一步」的库。此时不改库。
 *  「目标库不合格」的判定（没给地址、是开发库而未确认）在 target-guard.ts，同属这一类拒绝 */
export class BaselineRefused extends TargetRefused {}

type ColumnInfo = { name: string; type: string; notnull: number; dflt_value: unknown; pk: number }
type IndexInfo = { name: string; unique: number; origin: string }
type ForeignKeyInfo = { table: string; from: string; to: string; on_update: string; on_delete: string }
type ObjectInfo = { type: string; name: string; sql: string | null }

export type TableShape = {
  columns: Record<string, string>
  /** 手工建的索引：规范化后的建索引语句 */
  indexes: string[]
  /** 表约束自带的索引（主键、唯一约束）：列与是否唯一 */
  autoIndexes: string[]
  foreignKeys: string[]
  /** 检查约束：规范化后的表达式 */
  checks: string[]
}
export type StructureShape = { tables: Record<string, TableShape>; others: string[] }

/** 语句文本的规范化：统一大小写与三种引号、压掉多余空白——同一结构的不同写法应得到同一指纹 */
const normalizeSql = (text: string): string =>
  text.replace(/["`]/g, "'").toLowerCase().replace(/\s+/g, ' ').replace(/\s*([(),])\s*/g, '$1').trim()

/** 列默认值的规范化：布尔字面量与 0/1 等价（与结构对拍测试同一口径） */
const normalizeDefault = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  const s = normalizeSql(String(value)).replace(/^'(.*)'$/, '$1')
  return s === 'false' ? '0' : s === 'true' ? '1' : s
}

const sorted = (items: string[]): string[] => [...items].sort()

/** 从建表语句里取出每条检查约束括号内的原文：括号配平，跳过字符串与带引号的标识符 */
function checkExpressions(ddl: string): string[] {
  const out: string[] = []
  const opener = /\bcheck\s*\(/gi
  for (let match = opener.exec(ddl); match; match = opener.exec(ddl)) {
    let depth = 1
    let i = match.index + match[0].length
    while (i < ddl.length && depth > 0) {
      const ch = ddl[i]
      if (ch === undefined) break
      if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
        const close = ch === '[' ? ']' : ch
        i += 1
        while (i < ddl.length && ddl[i] !== close) i += 1
      } else if (ch === '(') depth += 1
      else if (ch === ')') depth -= 1
      i += 1
    }
    out.push(normalizeSql(ddl.slice(match.index, i)))
  }
  return sorted(out)
}

/** 目标库的结构指纹：不含账本表与数据库内部表（以 sqlite_ 开头） */
export function structureShape(sqlite: Database.Database): StructureShape {
  const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
  const objects = sqlite.prepare(
    `select type, name, sql from sqlite_master where name not like 'sqlite_%' and name <> ? order by name`,
  ).all(LEDGER_TABLE) as ObjectInfo[]
  const tables: Record<string, TableShape> = {}
  for (const table of objects.filter((o) => o.type === 'table')) {
    const columns: Record<string, string> = {}
    for (const c of sqlite.prepare(`pragma table_info(${quote(table.name)})`).all() as ColumnInfo[]) {
      // SQLite（嵌入式单文件数据库）的主键列隐式非空：与显式 NOT NULL（非空）语义等价，按非空计
      columns[c.name] = `${c.type.toLowerCase()}|notnull=${c.pk ? 1 : c.notnull}|pk=${c.pk}|default=${normalizeDefault(c.dflt_value)}`
    }
    const indexes: string[] = []
    const autoIndexes: string[] = []
    const ddl = table.sql ?? ''
    for (const index of sqlite.prepare(`pragma index_list(${quote(table.name)})`).all() as IndexInfo[]) {
      const cols = (sqlite.prepare(`pragma index_info(${quote(index.name)})`).all() as Array<{ seqno: number; name: string | null }>)
        .sort((a, b) => a.seqno - b.seqno).map((c) => c.name ?? '?')
      if (index.origin === 'c') {
        const created = objects.find((o) => o.type === 'index' && o.name === index.name)
        indexes.push(normalizeSql(created?.sql ?? `on(${cols.join(',')})`))
      } else if (index.unique) {
        autoIndexes.push(`unique(${cols.join(',')})`)
      }
    }
    const foreignKeys = (sqlite.prepare(`pragma foreign_key_list(${quote(table.name)})`).all() as ForeignKeyInfo[])
      .map((f) => `${f.table}(${f.from}->${f.to}) on_update=${f.on_update} on_delete=${f.on_delete}`)
    tables[table.name] = {
      columns,
      indexes: sorted(indexes),
      autoIndexes: sorted(autoIndexes),
      foreignKeys: sorted(foreignKeys),
      checks: checkExpressions(ddl),
    }
  }
  const others = objects.filter((o) => o.type !== 'table' && o.type !== 'index')
    .map((o) => `${o.type} ${normalizeSql(o.sql ?? '')}`)
  return { tables, others: sorted(others) }
}

const sameShape = (a: StructureShape, b: StructureShape): boolean => JSON.stringify(a) === JSON.stringify(b)

/** 目标比参照多出的对象（表、列、索引、外键、检查约束），用于说明「比链尾还多出东西」 */
function extrasOf(target: StructureShape, reference: StructureShape): string[] {
  const out: string[] = []
  for (const name of Object.keys(target.tables).filter((n) => !(n in reference.tables))) out.push(`表 ${name}`)
  if (target.others.some((o) => !reference.others.includes(o))) out.push('迁移链上没有的视图或触发器')
  for (const [name, t] of Object.entries(target.tables)) {
    const r = reference.tables[name]
    if (!r) continue
    for (const c of Object.keys(t.columns).filter((k) => !(k in r.columns))) out.push(`表 ${name} 的列 ${c}`)
    for (const i of t.indexes.filter((x) => !r.indexes.includes(x))) out.push(`表 ${name} 的索引 ${i}`)
    for (const i of t.autoIndexes.filter((x) => !r.autoIndexes.includes(x))) out.push(`表 ${name} 的唯一约束 ${i}`)
    for (const f of t.foreignKeys.filter((x) => !r.foreignKeys.includes(x))) out.push(`表 ${name} 的外键 ${f}`)
    for (const c of t.checks.filter((x) => !r.checks.includes(x))) out.push(`表 ${name} 的检查约束 ${c}`)
  }
  return out
}

/** 目标与某一步的全部差异（多出与缺少两个方向），用于说明「不属于任何一步」 */
function diffAgainst(target: StructureShape, reference: StructureShape): string[] {
  const missing = extrasOf(reference, target).map((x) => `缺${x}`)
  return [...extrasOf(target, reference), ...missing].sort()
}

/** 读迁移链：账本日志给出迁移名与顺序，迁移器自己的 readMigrationFiles 给出散列、时间戳与语句切分 */
export function readMigrationChain(migrationsFolder: string): ChainMigration[] {
  const metas: MigrationMeta[] = readMigrationFiles({ migrationsFolder })
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ tag: string }>
  }
  if (journal.entries.length !== metas.length) throw new Error('账本日志的条目数与迁移文件数不一致')
  return metas.map((meta, i) => ({
    tag: journal.entries[i]?.tag ?? meta.hash,
    hash: meta.hash,
    created_at: meta.folderMillis,
    sql: meta.sql,
  }))
}

const stepCache = new Map<string, ChainStep[]>()

/** 空库上逐步跑迁移链，得到每一步的结构指纹。逐步应用调用的是迁移器自己的实现 SQLiteSyncDialect.migrate——
 *  这正是公开入口 migrate() 内部做的事，只是每次只把链的前一段交给它。连接保持默认设置（外键开启） */
export function buildChainSteps(chain: ChainMigration[]): ChainStep[] {
  const cacheKey = chain.map((m) => `${m.tag}:${m.hash}`).join('|')
  const cached = stepCache.get(cacheKey)
  if (cached) return cached
  const sqlite = new Database(':memory:')
  try {
    const dialect = new SQLiteSyncDialect()
    const session = new BetterSQLiteSession(sqlite, dialect, undefined)
    const steps: ChainStep[] = [{ index: 0, tag: null, shape: structureShape(sqlite) }]
    for (let i = 1; i <= chain.length; i += 1) {
      const upto = chain.slice(0, i)
      const last = upto[i - 1]
      try {
        dialect.migrate(
          upto.map((m): MigrationMeta => ({ sql: m.sql, folderMillis: m.created_at, hash: m.hash, bps: true })),
          session,
          undefined,
        )
      } catch (error) {
        throw new Error(`迁移链在空库上逐步应用时失败于 ${last?.tag ?? `第 ${i} 步`}：${error instanceof Error ? error.message : String(error)}`)
      }
      steps.push({ index: i, tag: last?.tag ?? null, shape: structureShape(sqlite) })
    }
    stepCache.set(cacheKey, steps)
    return steps
  } finally {
    sqlite.close()
  }
}

const stepLabel = (step: ChainStep): string =>
  step.index === 0 ? '第 0 步（空库，一个迁移都没应用）' : `第 ${step.index} 步（已应用 ${step.index} 个迁移，最后一个是 ${step.tag}）`

/** 靠结构证据判定目标库停在迁移链的哪一步；判不出就拒绝 */
export function detectChainStep(target: StructureShape, steps: ChainStep[]): ChainStep {
  const matches = steps.filter((s) => sameShape(s.shape, target))
  if (matches.length > 1) {
    throw new BaselineRefused(
      `无法判定目标库停在哪一步：迁移链上有 ${matches.length} 步的结构完全相同（${matches.map(stepLabel).join('；')}），` +
      '只凭结构证据分不清。本工具不替用户猜测，请人工确认后处理',
    )
  }
  const [only] = matches
  if (only) return only
  const tail = steps[steps.length - 1]
  if (!tail) throw new Error('迁移链为空')
  const extras = extrasOf(target, tail.shape)
  if (extras.length > 0) {
    throw new BaselineRefused(
      `拒绝：目标库有迁移链上没有的对象（比迁移链末端还新，或不是经这条迁移链建立的）：\n  ${extras.join('\n  ')}`,
    )
  }
  // 找最接近的一步（差异条数最少），把差异列出来
  const closest = steps.map((s) => ({ step: s, diff: diffAgainst(target, s.shape) })).sort((a, b) => a.diff.length - b.diff.length)[0]
  const diff = closest?.diff ?? []
  throw new BaselineRefused(
    `拒绝：目标库结构不属于迁移链上任何一步。最接近${closest ? stepLabel(closest.step) : ''}，差异 ${diff.length} 处` +
      `（多出＝目标库有而链上没有，缺＝链上有而目标库没有）：\n  ${diff.slice(0, 40).join('\n  ')}${diff.length > 40 ? `\n  ……另有 ${diff.length - 40} 处` : ''}`,
  )
}

/** 读账本：账本表不存在返回 null；表在但列与迁移器生成的不同则拒绝（不猜它是什么）。
 *  created_at 不是数值（空值、空串等）记成 NaN（非数），永远判为与期望不一致 */
export function readLedger(sqlite: Database.Database): LedgerRow[] | null {
  const exists = sqlite.prepare('select 1 from sqlite_master where type = ? and name = ?').get('table', LEDGER_TABLE)
  if (!exists) return null
  const columns = (sqlite.prepare(`pragma table_info(${LEDGER_TABLE})`).all() as ColumnInfo[]).map((c) => c.name)
  if (!columns.includes('hash') || !columns.includes('created_at')) {
    throw new BaselineRefused(`拒绝：账本表 ${LEDGER_TABLE} 的列与迁移器生成的不同（缺 hash 或 created_at）：${columns.join('、') || '（无列）'}`)
  }
  return (sqlite.prepare(`select hash, created_at from ${LEDGER_TABLE} order by rowid`).all() as Array<{ hash: unknown; created_at: unknown }>)
    .map((row) => ({ hash: String(row.hash), created_at: typeof row.created_at === 'number' ? row.created_at : Number.NaN }))
}

/** 截至某一步应有的账本行：就是迁移器依次应用这些迁移时写下的（散列，时间戳取账本日志里的 when） */
export const ledgerFor = (chain: ChainMigration[], stepIndex: number): LedgerRow[] =>
  chain.slice(0, stepIndex).map((m) => ({ hash: m.hash, created_at: m.created_at }))

/** 账本是否与期望逐行一致（行数、每行的散列与时间戳都相同） */
export const ledgerMatches = (actual: LedgerRow[], expected: LedgerRow[]): boolean =>
  actual.length === expected.length && actual.every((row, i) => row.hash === expected[i]?.hash && row.created_at === expected[i]?.created_at)

/** 只读地给出基线化方案：目标库停在哪一步、账本是什么状态、还有哪些迁移没应用。不改库 */
export function planBaseline(sqlite: Database.Database, migrationsFolder: string): BaselinePlan {
  const chain = readMigrationChain(migrationsFolder)
  const steps = buildChainSteps(chain)
  const step = detectChainStep(structureShape(sqlite), steps)
  const ledgerBefore = readLedger(sqlite)
  const ledgerExpected = ledgerFor(chain, step.index)
  return {
    step,
    ledgerStatus: ledgerBefore === null ? 'missing' : ledgerMatches(ledgerBefore, ledgerExpected) ? 'match' : 'mismatch',
    ledgerBefore: ledgerBefore ?? [],
    ledgerExpected,
    drifted: (ledgerBefore ?? []).flatMap((row, i) =>
      row.created_at === ledgerExpected[i]?.created_at && row.hash !== ledgerExpected[i]?.hash ? [i + 1] : []),
    pending: chain.slice(step.index).map((m) => m.tag),
  }
}

/** 把账本改成给定的行（账本表不存在就按迁移器的建表语句建）。调用方负责事务 */
export function writeLedger(sqlite: Database.Database, rows: LedgerRow[]): void {
  sqlite.exec(LEDGER_TABLE_DDL)
  sqlite.prepare(`delete from ${LEDGER_TABLE}`).run()
  const insert = sqlite.prepare(`insert into ${LEDGER_TABLE} (hash, created_at) values (?, ?)`)
  for (const row of rows) insert.run(row.hash, row.created_at)
}

export type BaselineResult = { plan: BaselinePlan; changed: boolean }

/** 基线化：账本与结构证据不一致时，把它补成与迁移器自己生成的一致；已一致时不写任何东西。可重复执行 */
export function baselineDatabase(sqlite: Database.Database, migrationsFolder: string): BaselineResult {
  const plan = planBaseline(sqlite, migrationsFolder)
  if (plan.ledgerStatus === 'match') return { plan, changed: false }
  sqlite.transaction(() => writeLedger(sqlite, plan.ledgerExpected))()
  return { plan, changed: true }
}

/** 数据库一族文件的后缀：主文件、预写日志、共享内存 */
export const DB_FILE_SUFFIXES = ['', '-wal', '-shm']

/** 判定阶段打开的是副本，不是目标库：把目标库一族文件（主文件、预写日志、共享内存，存在哪几个复制哪几个）复制到
 *  系统临时目录里的专属目录，在副本上打开交给回调，用完删除副本——目标库本身全程不被打开，一族文件的大小与修改时间
 *  都不变，「无需基线化／已是最新，没有做任何改动」在文件层面才成立。
 *  为什么不直接在目标库上只读打开（2026-11-24 在开发库副本上实测，数据库引擎 3.49.2、Windows）：
 *  - 读写打开：关闭时把预写日志检查点写回主文件，并删掉预写日志与共享内存两个文件；
 *  - 只读打开：主文件与预写日志不动，但带预写日志的库，共享内存文件的修改时间会变（内容不变）；
 *    预写日志模式下已干净关闭的库（没有旁文件），会被新建出预写日志与共享内存两个文件并留在那里；
 *  - 只读再加独占锁：直接报磁盘输入输出错误，读不了。
 *  只有在副本上开才能两样都避免。副本用读写方式打开：副本用完即删，怎么开都动不到目标库；而只读打不开
 *  「带着没回滚完的回滚日志」的库（实测报只读、需要回滚），读写打开能在副本上先把日志回滚完，判定结果才与之后
 *  读写打开目标库时看到的一致。
 *  复制不持有数据库的读锁：期间目标库文件在变（有进程正在使用这个库）就拒绝——与备份同一个前提，运行前先停掉
 *  所有使用该库的进程。副本目录以 audit-db-judge- 开头；进程被强杀时可能留下一个，可以直接删 */
export function withJudgementCopy<T>(target: string, fn: (sqlite: Database.Database) => T): T {
  const scratch = mkdtempSync(join(tmpdir(), 'audit-db-judge-'))
  try {
    const name = basename(target)
    for (const suffix of DB_FILE_SUFFIXES) {
      const source = `${target}${suffix}`
      if (!existsSync(source)) continue
      const before = statSync(source)
      copyFileSync(source, join(scratch, `${name}${suffix}`))
      const after = statSync(source)
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
        throw new BaselineRefused(
          `复制目标库文件 ${name}${suffix} 期间它在变化——是否有开发服务器或别的进程正在使用这个库？请先停掉再重试（目标库尚未改动）`,
        )
      }
    }
    const sqlite = new Database(join(scratch, name), { fileMustExist: true })
    try {
      return fn(sqlite)
    } finally {
      sqlite.close()
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

export const BASELINE_ALLOW_REAL_DATA = 'BASELINE_ALLOW_REAL_DATA'

/** 本入口在目标库防护里的登记：只接文件型数据库（不新建库、不接内存库）；目标是开发库时须另设确认环境变量 */
const BASELINE_TOOL = {
  name: '基线化入口',
  allowEnvName: BASELINE_ALLOW_REAL_DATA,
  purpose: '确属有意处理开发库的账本',
  fileOnly: true,
}

/** 打印基线化方案（命令行输出） */
export function describePlan(plan: BaselinePlan): string[] {
  const ledger = plan.ledgerStatus === 'missing'
    ? '账本：没有账本表（缺失）'
    : plan.ledgerStatus === 'match'
      ? `账本：已有 ${plan.ledgerBefore.length} 行，与迁移器生成的一致`
      : `账本：有 ${plan.ledgerBefore.length} 行，但与迁移器生成的不一致`
  const drift = plan.drifted.length
    ? [`注意：原账本第 ${plan.drifted.join('、')} 行的时间戳与迁移链对得上、散列却对不上——迁移文件在应用之后被改过（换行符变了也会这样）`]
    : []
  return [
    `结构证据：与迁移链${stepLabel(plan.step)}的结构一致`,
    ledger,
    `截至这一步应有的账本：${plan.ledgerExpected.length} 行`,
    ...drift,
    `尚未应用的迁移（${plan.pending.length} 个）${plan.pending.length ? `：${plan.pending.join('、')}` : '——已经是最新'}`,
  ]
}

/** 命令行入口（npm run db:baseline）：目标库不合格（没给地址、是开发库而未确认、库不存在、结构判不出）时只打印原因
 *  并以退出码 2 结束，不动任何库；其余失败退出码 1 */
function main(): void {
  try {
    const url = requireTargetUrl(process.env.DATABASE_URL, process.env[BASELINE_ALLOW_REAL_DATA] === '1', BASELINE_TOOL)
    const target = resolve(url)
    if (!existsSync(target)) throw new BaselineRefused(`目标库不存在：${target}（本工具不新建数据库）`)
    const migrationsFolder = join(import.meta.dirname, 'migrations')
    // 判定阶段只在副本上打开；账本已经一致就到此为止，目标库全程不被打开
    const judged = withJudgementCopy(target, (copy) => planBaseline(copy, migrationsFolder))
    console.log(`目标库：${target}`)
    for (const line of describePlan(judged)) console.log(line)
    let changed = false
    if (judged.ledgerStatus !== 'match') {
      // 确有东西要写才读写打开目标库；写之前按当时的情况再判一次（baselineDatabase 自己判），以当时为准
      const sqlite = new Database(target, { fileMustExist: true })
      try {
        changed = baselineDatabase(sqlite, migrationsFolder).changed
      } finally {
        sqlite.close()
      }
    }
    console.log(changed
      ? `基线化完成：账本已补成 ${judged.ledgerExpected.length} 行（散列与时间戳与迁移器自己生成的逐行一致）；表结构与业务数据未动`
      : '账本已经一致，无需基线化：未写任何东西')
    console.log(judged.pending.length
      ? '接下来用 npm run db:upgrade 应用尚未应用的迁移（它会先备份）'
      : '没有待应用的迁移。')
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = error instanceof TargetRefused ? 2 : 1
  }
}

// 仅被直接执行时运行；被测试或应用导入时不触发
const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href.toLowerCase() : ''
if (entry === import.meta.url.toLowerCase()) main()
