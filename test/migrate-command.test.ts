// 带存量数据的库走完整条迁移链的测试（里程碑 0 工单 05），以及标准迁移命令的目标库防护（里程碑 0 工单 04 追加）。
// 背景：迁移 0006、0007 会重建表。迁移器在一个事务里执行迁移，而「外键开关」在事务内改不了（迁移文件里原有的
// PRAGMA foreign_keys=OFF 因此不起作用），删旧表时子表的行还引用着它——库里只要有行，标准命令就失败；空库没有行，
// 所以只在空库上验证过的迁移从来暴露不出来。
// 修法写在迁移文件里：开头「PRAGMA defer_foreign_keys = ON」把外键检查推迟到提交，结尾「= OFF」清掉重建表攒下的未决计数。
// 这里守住：带数据的库经迁移器本体、经标准命令（子进程里跑 drizzle-kit 命令行）都能走通且数据无损；
// 不带目标库时标准命令拒绝执行；不连库的命令不受影响。
// 隔离：只用内存库与系统临时目录里的库，子进程的目标库都指向临时目录；结束时比对真实库一族文件
//（主文件、预写日志、共享内存）与真实存档目录的前后状态。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterAll, describe, expect, it } from 'vitest'
import { REAL_DATA_DB, readMigrationChain } from '../server/db/baseline'
import {
  applyChainUpTo,
  expectSameAsReference,
  ledgerRows,
  must,
  referenceDatabase,
  viewOf,
  withDb,
  writeChain,
} from './helpers/db-test-kit'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
const MIGRATIONS = join(repoRoot, 'server/db/migrations')
/** 开发库停在的迁移（2026-11-24 在副本上实测：账本六行） */
const DEV_STEP_TAG = '0005_sudden_pestilence'
/** 迁移器本体在空库上跑完整条迁移链的产物，作为参照物；整个测试文件共用一份 */
let reference: Database.Database | null = null
const referenceDb = (): Database.Database => (reference ??= referenceDatabase(MIGRATIONS))

const chain = readMigrationChain(MIGRATIONS)
/** 停在给定迁移之后时，已应用的迁移个数 */
function stepAfter(tag: string): number {
  const index = chain.findIndex((m) => m.tag === tag)
  if (index < 0) throw new Error(`迁移链里没有 ${tag}（迁移文件改过名？请同步更新本测试的起点定义）`)
  return index + 1
}

// —— 真实数据守卫：测试期间真实存档目录与开发库不应被创建、删除或改写（与端到端测试同一做法）——
const { snapshot, fileStamp } = createTestIsolation('data/test-migrate')
const realUploadsBefore = snapshot('data/uploads')
const REAL_DB_FILES = ['data/audit.db', 'data/audit.db-wal', 'data/audit.db-shm']
const realDbBefore = REAL_DB_FILES.map(fileStamp)

const tmpRoot = mkdtempSync(join(tmpdir(), 'audit-m0-migrate-test-'))
/** 每个用例一个专属子目录（名字只用英文字母、数字与连字符） */
const workDir = (slug: string): string => {
  const dir = join(tmpRoot, slug)
  mkdirSync(dir, { recursive: true })
  return dir
}
const sha256 = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

/** 开发库「已经发布过条款」时的数据：8 张表都有行——版本、专业、子部分、77 条条款、60 条成熟度判据
 * （前 20 条条款各三档，对应真实样本的 20 组）、1 个已发布批次、77 条已确认的解析结果、1 行元数据。
 *  取值照发布服务的写法，外键与唯一约束都满足 */
function seedRichData(sqlite: Database.Database): void {
  const insert = (table: string, values: Record<string, unknown>) =>
    sqlite.prepare(`insert into ${table} (${Object.keys(values).join(', ')}) values (${Object.keys(values).map(() => '?').join(', ')})`)
      .run(...Object.values(values))
  const VERSION = 'Ed18R1'
  const DISCIPLINE = 'ORG'
  insert('app_meta', { key: 'schema_note', value: 'fixture' })
  insert('standard_version', { code: VERSION, name: '第 18 版第 1 次修订', status: 'published' })
  insert('standard_discipline', { code: DISCIPLINE, name: '组织与管理体系', not_applicable: 0 })
  insert('standard_discipline', { code: 'FLT', name: '飞行', not_applicable: 0 })
  const subsections = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1']
  for (const code of subsections) insert('standard_subsection', { discipline_code: DISCIPLINE, version_code: VERSION, code, title: `子部分 ${code}` })
  const batch = insert('import_batch', {
    file_name: 'ism-org-en.docx', file_hash: '0f43ebc01157e711a4141cf29825c00129e5484bbc4b88b1113a57d26b9a0ee3',
    version_code: VERSION, importer: '演示账号', import_time: '2026-11-22T17:29:41.445Z', status: 'published',
    upload_path: 'data/uploads/standard-import/2026-11-22/x.docx', stats_json: '{}',
    publish_time: '2026-11-23T08:10:00.000Z', publish_residual_ack: 0,
  }).lastInsertRowid
  const result = sqlite.prepare('insert into import_item_result (batch_id, code, subsection_code, parsed_json, review_status, reviewer, reviewed_at) values (?, ?, ?, ?, ?, ?, ?)')
  const items: Array<{ code: string; subsection: string }> = []
  for (let i = 1; i <= 77; i += 1) {
    const subsection = must(subsections[Math.min(Math.floor((i - 1) / 11), subsections.length - 1)], '子部分')
    const code = `ORG ${subsection}.${((i - 1) % 11) + 1}`
    items.push({ code, subsection })
    result.run(batch, code, subsection, JSON.stringify({ clause: i }), 'confirmed', '演示账号', '2026-11-23T08:02:54.611Z')
  }
  for (const [index, item] of items.entries()) {
    const withMaturity = index < 20
    insert('audit_item', {
      code: item.code, version_code: VERSION, discipline_code: DISCIPLINE, subsection_code: item.subsection,
      text_en: `The Operator shall document. (${item.code})`, text_zh: null, translation_status: 'pending',
      nature: index % 3 === 0 ? 'P' : 'S', markers_json: '[]', actions_json: '[]', guidance: 'Refer to the IRM.',
      maturity_desired: withMaturity ? 'Desired outcome.' : null, maturity_suitability: withMaturity ? 'Considerations.' : null,
    })
    for (const tier of withMaturity ? ['L1', 'L2', 'L3'] : []) {
      insert('maturity_criteria', { item_code: item.code, version_code: VERSION, tier_level: tier, seq: 'a', text: `${item.code} ${tier}`, sort_order: 0 })
    }
  }
}

/** 造一个带上述数据的库（内存库或文件库），停在给定的迁移之后；调用方负责关闭 */
function createRichDb(path: string, count: number): Database.Database {
  const sqlite = new Database(path)
  applyChainUpTo(sqlite, chain, count)
  seedRichData(sqlite)
  return sqlite
}

/** 跑一遍迁移器本体（公开入口 migrate，连接保持默认设置：外键开启），返回它抛出的错误（没抛返回 null） */
function runMigrator(sqlite: Database.Database, migrationsFolder: string): unknown {
  try {
    migrate(drizzle(sqlite), { migrationsFolder })
  } catch (error) {
    return error
  }
  return null
}

afterAll(() => {
  try {
    expect(snapshot('data/uploads')).toEqual(realUploadsBefore)
    expect(REAL_DB_FILES.map(fileStamp)).toEqual(realDbBefore)
  } finally {
    reference?.close()
    rmSync(tmpRoot, { recursive: true, force: true })
  }
})

describe('带数据的库经迁移器本体走完整条迁移链（外键保持默认开启）', () => {
  const STARTS: Array<[string, string]> = [
    ['停在迁移 0005、8 张表都有行（含已发布条款的分布）', DEV_STEP_TAG],
    ['停在迁移 0006（只差会重建 import_batch 等父表的 0007）', '0006_pink_sir_ram'],
  ]
  for (const [label, tag] of STARTS) {
    it(`${label}：升到链尾成功；按迁移前的列逐行无损；外键与完整性检查通过；账本、建表语句与空库全链一致`, () => {
      const origin = createRichDb(':memory:', stepAfter(tag))
      const view = viewOf(origin)
      // 起点确实是 8 张存量表都有行
      expect([...view.before].filter(([, table]) => table.rows.length > 0).map(([table]) => table)).toHaveLength(8)
      origin.close()
      const migrated = createRichDb(':memory:', stepAfter(tag))
      try {
        const error = runMigrator(migrated, MIGRATIONS)
        expect(error, error instanceof Error ? error.message : undefined).toBeNull()
        expectSameAsReference(migrated, referenceDb(), view)
      } finally {
        migrated.close()
      }
    })
  }

  it('外键检查全程没被关掉：同一连接迁移前后、以及重新打开的连接，foreign_keys 都是 1；推迟检查的开关在提交后已复位', () => {
    const path = join(workDir('foreign-keys-stay-on'), 'rich.db')
    createRichDb(path, stepAfter(DEV_STEP_TAG)).close()
    const sqlite = new Database(path)
    try {
      const before = sqlite.pragma('foreign_keys', { simple: true })
      expect(runMigrator(sqlite, MIGRATIONS)).toBeNull()
      expect(before).toBe(1)
      expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
      expect(sqlite.pragma('defer_foreign_keys', { simple: true })).toBe(0)
    } finally {
      sqlite.close()
    }
    withDb(path, (reopened) => expect(reopened.pragma('foreign_keys', { simple: true })).toBe(1))
  })
})

describe('为什么迁移文件开头、结尾各要一句（自造的小迁移链：父表被重建时子表有行引用）', () => {
  const BASE = 'CREATE TABLE `parent` (`id` integer PRIMARY KEY);--> statement-breakpoint\n'
    + 'CREATE TABLE `child` (`id` integer PRIMARY KEY, `parent_id` integer REFERENCES `parent`(`id`));'
  const SEED = ['insert into parent (id) values (1)', 'insert into child (id, parent_id) values (1, 1)']
  /** 迁移器生成物里常见的重建写法：建新表、复制数据、删旧表、改名 */
  const REBUILD = 'CREATE TABLE `__new_parent` (`id` integer PRIMARY KEY, `note` text);--> statement-breakpoint\n'
    + 'INSERT INTO `__new_parent`(`id`) SELECT `id` FROM `parent`;--> statement-breakpoint\n'
    + 'DROP TABLE `parent`;--> statement-breakpoint\n'
    + 'ALTER TABLE `__new_parent` RENAME TO `parent`;'
  const ON = 'PRAGMA defer_foreign_keys = ON;--> statement-breakpoint\n'
  const OFF = '--> statement-breakpoint\nPRAGMA defer_foreign_keys = OFF;'

  let chainCount = 0
  /** 在内存库里站到自造链第一步并写入父子两行；调用方负责关闭 */
  function atStepOne(second: string): { sqlite: Database.Database; folder: string } {
    const folder = writeChain(workDir(`chain-${++chainCount}`), [
      { tag: '0000_base', when: 1000, sql: BASE },
      { tag: '0001_next', when: 2000, sql: second },
    ])
    const sqlite = new Database(':memory:')
    applyChainUpTo(sqlite, readMigrationChain(folder), 1)
    for (const statement of SEED) sqlite.exec(statement)
    return { sqlite, folder }
  }

  it('不推迟外键检查：删旧表这一句就报外键错，整体回滚', () => {
    const { sqlite, folder } = atStepOne(REBUILD)
    try {
      const error = runMigrator(sqlite, folder)
      expect(error).toBeInstanceOf(Error)
      expect((error as { cause?: { message?: string } }).cause?.message).toMatch(/FOREIGN KEY constraint failed/)
      // 回滚后：账本 1 行，旧表原样
      expect(ledgerRows(sqlite)).toHaveLength(1)
      expect(sqlite.prepare("select count(*) as n from sqlite_master where name like '\\_\\_new%' escape '\\'").get()).toEqual({ n: 0 })
      expect(sqlite.prepare('select id from parent').all()).toEqual([{ id: 1 }])
    } finally {
      sqlite.close()
    }
  })

  it('只在开头推迟、结尾不关：语句都过得去，提交时因未决计数不为零被拒，整体回滚', () => {
    const { sqlite, folder } = atStepOne(ON + REBUILD)
    try {
      const error = runMigrator(sqlite, folder)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/COMMIT/)
      expect((error as { cause?: { message?: string } }).cause?.message).toMatch(/FOREIGN KEY constraint failed/)
      expect(ledgerRows(sqlite)).toHaveLength(1)
      expect(sqlite.prepare("select count(*) as n from sqlite_master where name like '\\_\\_new%' escape '\\'").get()).toEqual({ n: 0 })
    } finally {
      sqlite.close()
    }
  })

  it('开头推迟、结尾关掉：成功；数据无损；外键与完整性检查通过', () => {
    const { sqlite, folder } = atStepOne(ON + REBUILD + OFF)
    try {
      expect(runMigrator(sqlite, folder)).toBeNull()
      expect(sqlite.prepare('select id, parent_id from child').all()).toEqual([{ id: 1, parent_id: 1 }])
      expect(sqlite.prepare('select id, note from parent').all()).toEqual([{ id: 1, note: null }])
      expect(ledgerRows(sqlite)).toHaveLength(2)
      expect(sqlite.pragma('defer_foreign_keys', { simple: true })).toBe(0)
      expect(sqlite.pragma('foreign_key_check')).toEqual([])
      expect(sqlite.pragma('integrity_check', { simple: true })).toBe('ok')
    } finally {
      sqlite.close()
    }
  })

  it('取舍：结尾关掉之后数据库引擎提交时不再把关——留下悬空引用的迁移会被迁移器放行（foreign_key_check 查得出来），所以升级载体与测试要自己查外键', () => {
    const { sqlite, folder } = atStepOne(`${ON}DELETE FROM \`parent\`;${OFF}`)
    try {
      expect(runMigrator(sqlite, folder)).toBeNull()
      const violations = sqlite.pragma('foreign_key_check') as Array<Record<string, unknown>>
      expect(violations).toHaveLength(1)
      expect(violations[0]).toMatchObject({ table: 'child', rowid: 1, parent: 'parent' })
    } finally {
      sqlite.close()
    }
  })
})

describe('标准命令 npm run db:migrate（子进程里跑 drizzle-kit 命令行）', () => {
  const drizzleKitPackage = JSON.parse(readFileSync(join(repoRoot, 'node_modules', 'drizzle-kit', 'package.json'), 'utf8')) as {
    bin: Record<string, string>
  }
  const DRIZZLE_KIT_BIN = join(repoRoot, 'node_modules', 'drizzle-kit', must(drizzleKitPackage.bin['drizzle-kit']))
  const CONFIG = join(repoRoot, 'drizzle.config.ts')

  /** 跑一次 drizzle-kit 命令行：目标库只经 DATABASE_URL 给出；不给就把它从环境里摘掉。
   *  目标库一律不得是开发库（哪怕只是路径形状相同也不行，除非调用方把工作目录换到了临时目录里） */
  function runDrizzleKit(args: string[], options: { cwd: string; databaseUrl?: string; nodePath?: string }) {
    const env: NodeJS.ProcessEnv = { ...process.env }
    delete env.DATABASE_URL
    if (options.databaseUrl !== undefined) {
      expect(REAL_DATA_DB.test(options.databaseUrl), '测试的目标库不得是开发库的路径').toBe(false)
      expect(options.databaseUrl.startsWith(tmpRoot), '测试的目标库必须在临时目录里').toBe(true)
      env.DATABASE_URL = options.databaseUrl
    }
    if (options.nodePath) env.NODE_PATH = options.nodePath
    const result = spawnSync(process.execPath, [DRIZZLE_KIT_BIN, ...args, '--config', CONFIG], {
      cwd: options.cwd, env, encoding: 'utf8', timeout: 180_000,
    })
    return { status: result.status, output: `${result.stdout}${result.stderr}` }
  }

  /** 仓库迁移目录里各文件的内容散列（用来断言某条命令没有往里写东西） */
  const repoMigrationsFingerprint = (): string => {
    const folder = join(repoRoot, 'server/db/migrations')
    const files = [
      ...readdirSync(folder).filter((name) => name.endsWith('.sql')),
      ...readdirSync(join(folder, 'meta')).map((name) => join('meta', name)),
    ]
    return files.sort().map((name) => `${name}:${sha256(join(folder, name))}`).join('\n')
  }

  it('package.json 的 db:migrate 就是 drizzle-kit migrate：下面几条测的正是这条路径', () => {
    const scripts = (JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    expect(scripts['db:migrate']).toBe('drizzle-kit migrate')
  })

  it('带数据的临时库：退出码 0；账本、建表语句与空库全链一致，存量数据逐行无损，外键与完整性检查通过', () => {
    const path = join(workDir('cli-rich'), 'rich.db')
    createRichDb(path, stepAfter(DEV_STEP_TAG)).close()
    const view = withDb(path, viewOf)
    const result = runDrizzleKit(['migrate'], { cwd: repoRoot, databaseUrl: path })
    expect(result.status, result.output).toBe(0)
    withDb(path, (sqlite) => expectSameAsReference(sqlite, referenceDb(), view))
  })

  it('不带目标库：退出码非 0，提示设置 DATABASE_URL，不打开任何库', () => {
    // 在临时目录里照搬一份仓库的相对布局：默认路径 data/audit.db 上放一个诱饵库（带数据的副本）。
    // 万一防护失效，被迁移的也只是这个诱饵——从测试进程的工作目录（仓库根目录）实跑才是危险的，所以不那样做
    const replica = workDir('no-target-replica')
    mkdirSync(join(replica, 'data'), { recursive: true })
    cpSync(join(repoRoot, 'server/db/migrations'), join(replica, 'server/db/migrations'), { recursive: true })
    const decoy = join(replica, 'data', 'audit.db')
    createRichDb(decoy, stepAfter(DEV_STEP_TAG)).close()
    const before = sha256(decoy)
    const result = runDrizzleKit(['migrate'], { cwd: replica })
    expect(result.status).not.toBe(0)
    expect(result.output).toContain('DATABASE_URL')
    expect(sha256(decoy), '诱饵库的内容必须原样').toBe(before)
    expect(existsSync(`${decoy}-wal`) || existsSync(`${decoy}-shm`), '不得留下预写日志或共享内存文件（那说明库被打开过）').toBe(false)
    withDb(decoy, (sqlite) => expect(ledgerRows(sqlite)).toHaveLength(stepAfter(DEV_STEP_TAG)))
  })

  it('不连库的命令（check、generate）不带目标库也能读同一份配置', () => {
    const fingerprintBefore = repoMigrationsFingerprint()
    const check = runDrizzleKit(['check'], { cwd: repoRoot })
    expect(check.status, check.output).toBe(0)
    expect(check.output).not.toContain('DATABASE_URL')

    // generate 会读迁移目录与表定义，所以在一个照搬了 server/db 的临时目录里跑：即使有表结构变化待生成，
    // 生成的文件也落在临时目录里，不碰仓库
    const replica = workDir('generate-replica')
    cpSync(join(repoRoot, 'server/db'), join(replica, 'server/db'), { recursive: true })
    const generate = runDrizzleKit(['generate'], { cwd: replica, nodePath: join(repoRoot, 'node_modules') })
    expect(generate.status, generate.output).toBe(0)
    expect(generate.output).not.toContain('DATABASE_URL')
    expect(repoMigrationsFingerprint(), '仓库的迁移目录不得被写').toBe(fingerprintBefore)
  })
})
