// 测试辅助：数据库夹具与只读比对，供迁移、账本基线化、升级载体的测试文件共用。
// - 夹具：用迁移器自己的实现把迁移链应用到指定步数；在临时目录里写自造的迁移链。
// - 比对：不靠被测工具自己的函数下结论——按列取值、排序后逐行比对，直接查账本表，比建表语句原文。
// - 参照物：迁移器（公开入口 migrate）在空库上跑完整条迁移链的产物。
// 这里不碰任何真实数据：库由调用方给路径（内存库或系统临时目录）。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { BetterSQLiteSession } from 'drizzle-orm/better-sqlite3/session'
import type { MigrationMeta } from 'drizzle-orm/migrator'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { expect } from 'vitest'
import type { ChainMigration } from '../../server/db/baseline'

export const LEDGER = '__drizzle_migrations'

/** 取值不存在就报错（测试夹具缺了东西时给出明确原因，而不是之后某处莫名的空值） */
export function must<T>(value: T | undefined | null, what = '测试要用的值'): T {
  if (value === undefined || value === null) throw new Error(`测试夹具不完整：${what}`)
  return value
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
