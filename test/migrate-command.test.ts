// 带存量数据的库走完整条迁移链的测试（里程碑 0 工单 05），以及标准迁移命令的目标库防护（里程碑 0 工单 04 追加）。
// 背景：会删「被子表行引用的父表」的迁移（现有 0007）删旧表时，子表的行还引用着它。迁移器在一个事务里执行迁移，
// 而「外键开关」在事务内改不了（迁移文件里原有的 PRAGMA foreign_keys=OFF 因此不起作用）——库里只要有行，
// 外键一开启就报错；空库没有行，所以只在空库上验证过的迁移从来暴露不出来。
// 修法写在会删被引用父表的迁移里：开头「PRAGMA defer_foreign_keys = ON」把外键检查推迟到提交，
// 结尾「= OFF」清掉重建表攒下的未决计数。只重建、不删被引用父表的迁移（0006）不加这两句：加了只会让
// 「新加的外键与存量数据不符」静默提交。这里守住：
// - 带数据的库（存量 8 张表、以及 0006 新建的表）经迁移器本体、经标准命令（子进程里跑 drizzle-kit 命令行）都能走通且数据无损；
// - 含 DROP TABLE 的迁移开头、结尾必须是那两句（人工补写漏了会被拦住）。哪些可以不带不看人工填的理由，机械判定：
//   不删「被其他表外键引用的父表」的才可以列进豁免清单并写明理由；
// - 不带目标库时迁移命令拒绝执行；不连库的命令与其他连库的命令各自的行为；认命令名与 drizzle-kit 本人的行为对得上。
// 隔离：只用内存库与系统临时目录里的库，子进程的目标库都指向测试专属的临时目录；结束时比对真实库一族文件
//（主文件、预写日志、共享内存）与真实存档目录的前后状态。脚手架在 test/helpers/db-test-kit.ts。
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { afterAll, describe, expect, it } from 'vitest'
import { readMigrationChain } from '../server/db/baseline'
import type { ChainMigration } from '../server/db/baseline'
import * as schema from '../server/db/schema'
import { seed } from '../server/db/seed'
import { commandNameOf, migrateCommandTarget } from '../server/db/target-guard'
import {
  applyChainUpTo,
  businessTables,
  closeReferences,
  createRealDataGuard,
  createTestArea,
  DEV_STEP_TAG,
  drizzleKitBin,
  expectSameAsReference,
  ledgerRows,
  must,
  referenceFor,
  repoRoot,
  runNode,
  sha256Of,
  stepAfter,
  viewOf,
  withDb,
  writeChain,
} from './helpers/db-test-kit'

const MIGRATIONS = join(repoRoot, 'server/db/migrations')
const CONFIG = join(repoRoot, 'drizzle.config.ts')
const SIXTH_TAG = '0006_pink_sir_ram'
/** 种子写入时间固定：授权、配置的起始日期才有确定的期望值 */
const SEEDED_AT = '2026-11-23T12:00:00.000Z'

const chain = readMigrationChain(MIGRATIONS)
const devStep = stepAfter(chain, DEV_STEP_TAG)
const sixthStep = stepAfter(chain, SIXTH_TAG)
/** 迁移器在空库上跑完整条迁移链的产物，作为参照物 */
const referenceDb = (): Database.Database => referenceFor(MIGRATIONS)

// —— 真实数据守卫与测试专属的临时目录（实现在测试辅助里）——
const realData = createRealDataGuard()
const area = createTestArea('m0-migrate')
const workDir = area.workDir

/** 开发库「已经发布过条款」时的数据：存量 8 张表都有行——版本、专业、子部分、77 条条款、60 条成熟度判据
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

/** 上面那套数据落在哪几张表、各多少行（键按表名升序）：停在迁移 0005 时库里一共 8 张表，每张都有行 */
const RICH_ROWS = {
  app_meta: 1, audit_item: 77, import_batch: 1, import_item_result: 77,
  maturity_criteria: 60, standard_discipline: 2, standard_subsection: 7, standard_version: 1,
}

/** 造一个带上述数据的库（内存库或文件库），停在迁移 0005；调用方负责关闭 */
const createRichDb = (path: string): Database.Database => {
  const sqlite = new Database(path)
  applyChainUpTo(sqlite, chain, devStep)
  seedRichData(sqlite)
  return sqlite
}

/** 停在迁移 0006、旧表与新建的表都有行的库：在上面的库上用迁移器本体应用 0006，再往 0006 新建的表里写行。
 *  用真实的种子脚本写组织、用户、角色、权限、角色绑定、配置、日历、授权（它们之间有外键关系：用户指向组织、配置指向用户、
 *  日历指向配置、授权与绑定指向用户与角色；M1（里程碑 1）工单 02 起种子还装入 25 条用户角色绑定），另加两条用户角色
 *  （全局范围一条、限定单位范围一条）；调用方负责关闭 */
function createSeededSixthStepDb(path: string): Database.Database {
  const sqlite = createRichDb(path)
  applyChainUpTo(sqlite, chain, sixthStep)
  seed(drizzle(sqlite, { schema }), SEEDED_AT)
  const [admin, unit, planner] = (() => {
    const db = sqlite
    return [
      (db.prepare("select id from app_user where account = 'admin'").get() as { id: number }).id,
      (db.prepare("select id from organization where code = 'NJFGS'").get() as { id: number }).id,
      (db.prepare("select id from role where code = 'planner'").get() as { id: number }).id,
    ] as const
  })()
  const insert = sqlite.prepare(
    'insert into user_role (user_id, role_id, scope_mode, organization_id, valid_from, status, granted_by, granted_at) values (?, ?, ?, ?, ?, ?, ?, ?)',
  )
  insert.run(admin, planner, 'all', null, '2026-01-01', 'active', admin, SEEDED_AT)
  insert.run(admin, planner, 'organization', unit, '2026-01-01', 'active', admin, SEEDED_AT)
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

/** 有行的业务表及其行数（升序） */
const tablesWithRows = (sqlite: Database.Database): Record<string, number> =>
  Object.fromEntries(businessTables(sqlite)
    .map((table) => [table, (sqlite.prepare(`select count(*) as n from "${table}"`).get() as { n: number }).n] as const)
    .filter(([, rows]) => rows > 0))

afterAll(() => {
  try {
    realData.assertUntouched()
  } finally {
    closeReferences()
    area.cleanup()
  }
})

describe('带数据的库经迁移器本体走完整条迁移链（外键保持默认开启）', () => {
  const STARTS: Array<[string, (path: string) => Database.Database]> = [
    ['停在迁移 0005、存量 8 张表都有行（含已发布条款的分布）', createRichDb],
    ['停在迁移 0006、存量表仍有行（只差会重建 import_batch 等父表的 0007）', (path) => {
      const sqlite = createRichDb(path)
      applyChainUpTo(sqlite, chain, sixthStep)
      return sqlite
    }],
    ['停在迁移 0006、新建的表里也有行：组织、用户、角色、配置、日历、授权、用户角色', createSeededSixthStepDb],
  ]

  for (const [index, [label, create]] of STARTS.entries()) {
    it(`${label}：升到链尾成功；按迁移前的列逐行无损；外键与完整性检查通过；账本、建表语句与空库全链一致`, () => {
      const origin = create(':memory:')
      const view = viewOf(origin)
      const before = tablesWithRows(origin)
      origin.close()
      expect(Object.keys(before)).toContain('import_item_result')
      // 第一个起点就是缺陷票第 2 条验收项所指的库：存量 8 张表都有行
      if (index === 0) expect(before, '停在迁移 0005 的库存量 8 张表都有行').toEqual(RICH_ROWS)
      const migrated = create(':memory:')
      try {
        expect(migrated.pragma('foreign_keys', { simple: true })).toBe(1)
        const error = runMigrator(migrated, MIGRATIONS)
        expect(error, error instanceof Error ? error.message : undefined).toBeNull()
        // 有行的表还是那些、行数不变（迁移只加列与约束）
        expect(tablesWithRows(migrated)).toEqual(before)
        expectSameAsReference(migrated, referenceDb(), view)
      } finally {
        migrated.close()
      }
    })
  }

  it('「存量 8 张表都有行」这个起点确实造对了：停在迁移 0005 的库一共 8 张业务表，每张都有行，账本 6 行', () => {
    const sqlite = createRichDb(':memory:')
    try {
      expect(businessTables(sqlite)).toHaveLength(8)
      expect(tablesWithRows(sqlite)).toEqual(RICH_ROWS)
      expect(ledgerRows(sqlite)).toHaveLength(devStep)
      expect(sqlite.pragma('foreign_key_check')).toEqual([])
    } finally {
      sqlite.close()
    }
  })

  it('「新建的表里也有行」这个起点确实造对了：组织、用户、角色、配置、日历、授权、用户角色都有行，且在 0007 重建的表之内', () => {
    const sqlite = createSeededSixthStepDb(':memory:')
    try {
      const rows = tablesWithRows(sqlite)
      for (const table of ['organization', 'app_user', 'role', 'app_setting', 'calendar_day', 'auditor_authorization', 'user_role']) {
        expect(rows[table], table).toBeGreaterThan(0)
        // 这些表都会在 0007 里被重建（删旧表、改名新表）——外键开着时，它们之间的引用正是会出事的情形
        expect(must(chain[sixthStep]).sql.join('\n')).toContain(`DROP TABLE \`${table}\`;`)
      }
      // 种子装入 28 条绑定（演示管理员 6 条——M3（里程碑 3，整改闭环）工单 01 追加三个单位侧角色、
      // 审计员 22 条）+ 本夹具另加的 2 条 = 30
      expect(rows['user_role']).toBe(30)
      expect(rows['auditor_authorization']).toBe(27)
      expect(sqlite.pragma('foreign_key_check')).toEqual([])
    } finally {
      sqlite.close()
    }
  })

  it('0006 新加的外键与存量数据不符（有一条条款指向子部分表里不存在的子部分）：迁移报错并回滚，不会被静默提交', () => {
    // 在 0005 的结构下条款与子部分之间没有外键，这样的行插得进去；0006 给条款表加上指向子部分的外键。
    // 0006 不删被引用的父表，所以不需要「推迟外键检查、结尾清计数」那两句——加了反而只会让这种不符静默提交
    //（对照实验见工单 05）。这里守住：不推让，直接报外键错
    const sqlite = new Database(':memory:')
    try {
      applyChainUpTo(sqlite, chain, devStep)
      const insert = (table: string, values: Record<string, unknown>) =>
        sqlite.prepare(`insert into ${table} (${Object.keys(values).join(', ')}) values (${Object.keys(values).map(() => '?').join(', ')})`)
          .run(...Object.values(values))
      insert('standard_version', { code: 'Ed18R1', name: '第 18 版第 1 次修订', status: 'published' })
      insert('standard_discipline', { code: 'ORG', name: '组织与管理体系', not_applicable: 0 })
      insert('standard_subsection', { discipline_code: 'ORG', version_code: 'Ed18R1', code: '1.1', title: '总则' })
      insert('audit_item', { code: 'ORG 9.9.9', version_code: 'Ed18R1', discipline_code: 'ORG', subsection_code: '9.9', text_en: '指向不存在的子部分', nature: 'S' })
      const error = runMigrator(sqlite, MIGRATIONS)
      expect(error).toBeInstanceOf(Error)
      expect((error as { cause?: { message?: string } }).cause?.message).toMatch(/FOREIGN KEY constraint failed/)
      // 整体回滚：还在 0005，没有留下带悬空引用的半成品
      expect(ledgerRows(sqlite)).toHaveLength(devStep)
      expect(sqlite.pragma('foreign_key_check')).toEqual([])
    } finally {
      sqlite.close()
    }
  })

  it('外键检查全程没被关掉：同一连接迁移前后、以及重新打开的连接，foreign_keys 都是 1；推迟检查的开关在提交后已复位', () => {
    const path = join(workDir('foreign-keys-stay-on'), 'rich.db')
    createRichDb(path).close()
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

describe('为什么会删被引用父表的迁移，开头、结尾各要一句（自造的小迁移链：父表被重建时子表有行引用）', () => {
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

describe('人工补写迁移的守卫', () => {
  /** 一句话的规范化：去掉注释行，统一大小写与空白，去掉结尾分号——断点标记在切分时已经剥掉 */
  const normalize = (statement: string | undefined): string =>
    (statement ?? '').split('\n').filter((line) => !line.trimStart().startsWith('--')).join(' ').trim().replace(/;\s*$/, '').replace(/\s+/g, ' ').toLowerCase()
  const dropsTable = (statement: string): boolean => /\bdrop\s+table\b/i.test(statement)
  /** 一条迁移的 DROP TABLE 删掉的表名（小写；引号与方括号去掉） */
  const droppedTables = (migration: ChainMigration): string[] => migration.sql.flatMap((statement) =>
    [...statement.matchAll(/\bdrop\s+table\s+(?:if\s+exists\s+)?["'`[]?([A-Za-z_][A-Za-z0-9_]*)["'`\]]?/gi)]
      .map((match) => must(match[1], `DROP TABLE 的表名：${statement}`).toLowerCase()))
  /** 迁移链逐步应用，记下每一步之前「被其他表外键引用的父表」：下标 i 是即将应用第 i 个迁移（从 0 数）之前的状况。
   *  只算别的表引用它的——只有自引用外键的表，带着行删掉也不报错（实测），不需要那两句 */
  const referencedParentsBefore: Array<Set<string>> = []
  withDb(':memory:', (sqlite) => {
    for (let index = 0; index < chain.length; index += 1) {
      const referenced = businessTables(sqlite).flatMap((table) =>
        (sqlite.prepare(`pragma foreign_key_list("${table}")`).all() as Array<{ table: string }>)
          .map((foreignKey) => foreignKey.table).filter((parent) => parent !== table))
      referencedParentsBefore.push(new Set(referenced))
      applyChainUpTo(sqlite, chain, index + 1)
    }
  })
  /** 名字叫 tag 的迁移删掉的表里，被其他表外键引用的父表有哪些（按那一步之前的外键关系算）；链里没有这个迁移时为空 */
  const referencedParentsDroppedBy = (tag: string): string[] => {
    const index = chain.findIndex((migration) => migration.tag === tag)
    const parents = index < 0 ? undefined : referencedParentsBefore[index]
    return parents ? droppedTables(must(chain[index], tag)).filter((table) => parents.has(table)) : []
  }
  const rebuilders = chain.filter((migration) => migration.sql.some(dropsTable))
  /** 会删被引用父表的迁移：删旧表时子表的行还引用着它，必须开头推迟、结尾清计数 */
  const needsGuard = rebuilders.filter((migration) => referencedParentsDroppedBy(migration.tag).length > 0)

  /** 不需要那两句的迁移，连同理由。能不能列进来由上面的机械判定说了算（见下面的测试：不得删被其他表外键引用的父表），
   *  理由只是给人看的说明。0006 虽然重建四张表，但那一步库里唯一的外键是解析结果指向批次，它不删批次表；
   *  带上那两句反而只会让「新加的外键与存量数据不符」静默提交（对照实验见工单 05） */
  const EXEMPT: Record<string, string> = {
    '0006_pink_sir_ram': '重建四张表，但不删被引用的父表；带数据的全部测试在没有这两句的情况下通过',
  }
  const guarded = rebuilders.filter((migration) => !(migration.tag in EXEMPT))

  it('含 DROP TABLE 的迁移，开头必须是「推迟外键检查」、结尾必须是「关掉」——按迁移器切出的语句识别，不看断点标记写在哪一行', () => {
    const offenders = guarded
      .filter((migration) => normalize(migration.sql[0]) !== 'pragma defer_foreign_keys = on' || normalize(migration.sql.at(-1)) !== 'pragma defer_foreign_keys = off')
      .map((migration) => `${migration.tag}（开头：${normalize(migration.sql[0]) || '无'}；结尾：${normalize(migration.sql.at(-1)) || '无'}）`)
    expect(offenders).toEqual([])
    // 这条守卫不是空的：确实有会删被引用父表的迁移受它约束（0007 在内；以后新增的重建迁移会自动纳入）
    expect(guarded.map((migration) => migration.tag)).toContain('0007_productive_grey_gargoyle')
  })

  it('豁免清单不过期：列在里面的迁移必须仍然存在、确实含 DROP TABLE', () => {
    expect(rebuilders.map((migration) => migration.tag).sort()).toEqual(Object.keys(EXEMPT).concat(guarded.map((migration) => migration.tag)).sort())
  })

  it('豁免由机械判定把关，不是填一行理由就行：列在清单里的迁移不得删「被其他表外键引用的父表」——必须带那两句的与带了而未被豁免的是同一批', () => {
    const offenders = Object.keys(EXEMPT).flatMap((tag) => referencedParentsDroppedBy(tag).map((parent) => `${tag} 删了被引用的父表 ${parent}`))
    expect(offenders, '会删被引用父表的迁移不许豁免：开头、结尾必须各带一句').toEqual([])
    expect(guarded.map((migration) => migration.tag).sort(), '每一条会删被引用父表的迁移都必须在守卫之内').toEqual(needsGuard.map((migration) => migration.tag).sort())
  })

  it('机械判定的依据本身对得上现状：0007 删的批次表被解析结果表引用；0006 重建四张表，其中没有被别的表引用的', () => {
    expect(referencedParentsDroppedBy('0007_productive_grey_gargoyle')).toContain('import_batch')
    expect(droppedTables(must(chain[sixthStep - 1], SIXTH_TAG)).sort())
      .toEqual(['audit_item', 'import_item_result', 'maturity_criteria', 'standard_subsection'])
    expect(referencedParentsDroppedBy('0006_pink_sir_ram')).toEqual([])
  })
})

describe('标准迁移命令的目标库防护（drizzle.config.ts 用的判定，纯函数）', () => {
  it('认命令名：跳过选项及其取值——--config <路径> migrate 里的路径不是命令名', () => {
    expect(commandNameOf(['migrate'])).toBe('migrate')
    expect(commandNameOf(['--config', './x/drizzle.config.ts', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['migrate', '--config', './x/drizzle.config.ts'])).toBe('migrate')
    expect(commandNameOf(['--config=./x/drizzle.config.ts', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['--dialect', 'sqlite', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['generate', '--name', 'migrate'])).toBe('generate')
    expect(commandNameOf(['--name', 'migrate', 'generate'])).toBe('generate')
    expect(commandNameOf(['check'])).toBe('check')
    expect(commandNameOf([])).toBeUndefined()
  })

  it('认命令名：不带等号的选项一律吃掉下一个参数，不问它是哪种选项、它认不认识（照抄 drizzle-kit 自己的算法）', () => {
    // 它真实的选项名大多是驼峰（--tablesFilter、--schemaFilters），少数是短横线（--auth-token、--introspect-casing）；
    // 写错了它不认识，但照样吃掉下一个参数
    expect(commandNameOf(['--tablesFilter', 'users', 'push'])).toBe('push')
    expect(commandNameOf(['--tables-filter', 'users', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['--auth-token', 'x', 'introspect'])).toBe('introspect')
    // 布尔选项也吃：`--breakpoints migrate` 在 drizzle-kit 眼里根本没有命令（只打印帮助）
    expect(commandNameOf(['--breakpoints', 'migrate'])).toBeUndefined()
    expect(commandNameOf(['--custom', 'migrate', '--config', 'x.ts'])).toBeUndefined()
    // 取值恰好长得像命令名：被吃掉的不是命令
    expect(commandNameOf(['--name', 'generate', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['--name=migrate', 'generate'])).toBe('generate')
    expect(commandNameOf(['migrate', '--breakpoints', 'generate'])).toBe('migrate')
  })

  it('认命令名：帮助与版本开关本身不算命令，后面跟 0、1、true、false 时连它一起跳过', () => {
    expect(commandNameOf(['migrate', '--help'])).toBe('migrate')
    expect(commandNameOf(['-h', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['--help', 'true', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['-v', '0', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['--version', 'migrate'])).toBe('migrate')
    expect(commandNameOf(['--help', 'generate'])).toBe('generate')
    // 只跟到 0、1、true、false；别的仍是命令
    expect(commandNameOf(['--help', 'migrate'])).toBe('migrate')
  })

  it('认命令名：别名认得出；认不出返回 undefined——未知命令、只剩选项、它留用的 help', () => {
    expect(commandNameOf(['pull'])).toBe('pull')
    expect(commandNameOf(['introspect'])).toBe('introspect')
    for (const argv of [['foo'], ['--config', 'x.ts'], ['--config', 'x.ts', 'foo'], ['help', 'migrate'], ['generate:sqlite']]) {
      expect(commandNameOf(argv), argv.join(' ')).toBeUndefined()
    }
  })

  it('命令是 migrate 而没给目标库：报错并给出中性的示例；其他命令不设目标库不报错', () => {
    expect(() => migrateCommandTarget(['migrate'], undefined)).toThrow(/未设置 DATABASE_URL/)
    expect(() => migrateCommandTarget(['--config', 'x.ts', 'migrate'], undefined)).toThrow(/未设置 DATABASE_URL/)
    expect(() => migrateCommandTarget(['migrate'], undefined)).toThrow(/例：DATABASE_URL=\.\/data\/tmp-migrate\.db npm run db:migrate/)
    expect(() => migrateCommandTarget(['migrate'], undefined)).not.toThrow(/data\/audit\.db npm run/)
    expect(migrateCommandTarget(['generate'], undefined)).toBeUndefined()
    expect(migrateCommandTarget(['check'], undefined)).toBeUndefined()
    expect(migrateCommandTarget(['migrate'], './data/tmp-migrate.db')).toBe('./data/tmp-migrate.db')
  })

  it('失败关闭：凡是会被认成 migrate 的写法，没给目标库都报错（宁可多报，不放行）；认不出命令名时不带连接参数', () => {
    const migrateSpellings = [
      ['migrate'], ['migrate', '--config', 'x.ts'], ['--config', 'x.ts', 'migrate'], ['--config=x.ts', 'migrate'], ['--dialect', 'sqlite', 'migrate'],
      ['--tables-filter', 'x', 'migrate'], ['-h', 'migrate'], ['--help', 'true', 'migrate'], ['migrate', '--breakpoints', 'generate'],
    ]
    for (const argv of migrateSpellings) {
      expect(commandNameOf(argv), argv.join(' ')).toBe('migrate')
      expect(() => migrateCommandTarget(argv, undefined), argv.join(' ')).toThrow(/未设置 DATABASE_URL/)
    }
    // 认不出命令名（drizzle-kit 只打印帮助或报未知命令，不连库）：没给目标库就不带连接参数，而不是缺省指向哪个库
    for (const argv of [['--breakpoints', 'migrate'], ['foo'], ['--config', 'x.ts'], []]) {
      expect(migrateCommandTarget(argv, undefined), argv.join(' ')).toBeUndefined()
    }
  })
})

describe('标准命令 npm run db:migrate（子进程里跑 drizzle-kit 命令行）', () => {
  /** 照搬一份仓库的相对布局到测试专属的临时目录：data/audit.db 上放一个诱饵库（带数据的副本），
   *  server/db 下放迁移目录（generate 还要表定义）。万一防护失效，被动到的也只是诱饵——
   *  从测试进程的工作目录（仓库根目录）实跑「不带目标库的连库命令」才是危险的，所以不那样做 */
  function replica(slug: string, withSchema: boolean): { dir: string; decoy: string } {
    const dir = workDir(slug)
    mkdirSync(join(dir, 'data'), { recursive: true })
    cpSync(MIGRATIONS, join(dir, 'server/db/migrations'), { recursive: true })
    if (withSchema) cpSync(join(repoRoot, 'server/db/schema.ts'), join(dir, 'server/db/schema.ts'))
    const decoy = join(dir, 'data', 'audit.db')
    createRichDb(decoy).close()
    return { dir, decoy }
  }
  const runKit = (args: string[], options: { cwd: string; databaseUrl?: string; env?: Record<string, string> }) =>
    runNode([drizzleKitBin(), ...args, '--config', CONFIG], { tempRoot: area.root, ...options })

  it('package.json 的 db:migrate 就是 drizzle-kit migrate：下面几条测的正是这条路径', () => {
    const scripts = (JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    expect(scripts['db:migrate']).toBe('drizzle-kit migrate')
  })

  it('缺陷票第 2 条验收项所指的库——停在迁移 0005、存量 8 张表都有行：退出码 0，只应用尚未应用的迁移，存量数据逐行无损，外键与完整性检查通过', () => {
    const path = join(workDir('cli-data-from-0005'), 'rich.db')
    createRichDb(path).close()
    const before = withDb(path, (sqlite) => ({ rows: tablesWithRows(sqlite), view: viewOf(sqlite), ledger: ledgerRows(sqlite) }))
    expect(before.rows, '起点：存量 8 张表都有行').toEqual(RICH_ROWS)
    expect(before.ledger, '起点：账本停在迁移 0005').toHaveLength(devStep)
    const result = runKit(['migrate'], { cwd: repoRoot, databaseUrl: path })
    expect(result.status, result.output).toBe(0)
    withDb(path, (sqlite) => {
      // 账本与迁移器在空库上跑完整条迁移链写下的相同（8 行）、建表语句相同、存量表按迁移前的列逐行相同
      expectSameAsReference(sqlite, referenceDb(), before.view)
      expect(tablesWithRows(sqlite), '有行的还是那 8 张表，行数不变').toEqual(RICH_ROWS)
    })
  })

  it('停在迁移 0006、存量表与新建的表都有行的临时库：退出码 0；账本、建表语句与空库全链一致，存量数据逐行无损，外键与完整性检查通过', () => {
    const path = join(workDir('cli-data'), 'seeded.db')
    createSeededSixthStepDb(path).close()
    const view = withDb(path, viewOf)
    const result = runKit(['migrate'], { cwd: repoRoot, databaseUrl: path })
    expect(result.status, result.output).toBe(0)
    withDb(path, (sqlite) => expectSameAsReference(sqlite, referenceDb(), view))
  })

  it('不带目标库：退出码非 0，提示设置 DATABASE_URL，不打开任何库', () => {
    const { dir, decoy } = replica('no-target-replica', false)
    const before = sha256Of(decoy)
    const result = runKit(['migrate'], { cwd: dir })
    expect(result.status).not.toBe(0)
    expect(result.output).toContain('DATABASE_URL')
    expect(sha256Of(decoy), '诱饵库的内容必须原样').toBe(before)
    expect(existsSync(`${decoy}-wal`) || existsSync(`${decoy}-shm`), '不得留下预写日志或共享内存文件（那说明库被打开过）').toBe(false)
    withDb(decoy, (sqlite) => expect(ledgerRows(sqlite)).toHaveLength(devStep))
  })

  it('其他连库的命令（push）不带目标库同样被拒，不打开任何库', () => {
    const { dir, decoy } = replica('push-no-target-replica', true)
    const before = sha256Of(decoy)
    const result = runKit(['push'], { cwd: dir, env: { NODE_PATH: join(repoRoot, 'node_modules') } })
    expect(result.status).not.toBe(0)
    expect(result.output).toMatch(/url/)
    expect(sha256Of(decoy), '诱饵库的内容必须原样').toBe(before)
    expect(existsSync(`${decoy}-wal`) || existsSync(`${decoy}-shm`)).toBe(false)
  })

  it('不连库的命令（check、generate）不带目标库也能读同一份配置', () => {
    const fingerprintBefore = repoMigrationsFingerprint()
    const check = runKit(['check'], { cwd: repoRoot })
    expect(check.status, check.output).toBe(0)
    expect(check.output).not.toContain('DATABASE_URL')

    // generate 会读迁移目录与表定义，所以在照搬了 server/db 的临时目录里跑：即使有表结构变化待生成，
    // 生成的文件也落在临时目录里，不碰仓库
    const dir = workDir('generate-replica')
    cpSync(join(repoRoot, 'server/db'), join(dir, 'server/db'), { recursive: true })
    const generate = runKit(['generate'], { cwd: dir, env: { NODE_PATH: join(repoRoot, 'node_modules') } })
    expect(generate.status, generate.output).toBe(0)
    expect(generate.output).not.toContain('DATABASE_URL')
    expect(repoMigrationsFingerprint(), '仓库的迁移目录不得被写').toBe(fingerprintBefore)
  })

  it('认命令名与 drizzle-kit 本人的行为对得上（临时目录里的仓库复制品里实跑）：实际执行了迁移的写法，这里都认得出是 migrate', () => {
    /** 在一个新的复制品里带上目标库跑一次命令行，返回「迁移是否真的被执行了」（目标库的账本从 6 行变成整条链的行数）
     *  以及这里认出的命令名是不是 migrate。目标库停在迁移 0005、8 张表都有行 */
    const runOnReplica = (slug: string, args: string[]): { ran: boolean; recognized: boolean; status: number | null; output: string } => {
      const { dir } = replica(slug, true)
      const target = join(dir, 'target.db')
      createRichDb(target).close()
      const argv = [...args, '--config', CONFIG]
      const result = runKit(args, { cwd: dir, databaseUrl: target })
      return {
        ran: withDb(target, (sqlite) => must(ledgerRows(sqlite), '目标库的账本').length === chain.length),
        recognized: commandNameOf(argv) === 'migrate',
        status: result.status,
        output: result.output,
      }
    }
    // 选项在前、命令在后：确实执行了迁移，这里也认得出
    const ran = runOnReplica('command-name-ran', ['--config', CONFIG, 'migrate'])
    expect(ran.status, ran.output).toBe(0)
    expect(ran.ran, ran.output).toBe(true)
    expect(ran.recognized).toBe(true)
    // 布尔选项不带等号，吃掉了后面的 migrate：drizzle-kit 眼里没有命令，只打印帮助，没有执行迁移
    const eaten = runOnReplica('command-name-eaten', ['--breakpoints', 'migrate'])
    expect(eaten.status, eaten.output).toBe(0)
    expect(eaten.ran, eaten.output).toBe(false)
    expect(eaten.recognized).toBe(false)
    // 帮助开关后面跟 true：同样只打印帮助，没有执行迁移。这里仍把它认成 migrate（宁可多报）——不带目标库时会被拦下；
    // 而 drizzle-kit 打印帮助之前根本不读配置，两头都不连库
    const helped = runOnReplica('command-name-help', ['--help', 'true', 'migrate'])
    expect(helped.status, helped.output).toBe(0)
    expect(helped.ran, helped.output).toBe(false)
    expect(helped.recognized).toBe(true)
  })

  /** 仓库迁移目录里各文件的内容散列（用来断言某条命令没有往里写东西） */
  function repoMigrationsFingerprint(): string {
    const folder = MIGRATIONS
    const files = [
      ...readdirSync(folder).filter((name) => name.endsWith('.sql')),
      ...readdirSync(join(folder, 'meta')).map((name) => join('meta', name)),
    ]
    return files.sort().map((name) => `${name}:${sha256Of(join(folder, name))}`).join('\n')
  }
})
