// 结构对拍测试（M0（里程碑 0）工单 01）：迁移链产物 vs 建表参考脚本（docs/design/database-schema.sql）
// 三维比对：列（PRAGMA table_info）、唯一索引（含部分索引条件）、外键（PRAGMA foreign_key_list）。
// check 约束文本两边必然不同形，不逐字对拍——参考脚本的行为由 tools/verify_database_design.py
// 的 33 项覆盖；本文件在迁移库上另抽查 8 条关键 check 行为作双保险。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'

const repoRoot = join(import.meta.dirname, '..')

function buildReferenceDb(): Database.Database {
  const db = new Database(':memory:')
  db.exec(readFileSync(join(repoRoot, 'docs/design/database-schema.sql'), 'utf-8'))
  return db
}

function buildMigrationDb(): Database.Database {
  const sqlite = new Database(':memory:')
  migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
  return sqlite
}

/** PRAGMA 默认值的语义等价归一：布尔字面量与 0/1 等价、引号样式统一、空白压缩 */
const normalizeDefault = (v: unknown): string => {
  if (v === null || v === undefined) return ''
  let s = String(v).trim().toLowerCase()
  s = s.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1')
  if (s === 'false') s = '0'
  if (s === 'true') s = '1'
  return s.replace(/\s+/g, ' ')
}

const normalizeWhere = (sql: string | null): string => {
  if (!sql) return ''
  const m = /where\s+(.+)$/i.exec(sql)
  if (!m) return ''
  return m[1].replace(/\s+/g, ' ').replace(/['"]/g, "'").trim().toLowerCase()
}

type TableShape = {
  columns: Set<string>
  columnShapes: Record<string, string> // name -> type|notnull|pk|default
  uniqueIndexes: Set<string> // "col1,col2|where" 的集合
  plainIndexes: Set<string> // 非唯一索引的列集合（R01 返工补：曾漏 ix_import_result_batch）
  checkCount: number // CHECK 约束个数（文本不同形不逐字比，数量分叉即拦截）
  foreignKeys: Set<string> // "table(from->to)" 的集合
}

function shapeOf(db: Database.Database, table: string): TableShape {
  const columnShapes: Record<string, string> = {}
  for (const c of db.prepare(`pragma table_info('${table}')`).all() as Array<{
    name: string; type: string; notnull: number; dflt_value: unknown; pk: number
  }>) {
    // 归一化：类型大小写统一；主键列视为非空（SQLite 的 INTEGER PRIMARY KEY 隐式非空，
    // 参考脚本的隐式写法与 drizzle 的显式 NOT NULL 语义等价）
    const notnull = c.pk ? 1 : c.notnull
    columnShapes[c.name] = `${c.type.toLowerCase()}|notnull=${notnull}|pk=${c.pk}|default=${normalizeDefault(c.dflt_value)}`
  }
  const uniqueIndexes = new Set<string>()
  const plainIndexes = new Set<string>()
  for (const idx of db.prepare(`pragma index_list('${table}')`).all() as Array<{
    name: string; unique: number; partial: number
  }>) {
    const cols = (db.prepare(`pragma index_info('${idx.name}')`).all() as Array<{ name: string }>)
      .map((r) => r.name).sort().join(',')
    if (idx.unique) {
      const sql = (db.prepare("select sql from sqlite_master where name = ?").get(idx.name) as { sql: string | null }).sql
      uniqueIndexes.add(`${cols}|${idx.partial ? normalizeWhere(sql) : ''}`)
    } else {
      plainIndexes.add(cols)
    }
  }
  const ddl = (db.prepare("select sql from sqlite_master where type = 'table' and name = ?").get(table) as { sql: string | null }).sql ?? ''
  const checkCount = (ddl.match(/check\s*\(/gi) ?? []).length
  const foreignKeys = new Set<string>()
  for (const fk of db.prepare(`pragma foreign_key_list('${table}')`).all() as Array<{
    table: string; from: string; to: string
  }>) {
    foreignKeys.add(`${fk.table}(${fk.from}->${fk.to})`)
  }
  return { columns: new Set(Object.keys(columnShapes)), columnShapes, uniqueIndexes, plainIndexes, checkCount, foreignKeys }
}

function tableNames(db: Database.Database): string[] {
  return (db.prepare(
    "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> '__drizzle_migrations' order by name",
  ).all() as Array<{ name: string }>).map((r) => r.name)
}

describe('结构对拍：迁移链产物 = 建表参考脚本（48 表一次落地）', () => {
  const reference = buildReferenceDb()
  const migrated = buildMigrationDb()

  it('表清单一致（48 张）', () => {
    expect(tableNames(migrated)).toEqual(tableNames(reference))
    expect(tableNames(reference)).toHaveLength(48)
  })

  for (const table of tableNames(reference)) {
    it(`${table}：列/唯一索引/外键一致`, () => {
      const a = shapeOf(reference, table)
      const b = shapeOf(migrated, table)
      const expectSame = (label: string, got: Set<string>, want: Set<string>) => {
        const missing = [...want].filter((x) => !got.has(x))
        const extra = [...got].filter((x) => !want.has(x))
        expect(
          { missing, extra },
          `${table} ${label}不一致：参考脚本缺 ${JSON.stringify(missing)} / 迁移多出 ${JSON.stringify(extra)}`,
        ).toEqual({ missing: [], extra: [] })
      }
      expectSame('列清单', b.columns, a.columns)
      for (const col of a.columns) {
        expect(b.columnShapes[col], `${table}.${col} 列形状不一致（参考=${a.columnShapes[col]}）`).toBe(a.columnShapes[col])
      }
      expectSame('唯一索引', b.uniqueIndexes, a.uniqueIndexes)
      expectSame('非唯一索引', b.plainIndexes, a.plainIndexes)
      expect(b.checkCount, `${table} CHECK 约束个数不一致（参考=${a.checkCount}）`).toBe(a.checkCount)
      expectSame('外键', b.foreignKeys, a.foreignKeys)
    })
  }
})

describe('迁移库关键 check 行为抽查（与 verify_database_design.py 的 33 项互补）', () => {
  const db = buildMigrationDb()
  db.pragma('foreign_keys = on')
  const now = '2026-11-23T08:00:00.000Z'
  const insert = (table: string, values: Record<string, unknown>) =>
    db.prepare(`insert into ${table} (${Object.keys(values).join(',')}) values (${Object.keys(values).map(() => '?').join(',')})`)
      .run(...Object.values(values))
  const expectRejects = (label: string, fn: () => unknown) => {
    let err: unknown
    try { fn() } catch (e) { err = e }
    expect(err, `应被数据库拒绝：${label}`).toBeInstanceOf(Error)
  }

  const org = insert('organization', { code: 'org-1', name: '演示单位', created_at: now, updated_at: now }).lastInsertRowid
  const user = insert('app_user', { organization_id: org, account: 'demo', display_name: '演示人', created_at: now, updated_at: now }).lastInsertRowid
  insert('standard_version', { code: 'Ed18R1', name: '第 18 版第 1 次修订', status: 'published' })
  insert('standard_discipline', { code: 'ORG', name: '组织与管理体系' })
  insert('standard_subsection', { discipline_code: 'ORG', version_code: 'Ed18R1', code: '1.1', title: '总则' })
  const item = insert('audit_item', {
    code: 'ORG 1.1.1', version_code: 'Ed18R1', discipline_code: 'ORG', subsection_code: '1.1',
    text_en: 'The Operator shall document.', nature: 'S',
  }).lastInsertRowid
  const entry = insert('audit_plan_entry', {
    source_type: 'special', code: 'SP-1', name: '专项', audited_unit_id: org, audit_type: 'FA',
    planned_month_from: '2026-01', planned_month_until: '2026-06', created_by: user, created_at: now,
  }).lastInsertRowid
  const task = insert('audit_task', { plan_entry_id: entry, code: 'TASK-1', name: '任务', created_at: now }).lastInsertRowid
  const ck = insert('checklist', { code: 'CL-1', name: '单', kind: 'standard', created_at: now, updated_at: now }).lastInsertRowid
  const ckv = insert('checklist_version', { checklist_id: ck, revision_no: 1, status: 'effective', created_at: now }).lastInsertRowid
  const pc = insert('plan_checklist', { plan_entry_id: entry, checklist_id: ck, checklist_version_id: ckv, original_selection_json: '{}', created_at: now }).lastInsertRowid
  const exec = insert('checklist_execution', {
    task_id: task, plan_checklist_id: pc, checklist_id: ck, checklist_version_id: ckv,
    owner_id: user, original_scope_snapshot_json: '{}', dispatched_at: now,
  }).lastInsertRowid
  const assessmentId = insert('assessment', {
    execution_id: exec, item_key: 'k1', source_type: 'standard', standard_item_id: item,
    source_snapshot_json: '{}', sort_order: 1, assignee_id: user, updated_at: now,
  }).lastInsertRowid
  const issue = insert('issue', {
    assessment_id: assessmentId, number: 'ISS-1', discovered_on: '2026-11-23', source_snapshot_json: '{}',
    discovered_by: user, created_at: now, updated_at: now,
  }).lastInsertRowid

  it('状态域约束：非法状态值被迁移库拒绝（R01 返工补）', () => {
    expectRejects('organization.status 非法', () =>
      db.prepare("update organization set status = 'bogus_state'").run())
    expectRejects('checklist_version.status 非法', () =>
      db.prepare("update checklist_version set status = 'bogus'").run())
  })

  it('审计类型枚举：非五类合法编码拒绝（FA（全面审计）/SA（系统审计）/SP（专项审计）/AO（航站外委审计）/AI（驻站机构审计））', () => {
    expectRejects('audit_type=XX', () => insert('audit_plan_entry', {
      source_type: 'special', code: 'SP-2', name: 'x', audited_unit_id: org, audit_type: 'XX',
      planned_month_from: '2026-01', planned_month_until: '2026-01', created_by: user, created_at: now,
    }))
  })

  it('评估结论分域：标准项不得用内部项三态', () => {
    expectRejects('standard 项 conforming', () =>
      db.prepare('update assessment set conclusion = ? where id = ?').run('conforming', assessmentId))
  })

  it('风险人工调整三件套：缺人员/时间拒绝', () => {
    db.prepare(`update issue set fact='事实', category='finding', original_category='finding', severity=3, likelihood=3, risk_value=9, automatic_risk_level=3, risk_rule_snapshot_json='{}', department_id=?, responsible_person_id=? where id=?`).run(org, user, issue)
    expectRejects('调整缺人员时间', () =>
      db.prepare(`update issue set adjusted_risk_level=2, risk_adjustment_reason='情节较轻' where id=?`).run(issue))
    db.prepare(`update issue set adjusted_risk_level=2, risk_adjustment_reason='情节较轻', risk_adjusted_by=?, risk_adjusted_at=? where id=?`).run(user, now, issue)
    expect(db.prepare('select adjusted_risk_level from issue where id=?').get(issue)).toMatchObject({ adjusted_risk_level: 2 })
  })

  it('已填写实例不得调减（domain-002/PLAN-18 保护）', () => {
    db.prepare('update checklist_execution set first_filled_at=? where id=?').run(now, exec)
    expectRejects('reduced 且已填写', () =>
      db.prepare(`update checklist_execution set scope_status='reduced' where id=?`).run(exec))
  })

  it('同任务同检查单唯一：换版本再执行拒绝', () => {
    const ckv2 = insert('checklist_version', { checklist_id: ck, revision_no: 2, status: 'historical', created_at: now }).lastInsertRowid
    expectRejects('task+checklist 重复', () => insert('checklist_execution', {
      task_id: task, plan_checklist_id: pc + 999, checklist_id: ck, checklist_version_id: ckv2,
      owner_id: user, original_scope_snapshot_json: '{}', dispatched_at: now,
    }))
  })

  it('一问题一确认单/一验证单', () => {
    const conf = insert('problem_confirmation', { issue_id: issue, number: 'CF-1', content_snapshot_json: '{}', prepared_by: user, prepared_at: now }).lastInsertRowid
    expectRejects('第二份确认单', () => insert('problem_confirmation', { issue_id: issue, number: 'CF-2', content_snapshot_json: '{}', prepared_by: user, prepared_at: now }))
    const verification = insert('problem_verification', { issue_id: issue, confirmation_id: conf, number: 'VF-1', created_by: user, created_at: now }).lastInsertRowid
    expectRejects('第二份验证单', () => insert('problem_verification', { issue_id: issue, confirmation_id: conf, number: 'VF-2', created_by: user, created_at: now }))
    // 失败记录补充说明必填、失败→退回、通过→关闭
    expectRejects('fail 无说明', () => insert('verification_record', {
      verification_id: verification, attempt_no: 1, materials_snapshot_json: '{}', submitted_by: user,
      submitted_at: now, verified_by: user, verified_at: now, method: 'document', conclusion: 'fail', processing_result: 'return',
    }))
    insert('verification_record', {
      verification_id: verification, attempt_no: 1, materials_snapshot_json: '{}', submitted_by: user,
      submitted_at: now, verified_by: user, verified_at: now, method: 'document', conclusion: 'fail', comment: '证据不足', processing_result: 'return',
    })
  })

  it('注册期报告：每期仅一份有效修订、不进审批状态', () => {
    const period = insert('registration_period', { code: 'RP-1', name: '注册期', starts_on: '2026-01-01', ends_on: '2027-12-31', standard_version_id: 1, created_at: now, updated_at: now }).lastInsertRowid
    const template = insert('report_template', { code: 'RT-C', revision_no: 1, report_type: 'conformance', name: 'CR 模板', content_json: '{}', created_by: user, created_at: now }).lastInsertRowid
    insert('audit_report', {
      report_type: 'conformance', registration_period_id: period, revision_no: 1, name: 'CR', language: 'en',
      template_id: template, template_snapshot_json: '{}', assessment_cutoff_on: '2026-11-23',
      issue_state_captured_at: now, selection_parameters_json: '{}', status: 'final',
      created_by: user, created_at: now, finalized_by: user, finalized_at: now,
    })
    expectRejects('第二份 final', () => insert('audit_report', {
      report_type: 'conformance', registration_period_id: period, revision_no: 2, name: 'CR', language: 'en',
      template_id: template, template_snapshot_json: '{}', assessment_cutoff_on: '2026-11-23',
      issue_state_captured_at: now, selection_parameters_json: '{}', status: 'final',
      created_by: user, created_at: now, finalized_by: user, finalized_at: now,
    }))
    expectRejects('conformance 进审批', () =>
      db.prepare(`update audit_report set status='under_review' where registration_period_id=?`).run(period))
  })

  it('同配置编码仅一个当前生效版本', () => {
    const setting = insert('app_setting', { code: 'risk_matrix', revision_no: 1, name: '风险矩阵', value_json: '{}', status: 'active', created_by: user, created_at: now }).lastInsertRowid
    expectRejects('第二个 active', () => insert('app_setting', { code: 'risk_matrix', revision_no: 2, name: '新版', value_json: '{}', status: 'active', created_by: user, created_at: now }))
    db.prepare('update app_setting set status=? where id=?').run('historical', setting)
    insert('app_setting', { code: 'risk_matrix', revision_no: 2, name: '新版', value_json: '{}', status: 'active', created_by: user, created_at: now })
  })
})
