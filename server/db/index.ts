import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema'

/** 打开（或创建）SQLite 数据库并返回 Drizzle 实例；演示版不做连接池 */
export function useDb(url?: string) {
  const sqlite = new Database(url ?? process.env.DATABASE_URL ?? './data/audit.db')
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  return drizzle(sqlite, { schema })
}
