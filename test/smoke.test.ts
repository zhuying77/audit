import { describe, expect, it } from 'vitest'
import { appMeta } from '../server/db/schema'
import { useDb } from '../server/db'

describe('脚手架冒烟（T0 验收）', () => {
  it('Drizzle 能在内存库建表并读写', () => {
    const db = useDb(':memory:')
    db.run(`CREATE TABLE ${appMeta.name} (key TEXT PRIMARY KEY, value TEXT)`)
    db.run(`INSERT INTO ${appMeta.name} (key, value) VALUES ('stage', 'T0')`)
    const rows = db.all<{ key: string; value: string }>(`SELECT * FROM ${appMeta.name}`)
    expect(rows).toEqual([{ key: 'stage', value: 'T0' }])
  })
})
