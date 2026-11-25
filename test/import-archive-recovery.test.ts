// 导入服务层测试：原件存档归位失败后的恢复（Codex 评审 R02「高·存档失败后无法恢复」）。
// 直接调用导入服务（上传接口调用的也是它），用可替换的「改名」模拟失败——这个入口只供测试，接口层不从客户端接收。
// 隔离约定同端到端测试：只用 data/test-unit 前缀的专属库与存档目录；结束时比对真实存档与开发库没有被触碰。
// 专属文件在每次运行的开头清理，不在结尾删：服务里的数据库连接要到进程退出才释放，Windows 下进程内删不掉。
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../server/db'
import { importBatch, importItemResult } from '../server/db/schema'
import { ArchiveFailed, importDocx } from '../server/utils/import-service'
import { saveRevision } from '../server/utils/review-service'
import { buildDocx, headRows, main, subsectionHeading } from './helpers/docx-fixture'
import { createTestIsolation } from './helpers/test-isolation'

const DB = 'data/test-unit-import.db'
const UPLOADS = 'data/test-unit-import-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'

// 测试隔离辅助从 test/helpers/test-isolation.ts 引入（白名单前缀 data/test-unit：本文件的库与存档都在它下面）
const { removeTestPath, snapshot, fileStamp } = createTestIsolation('data/test-unit')

const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

const sample = (name: string) => buildDocx(
  subsectionHeading('1.1', `Fixture ${name}`) + main(headRows('ORG 9.6.1', `The Operator shall survive a failed rename (${name}).`)))
const failRename = () => ({ finalizeArchive: () => { throw new Error('模拟改名失败') } })
const batches = () => useDb().select().from(importBatch).all()
/** 存档目录下的全部文件（正式存档按「对象+日期」分目录，所以要递归取），返回相对路径 */
const files = () => {
  const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`
    return e.isDirectory() ? walk(p) : [p]
  }) : [])
  return walk(UPLOADS).map((p) => p.slice(UPLOADS.length + 1)).sort()
}
/** 同 files，但目录本身也作为条目返回——「清不掉的残留」可能是一个删不掉的目录而不是文件 */
const entries = () => {
  const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`
    return e.isDirectory() ? [p, ...walk(p)] : [p]
  }) : [])
  return walk(UPLOADS).map((p) => p.slice(UPLOADS.length + 1)).sort()
}

beforeAll(() => {
  for (const f of [DB, `${DB}-wal`, `${DB}-shm`]) removeTestPath(f)
  removeTestPath(UPLOADS)
  process.env.DATABASE_URL = DB
  process.env.UPLOAD_DIR = UPLOADS
  migrate(useDb(DB), { migrationsFolder: 'server/db/migrations' })
})
afterAll(() => {
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})

describe('导入服务：原件存档归位失败后的恢复', () => {
  it('改名失败 → 报「本次导入已撤销」；库里没有批次与逐条结果；存档目录里没有残留文件', async () => {
    const err = await importDocx('recovery.docx', await sample('recovery'), failRename()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ArchiveFailed)
    expect((err as Error).message).toContain('本次导入已撤销')

    expect(batches()).toHaveLength(0)
    expect(useDb().select().from(importItemResult).all()).toHaveLength(0)
    expect(files()).toEqual([]) // 目录可以留下空的日期目录，但不能有文件
  })

  it('改名失败后重传同一文件 → 正常入库（不被残留记录判成重复），存档与上传内容逐字节相同，没有临时文件', async () => {
    const data = await sample('recovery')
    await importDocx('recovery.docx', data, failRename()).catch(() => {})

    const res = await importDocx('recovery.docx', data)
    expect(res.status).toBe('created')
    const [batch] = useDb().select().from(importBatch).where(eq(importBatch.id, res.batchId!)).all()
    expect(batch.uploadPath.startsWith(`${UPLOADS}/`)).toBe(true)
    expect(readFileSync(batch.uploadPath).equals(Buffer.from(data))).toBe(true)
    expect(files()).toEqual([batch.uploadPath.slice(UPLOADS.length + 1)])
  })

  it('改名失败且撤销也失败（双重故障）→ 如实报出批次仍在、不说「已撤销」；临时文件照样清掉', async () => {
    // 在改名这一步把库锁住（另一条连接持有排他事务）：撤销批次的写入等不到锁，就会失败
    const blocker = new Database(DB)
    const data = await sample('double')
    const err = await importDocx('recovery-double.docx', data, {
      finalizeArchive: () => {
        blocker.exec('BEGIN EXCLUSIVE')
        throw new Error('模拟改名失败')
      },
    }).catch((e: unknown) => e)
    blocker.exec('ROLLBACK')
    blocker.close()

    expect(err).toBeInstanceOf(ArchiveFailed)
    const left = batches().find((b) => b.fileName === 'recovery-double.docx')
    expect(left).toBeDefined()
    expect((err as Error).message).toContain(`批次 ${left!.id} 仍在导入记录里`)
    expect((err as Error).message).not.toContain('已撤销')
    // 这次失败的批次留在库里是如实的现状；它没有原件，对应文件只有上一步成功入库的那一份
    expect(files()).toHaveLength(1)
  })

  it('改名失败且临时文件也清不掉 → 撤销照样执行并如实报「已撤销」；清不掉的残留如实留在目录里（Codex 评审 R03「中·清理失败会跳过批次撤销」）', async () => {
    // 在「改名」里把临时文件换成同名目录：随后的清理 rmSync（不带 recursive）必抛 ERR_FS_EISDIR（实测），
    // 等价模拟 Windows 下「文件被占用、删不掉」的收尾失败
    const err = await importDocx('recovery-rmfail.docx', await sample('rmfail'), {
      finalizeArchive: (from: string) => {
        rmSync(from)
        mkdirSync(from)
        throw new Error('模拟改名失败')
      },
    }).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(ArchiveFailed)
    expect((err as Error).message).toContain('本次导入已撤销')
    // 撤销没有被清理失败拦住：这个批次连同逐条结果都不在库里，重传即可恢复
    expect(batches().find((b) => b.fileName === 'recovery-rmfail.docx')).toBeUndefined()
    // 清不掉的残留如实留在存档目录里（.part 临时文件名，此时是一个删不掉的目录），不谎称已清干净
    const leftover = entries().filter((f) => f.endsWith('.part'))
    expect(leftover).toHaveLength(1)
    removeTestPath(`${UPLOADS}/${leftover[0]}`)
  })

  it('直接调用服务函数、不传操作人（M1（里程碑 1）工单 03）：留痕保持演示期现状——姓名「演示账号」、身份列为空', async () => {
    // importDocx 不传 importer/importerUserId：批次行保持演示期现状（接口层一律传当前用户，只有这种直接调用走默认）
    const res = await importDocx('no-actor.docx', await sample('noactor'))
    expect(res.status).toBe('created')
    const [batch] = useDb().select().from(importBatch).where(eq(importBatch.id, res.batchId!)).all()
    expect(batch.importer).toBe('演示账号')
    expect(batch.importerUserId).toBeNull()

    // 校核服务同样：不传操作人时校核人写「演示账号」、reviewer_user_id 为空
    const [item] = useDb().select().from(importItemResult).where(eq(importItemResult.batchId, res.batchId!)).all()
    const saved = saveRevision(res.batchId!, item.id, { subsection: '1.1 Fixture noactor', text: 'The Operator shall keep the demo actor.', nature: 'S' })
    expect(saved.reviewer).toBe('演示账号')
    const [row] = useDb().select().from(importItemResult).where(eq(importItemResult.id, item.id)).all()
    expect(row.reviewer).toBe('演示账号')
    expect(row.reviewerUserId).toBeNull()
  })
})
