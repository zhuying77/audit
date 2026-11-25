// 操作日志服务的测试（M1（里程碑 1，检查单）工单 05，服务层）：写入与筛选、日期按中国时区的日历日解释、
// 分页夹取、缺表时跳过与其他错误照常抛出（规格待用户裁定 D11）。
// 期望值按表结构与动作清单独立给定，不引用服务端常量自推。
// 隔离：全程只用本文件专属的隔离库 data/test-m1-oplog.db（先清旁文件再建，跑完整条迁移链并装入种子，
// 外键开启——操作人标识引用用户表）；「缺表」用例另用一个零张表的内存库，不占文件。
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；连库不经过缺省值。
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterAll, describe, expect, it } from 'vitest'
import * as schema from '../server/db/schema'
import { seed } from '../server/db/seed'
import { listOperationLogActors, listOperationLogs, recordOperation } from '../server/utils/operation-log-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
const TEST_DB = join(repoRoot, 'data/test-m1-oplog.db')
const TEST_DB_FILES = [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]
const REAL_UPLOADS = join(repoRoot, 'data/uploads')
const REAL_DB = join(repoRoot, 'data/audit.db')
const REAL_DB_FILES = [REAL_DB, `${REAL_DB}-wal`, `${REAL_DB}-shm`]

// 测试隔离辅助（真实数据快照与指纹）从 test/helpers/test-isolation.ts 引入
const { snapshot, fileStamp } = createTestIsolation('data/test-m1')

const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = REAL_DB_FILES.map(fileStamp)

// 专属库先清后建：库、预写日志、共享内存三个文件一起清；跑完整条迁移链并开启外键，再装入种子（操作人引用种子账号）
mkdirSync(join(repoRoot, 'data'), { recursive: true })
for (const f of TEST_DB_FILES) {
  if (existsSync(f)) rmSync(f)
}
const sqlite = new Database(TEST_DB)
sqlite.pragma('foreign_keys = ON')
migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
const db = drizzle(sqlite, { schema })
seed(db, '2026-11-25T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  // 测试期间真实存档目录与开发库不应被创建、删除或改写（三个文件一起比）
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(REAL_DB_FILES.map(fileStamp)).toEqual(realDbBefore)
})

const userIdOf = (account: string): number => {
  const row = sqlite.prepare('select id from app_user where account = ?').get(account) as { id: number } | undefined
  if (!row) throw new Error(`种子库里没有账号 ${account}`)
  return row.id
}

describe('操作日志（M1（里程碑 1，检查单）工单 05）', () => {
  it('写入与查询：按发生时间倒序（同一时刻后写的排前面），操作人快照与详情解析成对象，动作带中文名', () => {
    const admin = userIdOf('admin')
    const zhang = userIdOf('zhangzhiming')
    sqlite.prepare('delete from operation_log').run()
    recordOperation(db, {
      actorId: admin, actor: { account: 'admin', displayName: '演示管理员' },
      action: 'login.success', result: 'success', occurredAt: '2026-11-25T02:00:00.000Z',
    })
    recordOperation(db, {
      actor: { account: 'nobody-here' }, action: 'login.failure', result: 'failure',
      occurredAt: '2026-11-25T03:00:00.000Z', details: { reason: '账号不存在' },
    })
    // 同一时刻写两条：后写的（标识更大）排前面
    recordOperation(db, {
      actorId: zhang, actor: { account: 'zhangzhiming', displayName: '张志明' },
      action: 'standard.publish', objectType: 'import_batch', objectId: 3, result: 'success',
      occurredAt: '2026-11-25T03:00:00.000Z', details: { itemsPublished: 3, overwritten: 0 },
    })

    const all = listOperationLogs(db, {})
    expect(all.total).toBe(3)
    expect(all.items.map((r) => [r.action, r.actorId])).toEqual([
      ['standard.publish', zhang], // 同一时刻、后写：排最前
      ['login.failure', null],
      ['login.success', admin],
    ])
    // 登录失败的行：操作人标识为空，快照只有被尝试的账号；详情只有原因，没有凭据字段
    const failure = all.items[1]!
    expect(failure.actor).toEqual({ account: 'nobody-here' })
    expect(failure.details).toEqual({ reason: '账号不存在' })
    expect(failure.actionName).toBe('登录失败')
    expect(failure.objectType).toBeNull()
    // 发布的行：对象是批次，详情有入库与覆盖条数
    const publish = all.items[0]!
    expect([publish.objectType, publish.objectId]).toEqual(['import_batch', 3])
    expect(publish.details).toEqual({ itemsPublished: 3, overwritten: 0 })

    // 筛选：按操作人（只匹配有标识的行）、按动作
    expect(listOperationLogs(db, { actorId: admin }).items.map((r) => r.action)).toEqual(['login.success'])
    expect(listOperationLogs(db, { action: 'login.failure' }).total).toBe(1)
    expect(listOperationLogs(db, { action: 'login.failure' }).items[0]!.actor.account).toBe('nobody-here')

    // 操作人下拉的取人：按标识去重（这里只有两个人记过带标识的日志），姓名缺失时退回账号
    expect(listOperationLogActors(db).map((a) => [a.id, a.account, a.displayName])).toEqual([
      [admin, 'admin', '演示管理员'],
      [zhang, 'zhangzhiming', '张志明'],
    ])
  })

  it('日期筛选按中国时区的日历日解释（含两端当天）：中国 11-25 的日志用零时区 11-24 17:00 起算', () => {
    sqlite.prepare('delete from operation_log').run()
    // 零时区 2026-11-24T15:59 是中国 11-24 23:59；17:00 已是中国 11-25 01:00
    recordOperation(db, {
      actor: { account: 'admin' }, action: 'login.success', result: 'success', occurredAt: '2026-11-24T15:59:00.000Z',
    })
    recordOperation(db, {
      actor: { account: 'admin' }, action: 'logout', result: 'success', occurredAt: '2026-11-24T16:00:00.000Z',
    })
    recordOperation(db, {
      actor: { account: 'admin' }, action: 'login.success', result: 'success', occurredAt: '2026-11-25T15:59:59.999Z',
    })
    recordOperation(db, {
      actor: { account: 'admin' }, action: 'login.success', result: 'success', occurredAt: '2026-11-25T16:00:00.000Z',
    })
    // 只看中国 11-25 这一天：覆盖零时区 [11-24T16:00, 11-25T16:00)——两端的整点一条算在 11-25（含下界）、
    // 一条算在 11-26（不含上界），边界行为由断言钉住
    const day = listOperationLogs(db, { from: '2026-11-25', to: '2026-11-25' })
    expect(day.items.map((r) => r.occurredAt)).toEqual(['2026-11-25T15:59:59.999Z', '2026-11-24T16:00:00.000Z'])
    // 中国 11-24 一天：只有零时区 11-24T15:59 那条
    const prev = listOperationLogs(db, { from: '2026-11-24', to: '2026-11-24' })
    expect(prev.items.map((r) => r.occurredAt)).toEqual(['2026-11-24T15:59:00.000Z'])
    // 跨两天的区间：覆盖零时区 [11-23T16:00, 11-25T16:00)——前三条都在，11-25T16:00（中国 11-26 零点）不在
    expect(listOperationLogs(db, { from: '2026-11-24', to: '2026-11-25' }).total).toBe(3)
  })

  it('分页夹取：页码不小于 1、页大小夹到 1—100（不合法回默认 20）', () => {
    sqlite.prepare('delete from operation_log').run()
    for (let i = 0; i < 3; i += 1) {
      recordOperation(db, {
        actor: { account: 'admin' }, action: 'login.success', result: 'success',
        occurredAt: `2026-11-2${i}T00:00:00.000Z`,
      })
    }
    const first = listOperationLogs(db, { page: -5, size: 0 }) // 页码夹到 1；0 回默认 20
    expect(first.total).toBe(3)
    expect(first.items).toHaveLength(3)
    const second = listOperationLogs(db, { page: 2, size: 2 })
    expect(second.items).toHaveLength(1)
    expect(listOperationLogs(db, { page: 1, size: 2 }).items).toHaveLength(2)
    // 超过上限的页大小不报错（上限 100，不足时返回全部）
    expect(listOperationLogs(db, { size: 1000 }).items).toHaveLength(3)
  })

  it('写日志失败的处理（D11）：库里没有操作日志表时静默跳过；其他错误照常抛出', () => {
    // 零张表的内存库：没有 operation_log 表——写日志跳过，不抛错
    const empty = drizzle(new Database(':memory:'), { schema })
    expect(() => recordOperation(empty, {
      actor: { account: 'admin' }, action: 'login.success', result: 'success',
    })).not.toThrow()

    // 其他错误照常抛出：操作人标识引用不存在的用户，外键约束失败（外键已开启）
    let thrown: unknown
    try {
      recordOperation(db, {
        actorId: 999999, actor: { account: 'ghost' }, action: 'login.success', result: 'success',
      })
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toContain('FOREIGN KEY')
  })
})
