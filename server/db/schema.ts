// Drizzle schema：业务七表在 T1/T4 落地；本表仅验证迁移链路
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value'),
})
