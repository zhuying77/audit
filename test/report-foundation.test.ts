// 报告地基的服务层测试（M4（里程碑 4，报告）工单 01）。覆盖票面验收里服务层能验的各条：
// - 种子幂等两遍无差异（含五个报告侧权限码并入角色矩阵、report_workflow 与 report_output 两配置装入修订号 1、
//   numbering kinds 不扩〔AR（审计报告）键自 M0（里程碑 0，地基）即有〕）；
// - 注册期：新建（编码唯一、起止倒挂被拒可读、目标版本限已发布）、期间重叠校验（与在用期重叠被拒、
//   与历史期重叠同样被拒）、编辑（未被引用时可改）、已被报告引用后编辑被拒（纠错另建新期）、转历史、
//   专业范围校验（CAB（客舱）不适用）；创建/变更记业务事件（对象类型 registration_period）；
// - 报告模板：空白创建（RT（报告模板）-三位序号、两类、八项必选章节默认）、保存草稿（未知章节被拒可读）、
//   发布（重复发布被服务层挡）、修订成新修订号草稿＋发布后旧版自动 historical＋并发直改撞
//   uq_report_template_published 唯一索引（库层兜底）、停用（整编码转 inactive）、复制（新编码草稿）；
//   模板动作记业务事件（对象类型 report_template）；
// - 模板适用版本判定：不一致提示出现、一致时无提示、空视为不限（templateApplicabilityHint）；
// - JSON（JavaScript 对象表示法）导入导出：导出文件形状（格式标记 audit-report-template、结构版本 1、
//   适用版本按编码不带库内标识）、导出再导入往返、坏文件逐条被拒（每类一个用例）；
// - 输出参数：种子默认值过同一份校验、写入产生新修订＋旧版自动 historical＋config.update 操作日志行落库、
//   坏取值被拒可读；
// - 编号接入：AR（审计报告）取号按「年月＋类型＋单位＋种类」分组递增、宽度取 sequenceWidth（序号宽度）；
// - 权限矩阵：无码角色（管理层/查询人员外的无码视角——用只绑审计员的账号）不持报告侧写码、
//   管理层/查询人员只持 report.export、质量审计管理人员持全部五个（服务层判定口径 permissionsOf）；
// - 登记处核对：操作日志动作十三个（含本票登记的 report.export/analysis.export/config.update）、
//   业务事件对象类型白名单二十个、file_link 的 audit_report 三用途、notification 含 audit_report。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m4-foundation.db 与存档目录 data/test-m4-foundation-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态（真实数据守卫）。
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { SEED_ROLES, seed } from '../server/db/seed'
import {
  appSetting, appUser, auditPlanEntry, auditReport, auditTask, businessEvent, operationLog,
  organization, registrationPeriod, reportTemplate, standardVersion, userRole,
} from '../server/db/schema'
import {
  archiveRegistrationPeriod, createRegistrationPeriod, PeriodNotFound, PeriodRejected,
  updateRegistrationPeriod,
} from '../server/utils/registration-period-service'
import {
  buildReportTemplateExport, createReportTemplate, disableReportTemplate,
  getReportTemplateRevision, importReportTemplate, listReportTemplates, nextReportTemplateCode,
  publishReportTemplate, ReportTemplateNotFound, ReportTemplateRejected, saveReportTemplateDraft,
  REPORT_TEMPLATE_EXPORT_FORMAT, REPORT_TEMPLATE_EXPORT_VERSION, templateApplicabilityHint,
} from '../server/utils/report-template-service'
import {
  OutputSettingRejected, readReportOutputSetting, saveReportOutputSetting, validatedReportOutputValue,
} from '../server/utils/setting-service'
import { nextAuditReportNumber } from '../server/utils/numbering-service'
import { permissionsOf } from '../server/utils/permission-service'
import { OPERATION_ACTIONS } from '../server/utils/operation-log-service'
import {
  BUSINESS_EVENT_OBJECT_TYPES, NOTIFICATION_OBJECT_TYPES,
} from '../server/utils/rectification-object-types'
import { REPORT_FILE_LINK_USAGES } from '../server/utils/report-object-types'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m4-foundation.db'
const UPLOADS = 'data/test-m4-foundation-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'

// 测试隔离辅助（白名单前缀 data/test-m4-foundation）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-foundation')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)
const realDbWalBefore = fileStamp(`${REAL_DB}-wal`)
const realDbShmBefore = fileStamp(`${REAL_DB}-shm`)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL
mkdirSync(join(repoRoot, 'data'), { recursive: true })
for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
  if (existsSync(join(repoRoot, f))) rmSync(join(repoRoot, f))
}
rmSync(UPLOADS, { recursive: true, force: true })
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = UPLOADS
const sqlite = new Database(join(repoRoot, TEST_DB))
sqlite.pragma('foreign_keys = ON')
migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
const db = useDb(TEST_DB)
seed(db, '2026-11-28T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  // 测试期间真实存档目录与开发库一族三个文件不应被创建、删除或改写（真实数据守卫）
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
  expect(fileStamp(`${REAL_DB}-wal`)).toBe(realDbWalBefore)
  expect(fileStamp(`${REAL_DB}-shm`)).toBe(realDbShmBefore)
})

// 操作人：种子里的演示管理员（质量审计管理人员——持报告侧全部权限码）
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const NOW = '2026-11-28T08:00:00.000Z'
const LATER = '2026-11-28T09:00:00.000Z'

const caughtReason = (e: unknown) => (e instanceof Error ? e.message : String(e))
const caughtErrors = (e: unknown): string[] | undefined => (e instanceof ReportTemplateRejected ? e.errors : undefined)
const periodRow = (id: number) => {
  const [row] = db.select().from(registrationPeriod).where(eq(registrationPeriod.id, id)).limit(1).all()
  if (!row) throw new Error(`没有标识为 ${id} 的注册期`)
  return row
}
const templateRow = (id: number) => {
  const [row] = db.select().from(reportTemplate).where(eq(reportTemplate.id, id)).limit(1).all()
  if (!row) throw new Error(`没有标识为 ${id} 的报告模板修订`)
  return row
}
const eventsOf = (objectType: string, objectId: number) =>
  db.select().from(businessEvent).where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId))).all()

// ---------- 数据准备：两个标准版本（已发布与草稿各一）＋引用测试用的报告行 ----------

let publishedVersionId = 0
let draftVersionId = 0

beforeAll(() => {
  const [published] = db.insert(standardVersion).values({
    code: 'Ed18R1', name: 'ISM（IOSA 标准手册）第 18 版第 1 次修订', status: 'published',
  }).returning({ id: standardVersion.id }).all()
  const [draft] = db.insert(standardVersion).values({
    code: 'Ed19D', name: '第 19 版草稿（测试用）', status: 'draft',
  }).returning({ id: standardVersion.id }).all()
  publishedVersionId = published!.id
  draftVersionId = draft!.id
})

// ---------- 种子幂等与登记 ----------

describe('种子幂等（M4〔里程碑 4，报告〕工单 01 并入五个权限码与两个配置）', () => {
  const SEED_SNAPSHOT_TABLES = [
    'organization', 'app_user', 'role', 'user_role', 'standard_discipline',
    'app_setting', 'calendar_day', 'auditor_authorization',
  ] as const
  const dump = () => Object.fromEntries(SEED_SNAPSHOT_TABLES.map((table) =>
    [table, sqlite.prepare(`select * from ${table} order by id`).all()]))

  it('连续执行两遍：不报错、无重复行、逐行一致（第二遍换了时间也不改写已有行）', () => {
    const before = dump()
    seed(db, '2026-11-29T00:00:00.000Z')
    expect(dump()).toEqual(before)
  })

  it('角色矩阵：质量审计管理人员持五个报告侧权限码，管理层/查询人员只持 report.export', () => {
    const qa = SEED_ROLES.find((r) => r.code === 'qa_manager')!
    for (const code of ['report.template.manage', 'report.write', 'report.review', 'report.finalize', 'report.export']) {
      expect(qa.permissions).toContain(code)
    }
    const viewer = SEED_ROLES.find((r) => r.code === 'viewer')!
    expect(viewer.permissions).toEqual(['report.export'])
    // 落库核对（重跑种子后库里也是这份矩阵）
    const qaPermissions = JSON.parse((sqlite.prepare("select permissions_json from role where code = 'qa_manager'").get() as { permissions_json: string }).permissions_json) as string[]
    expect(qaPermissions).toContain('report.export')
    const viewerPermissions = JSON.parse((sqlite.prepare("select permissions_json from role where code = 'viewer'").get() as { permissions_json: string }).permissions_json) as string[]
    expect(viewerPermissions).toEqual(['report.export'])
  })

  it('两个新配置装入修订号 1：report_workflow 单节点 review（审核）、report_output 默认值过同一份校验', () => {
    const workflow = sqlite.prepare("select revision_no, value_json from app_setting where code = 'report_workflow' and status = 'active'").get() as { revision_no: number; value_json: string }
    expect(workflow.revision_no).toBe(1)
    expect(JSON.parse(workflow.value_json)).toEqual({
      nodes: [{ code: 'review', name: '审核', permission: 'report.review' }],
    })
    const output = sqlite.prepare("select revision_no, value_json from app_setting where code = 'report_output' and status = 'active'").get() as { revision_no: number; value_json: string }
    expect(output.revision_no).toBe(1)
    expect(() => validatedReportOutputValue(JSON.parse(output.value_json))).not.toThrow()
    // 种子里配置编码十三类
    const codes = sqlite.prepare('select count(distinct code) as n from app_setting').get() as { n: number }
    expect(codes.n).toBe(13)
  })

  it('numbering kinds 不扩：AR（审计报告）键自种子即有、无本票新增种类', () => {
    const numbering = sqlite.prepare("select value_json from app_setting where code = 'numbering' and revision_no = 1").get() as { value_json: string }
    const kinds = (JSON.parse(numbering.value_json) as { kinds: Record<string, string> }).kinds
    expect(Object.keys(kinds).sort()).toEqual(['AR', 'CF', 'FO', 'VR'].sort())
  })
})

describe('登记处核对（操作日志动作、事件白名单、file_link 与 notification 对象类型）', () => {
  it('操作日志动作十三个：本票登记 report.export/analysis.export、接入 config.update', () => {
    expect(Object.keys(OPERATION_ACTIONS)).toHaveLength(13)
    expect(OPERATION_ACTIONS['report.export']).toContain('报告文件导出')
    expect(OPERATION_ACTIONS['analysis.export']).toContain('看板明细导出')
    expect(OPERATION_ACTIONS['config.update']).toContain('配置修改')
  })

  it('业务事件对象类型白名单二十个（M3〔里程碑 3，整改闭环〕十七个＋本票三个）；notification 含 audit_report', () => {
    expect(BUSINESS_EVENT_OBJECT_TYPES).toHaveLength(20)
    for (const type of ['registration_period', 'report_template', 'audit_report']) {
      expect(BUSINESS_EVENT_OBJECT_TYPES).toContain(type)
    }
    expect(NOTIFICATION_OBJECT_TYPES).toContain('audit_report')
    expect(REPORT_FILE_LINK_USAGES.audit_report).toEqual(['declaration', 'scan', 'attachment'])
  })
})

// ---------- 权限判定（服务层口径——无码角色不持报告侧写码） ----------

describe('权限矩阵（permissionsOf 的服务层判定）', () => {
  it('无码角色：只绑审计员的账号不持任何报告侧权限码（接口层 403 的服务层等价）', () => {
    const auditorId = (sqlite.prepare("select id from app_user where account = 'shiguoxiang'").get() as { id: number }).id
    const effective = permissionsOf(db, auditorId, '2026-11-28')
    for (const code of ['report.template.manage', 'report.write', 'report.review', 'report.finalize', 'report.export']) {
      expect(effective.permissions).not.toContain(code)
    }
  })

  it('管理层/查询人员：只持 report.export（导出不随查询自动获得——D3）', () => {
    // 种子不替真人指派（D4 口径）：测试自建一个只绑 viewer 的账号验证判定
    const [viewerUser] = db.insert(appUser).values({
      organizationId: (sqlite.prepare("select id from organization where code = 'CPA'").get() as { id: number }).id,
      account: 'viewer-demo-test', displayName: '演示查询员（测试自建）', jobTitle: '查询',
      profileJson: '{}', status: 'active', createdAt: NOW, updatedAt: NOW,
    }).returning({ id: appUser.id }).all()
    const viewerRoleId = (sqlite.prepare("select id from role where code = 'viewer'").get() as { id: number }).id
    db.insert(userRole).values({
      userId: viewerUser!.id, roleId: viewerRoleId, scopeMode: 'all', organizationId: null,
      validFrom: '2026-01-01', validUntil: null, status: 'active', grantedBy: adminId, grantedAt: NOW,
    }).run()
    const effective = permissionsOf(db, viewerUser!.id, '2026-11-28')
    expect(effective.permissions).toEqual(['report.export'])
  })

  it('质量审计管理人员（演示管理员）：持全部五个报告侧权限码', () => {
    const effective = permissionsOf(db, adminId, '2026-11-28')
    for (const code of ['report.template.manage', 'report.write', 'report.review', 'report.finalize', 'report.export']) {
      expect(effective.permissions).toContain(code)
    }
  })
})

// ---------- 注册期管理 ----------

describe('注册期管理（CR-01：新建、重叠校验、引用只读、转历史）', () => {
  it('新建：编码唯一、目标版本限已发布、专业范围拒 CAB（客舱）；记 created 业务事件', () => {
    const created = createRegistrationPeriod(db, ACTOR, {
      code: 'RP-2026', name: '2026—2027 注册期',
      startsOn: '2026-01-01', endsOn: '2027-12-31',
      standardVersionId: publishedVersionId,
    }, NOW)
    expect(created.code).toBe('RP-2026')
    const row = periodRow(created.periodId)
    expect(row.status).toBe('active')
    // 缺省专业范围＝全部适用专业（货运七专业——CAB〔客舱〕不适用）
    expect((JSON.parse(row.scopeJson) as { disciplines: string[] }).disciplines).toHaveLength(7)
    expect((JSON.parse(row.scopeJson) as { disciplines: string[] }).disciplines).not.toContain('CAB')
    const events = eventsOf('registration_period', created.periodId)
    expect(events).toHaveLength(1)
    expect(events[0]!.action).toBe('created')

    // 编码占用给可读原因
    expect(() => createRegistrationPeriod(db, ACTOR, {
      code: 'RP-2026', name: '重复编码', startsOn: '2030-01-01', endsOn: '2031-12-31',
      standardVersionId: publishedVersionId,
    }, NOW)).toThrow(PeriodRejected)

    // 目标版本限已发布：草稿版本给可读拒绝
    expect(() => createRegistrationPeriod(db, ACTOR, {
      code: 'RP-DRAFT', name: '对准草稿版本', startsOn: '2030-01-01', endsOn: '2031-12-31',
      standardVersionId: draftVersionId,
    }, NOW)).toThrow(/不是已发布版本/)

    // 专业范围里的 CAB（客舱）给可读拒绝
    expect(() => createRegistrationPeriod(db, ACTOR, {
      code: 'RP-CAB', name: '客舱范围', startsOn: '2030-01-01', endsOn: '2031-12-31',
      standardVersionId: publishedVersionId, disciplines: ['ORG', 'CAB'],
    }, NOW)).toThrow(/不是适用专业/)

    // 不存在的版本走「找不到」形态（404——接口层映射）
    expect(() => createRegistrationPeriod(db, ACTOR, {
      code: 'RP-NONE', name: '不存在的版本', startsOn: '2030-01-01', endsOn: '2031-12-31',
      standardVersionId: 999999,
    }, NOW)).toThrow(PeriodNotFound)
  })

  it('起止倒挂被拒（服务层可读原因；ck_period_range 库层兜底）', () => {
    expect(() => createRegistrationPeriod(db, ACTOR, {
      code: 'RP-BAD', name: '倒挂期间', startsOn: '2030-06-01', endsOn: '2030-01-01',
      standardVersionId: publishedVersionId,
    }, NOW)).toThrow(/必须晚于起始日期/)
    // 同日也不行（止须严格晚于起）
    expect(() => createRegistrationPeriod(db, ACTOR, {
      code: 'RP-SAME', name: '同日期间', startsOn: '2030-06-01', endsOn: '2030-06-01',
      standardVersionId: publishedVersionId,
    }, NOW)).toThrow(/必须晚于起始日期/)
  })

  it('期间重叠校验：与在用期重叠被拒（可读原因带既有期信息），相接不重叠可通过', () => {
    // 与 RP-2026（2026-01-01 至 2027-12-31）重叠
    expect(() => createRegistrationPeriod(db, ACTOR, {
      code: 'RP-OVL', name: '重叠期间', startsOn: '2027-06-01', endsOn: '2028-06-30',
      standardVersionId: publishedVersionId,
    }, NOW)).toThrow(/重叠/)
    // 首日恰好接在既有期止日之后：不重叠，可建
    const created = createRegistrationPeriod(db, ACTOR, {
      code: 'RP-NEXT', name: '接续期', startsOn: '2028-01-01', endsOn: '2029-12-31',
      standardVersionId: publishedVersionId,
    }, NOW)
    expect(created.code).toBe('RP-NEXT')
  })

  it('编辑：未被引用时可改（重新过重叠校验）；与历史期重叠同样被拒', () => {
    const target = createRegistrationPeriod(db, ACTOR, {
      code: 'RP-EDIT', name: '待编辑期', startsOn: '2032-01-01', endsOn: '2033-12-31',
      standardVersionId: publishedVersionId,
    }, NOW)
    updateRegistrationPeriod(db, ACTOR, target.periodId, { name: '已编辑期', disciplines: ['ORG', 'FLT'] }, LATER)
    const row = periodRow(target.periodId)
    expect(row.name).toBe('已编辑期')
    expect((JSON.parse(row.scopeJson) as { disciplines: string[] }).disciplines).toEqual(['ORG', 'FLT'])
    expect(eventsOf('registration_period', target.periodId).map((e) => e.action)).toEqual(['created', 'updated'])

    // 编辑后的起止与既有期重叠给可读拒绝
    expect(() => updateRegistrationPeriod(db, ACTOR, target.periodId, { startsOn: '2027-01-01', endsOn: '2033-12-31' }, LATER))
      .toThrow(/重叠/)

    // 编码不可改
    expect(() => updateRegistrationPeriod(db, ACTOR, target.periodId, { code: 'RP-XXXX' }, LATER))
      .toThrow(/编码不可修改/)

    // 历史期的重叠同样拦截：把 RP-2026 转历史后再建重叠期仍被拒（含 historical 校验）
    archiveRegistrationPeriod(db, ACTOR, (db.select().from(registrationPeriod).where(eq(registrationPeriod.code, 'RP-2026')).all()[0]!).id, LATER)
    expect(() => createRegistrationPeriod(db, ACTOR, {
      code: 'RP-OVL-H', name: '与历史期重叠', startsOn: '2026-06-01', endsOn: '2027-06-30',
      standardVersionId: publishedVersionId,
    }, LATER)).toThrow(/重叠/)
  })

  it('已被报告引用后编辑被拒（纠错另建新期）——引用事实保护', () => {
    const period = createRegistrationPeriod(db, ACTOR, {
      code: 'RP-REF', name: '被引用期', startsOn: '2036-01-01', endsOn: '2037-12-31',
      standardVersionId: publishedVersionId,
    }, NOW)
    // 测试直接落一行报告（本票不写报告行——工单 03 起才是正式写入方；模板行由服务创建）
    const template = createReportTemplate(db, ACTOR, { name: '引用测试模板', reportType: 'conformance' }, NOW)
    db.insert(auditReport).values({
      reportType: 'conformance', registrationPeriodId: period.periodId, taskId: null,
      revisionNo: 1, name: 'RP-REF CR（符合性报告）R1', language: 'en',
      templateId: template.templateId, templateSnapshotJson: '{}',
      assessmentCutoffOn: '2026-11-01', issueStateCapturedAt: NOW, selectionParametersJson: '{}',
      status: 'draft', createdBy: adminId, createdAt: NOW,
    }).run()
    expect(() => updateRegistrationPeriod(db, ACTOR, period.periodId, { name: '改名' }, LATER))
      .toThrow(/已被 1 份报告引用，内容只读/)

    // 列表带引用计数（大于 0 时页面判只读）
    const listed = db.select().from(registrationPeriod).all()
    expect(listed.length).toBeGreaterThanOrEqual(4)
  })
})

// ---------- 报告模板管理 ----------

describe('报告模板管理（REPORT-01—03：两类、章节、修订发布停用、导入导出）', () => {
  it('空白创建：RT（报告模板）-三位序号、两类、八项必选章节默认、草稿修订 1、记 created 业务事件', () => {
    const expectedFirstCode = nextReportTemplateCode(db) // 引用测试已在注册期用例里建过一张模板——从当前最大序号续
    const first = createReportTemplate(db, ACTOR, { name: 'CR（符合性报告）默认模板', reportType: 'conformance' }, NOW)
    expect(first.code).toBe(expectedFirstCode)
    expect(first.revisionNo).toBe(1)
    const row = templateRow(first.templateId)
    expect(row.status).toBe('draft')
    expect(row.validationNote).toBeNull()
    const sections = (JSON.parse(row.contentJson) as { sections: Record<string, { sortOrder: number; visible: boolean }> }).sections
    expect(Object.keys(sections).sort()).toEqual([
      'assessments', 'cover', 'coverage', 'declaration', 'issues', 'overview', 'references', 'roster',
    ].sort())
    expect(eventsOf('report_template', first.templateId)[0]!.action).toBe('created')

    const taskKind = createReportTemplate(db, ACTOR, { name: '任务报告模板', reportType: 'task' }, NOW)
    expect(taskKind.code).not.toBe(first.code)
    expect(templateRow(taskKind.templateId).reportType).toBe('task')

    // 种类不合法给可读拒绝
    expect(() => createReportTemplate(db, ACTOR, { name: '坏种类', reportType: 'monthly' }, NOW))
      .toThrow(/conformance（符合性报告）或 task（任务报告）/)

    // 适用标准版本给了不存在的标识给可读拒绝；空＝不限
    expect(() => createReportTemplate(db, ACTOR, { name: '坏版本', reportType: 'task', applicableStandardVersionId: 999999 }, NOW))
      .toThrow(/适用标准版本 999999 不存在/)
    const withVersion = createReportTemplate(db, ACTOR, {
      name: '带适用版本', reportType: 'task', applicableStandardVersionId: publishedVersionId,
    }, NOW)
    expect(templateRow(withVersion.templateId).applicableStandardVersionId).toBe(publishedVersionId)
  })

  it('保存草稿：改名称、章节排序与显示、校核说明、适用版本；未知章节与缺章节给可读拒绝', () => {
    const created = createReportTemplate(db, ACTOR, { name: '章节测试', reportType: 'conformance' }, NOW)
    const sections = (JSON.parse(templateRow(created.templateId).contentJson) as { sections: Record<string, { sortOrder: number; visible: boolean }> }).sections
    sections.assessments = { sortOrder: 1, visible: false } // 逐条评估挪到最前并隐藏
    sections.cover = { sortOrder: 2, visible: true }
    saveReportTemplateDraft(db, ACTOR, created.templateId, {
      name: '章节测试（改）', sections, validationNote: '内部校核说明：样例。', applicableStandardVersionId: publishedVersionId,
    }, LATER)
    const row = templateRow(created.templateId)
    expect(row.name).toBe('章节测试（改）')
    expect(row.validationNote).toBe('内部校核说明：样例。')
    expect((JSON.parse(row.contentJson) as { sections: Record<string, unknown> }).sections.assessments).toEqual({ sortOrder: 1, visible: false })
    expect(eventsOf('report_template', created.templateId).map((e) => e.action)).toEqual(['created', 'saved'])

    // 未知章节
    const withUnknown = { ...sections, extra: { sortOrder: 9, visible: true } }
    expect(() => saveReportTemplateDraft(db, ACTOR, created.templateId, { sections: withUnknown }, LATER))
      .toThrow(/未知章节/)
    // 缺章节
    const missing = { ...sections }
    delete (missing as Record<string, unknown>).coverage
    expect(() => saveReportTemplateDraft(db, ACTOR, created.templateId, { sections: missing }, LATER))
      .toThrow(/缺少必选章节/)
  })

  it('发布：草稿转 published；重复发布被服务层挡（可读原因）', () => {
    const created = createReportTemplate(db, ACTOR, { name: '发布测试', reportType: 'conformance' }, NOW)
    const published = publishReportTemplate(db, ACTOR, created.templateId, LATER)
    expect(published.status).toBe('published')
    expect(templateRow(created.templateId).publishedAt).toBe(LATER)
    expect(() => publishReportTemplate(db, ACTOR, created.templateId, LATER))
      .toThrow(/只有草稿修订可以发布/)
  })

  it('修订成新修订号草稿＋发布后旧版自动 historical＋并发直改撞唯一索引（uq_report_template_published 兜底）', () => {
    const first = createReportTemplate(db, ACTOR, { name: '修订链模板', reportType: 'conformance' }, NOW)
    publishReportTemplate(db, ACTOR, first.templateId, NOW)

    // 修订：对已发布模板编辑生成新修订号草稿（同编码、修订号加一）
    const revised = createReportTemplate(db, ACTOR, {
      name: '修订链模板（第 2 修订）', source: { type: 'report_template', id: first.templateId }, asNewRevision: true,
    }, LATER)
    expect(revised.code).toBe(first.code)
    expect(revised.revisionNo).toBe(2)
    expect(templateRow(revised.templateId).status).toBe('draft')
    // 同编码已有草稿时再修订给可读拒绝
    expect(() => createReportTemplate(db, ACTOR, {
      name: '第三个修订', source: { type: 'report_template', id: first.templateId }, asNewRevision: true,
    }, LATER)).toThrow(/同一时刻只允许一个草稿修订/)

    // 发布新修订：旧版自动转 historical（同编码始终最多一个已发布修订）
    publishReportTemplate(db, ACTOR, revised.templateId, LATER)
    expect(templateRow(first.templateId).status).toBe('historical')
    expect(templateRow(revised.templateId).status).toBe('published')

    // 库层兜底：并发直改（绕过服务层）把同编码另一个草稿直提 published，撞部分唯一索引
    const third = createReportTemplate(db, ACTOR, {
      name: '并发测试修订', source: { type: 'report_template', id: revised.templateId }, asNewRevision: true,
    }, LATER)
    expect(() => sqlite.prepare('update report_template set status = ? where id = ?').run('published', third.templateId))
      .toThrow(/UNIQUE constraint failed/)
  })

  it('复制（新编码草稿）与停用（整编码转 inactive）', () => {
    const source = createReportTemplate(db, ACTOR, { name: '复制源', reportType: 'conformance', validationNote: '随复制带走' }, NOW)
    publishReportTemplate(db, ACTOR, source.templateId, NOW)
    const copied = createReportTemplate(db, ACTOR, {
      name: '复制目标', source: { type: 'report_template', id: source.templateId },
    }, LATER)
    expect(copied.code).not.toBe(source.code)
    expect(copied.revisionNo).toBe(1)
    expect(templateRow(copied.templateId).status).toBe('draft')
    expect(templateRow(copied.templateId).validationNote).toBe('随复制带走')

    // 停用作用于整个编码：已发布与草稿一并转 inactive，历史修订保持历史
    const before = db.select().from(reportTemplate).where(eq(reportTemplate.code, source.code)).all()
    expect(before.map((r) => r.status)).toContain('published')
    disableReportTemplate(db, ACTOR, copied.templateId, '不再使用', LATER) // 对复制出来的编码停用
    const afterCopy = db.select().from(reportTemplate).where(eq(reportTemplate.code, copied.code)).all()
    expect(afterCopy.every((r) => r.status === 'inactive')).toBe(true)
    disableReportTemplate(db, ACTOR, source.templateId, '换新版', LATER)
    const afterSource = db.select().from(reportTemplate).where(eq(reportTemplate.code, source.code)).all()
    expect(afterSource.filter((r) => r.status === 'published' || r.status === 'draft')).toHaveLength(0)
    expect(afterSource.some((r) => r.status === 'inactive')).toBe(true)
    // 停用原因必填
    expect(() => disableReportTemplate(db, ACTOR, source.templateId, '', LATER)).toThrow(/停用原因必填/)
    // 全停用后再停给可读拒绝
    expect(() => disableReportTemplate(db, ACTOR, copied.templateId, '再停一次', LATER)).toThrow(/无需停用/)
    // 已停用编码不能再挂新修订（绕道修订复活被拒——R04（第 4 轮）存疑①补闸）；复制为新编码仍可行
    expect(() => createReportTemplate(db, ACTOR, {
      name: '停用后试图修订', source: { type: 'report_template', id: copied.templateId }, asNewRevision: true,
    }, LATER)).toThrow(/已停用，不能在其下创建新修订/)
    const revivedAsCopy = createReportTemplate(db, ACTOR, {
      name: '停用编码复制沿用', source: { type: 'report_template', id: copied.templateId },
    }, LATER)
    expect(revivedAsCopy.code).not.toBe(copied.code)
    expect(templateRow(revivedAsCopy.templateId).status).toBe('draft')
  })

  it('查询与详情：按编码汇总（最新修订为代表、已发布修订另列）、修订详情章节按显示序排好', () => {
    const list = listReportTemplates(db, undefined, 1, 100)
    expect(list.total).toBeGreaterThanOrEqual(6)
    // 修订链编码的最新修订是第 3 修订（草稿），已发布的是第 2 修订——列表行两者都要能看出
    const one = list.items.find((row) => row.name === '并发测试修订')!
    expect(one.reportType).toBe('conformance')
    expect(one.latestRevisionNo).toBe(3)
    expect(one.publishedRevisionNo).toBe(2)

    const detail = getReportTemplateRevision(db, one.id)
    expect(detail.sections).toHaveLength(8)
    const orders = detail.sections.map((s) => s.sortOrder)
    expect([...orders].sort((a, z) => a - z)).toEqual(orders)
    expect(() => getReportTemplateRevision(db, 999999)).toThrow(ReportTemplateNotFound)
  })

  it('模板适用版本判定：不一致提示出现、一致时无提示、空视为不限', () => {
    expect(templateApplicabilityHint(null, 'Ed18R1')).toBeNull()
    expect(templateApplicabilityHint('Ed18R1', 'Ed18R1')).toBeNull()
    const hint = templateApplicabilityHint('Ed19D', 'Ed18R1')
    expect(hint).toContain('Ed19D')
    expect(hint).toContain('Ed18R1')
    expect(hint).toContain('不拦截')
  })
})

// ---------- JSON（JavaScript 对象表示法）导入导出 ----------

describe('报告模板 JSON（JavaScript 对象表示法）导入导出（EXPORT-06：格式标记＋结构版本＋拒绝未知字段）', () => {
  // 用一张干净的已发布模板做导出源
  let sourceId = 0
  let exported: ReturnType<typeof buildReportTemplateExport>

  beforeAll(() => {
    const created = createReportTemplate(db, ACTOR, {
      name: '导入导出测试模板', reportType: 'conformance',
      applicableStandardVersionId: publishedVersionId, validationNote: '导出用校核说明',
    }, NOW)
    publishReportTemplate(db, ACTOR, created.templateId, NOW)
    sourceId = created.templateId
    exported = buildReportTemplateExport(db, sourceId, ACTOR, NOW)
  })

  it('导出记业务事件（R04（第 4 轮）缺失①补落的断言）：对象类型 report_template、动作 exported、修订号绑内容版本', () => {
    const events = eventsOf('report_template', sourceId)
    expect(events.some((e) => e.action === 'exported' && e.contentRevision === 1)).toBe(true)
  })

  it('导出文件形状：格式标记、结构版本、适用版本按编码（不带库内标识）、章节八项', () => {
    expect(exported.format).toBe(REPORT_TEMPLATE_EXPORT_FORMAT)
    expect(exported.format).toBe('audit-report-template')
    expect(exported.version).toBe(REPORT_TEMPLATE_EXPORT_VERSION)
    expect(exported.template.applicableStandardVersionCode).toBe('Ed18R1')
    expect(exported.template.reportType).toBe('conformance')
    expect(exported.exportedBy).toBe('演示管理员')
    expect(Object.keys(exported.template.sections)).toHaveLength(8)
    // 不带库内标识
    expect(JSON.stringify(exported)).not.toContain('applicableStandardVersionId')
  })

  it('导出再导入：往返一致（新编码草稿、章节与校核说明照搬），记 imported 业务事件', () => {
    const imported = importReportTemplate(db, ACTOR, exported, LATER)
    expect(imported.revisionNo).toBe(1)
    const row = templateRow(imported.templateId)
    expect(row.code).toMatch(/^RT-\d{3}$/)
    expect(row.code).not.toBe(templateRow(sourceId).code)
    expect(row.status).toBe('draft')
    expect(row.name).toBe('导入导出测试模板')
    expect(row.validationNote).toBe('导出用校核说明')
    expect(row.applicableStandardVersionId).toBe(publishedVersionId)
    expect(JSON.parse(row.contentJson)).toEqual({ structureVersion: 1, sections: exported.template.sections })
    expect(eventsOf('report_template', imported.templateId)[0]!.action).toBe('imported')
  })

  it('坏 JSON（JavaScript 对象表示法）导入整体被拒且原因可读：逐类一个用例', () => {
    // 不是对象
    let caught: unknown
    try { importReportTemplate(db, ACTOR, '不是对象', LATER) } catch (e) { caught = e }
    expect(caught).toBeInstanceOf(ReportTemplateRejected)
    expect(caughtReason(caught)).toContain('必须是 JSON（JavaScript 对象表示法）对象')

    // 格式标记不对
    caught = undefined
    try { importReportTemplate(db, ACTOR, { ...exported, format: '别的数据' }, LATER) } catch (e) { caught = e }
    expect(caughtReason(caught)).toContain('格式标记不合法')

    // 结构版本不对
    caught = undefined
    try { importReportTemplate(db, ACTOR, { ...exported, version: 2 }, LATER) } catch (e) { caught = e }
    expect(caughtReason(caught)).toContain('结构版本号不合法')

    // 未知顶层字段（EXPORT-06：拒绝未知字段）
    caught = undefined
    try { importReportTemplate(db, ACTOR, { ...exported, extra: 1 }, LATER) } catch (e) { caught = e }
    expect(caughtReason(caught)).toContain('未知字段')

    // template 层未知字段
    caught = undefined
    try { importReportTemplate(db, ACTOR, { ...exported, template: { ...exported.template, mystery: true } }, LATER) } catch (e) { caught = e }
    expect(caughtReason(caught)).toContain('未知字段')

    // 种类不合法
    caught = undefined
    try { importReportTemplate(db, ACTOR, { ...exported, template: { ...exported.template, reportType: 'monthly' } }, LATER) } catch (e) { caught = e }
    expect(caughtReason(caught)).toContain('模板种类不合法')

    // 缺章节
    const broken = { ...exported.template }
    delete (broken.sections as Record<string, unknown>).roster
    caught = undefined
    try { importReportTemplate(db, ACTOR, { ...exported, template: broken }, LATER) } catch (e) { caught = e }
    expect(caughtReason(caught)).toContain('缺少必选章节')

    // 适用版本编码解析不到
    caught = undefined
    try { importReportTemplate(db, ACTOR, { ...exported, template: { ...exported.template, applicableStandardVersionCode: 'Ed99X' } }, LATER) } catch (e) { caught = e }
    expect(caughtReason(caught)).toContain('Ed99X')
    expect(caughtReason(caught)).toContain('解析不到')

    // 多项同时坏：逐条原因清单（响应体 data.errors 的服务层形态）
    caught = undefined
    try { importReportTemplate(db, ACTOR, { format: 'x', version: 9 }, LATER) } catch (e) { caught = e }
    expect(caughtErrors(caught)).toBeDefined()
    expect(caughtErrors(caught)!.length).toBeGreaterThanOrEqual(2)
  })

  it('下一个模板编号：全库递增（RT（报告模板）-三位序号）', () => {
    const next = nextReportTemplateCode(db)
    const current = db.select({ code: reportTemplate.code }).from(reportTemplate).all()
    const maxSeq = current.reduce((max, row) => Math.max(max, Number(row.code.slice(3)) || 0), 0)
    expect(next).toBe(`RT-${String(maxSeq + 1).padStart(3, '0')}`)
  })
})

// ---------- 输出参数配置（D8：写新修订＋config.update 留痕） ----------

describe('输出参数配置（report_output：读、写、校验与留痕）', () => {
  it('种子装入修订号 1 且可读', () => {
    const current = readReportOutputSetting(db)
    expect(current?.revisionNo).toBe(1)
    expect(current?.value.watermark.content).toBe('邮航质量审计内部资料')
    expect(current?.value.fonts.length).toBeGreaterThanOrEqual(1)
  })

  it('写入产生新修订、旧版自动转 historical（历史）、config.update 日志行落库', () => {
    const before = readReportOutputSetting(db)!
    const saved = saveReportOutputSetting(db, ACTOR, {
      ...before.value,
      watermark: { ...before.value.watermark, content: '内部资料·演示水印', opacity: 0.2, angle: 30 },
    }, LATER)
    expect(saved.revisionNo).toBe(2)
    const after = readReportOutputSetting(db)
    expect(after?.revisionNo).toBe(2)
    expect(after?.value.watermark.content).toBe('内部资料·演示水印')
    // 旧版自动转历史；同编码仅一个生效
    const revisions = db.select().from(appSetting).where(eq(appSetting.code, 'report_output')).all()
    expect(revisions.filter((r) => r.status === 'active')).toHaveLength(1)
    expect(revisions.find((r) => r.revisionNo === 1)?.status).toBe('historical')
    // 操作日志行：动作 config.update、详情带配置编码
    const logs = db.select().from(operationLog).where(eq(operationLog.action, 'config.update')).all()
    expect(logs).toHaveLength(1)
    expect(logs[0]!.actorId).toBe(adminId)
    expect((JSON.parse(logs[0]!.detailsJson) as { code: string }).code).toBe('report_output')
    expect((JSON.parse(logs[0]!.detailsJson) as { revisionNo: number }).revisionNo).toBe(2)
  })

  it('坏取值被拒可读（透明度越界、未知字段、空字体清单）', () => {
    const current = readReportOutputSetting(db)!
    expect(() => saveReportOutputSetting(db, ACTOR, {
      ...current.value, watermark: { ...current.value.watermark, opacity: 2 },
    }, LATER)).toThrow(OutputSettingRejected)
    try {
      saveReportOutputSetting(db, ACTOR, { ...current.value, watermark: { ...current.value.watermark, opacity: 2 } }, LATER)
    } catch (e) {
      expect(caughtReason(e)).toContain('透明度')
    }
    expect(() => saveReportOutputSetting(db, ACTOR, { ...current.value, mystery: 1 }, LATER))
      .toThrow(/未知字段/)
    expect(() => saveReportOutputSetting(db, ACTOR, { ...current.value, fonts: [] }, LATER))
      .toThrow(/字体清单/)
  })
})

// ---------- 编号接入（AR〔审计报告〕——只做函数与测试，建单消费在工单 05） ----------

describe('AR（审计报告）编号接入（分组递增与宽度取 sequenceWidth〔序号宽度〕）', () => {
  // 前置：任务链（专项条目→任务→任务模板→两行既有 AR〔审计报告〕编号），测试直接落行
  beforeAll(() => {
    const unitId = (sqlite.prepare("select id from organization where code = 'JWGC'").get() as { id: number }).id
    const [entry] = db.insert(auditPlanEntry).values({
      sourceType: 'special', code: 'PE-TEST-M4', name: '编号接入测试条目', auditedUnitId: unitId,
      auditType: 'SA', plannedMonthFrom: '2026-11', plannedMonthUntil: '2026-11',
      status: 'active', createdBy: adminId, createdAt: NOW,
    }).returning({ id: auditPlanEntry.id }).all()
    const [task] = db.insert(auditTask).values({
      planEntryId: entry!.id, code: 'AP-2026-901', name: '编号接入测试任务', status: 'in_progress',
      createdAt: NOW, dispatchedAt: NOW,
    }).returning({ id: auditTask.id }).all()
    const template = createReportTemplate(db, ACTOR, { name: '编号测试任务模板', reportType: 'task' }, NOW)
    const insertReport = (name: string, revisionNo: number) => db.insert(auditReport).values({
      reportType: 'task', registrationPeriodId: null, taskId: task!.id, revisionNo,
      name, language: 'zh', templateId: template.templateId, templateSnapshotJson: '{}',
      assessmentCutoffOn: '2026-11-20', issueStateCapturedAt: NOW, selectionParametersJson: '{}',
      status: 'draft', createdBy: adminId, createdAt: NOW,
    }).run()
    // 同任务的两行既有 AR（审计报告）：修订号各别（uq_report_task_revision 每任务一份修订），编号不同
    insertReport('202611-SA-AR-JWGC-001', 1)
    insertReport('202611-SA-AR-JWGC-002', 2)
  })

  it('同分组递增（年月＋类型＋单位＋种类）；换单位重新起号', () => {
    // 同分组：已有最大序号 2，下一个是 003（宽度取 sequenceWidth＝3）
    expect(nextAuditReportNumber(db, { auditType: 'SA', siteCode: 'JWGC' }, '2026-11-21T00:00:00.000Z'))
      .toBe('202611-SA-AR-JWGC-003')
    // 换单位：新分组从 001 起
    expect(nextAuditReportNumber(db, { auditType: 'SA', siteCode: 'NJFGS' }, '2026-11-21T00:00:00.000Z'))
      .toBe('202611-SA-AR-NJFGS-001')
    // 换年月：新分组
    expect(nextAuditReportNumber(db, { auditType: 'SA', siteCode: 'JWGC' }, '2026-12-05T00:00:00.000Z'))
      .toBe('202612-SA-AR-JWGC-001')
    // 换类型：新分组
    expect(nextAuditReportNumber(db, { auditType: 'FA', siteCode: 'JWGC' }, '2026-11-21T00:00:00.000Z'))
      .toBe('202611-FA-AR-JWGC-001')
  })

  it('宽度取配置 sequenceWidth（序号宽度）：改成 4 后按 4 位补零', () => {
    const [row] = db.select().from(appSetting)
      .where(and(eq(appSetting.code, 'numbering'), eq(appSetting.revisionNo, 1))).limit(1).all()
    const value = JSON.parse(row!.valueJson) as { sequenceWidth: number }
    value.sequenceWidth = 4
    sqlite.prepare('update app_setting set value_json = ? where id = ?').run(JSON.stringify(value), row!.id)
    expect(nextAuditReportNumber(db, { auditType: 'SP', siteCode: 'WLBZ' }, '2026-11-21T00:00:00.000Z'))
      .toBe('202611-SP-AR-WLBZ-0001')
    // 还原（不打扰后续用例的宽度口径）
    value.sequenceWidth = 3
    sqlite.prepare('update app_setting set value_json = ? where id = ?').run(JSON.stringify(value), row!.id)
  })
})
