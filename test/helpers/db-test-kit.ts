// 测试辅助：数据库夹具、子进程与只读比对，供迁移、账本基线化、升级载体的测试文件共用。
// - 夹具：用迁移器自己的实现把迁移链应用到指定步数；在临时目录里写自造的迁移链。
// - 子进程：用仓库自带的运行器跑脚本或 drizzle-kit 命令行，目标库只经 DATABASE_URL 给出。
// - 比对：不靠被测工具自己的函数下结论——按列取值、排序后逐行比对，直接查账本表，比建表语句原文。
// - 参照物：迁移器（公开入口 migrate）在空库上跑完整条迁移链的产物。
// 这里不碰任何真实数据：库由调用方给路径（内存库或测试专属的临时目录）。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { BetterSQLiteSession } from 'drizzle-orm/better-sqlite3/session'
import type { MigrationMeta } from 'drizzle-orm/migrator'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { expect } from 'vitest'
import type { ChainMigration } from '../../server/db/baseline'
import { isRealDataDbPath } from '../../server/db/target-guard'
import { createTestIsolation } from './test-isolation'

export const repoRoot = join(import.meta.dirname, '..', '..')
export const LEDGER = '__drizzle_migrations'
/** 开发库停在的迁移（2026-11-24 在副本上实测：账本六行，结构是 0000—0005 应用完的样子） */
export const DEV_STEP_TAG = '0005_sudden_pestilence'

/** 一个文件内容的散列（用来断言「文件没被改动」） */
export const sha256Of = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

/** 取值不存在就报错（测试夹具缺了东西时给出明确原因，而不是之后某处莫名的空值） */
export function must<T>(value: T | undefined | null, what = '测试要用的值'): T {
  if (value === undefined || value === null) throw new Error(`测试夹具不完整：${what}`)
  return value
}

// —————————————————— 临时目录与真实数据守卫 ——————————————————

let areaCount = 0

/** 测试专属的临时根目录（建在系统临时目录下）：workDir 给每个用例一个专属子目录；cleanup 在 afterAll 里调用 */
export function createTestArea(label: string): { root: string; workDir(slug: string): string; cleanup(): void } {
  const root = mkdtempSync(join(tmpdir(), `audit-${label}-test-${++areaCount}-`))
  return {
    root,
    workDir: (slug: string): string => {
      mkdirSync(join(root, slug), { recursive: true })
      return join(root, slug)
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

/** 真实数据守卫：记下真实存档目录 data/uploads 与开发库一族文件（主文件、预写日志、共享内存）当前的大小与修改时间；
 *  assertUntouched 在 afterAll 里比对——测试期间它们不应被创建、删除或改写（与端到端测试同一做法） */
export function createRealDataGuard(): { assertUntouched(): void } {
  const { snapshot, fileStamp } = createTestIsolation('data/test-db-kit')
  const uploadsBefore = snapshot('data/uploads')
  const dbFiles = ['data/audit.db', 'data/audit.db-wal', 'data/audit.db-shm']
  const dbBefore = dbFiles.map(fileStamp)
  return {
    assertUntouched: () => {
      expect(snapshot('data/uploads')).toEqual(uploadsBefore)
      expect(dbFiles.map(fileStamp)).toEqual(dbBefore)
    },
  }
}

// —————————————————— 子进程 ——————————————————

/** 在子进程里跑一段命令：command 是交给 node 的参数（脚本或命令行入口在前）。
 *  目标库只经 DATABASE_URL 给出；不给就把它从环境里摘掉，免得外面的设置漏进来。
 *  给了目标库时，它必须落在 tempRoot 里。目标库不得是开发库的路径形状——除非显式声明 devPathShape：那是用例有意
 *  拿「临时目录里照开发库路径形状放的副本」去试防护，判定用的是与防护同一个函数 */
export function runNode(
  command: string[],
  options: { cwd: string; tempRoot: string; databaseUrl?: string; env?: Record<string, string>; devPathShape?: boolean },
): { status: number | null; output: string } {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.DATABASE_URL
  if (options.databaseUrl !== undefined) {
    const devPathShape = isRealDataDbPath(options.databaseUrl)
    expect(devPathShape, '测试的目标库不得是开发库的路径形状（有意试防护时请声明 devPathShape）').toBe(options.devPathShape ?? false)
    expect(options.databaseUrl.startsWith(options.tempRoot), '测试的目标库必须在测试专属的临时目录里').toBe(true)
    env.DATABASE_URL = options.databaseUrl
  }
  Object.assign(env, options.env)
  const result = spawnSync(process.execPath, command, { cwd: options.cwd, env, encoding: 'utf8', timeout: 180_000 })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

/** 仓库自带的某个命令行工具的入口：按它自己登记的 bin 字段找（bin 可以是一个路径，也可以是「命令名 → 路径」的表；
 *  与 npm 脚本里的同名命令是同一个文件），不写死它内部的文件布局 */
const binOf = (manifestPath: string, command: string): string => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { bin: string | Record<string, string> }
  const relative = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin[command]
  return join(dirname(manifestPath), must(relative, `${manifestPath} 的 bin.${command}`))
}

/** drizzle-kit 命令行入口 */
export const drizzleKitBin = (): string => binOf(join(repoRoot, 'node_modules', 'drizzle-kit', 'package.json'), 'drizzle-kit')

/** 仓库自带的脚本运行器 tsx 的入口（npm 脚本里的 tsx 就是它）：用 node 直接运行它，免得依赖命令行里的路径解析 */
export const tsxCli = (): string => binOf(join(repoRoot, 'node_modules', 'tsx', 'package.json'), 'tsx')

// —————————————————— 迁移链与参照物 ——————————————————

/** 用迁移器自己的实现（SQLiteSyncDialect.migrate——公开入口 migrate() 内部调用的就是它）应用迁移链的前 count 个 */
export function applyChainUpTo(sqlite: Database.Database, migrations: ChainMigration[], count: number): void {
  const dialect = new SQLiteSyncDialect()
  const session = new BetterSQLiteSession(sqlite, dialect, undefined)
  dialect.migrate(
    migrations.slice(0, count).map((m): MigrationMeta => ({ sql: m.sql, folderMillis: m.created_at, hash: m.hash, bps: true })),
    session,
    undefined,
  )
}

/** 停在给定迁移之后时，已应用的迁移个数 */
export function stepAfter(chain: ChainMigration[], tag: string): number {
  const index = chain.findIndex((m) => m.tag === tag)
  if (index < 0) throw new Error(`迁移链里没有 ${tag}（迁移文件改过名？请同步更新测试的起点定义）`)
  return index + 1
}

/** 在临时目录里写一条自造的迁移链，返回迁移目录 */
export function writeChain(dir: string, entries: Array<{ tag: string; when: number; sql: string }>): string {
  mkdirSync(join(dir, 'meta'), { recursive: true })
  for (const entry of entries) writeFileSync(join(dir, `${entry.tag}.sql`), entry.sql)
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify({
    version: '7', dialect: 'sqlite',
    entries: entries.map((entry, idx) => ({ idx, version: '6', when: entry.when, tag: entry.tag, breakpoints: true })),
  }))
  return dir
}

/** 迁移器在空库上跑完整条迁移链得到的内存库，作为参照物；调用方负责关闭 */
export function referenceDatabase(migrationsFolder: string): Database.Database {
  const sqlite = new Database(':memory:')
  migrate(drizzle(sqlite), { migrationsFolder })
  return sqlite
}

const references = new Map<string, Database.Database>()

/** 同一迁移目录共用的参照物（见 referenceDatabase）；closeReferences 在 afterAll 里调用 */
export function referenceFor(migrationsFolder: string): Database.Database {
  let sqlite = references.get(migrationsFolder)
  if (!sqlite) {
    sqlite = referenceDatabase(migrationsFolder)
    references.set(migrationsFolder, sqlite)
  }
  return sqlite
}

export function closeReferences(): void {
  for (const sqlite of references.values()) sqlite.close()
  references.clear()
}

// —————————————————— 只读比对 ——————————————————

export const quote = (name: string) => `"${name}"`

/** 业务表清单：不含账本表与数据库内部表（以 sqlite_ 开头） */
export const businessTables = (sqlite: Database.Database): string[] =>
  (sqlite.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> ? order by name")
    .all(LEDGER) as Array<{ name: string }>).map((r) => r.name)

export const columnsOf = (sqlite: Database.Database, table: string): string[] =>
  (sqlite.prepare(`pragma table_info(${quote(table)})`).all() as Array<{ name: string }>).map((c) => c.name)

/** 按给定列取值，每行序列化后排序（与行的物理顺序无关） */
export const rowsSorted = (sqlite: Database.Database, table: string, columns: string[]): string[] =>
  (sqlite.prepare(`select ${columns.map(quote).join(', ')} from ${quote(table)}`).all() as Array<Record<string, unknown>>)
    .map((row) => JSON.stringify(columns.map((c) => row[c] ?? null))).sort()

/** 账本的原始行（连 id 列一起取，直接查表）；没有账本表时为 null */
export const ledgerRows = (sqlite: Database.Database): unknown[] | null =>
  sqlite.prepare('select 1 from sqlite_master where name = ?').get(LEDGER)
    ? sqlite.prepare(`select id, hash, created_at from ${LEDGER} order by rowid`).all()
    : null

/** 建表、建索引、建触发器语句的原文（不含数据库内部表） */
export const schemaText = (sqlite: Database.Database): string =>
  JSON.stringify(sqlite.prepare("select type, name, sql from sqlite_master where name not like 'sqlite_%' order by type, name").all())

export type RowSet = { columns: string[]; rows: string[] }
export type View = { before: Map<string, RowSet>; ledger: unknown[] | null }

/** 一个库当前的样子：各业务表的全列内容与账本 */
export function viewOf(sqlite: Database.Database): View {
  const before = new Map<string, RowSet>()
  for (const table of businessTables(sqlite)) {
    const columns = columnsOf(sqlite, table)
    before.set(table, { columns, rows: rowsSorted(sqlite, table, columns) })
  }
  return { before, ledger: ledgerRows(sqlite) }
}

/** 打开一个库交给回调用，用完关闭 */
export function withDb<T>(path: string, fn: (sqlite: Database.Database) => T): T {
  const sqlite = new Database(path)
  try {
    return fn(sqlite)
  } finally {
    sqlite.close()
  }
}

/** 把一族文件复制到临时目录再打开取样子（打开带预写日志的库会改动文件，所以不在原件上开），用完删除 */
export function viewOfFamily(mainPath: string, scratch: string): View {
  const name = mainPath.split(/[\\/]/).pop() ?? 'copy.db'
  mkdirSync(scratch, { recursive: true })
  for (const suffix of ['', '-wal', '-shm']) {
    const source = `${mainPath}${suffix}`
    if (existsSync(source)) copyFileSync(source, join(scratch, name + suffix))
  }
  try {
    return withDb(join(scratch, name), viewOf)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** 断言「迁移后」与参照物一致：存量表按迁移前的列逐行相同、账本与迁移器在空库上生成的逐行相同、
 *  建表语句原文逐字相同、外键与完整性检查通过 */
export function expectSameAsReference(sqlite: Database.Database, reference: Database.Database, view: View): void {
  for (const [table, snapshot] of view.before) {
    expect(rowsSorted(sqlite, table, snapshot.columns), `存量表 ${table}`).toEqual(snapshot.rows)
  }
  expect(ledgerRows(sqlite), '账本').toEqual(ledgerRows(reference))
  expect(schemaText(sqlite), '建表语句原文').toBe(schemaText(reference))
  expect(sqlite.pragma('foreign_key_check')).toEqual([])
  expect(sqlite.pragma('integrity_check', { simple: true })).toBe('ok')
}
