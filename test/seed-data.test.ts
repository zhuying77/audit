// 种子数据测试（M0（里程碑 0）工单 02；角色权限、用户角色绑定、checklist_workflow 配置、配置键改名随 M1（里程碑 1）工单 02；
// M3（里程碑 3，整改闭环）工单 01 增补：六个整改侧权限码、evidence.download 持码角色扩展、演示管理员追加三绑定、
// confirmation_workflow 与 rectify_workflow 两配置、numbering 修订号 1 就地扩 CF（现场问题确认单）/VR（整改验证单））：
// 内存库跑完整条迁移链后执行种子，验证幂等与内容。
// 全程只用内存库，不触碰开发库 data/audit.db 与真实存档 data/uploads。
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import * as schema from '../server/db/schema'
import {
  SEED_AUDITORS,
  SEED_ROLES,
  SEED_SETTING_CODES,
  calendarExceptions2026,
  requireTargetUrl,
  seed,
} from '../server/db/seed'
import { DISCIPLINE_CODES } from '../server/utils/disciplines'
import { PERMISSIONS } from '../server/utils/permission-service'

const repoRoot = join(import.meta.dirname, '..')
const SEEDED_TABLES = [
  'organization', 'app_user', 'role', 'user_role', 'standard_discipline',
  'app_setting', 'calendar_day', 'auditor_authorization',
] as const
const FIRST_RUN_AT = '2026-11-23T12:00:00.000Z'
const SECOND_RUN_AT = '2026-11-24T12:00:00.000Z'

type Row = Record<string, unknown>

type RosterRow = { name: string; jobTitle: string; disciplines: string[] }

/** 样例名册的独立抄录（姓名、职务、折算后的整专业），不引用种子常量，用来核对种子数据 */
const ROSTER: RosterRow[] = [
  { name: '于晓晨', jobTitle: '内审员', disciplines: ['FLT'] },
  { name: '何佳', jobTitle: '内审员', disciplines: ['FLT'] },
  { name: '何羿', jobTitle: '内审员', disciplines: ['FLT'] },
  { name: '史国向', jobTitle: '内审员', disciplines: ['ORG'] },
  { name: '周昊阳', jobTitle: '内审员', disciplines: ['FLT'] },
  { name: '张志明', jobTitle: '内审员', disciplines: ['GRH', 'ORG'] },
  { name: '张远逸', jobTitle: '飞行员', disciplines: ['FLT', 'GRH'] },
  { name: '曹俊颖', jobTitle: '职员', disciplines: ['FLT'] },
  { name: '李国珍', jobTitle: '内审员', disciplines: ['CGO', 'GRH'] },
  { name: '李文彬', jobTitle: '职员', disciplines: ['MNT'] },
  { name: '李晓春', jobTitle: '副经理', disciplines: ['FLT'] },
  { name: '王晶晶', jobTitle: '职员', disciplines: ['ORG'] },
  { name: '王珊华', jobTitle: '内审员', disciplines: ['ORG'] },
  { name: '王璐', jobTitle: '内审员', disciplines: ['MNT'] },
  { name: '王鑫', jobTitle: '内审员', disciplines: ['MNT'] },
  { name: '王鸿威', jobTitle: '机长/内审员', disciplines: ['FLT'] },
  { name: '茹金', jobTitle: '内审员', disciplines: ['MNT'] },
  { name: '薛晓青', jobTitle: '内审员', disciplines: ['MNT'] },
  { name: '郭华', jobTitle: '内审员', disciplines: ['SEC'] },
  { name: '郭磊', jobTitle: '飞行员/内审员', disciplines: ['FLT'] },
  { name: '陈文轩', jobTitle: '内审员', disciplines: ['DSP', 'GRH', 'ORG'] },
  { name: '黄皝', jobTitle: '内审员', disciplines: ['MNT'] },
]

/** 全新内存库：跑完整条迁移链（含建约束的 0007）并开启外键，再写入第一遍种子 */
function buildSeededDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
  const db = drizzle(sqlite, { schema })
  const summary = seed(db, FIRST_RUN_AT)
  return { sqlite, db, summary }
}

const rows = (sqlite: Database.Database, table: (typeof SEEDED_TABLES)[number]): Row[] =>
  sqlite.prepare(`select * from ${table} order by id`).all() as Row[]

const one = (sqlite: Database.Database, sql: string, ...params: unknown[]): Row | undefined =>
  sqlite.prepare(sql).get(...params) as Row | undefined

const snapshot = (sqlite: Database.Database) =>
  Object.fromEntries(SEEDED_TABLES.map((table) => [table, rows(sqlite, table)]))

const isWeekend = (date: string) => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 || day === 6
}

describe('种子数据（M0（里程碑 0）工单 02）', () => {
  it('连续执行两遍：不报错、无重复行、逐行一致（第二遍换了时间也不改写已有行）', () => {
    const { sqlite, db, summary } = buildSeededDb()
    const afterFirst = snapshot(sqlite)
    const second = seed(db, SECOND_RUN_AT)
    expect(snapshot(sqlite)).toEqual(afterFirst)
    expect(second).toEqual(summary)
  })

  it('重跑不复活已停用的账号、组织与角色，也不重建已撤销的授权与绑定；权限仍会重新写进已有角色', () => {
    const { sqlite, db } = buildSeededDb()
    sqlite.prepare("update app_user set status = 'inactive' where account = 'admin'").run()
    sqlite.prepare("update organization set status = 'inactive' where code = 'NJFGS'").run()
    sqlite.prepare("update role set status = 'inactive' where code = 'viewer'").run()
    sqlite.prepare("update auditor_authorization set status = 'revoked' where id = (select min(id) from auditor_authorization)").run()
    // 撤销第一条绑定（演示管理员的 qa_manager）；再把一个角色的权限集合清空，模拟「权限被改动过的旧库」
    sqlite.prepare("update user_role set status = 'revoked' where id = (select min(id) from user_role)").run()
    sqlite.prepare("update role set permissions_json = '[]' where code = 'qa_manager'").run()
    seed(db, SECOND_RUN_AT)
    expect(one(sqlite, "select status from app_user where account = 'admin'")?.status).toBe('inactive')
    expect(one(sqlite, "select status from organization where code = 'NJFGS'")?.status).toBe('inactive')
    expect(one(sqlite, "select status from role where code = 'viewer'")?.status).toBe('inactive')
    expect(one(sqlite, 'select count(*) as n from auditor_authorization')?.n).toBe(27)
    expect(one(sqlite, "select count(*) as n from auditor_authorization where status = 'active'")?.n).toBe(26)
    // 已撤销的绑定不重建：行数不变（28＝演示管理员 6 条＋22 名审计员），状态仍是已撤销（在用 27）
    expect(one(sqlite, 'select count(*) as n from user_role')?.n).toBe(28)
    expect(one(sqlite, "select count(*) as n from user_role where status = 'active'")?.n).toBe(27)
    // 权限以种子为准：重跑把权限写回已有角色；角色状态列不动（viewer 仍是停用）
    expect(one(sqlite, "select permissions_json from role where code = 'qa_manager'")?.permissions_json).toBe(JSON.stringify([
      'standard.import.write', 'standard.archive.download', 'standard.checklist.sync',
      'checklist.custom.write', 'checklist.custom.disable', 'checklist.template.manage',
      'plan.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'ledger.manage',
      'report.template.manage', 'report.write', 'report.review', 'report.finalize', 'report.export',
    ]))
    expect(one(sqlite, "select status from role where code = 'viewer'")?.status).toBe('inactive')
  })

  it('组织树：公司根节点加八个计划实证单位，编码唯一，单位全部挂在公司下', () => {
    const { sqlite } = buildSeededDb()
    const orgs = rows(sqlite, 'organization')
    expect(orgs).toHaveLength(9)
    expect(new Set(orgs.map((o) => o.code)).size).toBe(9)
    const company = orgs.find((o) => o.kind === 'company')
    expect(company?.parent_id).toBeNull()
    const units = ['机务工程部', '飞机维修部', '飞行技术部', '飞行部', '运行控制中心', '网络保障部', '保卫部', '南京分公司']
    expect(orgs.filter((o) => o.kind !== 'company')).toHaveLength(units.length)
    for (const name of units) {
      expect(orgs.find((o) => o.name === name)?.parent_id, name).toBe(company?.id)
    }
  })

  it('审计员名册：22 人逐人同符合性报告（CR）样例第 3 页；样例没有等级与部门，等级留空、统一挂公司', () => {
    const { sqlite } = buildSeededDb()
    const company = rows(sqlite, 'organization').find((o) => o.kind === 'company')
    const users = rows(sqlite, 'app_user')
    const auditors = users.filter((u) => u.account !== 'admin')
    expect(ROSTER).toHaveLength(22)
    expect(users).toHaveLength(23)
    expect(new Set(users.map((u) => u.account)).size).toBe(23)
    expect(auditors.map((u) => [u.display_name, u.job_title])).toEqual(ROSTER.map((r) => [r.name, r.jobTitle]))
    for (const u of auditors) {
      expect(u.auditor_grade, String(u.display_name)).toBeNull()
      expect(u.organization_id, String(u.display_name)).toBe(company?.id)
    }
    // 检查单范围原文抽查（专业码加子部分号），防止抄录走样
    const byName = Object.fromEntries(SEED_AUDITORS.map((a) => [a.name, a]))
    expect(byName['张志明'].checklists).toEqual(['GRH2', 'GRH3', 'GRH4', 'ORG1', 'ORG2', 'ORG3', 'ORG4'])
    expect(byName['陈文轩'].checklists).toEqual(['DSP1', 'DSP2', 'DSP3', 'DSP4', 'GRH4', 'ORG1'])
    expect(byName['王鸿威']).toMatchObject({ jobTitle: '机长/内审员', checklists: ['FLT1', 'FLT4'] })
  })

  it('专业授权：按整专业折算，一人一专业一行，不重复，无客舱授权', () => {
    const { sqlite, summary } = buildSeededDb()
    const users = rows(sqlite, 'app_user')
    const accountByName = new Map(users.map((u) => [u.display_name, u.account]))
    const nameById = new Map(users.map((u) => [u.id, u.display_name]))
    const auths = rows(sqlite, 'auditor_authorization')
    const actual = auths.map((r) => `${accountByName.get(nameById.get(r.user_id))}|${r.discipline_code}`).sort()
    const expected = ROSTER.flatMap(({ name, disciplines }) => disciplines.map((d) => `${accountByName.get(name)}|${d}`)).sort()
    expect(actual).toEqual(expected)
    expect(new Set(actual).size).toBe(actual.length)
    // 22 人合计 27 条：18 人单专业，张志明/张远逸/李国珍各 2 个专业，陈文轩 3 个专业
    expect(auths).toHaveLength(27)
    expect(summary.authorizations).toBe(27)
    expect(actual).toContain('chenwenxuan|DSP')
    expect(actual).toContain('zhangzhiming|ORG')
    expect(actual).not.toContain('zhangzhiming|GRH4') // 整专业口径：不落到子部分
    expect(auths.some((r) => r.discipline_code === 'CAB')).toBe(false)
    expect(auths.every((r) => r.status === 'active' && r.valid_until >= r.valid_from && r.basis && r.granted_by)).toBe(true)
  })

  it('专业字典：八码齐全，客舱标记不适用，其余适用', () => {
    const { sqlite } = buildSeededDb()
    const disciplines = rows(sqlite, 'standard_discipline')
    expect(disciplines.map((d) => d.code).sort()).toEqual([...DISCIPLINE_CODES].sort())
    expect(disciplines.find((d) => d.code === 'CAB')?.not_applicable).toBe(1)
    expect(disciplines.filter((d) => d.code !== 'CAB').every((d) => d.not_applicable === 0)).toBe(true)
  })

  it('业务角色：需求说明书 4.1 节十类，编码唯一', () => {
    const { sqlite } = buildSeededDb()
    const roles = rows(sqlite, 'role')
    expect(roles.map((r) => r.name)).toEqual([
      '质量审计管理人员', '计划编制人员', '审批人员', '审计组长', '审计员',
      '被审计单位授权签认人员', '整改责任人', '验证人员', '管理层 / 查询人员', '系统管理员',
    ])
    expect(new Set(roles.map((r) => r.code)).size).toBe(SEED_ROLES.length)
    expect(roles.every((r) => r.status === 'active')).toBe(true)
  })

  it('角色权限（M1（里程碑 1，检查单）工单 02 八个＋M2（里程碑 2，计划与执行）工单 01 四个＋M3（里程碑 3，整改闭环）工单 01 六个＋M4（里程碑 4，报告）工单 01 五个）：权限码按规格矩阵写进角色（矩阵独立抄录，不引用种子常量自推）', () => {
    const { sqlite } = buildSeededDb()
    // 规格矩阵的独立抄录（角色编码 → 该角色持有的权限码；「—」= 空）。
    // M2（里程碑 2，计划与执行）工单 01 并入四个计划侧码：plan.write 给质量审计管理人员与计划编制人员、
    // plan.approve 给审批人员、offline.transfer 与 evidence.download 给质量审计管理人员与审计员；
    // M3（里程碑 3，整改闭环）工单 01 并入六个整改侧码（.scratch/rect-m3/spec.md「权限与菜单」）：
    // confirmation.write 给质量审计管理人员与审计员、confirmation.sign 与 rectify.approve 给被审计单位授权签认人员、
    // rectify.execute 给整改责任人、rectify.verify 给审计员与验证人员、ledger.manage 给质量审计管理人员；
    // evidence.download 持码角色扩为五类（质量审计管理人员、审计员、整改责任人、验证人员、被审计单位授权签认人员）；
    // M4（里程碑 4，报告）工单 01 并入五个报告侧码（.scratch/report-m4/spec.md「权限与菜单」，D2/D3 已裁定）：
    // report.template.manage/report.write/report.review/report.finalize 给质量审计管理人员、
    // report.export 给质量审计管理人员与管理层/查询人员（导出不随查询自动获得，须显式持码）
    const MATRIX: Record<string, string[]> = {
      qa_manager: ['standard.import.write', 'standard.archive.download', 'standard.checklist.sync', 'checklist.custom.write', 'checklist.custom.disable', 'checklist.template.manage', 'plan.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'ledger.manage', 'report.template.manage', 'report.write', 'report.review', 'report.finalize', 'report.export'],
      planner: ['plan.write'],
      approver: ['checklist.custom.approve', 'plan.approve'],
      audit_lead: [],
      auditor: ['checklist.custom.write', 'offline.transfer', 'evidence.download', 'confirmation.write', 'rectify.verify'],
      unit_signer: ['confirmation.sign', 'rectify.approve', 'evidence.download'],
      rectifier: ['rectify.execute', 'evidence.download'],
      verifier: ['rectify.verify', 'evidence.download'],
      viewer: ['report.export'],
      sys_admin: ['log.operation.view'],
    }
    const roles = rows(sqlite, 'role')
    expect(roles.map((r) => r.code)).toEqual(Object.keys(MATRIX))
    for (const r of roles) {
      expect(JSON.parse(String(r.permissions_json)), String(r.code)).toEqual(MATRIX[String(r.code)] ?? [])
    }
    // 十个角色合计写进的权限码正好二十三个，与判权服务定义的二十三个一致（中文名在服务里定义一处）——
    // 反向法：矩阵产生的每个权限码都在登记清单内、登记清单的每个码也都进了矩阵（不多不少）
    const codes = new Set(roles.flatMap((r) => JSON.parse(String(r.permissions_json)) as string[]))
    expect(codes.size).toBe(23)
    expect([...codes].sort()).toEqual(Object.keys(PERMISSIONS).sort())
    // evidence.download 的持码角色正好五类（义务⑧的本票部分）
    const evidenceHolders = roles.filter((r) => (JSON.parse(String(r.permissions_json)) as string[]).includes('evidence.download')).map((r) => r.code).sort()
    expect(evidenceHolders).toEqual(['auditor', 'qa_manager', 'rectifier', 'unit_signer', 'verifier'])
  })

  it('用户角色绑定（M1（里程碑 1）工单 02）：演示管理员绑三个角色、22 名审计员各绑审计员，其余角色不绑人；数据范围「全部」、生效日 2026-01-01、不设到期', () => {
    const { sqlite, summary } = buildSeededDb()
    const users = rows(sqlite, 'app_user')
    const idByAccount = new Map(users.map((u) => [String(u.account), Number(u.id)]))
    const roleCodeById = new Map(rows(sqlite, 'role').map((r) => [Number(r.id), String(r.code)]))
    const bindings = rows(sqlite, 'user_role')
    expect(bindings).toHaveLength(28)
    expect(summary.roleBindings).toBe(28)
    const roleCodesOf = (account: string) =>
      bindings.filter((b) => b.user_id === idByAccount.get(account)).map((b) => roleCodeById.get(Number(b.role_id)))
    // 演示管理员：qa_manager、approver、sys_admin 三个公司侧角色＋M3（里程碑 3，整改闭环）工单 01 追加的
    // unit_signer、rectifier、verifier 三个单位侧角色（兼演单位领导、整改责任人与验证人员，不替真人指派——
    // M1（里程碑 1，检查单）D4 口径），按绑定写入顺序
    expect(roleCodesOf('admin')).toEqual(['qa_manager', 'approver', 'sys_admin', 'unit_signer', 'rectifier', 'verifier'])
    // 22 名审计员各绑一个「审计员」
    for (const a of SEED_AUDITORS) {
      expect(roleCodesOf(a.account), a.account).toEqual(['auditor'])
    }
    // 其余三个角色（计划编制人员、审计组长、管理层/查询人员）不绑人：出现过的角色编码只有这七个
    expect([...new Set(bindings.map((b) => roleCodeById.get(Number(b.role_id))))].sort())
      .toEqual(['approver', 'auditor', 'qa_manager', 'rectifier', 'sys_admin', 'unit_signer', 'verifier'])
    // 每条绑定：数据范围「全部」、不挂组织、生效日 2026-01-01、不设到期、在用，授权人是演示管理员
    for (const b of bindings) {
      expect([b.scope_mode, b.organization_id, b.valid_from, b.valid_until, b.status]).toEqual(['all', null, '2026-01-01', null, 'active'])
      expect(b.granted_by).toBe(idByAccount.get('admin'))
    }
  })

  it('十三类配置：键名与规格登记一致，各只有一个当前生效版本（修订号 1）', () => {
    const { sqlite } = buildSeededDb()
    const settings = rows(sqlite, 'app_setting')
    expect([...new Set(settings.map((s) => s.code))].sort()).toEqual([...SEED_SETTING_CODES].sort())
    expect(SEED_SETTING_CODES).toHaveLength(13)
    for (const code of SEED_SETTING_CODES) {
      const active = settings.filter((s) => s.code === code && s.status === 'active')
      expect(active, code).toHaveLength(1)
      expect(active[0]?.revision_no, code).toBe(1)
      expect(active[0]?.effective_at, code).toBe('2026-01-01')
    }
  })

  it('配置演示默认值：矩阵四级区间与内部临时项类别映射、十个工作日、频次三档间隔与临期提醒', () => {
    const { sqlite } = buildSeededDb()
    const valueOf = (code: string) =>
      JSON.parse(String(rows(sqlite, 'app_setting').find((s) => s.code === code && s.status === 'active')?.value_json))
    const matrix = valueOf('risk_matrix')
    expect(matrix.axes).toEqual({ severity: { min: 1, max: 5 }, likelihood: { min: 1, max: 5 } })
    expect(matrix.levels.map((l: { level: number; min: number; max: number; color: string }) => [l.level, l.min, l.max, l.color])).toEqual([
      [1, 1, 3, 'green'], [2, 4, 12, 'yellow'], [3, 15, 16, 'orange'], [4, 20, 25, 'red'],
    ])
    // 类别映射只针对内部与临时项，不挂在矩阵等级上
    expect(matrix.levels.every((l: { issueCategory?: string }) => l.issueCategory === undefined)).toBe(true)
    expect(matrix.internalAndTemporaryCategory).toEqual([
      { minLevel: 1, maxLevel: 1, category: 'observation' },
      { minLevel: 2, maxLevel: 4, category: 'finding' },
    ])
    const deadline = valueOf('deadline_rule')
    expect(deadline.defaultWorkdays).toBe(10)
    expect(deadline.startRule).toBe('next_workday_after_confirmation_effective')
    const frequency = valueOf('audit_frequency')
    expect(frequency.tiers.map((t: { intervalMonths: number }) => t.intervalMonths)).toEqual([12, 24, 36])
    // M1（里程碑 1）工单 02（D9）：键名采长风格；新装的库里没有短风格旧键
    expect(frequency.auditDueRemindDays).toEqual([60])
    expect(frequency.auditOverdueEscalationDays).toEqual([3, 7])
    expect(frequency.dueWarnDays).toBeUndefined()
    expect(frequency.overdueEscalationDays).toBeUndefined()
    expect(valueOf('numbering').kinds).toEqual({ AR: '审计报告', FO: '问题编号（发现项与观察项）', CF: '现场问题确认单', VR: '整改验证单' })
    expect(valueOf('notification_thresholds')).toEqual({
      taskDueRemindDays: [3, 7],
      rectificationDueRemindDays: [2, 5],
      rectificationOverdueEscalationDays: [3, 7],
      authorizationExpiryRemindDays: [30],
    })
    expect(valueOf('calendar').year).toBe(2026)
    expect(valueOf('company_profile').nameZh).toBe('中国邮政航空有限责任公司')
    // M1（里程碑 1）工单 02 新增：自制检查单审批流程（单节点，审批权限 = 审批人员持有的 checklist.custom.approve）
    expect(valueOf('checklist_workflow')).toEqual({
      nodes: [{ code: 'approve', name: '审批', permission: 'checklist.custom.approve' }],
    })
    // M2（里程碑 2）工单 01 新增：计划审批流程（单节点，审批权限 = 审批人员持有的 plan.approve，
    // 适用年度批次、专项立项与计划变更三类——D1，2026-11-25 裁定同意）
    expect(valueOf('plan_workflow')).toEqual({
      nodes: [{ code: 'approve', name: '审批', permission: 'plan.approve' }],
    })
    // M3（里程碑 3，整改闭环）工单 01 新增两个流程配置（义务⑪的配置装入侧）：确认单流程
    // check（核对）与 sign（签认）两节点、办理权限均为 confirmation.sign（被审计单位授权签认人员持有，
    // 另须与问题责任单位同树——D2）；根因与延期审批共用的单节点 approve、权限 rectify.approve（D1）
    expect(valueOf('confirmation_workflow')).toEqual({
      nodes: [
        { code: 'check', name: '核对', permission: 'confirmation.sign' },
        { code: 'sign', name: '签认', permission: 'confirmation.sign' },
      ],
    })
    expect(valueOf('rectify_workflow')).toEqual({
      nodes: [{ code: 'approve', name: '审批', permission: 'rectify.approve' }],
    })
  })

  it('配置键改名（M1（里程碑 1）工单 02 / D9）：带旧键的库重跑种子后被就地改名——同一行、同一修订号，其余键不动；新旧键都在时以新键为准；再跑不变', () => {
    const { sqlite, db } = buildSeededDb()
    // 把现行修订号 1 的取值改回旧键（模拟键名统一之前的旧库），并另加一个带旧键的修订号 2（草稿）——改名要管到各个修订
    sqlite.prepare(`update app_setting set value_json = replace(replace(value_json,
        '"auditDueRemindDays"', '"dueWarnDays"'), '"auditOverdueEscalationDays"', '"overdueEscalationDays"')
      where code = 'audit_frequency' and revision_no = 1`).run()
    sqlite.prepare(`insert into app_setting (code, revision_no, name, value_json, status, effective_at, created_by, created_at)
      values ('audit_frequency', 2, '审计频次', '{"tiers":[],"dueWarnDays":[90],"overdueEscalationDays":[5]}', 'draft', null,
              (select id from app_user where account = 'admin'), '2026-11-25T00:00:00.000Z')`).run()
    expect(JSON.parse(String(one(sqlite, "select value_json from app_setting where code = 'audit_frequency' and revision_no = 1")?.value_json)).dueWarnDays).toEqual([60])

    seed(db, SECOND_RUN_AT)
    const readBack = (revision: number) =>
      JSON.parse(String(one(sqlite, 'select value_json from app_setting where code = ? and revision_no = ?', 'audit_frequency', revision)?.value_json))
    // 修订号 1：就地改名，tiers 与 defaults 不动，状态仍是当前生效、修订号不变
    expect(readBack(1)).toEqual({
      tiers: [
        { code: 'annual', name: '年度', intervalMonths: 12 },
        { code: 'registration_period', name: '注册期', intervalMonths: 24 },
        { code: 'triennial', name: '三年', intervalMonths: 36 },
      ],
      defaults: [
        { target: 'management_system', tier: 'annual', minTimes: 1 },
        { target: 'iosa_full_audit', tier: 'registration_period', minTimes: 1 },
        { target: 'office', tier: 'triennial', minTimes: 1 },
        { target: 'contractor', tier: 'triennial', minTimes: 1 },
      ],
      auditDueRemindDays: [60],
      auditOverdueEscalationDays: [3, 7],
    })
    expect(one(sqlite, "select status from app_setting where code = 'audit_frequency' and revision_no = 1")?.status).toBe('active')
    // 修订号 2（草稿）同样就地改名
    expect(readBack(2)).toEqual({ tiers: [], auditDueRemindDays: [90], auditOverdueEscalationDays: [5] })
    expect(one(sqlite, "select status from app_setting where code = 'audit_frequency' and revision_no = 2")?.status).toBe('draft')

    // 再跑一遍：已经没有旧键可改，整个库不再变化（幂等）
    const afterRename = snapshot(sqlite)
    seed(db, SECOND_RUN_AT)
    expect(snapshot(sqlite)).toEqual(afterRename)

    // 新旧键都在时以新键为准：再造一个同时带两组键的修订，重跑后旧键丢弃、新键的值不动
    sqlite.prepare(`insert into app_setting (code, revision_no, name, value_json, status, effective_at, created_by, created_at)
      values ('audit_frequency', 3, '审计频次', '{"auditDueRemindDays":[45],"dueWarnDays":[30]}', 'draft', null,
              (select id from app_user where account = 'admin'), '2026-11-25T00:00:00.000Z')`).run()
    seed(db, SECOND_RUN_AT)
    expect(readBack(3)).toEqual({ auditDueRemindDays: [45] })
  })

  it('numbering 种类键就地扩（M3（里程碑 3，整改闭环）工单 01）：带旧 kinds 的库重跑种子后修订号 1 就地并入 CF（现场问题确认单）/VR（整改验证单）——同一行、同一修订号、其余键不动；草稿修订不动；再跑不变', () => {
    const { sqlite, db } = buildSeededDb()
    // 模拟 M3（里程碑 3，整改闭环）之前的旧库：修订号 1 的 kinds 只有 AR（审计报告）/FO（问题编号），另有一个修订号 2（草稿）
    sqlite.prepare(`update app_setting set value_json = '{"pattern":"{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}","auditTypes":["FA"],"kinds":{"AR":"审计报告","FO":"问题编号（发现项与观察项）"},"sequenceWidth":3}'
      where code = 'numbering' and revision_no = 1`).run()
    sqlite.prepare(`insert into app_setting (code, revision_no, name, value_json, status, effective_at, created_by, created_at)
      values ('numbering', 2, '编号样式', '{"kinds":{"AR":"审计报告"}}', 'draft', null,
              (select id from app_user where account = 'admin'), '2026-11-26T00:00:00.000Z')`).run()
    seed(db, SECOND_RUN_AT)
    const readBack = (revision: number) =>
      JSON.parse(String(one(sqlite, 'select value_json from app_setting where code = ? and revision_no = ?', 'numbering', revision)?.value_json))
    // 修订号 1：kinds 就地并入 CF（现场问题确认单）/VR（整改验证单）（不整组覆盖——AR（审计报告）/FO（问题编号〔发现项与观察项〕）的原值保留），其余键与状态、修订号不动
    expect(readBack(1)).toEqual({
      pattern: '{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}',
      auditTypes: ['FA'],
      kinds: { AR: '审计报告', FO: '问题编号（发现项与观察项）', CF: '现场问题确认单', VR: '整改验证单' },
      sequenceWidth: 3,
    })
    expect(one(sqlite, "select status from app_setting where code = 'numbering' and revision_no = 1")?.status).toBe('active')
    // 修订号 2（草稿）不动——规格编号条：在修订号 1 上就地扩
    expect(readBack(2)).toEqual({ kinds: { AR: '审计报告' } })
    // 再跑一遍：两个键已在，整个库不再变化（幂等）
    const afterExtend = snapshot(sqlite)
    seed(db, SECOND_RUN_AT)
    expect(snapshot(sqlite)).toEqual(afterExtend)
  })

  it('2026 年日历：只记例外日——工作日放假记休息、周末补班记上班', () => {
    const { sqlite } = buildSeededDb()
    const calendarSetting = rows(sqlite, 'app_setting').find((s) => s.code === 'calendar' && s.status === 'active')
    const days = rows(sqlite, 'calendar_day')
    const byDate = Object.fromEntries(days.map((d) => [d.calendar_date, d.is_workday]))
    // 期望值按国务院办公厅 2026 年节假日安排逐日列出（周末的放假日期不另记）
    expect(Object.entries(byDate).sort()).toEqual([
      ['2026-01-01', 0], ['2026-01-02', 0], ['2026-01-04', 1],
      ['2026-02-14', 1], ['2026-02-16', 0], ['2026-02-17', 0], ['2026-02-18', 0], ['2026-02-19', 0], ['2026-02-20', 0],
      ['2026-02-23', 0], ['2026-02-28', 1],
      ['2026-04-06', 0],
      ['2026-05-01', 0], ['2026-05-04', 0], ['2026-05-05', 0], ['2026-05-09', 1],
      ['2026-06-19', 0],
      ['2026-09-20', 1], ['2026-09-25', 0],
      ['2026-10-01', 0], ['2026-10-02', 0], ['2026-10-05', 0], ['2026-10-06', 0], ['2026-10-07', 0], ['2026-10-10', 1],
    ])
    expect(days).toHaveLength(calendarExceptions2026().length)
    for (const d of days) {
      const date = String(d.calendar_date)
      expect(date.startsWith('2026-'), date).toBe(true)
      // 例外日必须真是例外：休息日落在周一至周五，补班日落在周六周日
      expect(d.is_workday, date).toBe(isWeekend(date) ? 1 : 0)
      expect(d.reason, date).toBeTruthy()
      expect(d.setting_id, date).toBe(calendarSetting?.id)
    }
  })

  it('外键完整，无悬空引用', () => {
    const { sqlite } = buildSeededDb()
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
  })

  it('命令行入口：目标库地址必须显式给出；目标正是开发库时还须另行确认', () => {
    expect(() => requireTargetUrl(undefined, undefined)).toThrow(/DATABASE_URL/)
    expect(() => requireTargetUrl('', undefined)).toThrow(/DATABASE_URL/)
    expect(() => requireTargetUrl('./data/audit.db', undefined)).toThrow(/SEED_ALLOW_REAL_DATA/)
    expect(() => requireTargetUrl('D:\\x\\data\\audit.db', undefined)).toThrow(/SEED_ALLOW_REAL_DATA/)
    expect(() => requireTargetUrl('./Data/Audit.DB', undefined)).toThrow(/SEED_ALLOW_REAL_DATA/)
    expect(requireTargetUrl(':memory:', undefined)).toBe(':memory:')
    expect(requireTargetUrl('./data/test-seed.db', undefined)).toBe('./data/test-seed.db')
    expect(requireTargetUrl('./data/audit.db', '1')).toBe('./data/audit.db')
  })
})
