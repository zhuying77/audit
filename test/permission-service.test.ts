// 权限判定服务的测试（M1（里程碑 1）工单 02，服务层）：有效期、撤销、角色停用三种情形，以及「今天」可传入、
// 在用绑定总数的口径（403 原因据此提示「请重跑种子」）。期望值按规格「按人授权」的矩阵独立给定，不引用服务端常量自推。
// requirePermission（取请求身份、抛 401/403 的一半）不在这里测：它依赖 HTTP（超文本传输协议）请求对象，
// 由批次原件下载的端到端用例覆盖（test/e2e-standard-import.test.ts）。
// 隔离：全程只用本文件专属的隔离库 data/test-m1-perm.db（先清旁文件再建，跑完整条迁移链并装入种子），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；连库不经过缺省值。
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterAll, describe, expect, it } from 'vitest'
import * as schema from '../server/db/schema'
import { seed } from '../server/db/seed'
import { permissionsOf } from '../server/utils/permission-service'

const repoRoot = join(import.meta.dirname, '..')
const TEST_DB = join(repoRoot, 'data/test-m1-perm.db')
const TEST_DB_FILES = [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]

// 专属库先清后建：库、预写日志、共享内存三个文件一起清；跑完整条迁移链并开启外键，再装入种子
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
})

const userIdOf = (account: string): number => {
  const row = sqlite.prepare('select id from app_user where account = ?').get(account) as { id: number } | undefined
  if (!row) throw new Error(`种子库里没有账号 ${account}`)
  return row.id
}

describe('权限判定（M1（里程碑 1）工单 02）', () => {
  it('矩阵落实：演示管理员并集持有全部角色的权限；审计员持编制与验证侧权限', () => {
    const admin = permissionsOf(db, userIdOf('admin'), '2026-11-25')
    // 六个角色按绑定录入先后；权限码并集按角色（qa_manager → approver → sys_admin → unit_signer → rectifier → verifier）里矩阵的顺序去重展开
    expect(admin.roles).toEqual(['qa_manager', 'approver', 'sys_admin', 'unit_signer', 'rectifier', 'verifier'])
    // M2（里程碑 2，计划与执行）工单 01 起四个计划侧码、M3（里程碑 3，整改闭环）工单 01 起六个整改侧码、
    // M4（里程碑 4，报告）工单 01 起五个报告侧码并入角色
    //（qa_manager 十六个、approver 两个、sys_admin 一个、unit_signer 三个、rectifier 两个、verifier 两个），并集二十三个
    expect(admin.permissions).toEqual([
      'standard.import.write', 'standard.archive.download', 'standard.checklist.sync',
      'checklist.custom.write', 'checklist.custom.disable', 'checklist.template.manage',
      'plan.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'ledger.manage',
      'report.template.manage', 'report.write', 'report.review', 'report.finalize', 'report.export',
      'checklist.custom.approve', 'plan.approve', 'log.operation.view',
      'confirmation.sign', 'rectify.approve',
      'rectify.execute',
      'rectify.verify',
    ])
    const auditor = permissionsOf(db, userIdOf('zhangzhiming'), '2026-11-25')
    expect(auditor.roles).toEqual(['auditor'])
    expect(auditor.permissions).toEqual(['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify'])
    // 演示种子装了 28 条在用绑定（管理员 6 条 + 审计员 22 条）：403 原因不必提示重跑种子
    expect(admin.activeBindings).toBe(28)
    expect(auditor.activeBindings).toBe(28)
  })

  it('有效期：生效日与截止日当天都算在有效期内，提前一天、推后一天都不算——「今天」由调用方传入', () => {
    const id = userIdOf('zhangzhiming')
    const bindingId = (sqlite.prepare('select id from user_role where user_id = ?').get(id) as { id: number }).id
    sqlite.prepare('update user_role set valid_from = ?, valid_until = ? where id = ?').run('2026-06-02', '2026-06-30', bindingId)
    try {
      expect(permissionsOf(db, id, '2026-06-01').permissions).toEqual([]) // 生效日的前一天：不在有效期内
      expect(permissionsOf(db, id, '2026-06-02').permissions).toEqual(['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify']) // 生效日当天
      expect(permissionsOf(db, id, '2026-06-30').permissions).toEqual(['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify']) // 截止日当天仍算有效
      expect(permissionsOf(db, id, '2026-07-01').permissions).toEqual([]) // 截止日的次日：已过期
    } finally {
      sqlite.prepare('update user_role set valid_from = ?, valid_until = ? where id = ?').run('2026-01-01', null, bindingId)
    }
    expect(permissionsOf(db, id, '2026-11-25').permissions).toEqual(['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify']) // 恢复后照旧
  })

  it('撤销：绑定已撤销就不计入，恢复后重新计入', () => {
    const id = userIdOf('zhangzhiming')
    const bindingId = (sqlite.prepare('select id from user_role where user_id = ?').get(id) as { id: number }).id
    sqlite.prepare("update user_role set status = 'revoked' where id = ?").run(bindingId)
    const revoked = permissionsOf(db, id, '2026-11-25')
    expect(revoked.roles).toEqual([])
    expect(revoked.permissions).toEqual([])
    expect(revoked.activeBindings).toBe(27) // 全库在用绑定少了一条（其余 27 条与这个人无关，照实合计）
    sqlite.prepare("update user_role set status = 'active' where id = ?").run(bindingId)
    expect(permissionsOf(db, id, '2026-11-25').permissions).toEqual(['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify'])
  })

  it('角色停用：角色已停用，绑定再在用、日期再有效也不计入；恢复后重新计入', () => {
    const id = userIdOf('zhangzhiming')
    sqlite.prepare("update role set status = 'inactive' where code = 'auditor'").run()
    expect(permissionsOf(db, id, '2026-11-25').permissions).toEqual([])
    sqlite.prepare("update role set status = 'active' where code = 'auditor'").run()
    expect(permissionsOf(db, id, '2026-11-25').permissions).toEqual(['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify'])
  })

  it('库里没有任何在用的绑定时 activeBindings 为零（403 原因据此提示「请重跑种子」）', () => {
    sqlite.prepare('delete from user_role').run()
    const admin = permissionsOf(db, userIdOf('admin'), '2026-11-25')
    expect(admin.roles).toEqual([])
    expect(admin.permissions).toEqual([])
    expect(admin.activeBindings).toBe(0)
    // 重装种子恢复：绑定按（用户, 角色）先查后插，删除掉的行会被重建（删除不是撤销，「不重建」只保护已撤销的行）
    seed(db, '2026-11-25T01:00:00.000Z')
    const restored = permissionsOf(db, userIdOf('admin'), '2026-11-25')
    expect(restored.roles).toEqual(['qa_manager', 'approver', 'sys_admin', 'unit_signer', 'rectifier', 'verifier'])
    expect(restored.activeBindings).toBe(28)
  })
})
