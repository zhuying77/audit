// 开发库迁移账本基线化与受控升级的测试（里程碑 0 工单 04）。
// 全程只用系统临时目录里的临时库与内存库，不触碰开发库 data/audit.db 与真实存档 data/uploads；
// 结束时比对真实库一族文件（主文件、预写日志、共享内存）与真实存档目录的前后状态。
// 起点按开发库的真实形态构造：用迁移器自己的实现跑到迁移 0005（开发库停在的那一步），写入 1 个导入批次与
// 77 条解析结果（行数同开发库），外加标准侧几张表的少量行。各用例再分别制造「账本被清空、值为空串、账本缺失、
// 账本正确、结构不在迁移链上」等起点。
// 数据是否无损、账本是否正确，不靠被测工具自己的函数下结论：断言用测试辅助里的「按列取值、排序后逐行比对」
// 与直接查账本表的语句，参照物是迁移器（公开入口 migrate）在空库上跑完整条迁移链的产物。
// 临时目录、真实数据守卫、子进程、参照物等脚手架在 test/helpers/db-test-kit.ts，与 test/migrate-command.test.ts 共用。
// 带数据的库经迁移器本体、经标准命令走完整条迁移链的测试在 test/migrate-command.test.ts（里程碑 0 工单 05）。
// 目标库防护的判定（server/db/target-guard.ts，四个入口共用）在这里测：地址先规范化再判定，开发库的各种写法都拦得住。
// 升级载体与基线化命令行入口的判定阶段只在临时副本上打开目标库：在「带着预写日志」的库上断言一族文件的大小与修改时间不变。
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterAll, describe, expect, it } from 'vitest'
import {
  LEDGER_TABLE,
  BaselineRefused,
  baselineDatabase,
  buildChainSteps,
  detectChainStep,
  ledgerFor,
  planBaseline,
  readLedger,
  readMigrationChain,
  structureShape,
} from '../server/db/baseline'
import type { StructureShape } from '../server/db/baseline'
import { requireTargetUrl as requireSeedTarget } from '../server/db/seed'
import { isRealDataDbPath, requireTargetUrl } from '../server/db/target-guard'
import { UpgradeError, defaultBackupRoot, formatReport, tableDigest, upgradeDatabase } from '../server/db/upgrade'
import {
  DEV_STEP_TAG,
  applyChainUpTo,
  businessTables,
  closeReferences,
  createRealDataGuard,
  createTestArea,
  expectSameAsReference,
  ledgerRows,
  must,
  quote,
  referenceFor,
  repoRoot,
  runNode,
  schemaText,
  stepAfter,
  tsxCli,
  viewOf,
  viewOfFamily,
  withDb,
  writeChain,
} from './helpers/db-test-kit'
import type { View } from './helpers/db-test-kit'

const MIGRATIONS = join(repoRoot, 'server/db/migrations')
/** 「只复制主文件」的副本停在的迁移：主文件是上次检查点时的状态，其后的变化只在预写日志里 */
const CHECKPOINT_STEP_TAG = '0004_flawless_rocket_raccoon'

const chain = readMigrationChain(MIGRATIONS)
const steps = buildChainSteps(chain)
const tail = must(steps.at(-1), '迁移链末端')
const devStep = stepAfter(chain, DEV_STEP_TAG)
/** 停在给定迁移之后时，尚未应用的迁移名 */
const pendingAfter = (tag: string): string[] => chain.slice(stepAfter(chain, tag)).map((m) => m.tag)

// —— 真实数据守卫与测试专属的临时目录（实现在测试辅助里）——
const realData = createRealDataGuard()
const area = createTestArea('m0-baseline')
const workDir = area.workDir
/** 迁移器（公开入口 migrate）在空库上跑完整条迁移链的产物，作为参照物 */
const referenceDb = (): Database.Database => referenceFor(MIGRATIONS)

/** 开发库现状的数据：与开发库同规模——1 个导入批次、77 条解析结果，标准侧几张表少量行（外键与唯一约束都满足） */
function seedDevData(sqlite: Database.Database): void {
  const insert = (table: string, values: Record<string, unknown>) =>
    sqlite.prepare(`insert into ${table} (${Object.keys(values).join(', ')}) values (${Object.keys(values).map(() => '?').join(', ')})`)
      .run(...Object.values(values))
  insert('standard_version', { code: 'Ed18R1', name: '第 18 版第 1 次修订', status: 'published' })
  insert('standard_discipline', { code: 'ORG', name: '组织与管理体系', not_applicable: 0 })
  for (const [code, title] of [['1.1', '总则'], ['1.2', '组织与职责'], ['2.1.1', '管理体系']]) {
    insert('standard_subsection', { discipline_code: 'ORG', version_code: 'Ed18R1', code, title })
  }
  const items: Array<[string, string]> = [['ORG 1.1.1', '1.1'], ['ORG 1.1.2', '1.1'], ['ORG 1.2.1', '1.2'], ['ORG 2.1.1', '2.1.1']]
  for (const [code, subsection] of items) {
    insert('audit_item', {
      code, version_code: 'Ed18R1', discipline_code: 'ORG', subsection_code: subsection,
      text_en: `The Operator shall document. (${code})`, nature: 'S',
    })
  }
  for (const [code] of items) {
    for (const [tier, seq] of [['L1', 'a'], ['L2', 'b']]) {
      insert('maturity_criteria', { item_code: code, version_code: 'Ed18R1', tier_level: tier, seq, text: `${code} ${tier}` })
    }
  }
  const batch = insert('import_batch', {
    file_name: 'ism-org-en.docx', file_hash: '0f43ebc01157e711a4141cf29825c00129e5484bbc4b88b1113a57d26b9a0ee3',
    version_code: 'Ed18R1', importer: '演示账号', import_time: '2026-11-22T17:29:41.445Z', status: 'parsed',
    upload_path: 'data/uploads/standard-import/2026-11-22/x.docx', stats_json: '{}',
  }).lastInsertRowid
  const result = sqlite.prepare('insert into import_item_result (batch_id, code, subsection_code, parsed_json) values (?, ?, ?, ?)')
  for (let i = 1; i <= 77; i += 1) result.run(batch, `ORG ${i}.1.1`, '1.1', JSON.stringify({ clause: i }))
}

/** 内存库里的仿开发库：跑到迁移 0005、写入数据，再执行 startSql 制造起点；用完即弃 */
function withDevDb(fn: (sqlite: Database.Database) => void, startSql?: string): void {
  withDb(':memory:', (sqlite) => {
    applyChainUpTo(sqlite, chain, devStep)
    seedDevData(sqlite)
    if (startSql) sqlite.exec(startSql)
    fn(sqlite)
  })
}

/** 文件库里的仿开发库：跑到指定迁移（缺省是开发库停在的那一步）并写入数据 */
function buildDevDb(path: string, upTo = devStep): void {
  withDb(path, (sqlite) => {
    applyChainUpTo(sqlite, chain, upTo)
    seedDevData(sqlite)
  })
}

/** 仿开发库的来历：检查点之前建到迁移 0004 并写入数据；检查点之后只进预写日志的变化是再应用一个迁移到开发库停在的
 *  那一步，并把解析结果改成「已确认」 */
const DEV_ORIGIN: FamilyPhases = {
  before: (sqlite: Database.Database) => {
    applyChainUpTo(sqlite, chain, stepAfter(chain, CHECKPOINT_STEP_TAG))
    seedDevData(sqlite)
  },
  after: (sqlite: Database.Database) => {
    applyChainUpTo(sqlite, chain, devStep)
    sqlite.prepare("update import_item_result set review_status = 'confirmed'").run()
  },
}

/** 一组带预写日志的副本是怎么来的：before＝检查点之前做的事，after＝检查点之后只进预写日志的变化 */
type FamilyPhases = { before: (sqlite: Database.Database) => void; after: (sqlite: Database.Database) => void }

/** 仿照真实开发库的来历造一对副本：主文件停在较早的状态（上次检查点时的样子），其后的变化只写进了预写日志。
 *  主文件加预写日志、共享内存一起复制＝当前状态（withWal）；只复制主文件＝上次检查点时的旧状态（mainOnly） */
function buildCheckpointedPair(slug: string, phases: FamilyPhases = DEV_ORIGIN): { withWal: string; mainOnly: string } {
  const dir = workDir(slug)
  const source = join(dir, 'source.db')
  const sqlite = new Database(source)
  try {
    sqlite.pragma('journal_mode = WAL')
    phases.before(sqlite)
    sqlite.pragma('wal_checkpoint(TRUNCATE)')
    // 检查点之后的变化只进预写日志
    phases.after(sqlite)
    expect(statSync(`${source}-wal`).size, '预写日志里应有还没写回主文件的内容').toBeGreaterThan(0)
    for (const name of ['with-wal', 'main-only']) mkdirSync(join(dir, name))
    // 开发库现状是三个文件齐全：主文件、预写日志、共享内存
    for (const suffix of ['', '-wal', '-shm']) copyFileSync(`${source}${suffix}`, join(dir, 'with-wal', `dev-copy.db${suffix}`))
    copyFileSync(source, join(dir, 'main-only', 'dev-copy.db'))
  } finally {
    sqlite.close()
  }
  return { withWal: join(dir, 'with-wal', 'dev-copy.db'), mainOnly: join(dir, 'main-only', 'dev-copy.db') }
}

/** 造一个仿开发库的文件库，返回库路径与专属备份根目录 */
const devFile = (slug: string): { path: string; backupRoot: string } => {
  const dir = workDir(slug)
  const path = join(dir, 'dev.db')
  buildDevDb(path)
  return { path, backupRoot: join(dir, 'backups') }
}

/** 「已升到链尾」的来历：先在迁移 0005 写入数据、再用迁移器升到链尾（与真实升级走过的路一致）；after 只写一笔解析结果的更新 */
const UPGRADED: FamilyPhases = {
  before: (sqlite: Database.Database) => {
    applyChainUpTo(sqlite, chain, devStep)
    seedDevData(sqlite)
    applyChainUpTo(sqlite, chain, chain.length)
  },
  after: DEV_ORIGIN.after,
}

/** 参照物的账本：迁移器在空库上跑完整条迁移链写下的行 */
const referenceLedger = (): unknown[] => must(ledgerRows(referenceDb()), '参照物的账本')

/** 把一族文件复制到测试专属的临时子目录再打开取样子（实现在测试辅助里） */
let scratchCount = 0
const viewOfFamilyIn = (mainPath: string): View => viewOfFamily(mainPath, workDir(`scratch-${++scratchCount}`))

/** 库的完整逻辑状态：账本（带行号）、结构指纹、每张表的全列内容——用来断言「没被改动」 */
function logicalStateOf(sqlite: Database.Database) {
  const data: Record<string, string[]> = {}
  const ledgerThere = sqlite.prepare('select 1 from sqlite_master where name = ?').get(LEDGER_TABLE)
  for (const table of businessTables(sqlite).concat(ledgerThere ? [LEDGER_TABLE] : [])) {
    data[table] = (sqlite.prepare(`select rowid, * from ${quote(table)} order by rowid`).all() as unknown[]).map((row) => JSON.stringify(row))
  }
  return { ledger: ledgerRows(sqlite), shape: structureShape(sqlite), data }
}
/** 逻辑状态里去掉账本（基线化只改账本；账本另行单独断言） */
const withoutLedger = (state: ReturnType<typeof logicalStateOf>) => ({
  shape: state.shape,
  data: Object.fromEntries(Object.entries(state.data).filter(([table]) => table !== LEDGER_TABLE)),
})

const stampOf = (path: string): string => (existsSync(path) ? `${statSync(path).size}:${statSync(path).mtimeMs}` : 'missing')

/** 一个目录里各文件的名字、大小与修改时间（按名字排序）——用来断言「一族文件没被改动，也没多出或少掉文件」 */
const dirStamps = (dir: string): string[] => readdirSync(dir).sort().map((name) => `${name}:${stampOf(join(dir, name))}`)

/** 系统临时目录里判定阶段的副本目录（以 audit-db-judge- 开头）：用例跑完后不应比跑之前多 */
const judgeDirs = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith('audit-db-judge-')).sort()

/** 断言「升级后」与本文件的参照物一致（比对内容见测试辅助里的 expectSameAsReference） */
const expectSameAsMigrator = (sqlite: Database.Database, view: View): void => expectSameAsReference(sqlite, referenceDb(), view)

const THING_BASE = 'CREATE TABLE `thing` (`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL, `name` text NOT NULL);'
const THING_SEED = ["insert into thing (name) values ('甲')", "insert into thing (name) values ('乙')"]

/** 造一个停在自造链第一步的文件库，并执行 seed 里的语句写入起始数据 */
function customChainDb(slug: string, first: string, second: string, seed: string[]): { path: string; folder: string; backupRoot: string } {
  const dir = workDir(slug)
  const folder = writeChain(join(dir, 'chain'), [{ tag: '0000_base', when: 1000, sql: first }, { tag: '0001_next', when: 2000, sql: second }])
  const path = join(dir, 'custom.db')
  withDb(path, (sqlite) => {
    applyChainUpTo(sqlite, readMigrationChain(folder), 1)
    for (const statement of seed) sqlite.exec(statement)
  })
  return { path, folder, backupRoot: join(dir, 'backups') }
}

/** 调用升级载体并返回它抛出的错误（不抛错就让用例失败） */
function upgradeErrorOf(path: string, options: Parameters<typeof upgradeDatabase>[1]): UpgradeError {
  try {
    upgradeDatabase(path, options)
  } catch (error) {
    if (error instanceof UpgradeError) return error
    throw error
  }
  throw new Error('升级载体应当抛错，却成功了')
}

/** 把库里某张表根页的页头清零（页类型损坏）：完整性检查遇到它会直接报错。只用于测试专属的临时文件 */
function damageTablePage(path: string, table: string): void {
  const [pageSize, rootPage] = withDb(path, (sqlite) => [
    sqlite.pragma('page_size', { simple: true }) as number,
    (sqlite.prepare('select rootpage from sqlite_master where name = ?').get(table) as { rootpage: number }).rootpage,
  ])
  const fd = openSync(path, 'r+')
  try {
    writeSync(fd, Buffer.alloc(12, 0), 0, 12, (rootPage - 1) * pageSize)
  } finally {
    closeSync(fd)
  }
}

/** 账本出问题的几种起点：一句话说明与制造它的一条语句 */
const LEDGER_STARTS: Array<[string, string]> = [
  ['账本行被清空', `delete from ${LEDGER_TABLE}`],
  ['账本行的值为空串', `update ${LEDGER_TABLE} set hash = '', created_at = ''`],
  ['账本缺失（没有账本表）', `drop table ${LEDGER_TABLE}`],
  ['账本不准：多出一行超前的记录', `insert into ${LEDGER_TABLE} (hash, created_at) values ('deadbeef', 9999999999999)`],
  ['账本不准：少记了最后一个迁移', `delete from ${LEDGER_TABLE} where rowid = (select max(rowid) from ${LEDGER_TABLE})`],
]

const TOOL = { name: '测试工具', allowEnvName: 'UPGRADE_ALLOW_REAL_DATA', purpose: '确属有意操作', fileOnly: true }

afterAll(() => {
  try {
    realData.assertUntouched()
  } finally {
    closeReferences()
    area.cleanup()
  }
})

describe('结构证据判定（内存库与合成指纹）', () => {
  it('迁移链每一步各建一个库：判定结果逐步正确（第 0 步的空库到链尾）', () => {
    withDb(':memory:', (sqlite) => {
      for (let count = 0; count <= chain.length; count += 1) {
        if (count > 0) applyChainUpTo(sqlite, chain, count)
        expect(detectChainStep(structureShape(sqlite), steps).index, `应用了前 ${count} 个迁移`).toBe(count)
      }
    })
  })

  it('指纹包含检查约束：少了几条检查约束就不认，并指明是哪张表', () => {
    const withChecks = Object.entries(tail.shape.tables).filter(([, shape]) => shape.checks.length > 0)
    expect(withChecks.length, '迁移链末端应有带检查约束的表').toBeGreaterThan(0)
    const name = must(withChecks[0]?.[0], '第一张带检查约束的表')
    const mutated: StructureShape = JSON.parse(JSON.stringify(tail.shape))
    const table = must(mutated.tables[name], `表 ${name}`)
    mutated.tables[name] = { ...table, checks: [] }
    const call = () => detectChainStep(mutated, steps)
    expect(call).toThrow(BaselineRefused)
    expect(call).toThrow(/不属于迁移链上任何一步/)
    expect(call).toThrow(new RegExp(`缺表 ${name} 的检查约束`))
  })

  it('链上有两步结构完全相同、分不清停在哪一步时拒绝（不猜）', () => {
    const shape: StructureShape = { tables: {}, others: [] }
    const twins = [
      { index: 3, tag: '0003_x', shape },
      { index: 4, tag: '0004_y', shape },
    ]
    const call = () => detectChainStep(shape, twins)
    expect(call).toThrow(BaselineRefused)
    expect(call).toThrow(/分不清/)
  })

  it('结构比链尾还多出对象时拒绝，并列出多出的表与列', () => {
    const target: StructureShape = JSON.parse(JSON.stringify(tail.shape))
    target.tables.scratch_note = { columns: { id: 'integer|notnull=1|pk=1|default=' }, indexes: [], autoIndexes: [], foreignKeys: [], checks: [] }
    const victim = must(Object.keys(target.tables).find((t) => t !== 'scratch_note'), '链尾的表')
    const victimShape = must(target.tables[victim], `表 ${victim}`)
    target.tables[victim] = { ...victimShape, columns: { ...victimShape.columns, note: 'text|notnull=0|pk=0|default=' } }
    const call = () => detectChainStep(target, steps)
    expect(call).toThrow(/比迁移链末端还新/)
    expect(call).toThrow(/表 scratch_note/)
    expect(call).toThrow(new RegExp(`表 ${victim} 的列 note`))
  })

  it('结构不属于任何一步（缺了链尾的一张表）时拒绝，并指出最接近的一步与差异', () => {
    const target: StructureShape = JSON.parse(JSON.stringify(tail.shape))
    const dropped = must(Object.keys(target.tables)[0], '链尾的第一张表')
    delete target.tables[dropped]
    const call = () => detectChainStep(target, steps)
    expect(call).toThrow(/不属于迁移链上任何一步/)
    expect(call).toThrow(new RegExp(`最接近第 ${chain.length} 步`))
    expect(call).toThrow(new RegExp(`缺表 ${dropped}`))
  })
})

describe('基线化：各起点（仿开发库，停在迁移 0005，带数据）', () => {
  for (const [label, startSql] of LEDGER_STARTS) {
    it(`${label}：按结构证据把账本补成迁移器生成的样子；表结构与业务数据没动`, () => {
      withDevDb((sqlite) => {
        const before = logicalStateOf(sqlite)
        const result = baselineDatabase(sqlite, MIGRATIONS)
        expect(result.changed).toBe(true)
        expect(result.plan.step.tag).toBe(DEV_STEP_TAG)
        expect(result.plan.pending).toEqual(pendingAfter(DEV_STEP_TAG))
        // 账本：与「迁移器依次应用 0000—0005 时写下的」逐行相同（时间戳就是账本日志里的 when）
        expect(ledgerRows(sqlite)).toEqual(referenceLedger().slice(0, devStep))
        expect(readLedger(sqlite)).toEqual(ledgerFor(chain, devStep))
        expect(withoutLedger(logicalStateOf(sqlite))).toEqual(withoutLedger(before))
      }, startSql)
    })
  }

  it('账本缺失时建出的账本表：建表语句与迁移器自己建的逐字相同，id 列为空值属正常', () => {
    withDevDb((sqlite) => {
      baselineDatabase(sqlite, MIGRATIONS)
      const mine = sqlite.prepare('select sql from sqlite_master where name = ?').get(LEDGER_TABLE) as { sql: string }
      const theirs = referenceDb().prepare('select sql from sqlite_master where name = ?').get(LEDGER_TABLE) as { sql: string }
      expect(mine.sql).toBe(theirs.sql)
      expect(mine.sql).toContain('id SERIAL PRIMARY KEY')
      expect(must(ledgerRows(sqlite)).every((row) => (row as { id: unknown }).id === null)).toBe(true)
    }, `drop table ${LEDGER_TABLE}`)
  })

  it('账本的散列与当前迁移文件不同（时间戳对得上，说明文件在应用之后被改过）：按当前文件改写散列，并指出是第几行', () => {
    withDevDb((sqlite) => {
      const result = baselineDatabase(sqlite, MIGRATIONS)
      expect(result.changed).toBe(true)
      expect(result.plan.drifted).toEqual([3])
      expect(ledgerRows(sqlite)).toEqual(referenceLedger().slice(0, devStep))
    }, `update ${LEDGER_TABLE} set hash = 'stale' where rowid = 3`)
  })

  it('账本本来正确：不写任何东西（复跑安全）；修过之后再跑一遍也不写', () => {
    withDevDb((sqlite) => {
      const before = logicalStateOf(sqlite)
      expect(baselineDatabase(sqlite, MIGRATIONS)).toMatchObject({ changed: false })
      expect(logicalStateOf(sqlite)).toEqual(before)
      sqlite.exec(`delete from ${LEDGER_TABLE}`)
      expect(baselineDatabase(sqlite, MIGRATIONS).changed).toBe(true)
      const afterFirst = logicalStateOf(sqlite)
      expect(baselineDatabase(sqlite, MIGRATIONS).changed).toBe(false)
      expect(logicalStateOf(sqlite)).toEqual(afterFirst)
    })
  })

  it('结构不属于迁移链上任何一步时拒绝（说明最接近的一步与差异），库不被改动', () => {
    withDevDb((sqlite) => {
      const before = logicalStateOf(sqlite)
      const call = () => baselineDatabase(sqlite, MIGRATIONS)
      expect(call).toThrow(BaselineRefused)
      expect(call).toThrow(/不属于迁移链上任何一步/)
      expect(call).toThrow(/列 reviewer/)
      expect(logicalStateOf(sqlite)).toEqual(before)
    }, 'alter table import_item_result drop column reviewer')
  })

  it('结构比链尾还多出对象时拒绝（列出多出的对象），库不被改动', () => {
    withDevDb((sqlite) => {
      const before = logicalStateOf(sqlite)
      const call = () => baselineDatabase(sqlite, MIGRATIONS)
      expect(call).toThrow(/比迁移链末端还新/)
      expect(call).toThrow(/表 scratch_note/)
      expect(logicalStateOf(sqlite)).toEqual(before)
    }, 'create table scratch_note (id integer primary key, note text)')
  })

  it('账本表的列与迁移器生成的不同时拒绝', () => {
    withDevDb((sqlite) => {
      expect(() => planBaseline(sqlite, MIGRATIONS)).toThrow(/缺 hash 或 created_at/)
    }, `alter table ${LEDGER_TABLE} drop column created_at`)
  })

  it('基线化后直接用迁移器补齐（外键保持默认开启）：成功，结果与空库全链一致、数据无损', () => {
    withDevDb((sqlite) => {
      expect(baselineDatabase(sqlite, MIGRATIONS).changed).toBe(true)
      const view = viewOf(sqlite)
      expect(view.ledger).toHaveLength(devStep)
      expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
      migrate(drizzle(sqlite), { migrationsFolder: MIGRATIONS })
      expectSameAsMigrator(sqlite, view)
    }, `delete from ${LEDGER_TABLE}`)
  })
})

describe('升级载体：备份 → 基线化 → 迁移 → 提交前校验', () => {
  /** 报告应当显示：结构停在给定的迁移，只应用了它之后的迁移 */
  const expectAppliedOnlyPending = (report: ReturnType<typeof upgradeDatabase>, afterTag: string): void => {
    expect(report.status).toBe('upgraded')
    expect(report.step.tag).toBe(afterTag)
    expect(report.applied).toEqual(pendingAfter(afterTag))
  }

  it('仿开发库（停在迁移 0005，账本正确）：只应用未应用的迁移；数据无损；结构、账本、建表语句与空库全链一致', () => {
    const { path, backupRoot } = devFile('upgrade-ok')
    const view = withDb(path, viewOf)
    const report = upgradeDatabase(path, { backupRoot })
    expectAppliedOnlyPending(report, DEV_STEP_TAG)
    expect(report.ledgerRewritten).toBe(false)
    expect(report.tablesBefore).toHaveLength(Object.keys(must(steps[devStep]).shape.tables).length)
    expect(report.tablesAfter).toHaveLength(Object.keys(tail.shape.tables).length)
    expect(report.tablesAfter.length).toBeGreaterThan(report.tablesBefore.length)
    expect(report.existing.map((t) => t.table)).toEqual([...view.before.keys()])
    // 有数据的存量表：行数前后相同，按升级前的列逐行比对一致（条数出自本文件的起始数据）
    expect(report.existing.filter((t) => t.rowsBefore > 0).map((t) => [t.table, t.rowsBefore, t.rowsAfter, t.dataIntact])).toEqual([
      ['audit_item', 4, 4, true],
      ['import_batch', 1, 1, true],
      ['import_item_result', 77, 77, true],
      ['maturity_criteria', 8, 8, true],
      ['standard_discipline', 1, 1, true],
      ['standard_subsection', 3, 3, true],
      ['standard_version', 1, 1, true],
    ])
    withDb(path, (sqlite) => expectSameAsMigrator(sqlite, view))
  })

  it('命令行输出：带目标库、备份目录、应用的迁移、迁移前后的表数与回退办法', () => {
    const { path, backupRoot } = devFile('upgrade-report')
    const report = upgradeDatabase(path, { backupRoot })
    const lines = formatReport(report).join('\n')
    expect(lines).toContain(path)
    expect(lines).toContain(must(report.backup).dir)
    expect(lines).toContain(`本次应用的迁移（${pendingAfter(DEV_STEP_TAG).length} 个）`)
    expect(lines).toContain(`表数：${report.tablesBefore.length} → ${report.tablesAfter.length}`)
    expect(lines).toContain('import_item_result：77 行 → 77 行')
    expect(lines).toMatch(/回退办法.*先移走/)
  })

  it('升级之后再跑迁移器：它发现无事可做（账本被它认账）', () => {
    const { path, backupRoot } = devFile('upgrade-then-migrator')
    upgradeDatabase(path, { backupRoot })
    withDb(path, (sqlite) => {
      const before = logicalStateOf(sqlite)
      migrate(drizzle(sqlite), { migrationsFolder: MIGRATIONS })
      expect(logicalStateOf(sqlite)).toEqual(before)
    })
  })

  for (const [index, [label, startSql]] of LEDGER_STARTS.entries()) {
    it(`升级载体内含基线化——${label}：只应用未应用的迁移，结果与参照物一致，报告写明账本被改写`, () => {
      const { path, backupRoot } = devFile(`upgrade-repair-${index}`)
      withDb(path, (sqlite) => sqlite.exec(startSql))
      const view = withDb(path, viewOf)
      const report = upgradeDatabase(path, { backupRoot })
      expectAppliedOnlyPending(report, DEV_STEP_TAG)
      expect(report.ledgerRewritten).toBe(true)
      withDb(path, (sqlite) => expectSameAsMigrator(sqlite, view))
    })
  }

  it('账本散列与当前迁移文件不同（文件在应用之后被改过）：升级时按当前文件改写，报告点明是第几行', () => {
    const { path, backupRoot } = devFile('upgrade-drift')
    withDb(path, (sqlite) => sqlite.exec(`update ${LEDGER_TABLE} set hash = 'stale' where rowid = 3`))
    const report = upgradeDatabase(path, { backupRoot })
    expect(report.ledgerRewritten).toBe(true)
    expect(report.ledgerDrifted).toEqual([3])
    expect(formatReport(report).join('\n')).toMatch(/原账本第 3 行的散列与当前迁移文件不同/)
  })

  it('带上预写日志的副本（开发库的当前状态）：备份连预写日志一起存；升级后数据是预写日志里的最新内容', () => {
    const pair = buildCheckpointedPair('pair-with-wal')
    const backupRoot = join(workDir('pair-with-wal-backups'), 'backups')
    // 升级前：停在迁移 0005，77 条解析结果都是「已确认」（这次更新只在预写日志里）
    const before = viewOfFamilyIn(pair.withWal)
    expect(before.ledger).toHaveLength(devStep)
    const report = upgradeDatabase(pair.withWal, { backupRoot })
    expectAppliedOnlyPending(report, DEV_STEP_TAG)
    expect(report.backup?.files).toEqual(['dev-copy.db', 'dev-copy.db-wal', 'dev-copy.db-shm'])
    withDb(pair.withWal, (sqlite) => {
      expectSameAsMigrator(sqlite, before)
      const confirmed = sqlite.prepare("select count(*) as n from import_item_result where review_status = 'confirmed'").get() as { n: number }
      expect(confirmed.n).toBe(77)
    })
  })

  it('只复制主文件的副本（上次检查点时的旧状态）：它停在更早的一步，升级会多应用迁移，数据是旧状态的数据', () => {
    const pair = buildCheckpointedPair('pair-main-only')
    const backupRoot = join(workDir('pair-main-only-backups'), 'backups')
    // 升级前：停在迁移 0004，77 条解析结果还是「待校核」——预写日志里的那次更新不属于这个副本
    const before = viewOfFamilyIn(pair.mainOnly)
    expect(before.ledger).toHaveLength(stepAfter(chain, CHECKPOINT_STEP_TAG))
    const report = upgradeDatabase(pair.mainOnly, { backupRoot })
    expectAppliedOnlyPending(report, CHECKPOINT_STEP_TAG)
    expect(report.applied).toContain(DEV_STEP_TAG)
    withDb(pair.mainOnly, (sqlite) => {
      expectSameAsMigrator(sqlite, before)
      const pending = sqlite.prepare("select count(*) as n from import_item_result where review_status = 'pending'").get() as { n: number }
      expect(pending.n).toBe(77)
    })
  })

  it('全新的空库：视为第 0 步，补齐全链，结果与迁移器在空库上跑完整条迁移链相同', () => {
    const dir = workDir('upgrade-empty')
    const path = join(dir, 'empty.db')
    writeFileSync(path, '')
    const report = upgradeDatabase(path, { backupRoot: join(dir, 'backups') })
    expect(report.status).toBe('upgraded')
    expect(report.step.index).toBe(0)
    expect(report.ledgerStatus).toBe('missing')
    expect(report.ledgerRewritten).toBe(true)
    expect(report.applied).toEqual(chain.map((m) => m.tag))
    withDb(path, (sqlite) => {
      expect(ledgerRows(sqlite)).toEqual(referenceLedger())
      expect(schemaText(sqlite)).toBe(schemaText(referenceDb()))
    })
  })

  it('已是最新：不做任何改动、不建备份，但照样做一遍检查并把结果打印出来', () => {
    const { path, backupRoot } = devFile('upgrade-up-to-date')
    upgradeDatabase(path, { backupRoot })
    const stamp = stampOf(path)
    const again = upgradeDatabase(path, { backupRoot })
    expect(again.status).toBe('up-to-date')
    expect(again.backup).toBeNull()
    expect(stampOf(path)).toBe(stamp)
    expect(readdirSync(backupRoot)).toHaveLength(1)
    const lines = formatReport(again)
    expect(lines).toContain('迁移已全部应用、账本正确：已是最新，没有做任何改动。')
    expect(lines.join('\n')).toMatch(/检查结果（全部通过）：.*外键检查无违例；完整性检查通过/)
  })

  /** 造一个「已经升到链尾」的仿开发库文件 */
  const upgradedFile = (slug: string): { path: string; backupRoot: string } => {
    const made = devFile(slug)
    upgradeDatabase(made.path, { backupRoot: made.backupRoot })
    return made
  }

  it('已是最新但外键检查发现违例（例如留下了一行指向不存在批次的解析结果）：报出来，不建备份，库未被改动', () => {
    const { path, backupRoot } = upgradedFile('check-up-to-date-foreign-key')
    withDb(path, (sqlite) => {
      // 外键开着时插不进悬空引用：先关掉再插，模拟「迁移期间推迟了外键检查、问题没被发现」留下的后果
      sqlite.pragma('foreign_keys = OFF')
      sqlite.prepare("insert into import_item_result (batch_id, code, subsection_code, parsed_json) values (999, 'ORG 9.9.9', '9.9', '{}')").run()
    })
    const stamp = stampOf(path)
    const error = upgradeErrorOf(path, { backupRoot })
    expect(error.kind).toBe('unhealthy')
    expect(error.message).toMatch(/库已是最新、没有做任何改动，但外键检查发现 1 条违例/)
    expect(stampOf(path)).toBe(stamp)
    expect(readdirSync(backupRoot)).toHaveLength(1)
  })

  it('已是最新但完整性检查发现问题（库文件里一张表的页头损坏）：同样报出来，库未被改动', () => {
    const { path, backupRoot } = upgradedFile('check-up-to-date-integrity')
    damageTablePage(path, 'app_meta')
    const stamp = stampOf(path)
    const error = upgradeErrorOf(path, { backupRoot })
    expect(error.kind).toBe('unhealthy')
    // 库文件损坏时，完整性检查要么报出问题所在，要么检查语句本身被数据库拒绝——两种都必须当成「没通过」
    expect(error.message).toMatch(/库已是最新、没有做任何改动，但完整性检查(未通过|没能完成)/)
    expect(stampOf(path)).toBe(stamp)
    expect(readdirSync(backupRoot)).toHaveLength(1)
  })

  it('命令行的退出码：已是最新且检查全过是 0；已是最新但检查发现问题是非零——所以它能当标准命令跑完后的「复核」用', () => {
    const healthy = upgradedFile('cli-up-to-date-healthy')
    const fine = runNode([tsxCli(), join(repoRoot, 'server/db/upgrade.ts')], {
      cwd: repoRoot, tempRoot: area.root, databaseUrl: healthy.path, env: { UPGRADE_BACKUP_DIR: healthy.backupRoot },
    })
    expect(fine.status, fine.output).toBe(0)
    expect(fine.output).toContain('检查结果（全部通过）')

    const broken = upgradedFile('cli-up-to-date-foreign-key')
    withDb(broken.path, (sqlite) => {
      sqlite.pragma('foreign_keys = OFF')
      sqlite.prepare("insert into import_item_result (batch_id, code, subsection_code, parsed_json) values (999, 'ORG 9.9.9', '9.9', '{}')").run()
    })
    const failed = runNode([tsxCli(), join(repoRoot, 'server/db/upgrade.ts')], {
      cwd: repoRoot, tempRoot: area.root, databaseUrl: broken.path, env: { UPGRADE_BACKUP_DIR: broken.backupRoot },
    })
    expect(failed.status).not.toBe(0)
    expect(failed.output).toMatch(/外键检查发现 1 条违例/)
  })

  it('备份：一族文件与升级前逐项相同并附清单；按回退办法恢复后，库回到升级前的样子', () => {
    const pair = buildCheckpointedPair('backup-restore')
    const backupRoot = join(workDir('backup-restore-backups'), 'backups')
    const before = viewOfFamilyIn(pair.withWal)
    const report = upgradeDatabase(pair.withWal, { backupRoot })
    const backup = must(report.backup)
    expect(backup.files).toEqual(['dev-copy.db', 'dev-copy.db-wal', 'dev-copy.db-shm'])
    expect(statSync(join(backup.dir, 'dev-copy.db-wal')).size).toBeGreaterThan(0)
    const manifest = JSON.parse(readFileSync(join(backup.dir, 'manifest.json'), 'utf8')) as { target: string; files: string[] }
    expect(manifest.target).toBe(report.target)
    expect(manifest.files).toEqual(backup.files)
    // 回退：把现用文件移走，再把备份目录里的文件复制回目标位置
    rmSync(pair.withWal)
    for (const suffix of ['-wal', '-shm']) rmSync(`${pair.withWal}${suffix}`, { force: true })
    for (const file of backup.files) copyFileSync(join(backup.dir, file), join(dirname(pair.withWal), file))
    withDb(pair.withWal, (sqlite) => expect(viewOf(sqlite)).toEqual(before))
  })
})

describe('升级载体：拒绝与失败时不改库', () => {
  it('结构不属于迁移链上任何一步时拒绝：不建备份、不基线化、不迁移，库不被改动', () => {
    const { path, backupRoot } = devFile('refuse-off-chain')
    withDb(path, (sqlite) => sqlite.exec('alter table import_item_result drop column reviewer'))
    const before = withDb(path, logicalStateOf)
    const error = upgradeErrorOf(path, { backupRoot })
    expect(error.kind).toBe('refused')
    expect(error.message).toMatch(/不属于迁移链上任何一步/)
    expect(withDb(path, logicalStateOf)).toEqual(before)
    expect(existsSync(backupRoot)).toBe(false)
  })

  it('结构比链尾还多出对象时拒绝（哪怕迁移已全部应用），库不被改动', () => {
    const dir = workDir('refuse-beyond')
    const path = join(dir, 'dev.db')
    buildDevDb(path, chain.length)
    withDb(path, (sqlite) => sqlite.exec('alter table import_batch add note text'))
    const before = withDb(path, logicalStateOf)
    const error = upgradeErrorOf(path, { backupRoot: join(dir, 'backups') })
    expect(error.kind).toBe('refused')
    expect(error.message).toMatch(/比迁移链末端还新/)
    expect(error.message).toMatch(/表 import_batch 的列 note/)
    expect(withDb(path, logicalStateOf)).toEqual(before)
  })

  it('目标是开发库路径而未经确认时拒绝（哪怕那个位置只是临时目录里的一个副本）——地址换几种写法照样拒绝；确认后才执行', () => {
    const dir = workDir('refuse-real-path')
    mkdirSync(join(dir, 'data'))
    const path = join(dir, 'data', 'audit.db')
    buildDevDb(path)
    const family = ['', '-wal', '-shm'].map((suffix) => path + suffix)
    const backupRoot = join(dir, 'backups')
    // 同一个文件的几种写法：`.`、重复斜杠、`..`、反斜杠加结尾句点
    const spellings = [path, join(dir, 'data', '.', 'audit.db'), `${dir}/data//audit.db`, `${dir}/x/../data/audit.db`, `${dir}\\data\\audit.db.`]
    for (const spelling of spellings) {
      const stamps = family.map(stampOf)
      const error = upgradeErrorOf(spelling, { backupRoot })
      expect(error.kind, spelling).toBe('refused')
      expect(error.message, spelling).toContain('UPGRADE_ALLOW_REAL_DATA')
      expect(family.map(stampOf), `写法 ${spelling}：被拒绝时不得打开目标库（连预写日志、共享内存文件都不该被创建）`).toEqual(stamps)
      expect(existsSync(backupRoot)).toBe(false)
    }
    expect(upgradeDatabase(path, { backupRoot, allowRealData: true }).status).toBe('upgraded')
  })

  it('目标库不存在时拒绝，且不新建文件', () => {
    const dir = workDir('refuse-missing')
    const path = join(dir, 'nope.db')
    const error = upgradeErrorOf(path, { backupRoot: join(dir, 'backups') })
    expect(error.kind).toBe('refused')
    expect(error.message).toMatch(/目标库不存在/)
    expect(existsSync(path)).toBe(false)
  })

  it('迁移中途失败：整体回滚，库与升级前逐项相同（账本、结构、数据）；升级前的备份仍在', () => {
    const { path, folder, backupRoot } = customChainDb('rollback-failure', THING_BASE,
      'ALTER TABLE `thing` ADD `note` text NOT NULL;', THING_SEED)
    const before = withDb(path, logicalStateOf)
    const error = upgradeErrorOf(path, { migrationsFolder: folder, backupRoot })
    expect(error.kind).toBe('failed')
    expect(error.message).toMatch(/0001_next/)
    expect(error.message).toMatch(/已整体回滚/)
    expect(withDb(path, logicalStateOf)).toEqual(before)
    expect(readdirSync(backupRoot)).toHaveLength(1)
  })

  it('迁移改动了存量数据：默认整体回滚并说明；显式允许后才提交', () => {
    const make = (slug: string) => customChainDb(slug, THING_BASE,
      "ALTER TABLE `thing` ADD `extra` text;--> statement-breakpoint\nUPDATE `thing` SET `name` = 'changed';", THING_SEED)
    const refused = make('rollback-data-change-default')
    const before = withDb(refused.path, logicalStateOf)
    const error = upgradeErrorOf(refused.path, { migrationsFolder: refused.folder, backupRoot: refused.backupRoot })
    expect(error.kind).toBe('failed')
    expect(error.message).toMatch(/改动了存量数据.*thing/)
    expect(error.message).toMatch(/UPGRADE_ALLOW_DATA_CHANGE/)
    expect(withDb(refused.path, logicalStateOf)).toEqual(before)

    const allowed = make('rollback-data-change-allowed')
    const report = upgradeDatabase(allowed.path, { migrationsFolder: allowed.folder, backupRoot: allowed.backupRoot, allowDataChange: true })
    expect(report.status).toBe('upgraded')
    expect(report.existing).toEqual([{ table: 'thing', rowsBefore: 2, rowsAfter: 2, dataIntact: false }])
  })

  it('迁移在存量数据上留下悬空外键（迁移期间推迟了外键检查，语句本身不报错）：提交前的外键检查拦下，整体回滚', () => {
    const { path, folder, backupRoot } = customChainDb('rollback-foreign-key',
      'CREATE TABLE `parent` (`id` integer PRIMARY KEY);--> statement-breakpoint\n'
      + 'CREATE TABLE `child` (`id` integer PRIMARY KEY, `parent_id` integer REFERENCES `parent`(`id`));',
      'PRAGMA defer_foreign_keys = ON;--> statement-breakpoint\nALTER TABLE `child` ADD `extra` text;--> statement-breakpoint\nDELETE FROM `parent`;',
      ['insert into parent (id) values (1)', 'insert into child (id, parent_id) values (1, 1)'])
    const before = withDb(path, logicalStateOf)
    const error = upgradeErrorOf(path, { migrationsFolder: folder, backupRoot })
    expect(error.kind).toBe('failed')
    expect(error.message).toMatch(/外键检查发现 1 条违例/)
    expect(error.message).toMatch(/已整体回滚/)
    expect(withDb(path, logicalStateOf)).toEqual(before)
  })

  it('提交本身被数据库拒绝（迁移推迟了外键检查却没在结尾清计数：数据其实一致，未决计数不为零）：同样按「已回滚」报告，库与升级前逐项相同', () => {
    const { path, folder, backupRoot } = customChainDb('rollback-commit-rejected',
      'CREATE TABLE `parent` (`id` integer PRIMARY KEY);--> statement-breakpoint\n'
      + 'CREATE TABLE `child` (`id` integer PRIMARY KEY, `parent_id` integer REFERENCES `parent`(`id`));',
      // 重建父表的常见写法，但只推迟外键检查、没有在结尾关掉：删旧表时攒下的未决计数没有清，提交被拒
      'PRAGMA defer_foreign_keys = ON;--> statement-breakpoint\n'
      + 'CREATE TABLE `__new_parent` (`id` integer PRIMARY KEY, `note` text);--> statement-breakpoint\n'
      + 'INSERT INTO `__new_parent`(`id`) SELECT `id` FROM `parent`;--> statement-breakpoint\n'
      + 'DROP TABLE `parent`;--> statement-breakpoint\n'
      + 'ALTER TABLE `__new_parent` RENAME TO `parent`;',
      ['insert into parent (id) values (1)', 'insert into child (id, parent_id) values (1, 1)'])
    const before = withDb(path, logicalStateOf)
    const error = upgradeErrorOf(path, { migrationsFolder: folder, backupRoot })
    expect(error.kind).toBe('failed')
    expect(error.message).toMatch(/FOREIGN KEY constraint failed/)
    expect(error.message).toMatch(/已整体回滚/)
    expect(withDb(path, logicalStateOf)).toEqual(before)
  })
})

/** 目录快照里的文件名（条目形如「名字:大小:修改时间」） */
const namesOf = (stamps: string[]): string[] => stamps.map((entry) => entry.slice(0, entry.indexOf(':')))

describe('判定阶段不在目标库上打开：已是最新或被拒绝时，目标库一族文件的大小与修改时间不变', () => {
  it('对照——在目标库上打开就会留下痕迹，所以判定阶段改在副本上开（仓库自带的数据库引擎在 Windows 上的行为，2026-11-24 实测）', () => {
    // ① 带预写日志的一组文件：读写打开、读一下、关闭 → 预写日志被检查点写回主文件，两个旁文件被删
    const hot = buildCheckpointedPair('judge-control-hot-wal', UPGRADED)
    const hotDir = dirname(hot.withWal)
    const before = dirStamps(hotDir)
    withDb(hot.withWal, (sqlite) => {
      const confirmed = sqlite.prepare("select count(*) as n from import_item_result where review_status = 'confirmed'").get() as { n: number }
      expect(confirmed.n, '读到的应是预写日志里的最新内容').toBe(77)
    })
    const after = dirStamps(hotDir)
    expect(namesOf(after)).toEqual(['dev-copy.db'])
    expect(after[0]).not.toBe(before[0])

    // ② 预写日志模式下干净关闭的库（没有旁文件）：只读打开、读一下、关闭 → 多出预写日志与共享内存两个文件
    const cleanDir = workDir('judge-control-clean-wal')
    const clean = join(cleanDir, 'dev.db')
    withDb(clean, (sqlite) => {
      sqlite.pragma('journal_mode = WAL')
      applyChainUpTo(sqlite, chain, chain.length)
      seedDevData(sqlite)
    })
    expect(readdirSync(cleanDir)).toEqual(['dev.db'])
    const readonly = new Database(clean, { readonly: true, fileMustExist: true })
    readonly.prepare('select count(*) from import_item_result').get()
    readonly.close()
    expect(readdirSync(cleanDir).sort()).toEqual(['dev.db', 'dev.db-shm', 'dev.db-wal'])
  })

  it('已是最新、库带着预写日志（开发库的现状）：全程不打开目标库——一族文件原样、不建备份、判定用的副本已删除', () => {
    const pair = buildCheckpointedPair('judge-up-to-date-hot-wal', UPGRADED)
    const dir = dirname(pair.withWal)
    const before = dirStamps(dir)
    expect(namesOf(before)).toEqual(['dev-copy.db', 'dev-copy.db-shm', 'dev-copy.db-wal'])
    const leftovers = judgeDirs()
    const backupRoot = join(workDir('judge-up-to-date-hot-wal-backups'), 'backups')
    const report = upgradeDatabase(pair.withWal, { backupRoot })
    expect(report.status).toBe('up-to-date')
    expect(dirStamps(dir), '已是最新：一族文件的大小与修改时间都不变，也不多出或少掉文件').toEqual(before)
    expect(existsSync(backupRoot)).toBe(false)
    expect(judgeDirs().filter((name) => !leftovers.includes(name)), '判定用的副本用完要删除').toEqual([])
  })

  it('已是最新、预写日志模式下干净关闭的库（没有旁文件）：主文件原样，也不新建旁文件', () => {
    const dir = workDir('judge-up-to-date-clean-wal')
    const path = join(dir, 'dev.db')
    withDb(path, (sqlite) => {
      sqlite.pragma('journal_mode = WAL')
      applyChainUpTo(sqlite, chain, chain.length)
      seedDevData(sqlite)
    })
    expect(readdirSync(dir)).toEqual(['dev.db'])
    const before = dirStamps(dir)
    const report = upgradeDatabase(path, { backupRoot: join(dir, 'backups') })
    expect(report.status).toBe('up-to-date')
    expect(dirStamps(dir)).toEqual(before)
  })

  it('结构比迁移链末端还多出对象而被拒绝（库带着预写日志）：目标库同样全程不被打开', () => {
    const pair = buildCheckpointedPair('judge-refused-hot-wal', {
      before: UPGRADED.before,
      after: (sqlite) => {
        sqlite.exec('alter table import_batch add note text')
        UPGRADED.after(sqlite)
      },
    })
    const dir = dirname(pair.withWal)
    const before = dirStamps(dir)
    const backupRoot = join(workDir('judge-refused-hot-wal-backups'), 'backups')
    const error = upgradeErrorOf(pair.withWal, { backupRoot })
    expect(error.kind).toBe('refused')
    expect(error.message).toMatch(/比迁移链末端还新/)
    expect(dirStamps(dir)).toEqual(before)
    expect(existsSync(backupRoot)).toBe(false)
  })
})

describe('基线化命令行 npm run db:baseline（子进程里跑 server/db/baseline.ts）', () => {
  /** 工作目录固定是仓库根目录（与 npm 脚本一致）；其余选项（目标库、环境变量）由用例给 */
  const runBaseline = (options: Omit<Parameters<typeof runNode>[1], 'cwd' | 'tempRoot'>): { status: number | null; output: string } =>
    runNode([tsxCli(), join(repoRoot, 'server/db/baseline.ts')], { cwd: repoRoot, tempRoot: area.root, ...options })

  it('目标是开发库的路径形状而未经确认：退出码 2、提示设置 BASELINE_ALLOW_REAL_DATA，不打开任何库', () => {
    const dir = workDir('cli-baseline-refuse')
    mkdirSync(join(dir, 'data'))
    const path = join(dir, 'data', 'audit.db')
    buildDevDb(path)
    const family = ['', '-wal', '-shm'].map((suffix) => path + suffix)
    const stamps = family.map(stampOf)
    const result = runBaseline({ databaseUrl: join(dir, 'data', '.', 'audit.db'), devPathShape: true })
    expect(result.status, result.output).toBe(2)
    expect(result.output).toContain('BASELINE_ALLOW_REAL_DATA')
    expect(family.map(stampOf), '被拒绝时不得打开目标库').toEqual(stamps)
  })

  it('账本已经一致、库带着预写日志（停在迁移 0005）：退出码 0，报「无需基线化：未写任何东西」，一族文件的大小与修改时间都不变', () => {
    const pair = buildCheckpointedPair('cli-baseline-noop')
    const dir = dirname(pair.withWal)
    const before = dirStamps(dir)
    const leftovers = judgeDirs()
    const result = runBaseline({ databaseUrl: pair.withWal })
    expect(result.status, result.output).toBe(0)
    expect(result.output).toContain('账本已经一致，无需基线化：未写任何东西')
    expect(result.output).toContain('接下来用 npm run db:upgrade 应用尚未应用的迁移')
    expect(dirStamps(dir), '无需基线化：一族文件的大小与修改时间都不变').toEqual(before)
    expect(judgeDirs().filter((name) => !leftovers.includes(name)), '判定用的副本用完要删除').toEqual([])
  })

  it('账本被清空、库带着预写日志：退出码 0，账本补回与迁移器生成的一致；表结构与业务数据没动', () => {
    const pair = buildCheckpointedPair('cli-baseline-repair', {
      before: DEV_ORIGIN.before,
      after: (sqlite) => {
        applyChainUpTo(sqlite, chain, devStep)
        sqlite.exec(`delete from ${LEDGER_TABLE}`)
      },
    })
    // 取样子用复制件（打开带预写日志的库会改动文件），不碰原件
    const view = viewOfFamilyIn(pair.withWal)
    const result = runBaseline({ databaseUrl: pair.withWal })
    expect(result.status, result.output).toBe(0)
    expect(result.output).toContain(`基线化完成：账本已补成 ${devStep} 行`)
    withDb(pair.withWal, (sqlite) => {
      expect(ledgerRows(sqlite)).toEqual(referenceLedger().slice(0, devStep))
      expect(viewOf(sqlite).before).toEqual(view.before)
    })
  })
})

describe('命令行守卫与辅助函数', () => {
  it('目标库地址必须显式给出；目标是开发库时须另行确认（不区分大小写与斜杠方向）；不接内存库', () => {
    expect(() => requireTargetUrl(undefined, false, TOOL)).toThrow(/DATABASE_URL/)
    expect(() => requireTargetUrl('', false, TOOL)).toThrow(/DATABASE_URL/)
    expect(() => requireTargetUrl('./data/audit.db', false, TOOL)).toThrow(/UPGRADE_ALLOW_REAL_DATA/)
    expect(() => requireTargetUrl('D:\\x\\data\\audit.db', false, TOOL)).toThrow(/UPGRADE_ALLOW_REAL_DATA/)
    expect(() => requireTargetUrl('./Data/Audit.DB', false, TOOL)).toThrow(/UPGRADE_ALLOW_REAL_DATA/)
    expect(() => requireTargetUrl(':memory:', false, TOOL)).toThrow(/只支持文件型数据库/)
    expect(requireTargetUrl('./data/test-x.db', false, TOOL)).toBe('./data/test-x.db')
    expect(requireTargetUrl('./data/audit.db', true, TOOL)).toBe('./data/audit.db')
  })

  /** 打开的是开发库 data/audit.db 的各种写法：`.`、`..`、重复斜杠、两种斜杠混用、大小写，
   *  以及 Windows 打开文件时忽略的结尾句点、空格、斜杠（见 isRealDataDbPath 的说明）。2026-11-24 把相对的写法换成一个
   *  临时库的名字逐个实测过：只读打开的都是同一个文件 */
  const DEV_PATH_SPELLINGS = [
    'data/audit.db', './data/audit.db', '.\\data\\audit.db', 'data\\audit.db', './Data/Audit.DB', 'D:\\x\\data\\audit.db', '/x/data/audit.db',
    './data/./audit.db', 'data//audit.db', 'data/./audit.db', 'x/../data/audit.db', 'data\\..\\data\\audit.db', 'x\\..\\data\\./audit.db',
    './data/audit.db.', 'data/audit.db ', 'data/audit.db...', 'data/audit.db. ', 'data/audit.db/', 'data/audit.db\\', 'data/audit.db/.', 'data/audit.db/. ',
  ]

  it('开发库的地址先规范化再判定：写法不同、打开的却是同一个文件的地址都被认出来', () => {
    for (const spelling of DEV_PATH_SPELLINGS) expect(isRealDataDbPath(spelling), spelling).toBe(true)
    // 当前目录就是 data 目录时只写文件名，打开的也是它
    const dataDir = join(area.root, 'data')
    expect(isRealDataDbPath('audit.db', dataDir), 'audit.db').toBe(true)
    expect(isRealDataDbPath('.\\AUDIT.DB.', dataDir), '.\\AUDIT.DB.').toBe(true)
  })

  it('不是开发库的地址不被误拦：名字相近的、上一级目录叫别的、内存库、临时目录里的库', () => {
    const others = [
      './data/test-x.db', './data/audit-copy.db', 'D:\\x\\mydata\\audit.db', 'D:\\x\\data\\audit.db.bak', 'D:\\x\\data\\Audit copy.db',
      'D:\\x\\data', 'D:\\x\\data\\', ':memory:', 'file:data/audit.db', 'data./audit.db', 'data /audit.db',
    ]
    for (const other of others) expect(isRealDataDbPath(other), other).toBe(false)
    for (const slug of ['guard-ok', 'guard-ok/data', 'guard-ok/data/audit']) {
      const dir = workDir(slug)
      const path = join(dir, 'dev.db')
      buildDevDb(path)
      for (const spelling of [path, join(dir, '.', 'dev.db'), `${dir}//dev.db`, `${dir}\\sub\\..\\dev.db`]) {
        expect(isRealDataDbPath(spelling), spelling).toBe(false)
        expect(requireTargetUrl(spelling, false, TOOL), spelling).toBe(spelling)
      }
    }
    // 当前目录不是 data 目录时，只写文件名打开的不是开发库
    expect(isRealDataDbPath('audit.db', join(area.root, 'elsewhere'))).toBe(false)
  })

  it('四个入口共用的那份判定：开发库的各种写法一律要求确认，确认后原样放行；种子脚本的入口同样拦得住', () => {
    for (const spelling of DEV_PATH_SPELLINGS) {
      expect(() => requireTargetUrl(spelling, false, TOOL), spelling).toThrow(/UPGRADE_ALLOW_REAL_DATA/)
      expect(requireTargetUrl(spelling, true, TOOL), spelling).toBe(spelling)
      expect(() => requireSeedTarget(spelling, undefined), spelling).toThrow(/SEED_ALLOW_REAL_DATA/)
    }
    expect(() => requireSeedTarget('./data/./audit.db', '0')).toThrow(/SEED_ALLOW_REAL_DATA/)
    expect(requireSeedTarget('./data/./audit.db', '1')).toBe('./data/./audit.db')
  })

  it('默认备份根目录在仓库的 data/backups 下；.gitignore 里有 data/ 规则，整个目录（连同备份）被版本控制忽略', () => {
    expect(defaultBackupRoot()).toBe(join(repoRoot, 'data', 'backups'))
    const ignoreRules = readFileSync(join(repoRoot, '.gitignore'), 'utf8').split(/\r?\n/).map((line) => line.trim())
    expect(ignoreRules, '备份留在本机、不进版本控制，靠的是这条规则').toContain('data/')
  })

  it('内容摘要：与行的物理顺序无关；1 与 "1"、空值与空串分得清', () => {
    withDb(':memory:', (a) => withDb(':memory:', (b) => {
      a.exec("create table t (v); insert into t values (1), (null), ('')")
      b.exec("create table t (v); insert into t values (''), (null), (1)")
      expect(tableDigest(a, 't', ['v'])).toEqual(tableDigest(b, 't', ['v']))
      expect(tableDigest(a, 't', ['v']).rows).toBe(3)
      b.exec("update t set v = '1' where v = 1")
      expect(tableDigest(a, 't', ['v']).digest).not.toBe(tableDigest(b, 't', ['v']).digest)
    }))
  })
})
