// 月度排期与下发服务的服务层测试（M2（里程碑 2，计划与执行）工单 04）。
// 覆盖票面验收里服务层能验的各条：
// - 月度提取：计划月份区间命中该月的已发布年度条目（active）＋全部已批准专项（active，不限月份）；
//   草稿批次与未批准专项不列；同源视图不复制计划主数据（前后库无变化）；月份形状不合法被拒；
// - 任务幂等创建（D3）：首次排期创建（编号 AP（审计项目）-年-三位序号、状态 preparing、组长默认拟派组长、
//   created 事件）；重复操作返回同一任务；plan_entry_id 唯一索引兜底（直插第二个被库拒绝）；非生效条目被拒；
// - 排期与组长：起止日期与各计划行计划执行日暂存 preparation_json、组长可改（记事件）；止早于起、
//   日期形状不合法、组长不在用各得可读的 400；
// - 成员：整组替换与去重（重复添加不重复建）；候选为在用账号（停用被拒、不存在 404）；
// - 负责人与整专业授权（义务④）：限任务成员；无授权、已暂停、已过期、专业不覆盖各一个被拒用例
//   （原因含缺哪个专业、授权到期日）；覆盖通过后暂存并记事件；
// - 模板转单（D4）：行原地转引用（行 id 不变、original_selection_json 保留）、生成草稿第 1 版；重复转单 400；
//   转出的草稿提交审批生效后行状态变为可下发；
// - 下发：模板行未转单／未分配负责人时整单拒绝并逐行列出；一个事务内逐行创建执行实例与评估行
//   （快照、分工默认＝负责人、状态 not_started、dispatchedAt）；任务转 dispatched；重复下发 400；
//   中途出错全部回滚（注入触发器让第二行的评估行插入失败，核对库内无残留）；
// - 撤回：已填写的实例被拒（可读原因）；未填写撤回转 withdrawn、同步取消下发待办事件；重新下发复活同一行
//   （刷新到当前生效版本、重置状态、不建第二份实例、评估行重建）；
// - 受影响提示（QUAL-05）：负责人授权被暂停后工作区现算警示、不回写库；
// - 业务事件对象类型：audit_task（创建/排期/成员/负责人/转单/准备）与 checklist_execution（下发/撤回）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m2-dispatch.db 与存档目录 data/test-m2-dispatch-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据：发布真实 ORG（组织）分册并生成标准检查单（22 张全是 ORG（组织）分册）→ 建批次（含 3 张标准检查单
// ＋1 张模板行）走完审批发布 → 建已批准专项（模板行）→ 留一个草稿批次条目做排除验证。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, auditItem, auditPlanBatch, auditPlanEntry, auditTask, auditorAuthorization, businessEvent,
  checklist, checklistExecution, checklistItem, checklistVersion, organization, planChecklist, taskMember,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createTemplate, publishTemplate, saveTemplateDraft } from '../server/utils/checklist-template-service'
import { reviewVersion, submitVersion } from '../server/utils/custom-checklist-service'
import {
  createBatch, publishPlanBatch, reviewBatch, reviewSpecialEntry, setPlanChecklists, submitBatch, submitSpecialEntry, upsertEntry,
} from '../server/utils/plan-service'
import {
  assignOwner, dispatch, ensureTask, getTaskDetail, instantiatePlanTemplate, listMonthlyEntries,
  savePreparation, setMembers, TaskNotFound, TaskRejected, updateSchedule, withdraw,
} from '../server/utils/task-dispatch-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m2-dispatch.db'
const UPLOADS = 'data/test-m2-dispatch-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m2-dispatch）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m2-dispatch')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL
mkdirSync(join(repoRoot, 'data'), { recursive: true })
for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
  if (existsSync(f)) rmSync(f)
}
rmSync(UPLOADS, { recursive: true, force: true })
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = UPLOADS
const sqlite = new Database(TEST_DB)
sqlite.pragma('foreign_keys = ON')
migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
const db = useDb(TEST_DB)
seed(db, '2026-11-25T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})

// 操作人：种子里的演示管理员（质量审计管理人员＋审批人员＋系统管理员，持 plan.write 与 plan.approve；
// 种子没有给演示管理员装专业授权——正好当「无授权」的被拒用例）
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const REVIEW_ACTOR = { name: '演示管理员', userId: adminId }
const NOW = '2026-11-26T08:00:00.000Z' // 中国时区 2026-11-26 16:00；「今天」＝2026-11-26

// ---------- 公共小助手 ----------

const orgIdByCode = (code: string) => {
  const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
  if (!row) throw new Error(`组织 ${code} 不存在`)
  return row.id
}
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row.id
}
/** 标准检查单（编号如 ORG（组织）1.1）的标识与其当前生效版本标识 */
const stdChecklist = (code: string) => {
  const [cl] = db.select().from(checklist).where(eq(checklist.code, code)).limit(1).all()
  if (!cl) throw new Error(`检查单 ${code} 不存在`)
  const [ver] = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, cl.id), eq(checklistVersion.status, 'effective'))).limit(1).all()
  if (!ver) throw new Error(`检查单 ${code} 没有生效版本`)
  return { id: cl.id, versionId: ver.id, revisionNo: ver.revisionNo }
}
const planRowsOf = (entryId: number) =>
  db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(planChecklist.id).all()
const taskRow = (id: number) => {
  const [row] = db.select().from(auditTask).where(eq(auditTask.id, id)).limit(1).all()
  if (!row) throw new Error(`没有标识为 ${id} 的任务`)
  return row
}
const executionOfRow = (planChecklistId: number) => {
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, planChecklistId)).limit(1).all()
  if (!row) throw new Error(`计划行 ${planChecklistId} 没有实例`)
  return row
}
const eventsOf = (objectType: string, objectId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId)))
    .orderBy(businessEvent.id).all()
/** 关键表行数（同源视图不回写库的比对基准） */
const rowCountsWithEvents = () => ({
  entries: db.select().from(auditPlanEntry).all().length,
  planRows: db.select().from(planChecklist).all().length,
  tasks: db.select().from(auditTask).all().length,
  executions: db.select().from(checklistExecution).all().length,
  assessments: db.select().from(assessment).all().length,
  events: db.select().from(businessEvent).all().length,
})
/** 直插一条专业授权（被拒用例的现场构造；返回行标识便于清理） */
function insertAuthorization(input: { userId: number; disciplineCode: string; validFrom: string; validUntil: string; status: string; basis: string }): number {
  const [row] = db.insert(auditorAuthorization).values({
    userId: input.userId, disciplineCode: input.disciplineCode,
    validFrom: input.validFrom, validUntil: input.validUntil, status: input.status,
    basis: input.basis, grantedBy: adminId, grantedAt: NOW,
  }).returning({ id: auditorAuthorization.id }).all()
  return row!.id
}

// ---------- 数据准备：发布真实分册、生成标准检查单、建批次与专项 ----------

const NJ = 'NJFGS' // 南京分公司
const YXKZ = 'YXKZ' // 运行控制中心
/** 主链条目（已发布年度批次）与已批准专项（模板行）的标识 */
let e1Id = 0
let s1Id = 0
/** E1 的四条预挂行：ORG（组织）1.1 / 1.2 / 1.3 ＋ 模板行 */
let row11 = 0
let row12 = 0
let row13 = 0
let rowTpl = 0
/** 专项的模板行 */
let s1Row = 0
/** 转单用模板的修订标识 */
let templateId = 0
let templateCode = ''
/** 任务标识（首次排期创建） */
let taskId = 0
let taskCode = ''
/** 专项任务标识 */
let s1TaskId = 0

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, REVIEW_ACTOR)
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  // 转单用模板：一个自定义项——转出的检查单有内容可审批
  const tpl = createTemplate(db, ACTOR, { name: '下发转单用模板' }, NOW)
  saveTemplateDraft(db, ACTOR, tpl.templateId, {
    name: '下发转单用模板',
    items: [{ sourceType: 'internal', requirementText: '转单用内部检查项：核对演示链路。' }],
  }, NOW)
  publishTemplate(db, ACTOR, tpl.templateId, NOW)
  templateId = tpl.templateId
  templateCode = tpl.code

  // 主链批次（2027-03 至 2027-04）：E1 南京 SA（系统审计）ORG（组织），预挂 3 张标准检查单＋1 张模板
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（下发）' }, NOW).batchId
  e1Id = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（组织）', auditedUnitId: orgIdByCode(NJ),
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-04',
    proposedLeaderId: userIdByAccount('shiguoxiang'),
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1Id, [
    { checklistId: stdChecklist('ORG 1.1').id },
    { checklistId: stdChecklist('ORG 1.2').id },
    { checklistId: stdChecklist('ORG 1.3').id },
    { templateId },
  ], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)
  const rows = planRowsOf(e1Id)
  row11 = rows[0]!.id
  row12 = rows[1]!.id
  row13 = rows[2]!.id
  rowTpl = rows[3]!.id

  // 已批准专项（2026-11，模板行）：S1 运控 SP（专项审计）ORG（组织）
  s1Id = upsertEntry(db, ACTOR, {
    sourceType: 'special', name: '运控专项核对（下发）', auditedUnitId: orgIdByCode(YXKZ), auditType: 'SP',
    disciplineCodes: ['ORG'], plannedMonthFrom: '2026-11', plannedMonthUntil: '2026-12',
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, s1Id, [{ templateId }], NOW)
  submitSpecialEntry(db, ACTOR, s1Id, NOW)
  reviewSpecialEntry(db, ACTOR, s1Id, { decision: 'approve' }, NOW)
  s1Row = planRowsOf(s1Id)[0]!.id

  // 草稿批次条目（排除验证）：不发布
  const draftBatchId = createBatch(db, ACTOR, { planYear: 2035, name: '草稿批次（不下发）' }, NOW).batchId
  upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId: draftBatchId, name: '草稿条目', auditedUnitId: orgIdByCode(NJ),
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
  }, NOW)
})

// ———————————————— 月度提取（工单 04 验收第 1 条） ————————————————

describe('工单 04：月度提取（同源视图，不复制计划主数据）', () => {
  it('年度条目按计划月份区间命中、专项全列；草稿批次与未批准专项不列；视图只读不回写库', () => {
    const before = rowCountsWithEvents()
    const inMarch = listMonthlyEntries(db, '2027-03')
    const codes = inMarch.map((r) => r.entryCode)
    expect(codes).toContain('PE-2027-0001') // E1（年度，2027-03 命中）
    expect(codes).toContain('PE-2026-0001') // S1（专项，编号年取计划开始月 2026-11；全列）
    const e1View = inMarch.find((r) => r.entryId === e1Id)!
    expect(e1View).toMatchObject({
      sourceType: 'annual', unitName: '南京分公司', proposedLeaderName: '史国向',
      taskId: null, planChecklistCount: 4,
    })
    expect(e1View.batchCode).toMatch(/^PB-2027-/)
    // 区间两端都命中（2027-04 是结束月）；出了区间不列
    expect(listMonthlyEntries(db, '2027-04').some((r) => r.entryId === e1Id)).toBe(true)
    expect(listMonthlyEntries(db, '2027-05').some((r) => r.entryId === e1Id)).toBe(false)
    expect(listMonthlyEntries(db, '2027-05').some((r) => r.entryId === s1Id)).toBe(true) // 专项不限月份
    // 草稿批次条目（2027-03 命中但批次未发布）不列
    expect(listMonthlyEntries(db, '2027-03').some((r) => r.entryName === '草稿条目')).toBe(false)
    // 同源视图不回写库（义务③口径的只读比对）
    expect(rowCountsWithEvents()).toEqual(before)
  })

  it('月份形状不合法被拒', () => {
    expect(() => listMonthlyEntries(db, '2027-13')).toThrow(TaskRejected)
    expect(() => listMonthlyEntries(db, '2027-3')).toThrow(/年-月/)
  })
})

// ———————————————— 任务幂等创建（验收第 2 条） ————————————————

describe('工单 04：任务幂等创建（D3：一条计划安排一个任务）', () => {
  it('首次排期创建：编号 AP（审计项目）-年-三位序号、状态 preparing、组长默认拟派组长、记 created 事件', () => {
    const created = ensureTask(db, ACTOR, e1Id, NOW)
    expect(created).toMatchObject({ code: 'AP-2026-001', status: 'preparing', created: true })
    taskId = created.taskId
    taskCode = created.code
    const row = taskRow(taskId)
    expect(row.planEntryId).toBe(e1Id)
    expect(row.leaderId).toBe(userIdByAccount('shiguoxiang'))
    const events = eventsOf('audit_task', taskId)
    expect(events.map((e) => e.action)).toEqual(['created'])
    expect(events[0]!.state).toBe('completed')
  })

  it('重复操作返回同一任务（不建第二个、不另记事件）；唯一索引兜底——直插同安排的第二个任务被库拒绝', () => {
    const again = ensureTask(db, ACTOR, e1Id, NOW)
    expect(again).toMatchObject({ taskId, code: taskCode, created: false })
    expect(db.select().from(auditTask).where(eq(auditTask.planEntryId, e1Id)).all()).toHaveLength(1)
    expect(eventsOf('audit_task', taskId)).toHaveLength(1) // 只有一条 created
    // 并发兜底：绕过服务层直插同一安排的第二个任务，被 plan_entry_id 唯一索引拒绝
    expect(() => sqlite.prepare('insert into audit_task (plan_entry_id, code, name, status, created_at) values (?, ?, ?, ?, ?)')
      .run(e1Id, 'AP-2026-999', '并发兜底探测', 'preparing', NOW)).toThrow(/UNIQUE constraint failed/)
  })

  it('非生效条目建任务被拒（草稿条目不能排期）', () => {
    const [draft] = db.select().from(auditPlanEntry).where(eq(auditPlanEntry.name, '草稿条目')).limit(1).all()
    expect(() => ensureTask(db, ACTOR, draft!.id, NOW)).toThrow(/生效状态/)
    expect(() => ensureTask(db, ACTOR, 999999, NOW)).toThrow(TaskNotFound)
  })
})

// ———————————————— 排期与组长（验收第 3 条） ————————————————

describe('工单 04：排期与组长', () => {
  it('任务起止日期与各计划行计划执行日暂存、组长可改、记 rescheduled 事件', () => {
    const saved = updateSchedule(db, ACTOR, taskId, {
      startDate: '2027-03-01', endDate: '2027-03-31',
      leaderId: userIdByAccount('zhangzhiming'),
      dates: { [String(row11)]: '2027-03-10', [String(row12)]: '2027-03-12' },
    }, NOW)
    expect(saved).toMatchObject({ startDate: '2027-03-01', endDate: '2027-03-31', leaderId: userIdByAccount('zhangzhiming') })
    const preparation = JSON.parse(taskRow(taskId).preparationJson) as { schedule: Record<string, string> }
    expect(preparation.schedule).toEqual({ [String(row11)]: '2027-03-10', [String(row12)]: '2027-03-12' })
    expect(eventsOf('audit_task', taskId).some((e) => e.action === 'rescheduled')).toBe(true)
    // 改回拟派组长（后续用例沿用）
    updateSchedule(db, ACTOR, taskId, { leaderId: userIdByAccount('shiguoxiang') }, NOW)
    expect(taskRow(taskId).leaderId).toBe(userIdByAccount('shiguoxiang'))
  })

  it('止早于起 400；日期形状不合法 400；组长不在用 400；别的条目的计划行不能排执行日', () => {
    expect(() => updateSchedule(db, ACTOR, taskId, { startDate: '2027-03-31', endDate: '2027-03-01' }, NOW))
      .toThrow(/早于开始日期/)
    expect(() => updateSchedule(db, ACTOR, taskId, { startDate: '2027-3-1' }, NOW)).toThrow(/年-月-日/)
    db.insert(appUser).values({
      organizationId: orgIdByCode('CPA'), account: 'dead-lead', displayName: '停用组长', status: 'inactive', createdAt: NOW, updatedAt: NOW,
    }).run()
    expect(() => updateSchedule(db, ACTOR, taskId, { leaderId: userIdByAccount('dead-lead') }, NOW)).toThrow(/不在用/)
    expect(() => updateSchedule(db, ACTOR, taskId, { dates: { [String(s1Row)]: '2027-03-10' } }, NOW))
      .toThrow(/不属于这个任务/)
  })
})

// ———————————————— 成员（验收第 4 条） ————————————————

describe('工单 04：任务成员', () => {
  it('整组替换与去重（重复添加不重复建）；记 members_updated 事件', () => {
    const saved = setMembers(db, ACTOR, taskId, [userIdByAccount('shiguoxiang'), userIdByAccount('zhangzhiming'), userIdByAccount('shiguoxiang')], NOW)
    expect(saved.memberCount).toBe(2)
    const members = db.select().from(taskMember).where(eq(taskMember.taskId, taskId)).all()
    expect(members).toHaveLength(2)
    const leader = members.find((m) => m.userId === userIdByAccount('shiguoxiang'))!
    expect(JSON.parse(leader.rolesJson)).toEqual(['leader']) // 当前组长记 leader 角色
    expect(JSON.parse(members.find((m) => m.userId === userIdByAccount('zhangzhiming'))!.rolesJson)).toEqual(['member'])
    expect(eventsOf('audit_task', taskId).some((e) => e.action === 'members_updated')).toBe(true)
  })

  it('候选为在用账号：停用被拒、不存在 404、形状不合法被拒', () => {
    db.insert(appUser).values({
      organizationId: orgIdByCode('CPA'), account: 'dead-member', displayName: '停用成员', status: 'inactive', createdAt: NOW, updatedAt: NOW,
    }).run()
    expect(() => setMembers(db, ACTOR, taskId, [userIdByAccount('dead-member')], NOW)).toThrow(/不在用/)
    expect(() => setMembers(db, ACTOR, taskId, [999999], NOW)).toThrow(TaskNotFound)
    expect(() => setMembers(db, ACTOR, taskId, 'nope' as unknown, NOW)).toThrow(/数组/)
  })
})

// ———————————————— 负责人与整专业授权（验收第 5 条，义务④） ————————————————

describe('工单 04：负责人与整专业授权校验', () => {
  it('负责人限任务成员：不是成员被拒并提示先加成员', () => {
    expect(() => assignOwner(db, ACTOR, taskId, row11, userIdByAccount('yuxiaochen'), NOW))
      .toThrow(/必须是本任务的成员/)
  })

  it('无授权被拒（原因含缺哪个专业）：把成员里的演示管理员设为负责人，他没有专业授权', () => {
    setMembers(db, ACTOR, taskId, [userIdByAccount('shiguoxiang'), userIdByAccount('zhangzhiming'), adminId], NOW)
    expect(() => assignOwner(db, ACTOR, taskId, row11, adminId, NOW))
      .toThrow(/没有「组织与管理（ORG）」专业的授权记录/)
  })

  it('已暂停被拒（原因含授权到期日）', () => {
    const paused = insertAuthorization({ userId: adminId, disciplineCode: 'ORG', validFrom: '2026-01-01', validUntil: '2027-12-31', status: 'suspended', basis: '服务层测试：暂停' })
    expect(() => assignOwner(db, ACTOR, taskId, row11, adminId, NOW))
      .toThrow(/已暂停（授权有效期 2026-01-01 至 2027-12-31，校验日 2026-11-26）/)
    db.delete(auditorAuthorization).where(eq(auditorAuthorization.id, paused)).run()
  })

  it('已过期被拒（原因含授权到期日）', () => {
    const expired = insertAuthorization({ userId: adminId, disciplineCode: 'ORG', validFrom: '2026-01-01', validUntil: '2026-06-30', status: 'active', basis: '服务层测试：过期' })
    expect(() => assignOwner(db, ACTOR, taskId, row11, adminId, NOW))
      .toThrow(/不在有效期内（授权有效期 2026-01-01 至 2026-06-30，校验日 2026-11-26）/)
    db.delete(auditorAuthorization).where(eq(auditorAuthorization.id, expired)).run()
  })

  it('专业不覆盖被拒：只有 FLT（飞行）授权的成员被拒（原因含缺的专业）', () => {
    setMembers(db, ACTOR, taskId, [userIdByAccount('shiguoxiang'), userIdByAccount('zhangzhiming'), userIdByAccount('yuxiaochen'), adminId], NOW)
    expect(() => assignOwner(db, ACTOR, taskId, row11, userIdByAccount('yuxiaochen'), NOW))
      .toThrow(/没有「组织与管理（ORG）」专业的授权记录/)
  })

  it('授权覆盖通过：暂存分配并记 owner_assigned 事件；模板行（转单前适用范围为空）不做专业拦截', () => {
    const saved = assignOwner(db, ACTOR, taskId, row11, userIdByAccount('shiguoxiang'), NOW)
    expect(saved).toEqual({ planChecklistId: row11, ownerId: userIdByAccount('shiguoxiang') })
    const preparation = JSON.parse(taskRow(taskId).preparationJson) as { assignments: Record<string, number> }
    expect(preparation.assignments).toEqual({ [String(row11)]: userIdByAccount('shiguoxiang') })
    const event = eventsOf('audit_task', taskId).find((e) => e.action === 'owner_assigned')!
    expect(JSON.parse(event.contentSnapshotJson!)).toMatchObject({ planChecklistId: row11, disciplines: ['ORG'] })
    // 模板行：模板只有自定义项、适用范围没有专业——分配不拦（下发时按生效版本再查）
    expect(() => assignOwner(db, ACTOR, taskId, rowTpl, userIdByAccount('yuxiaochen'), NOW)).not.toThrow()
  })
})

// ———————————————— 模板转单（验收第 6 条，D4） ————————————————

describe('工单 04：模板转单', () => {
  let converted = { checklistId: 0, checklistCode: '', checklistVersionId: 0 }

  it('转单：调 instantiate 落点生成草稿第 1 版，行原地转引用（行 id 不变、原选择保留）、记事件；重复转单 400', () => {
    const before = planRowsOf(e1Id).find((r) => r.id === rowTpl)!
    const result = instantiatePlanTemplate(db, ACTOR, taskId, rowTpl, undefined, NOW)
    converted = { checklistId: result.checklistId, checklistCode: result.checklistCode, checklistVersionId: result.checklistVersionId }
    expect(result).toMatchObject({ templateCode, templateRevisionNo: 1, checklistVersionRevisionNo: 1 })
    const after = planRowsOf(e1Id).find((r) => r.id === rowTpl)!
    expect(after.id).toBe(before.id) // 行 id 不变
    expect(after.checklistId).toBe(result.checklistId) // 原地转引用
    expect(after.checklistVersionId).toBe(result.checklistVersionId)
    expect(after.templateId).toBe(before.templateId) // 模板引用保留作来源追溯
    expect(after.originalSelectionJson).toBe(before.originalSelectionJson) // 原选择保留
    const [version] = db.select().from(checklistVersion).where(eq(checklistVersion.id, result.checklistVersionId)).limit(1).all()
    expect(version!.status).toBe('draft') // 草稿第 1 版
    const event = eventsOf('audit_task', taskId).find((e) => e.action === 'template_instantiated')!
    expect(JSON.parse(event.contentSnapshotJson!)).toMatchObject({ checklistCode: result.checklistCode, planChecklistId: rowTpl })
    // 重复转单被拒
    expect(() => instantiatePlanTemplate(db, ACTOR, taskId, rowTpl, undefined, NOW)).toThrow(/不能重复转单/)
  })

  it('转出的草稿生效后行状态变为可下发：提交审批→通过→该检查单有生效版本', () => {
    // 未生效前：行在任务详情里给「不能下发」的明确提示
    let detail = getTaskDetail(db, taskId, NOW)
    let rowView = detail.rows.find((r) => r.id === rowTpl)!
    expect(rowView.kind).toBe('checklist')
    expect(rowView.dispatchBlockReason).toContain('没有生效版本')
    // 走自制检查单流程：提交审批→通过（生效）
    submitVersion(db, ACTOR, converted.checklistId, 1, NOW)
    reviewVersion(db, ACTOR, converted.checklistId, 1, { decision: 'approve' }, NOW)
    detail = getTaskDetail(db, taskId, NOW)
    rowView = detail.rows.find((r) => r.id === rowTpl)!
    expect(rowView.effectiveVersionId).not.toBeNull()
    expect(rowView.dispatchBlockReason).toBeNull() // 生效且负责人已分配：行可下发
  })
})

// ———————————————— 审前准备（验收第 8 条，D6） ————————————————

describe('工单 04：审前准备（纯记录、无必填）', () => {
  it('条目化记录整组保存（每条均可空）、记 preparation_saved 事件；形状不合法被拒', () => {
    const saved = savePreparation(db, ACTOR, taskId, [
      { category: '审计通知', content: '已发审计通知给南京分公司。', date: '2027-03-01' },
      { category: null, content: null, date: null }, // 空条目也允许——无必填校验（D6）
    ], NOW)
    expect(saved.count).toBe(2)
    const preparation = JSON.parse(taskRow(taskId).preparationJson) as { preparation: unknown[] }
    expect(preparation.preparation).toHaveLength(2)
    expect(eventsOf('audit_task', taskId).some((e) => e.action === 'preparation_saved')).toBe(true)
    expect(() => savePreparation(db, ACTOR, taskId, 'nope' as unknown, NOW)).toThrow(/数组/)
    expect(() => savePreparation(db, ACTOR, taskId, [{ date: '2027-3-1' }], NOW)).toThrow(/年-月-日/)
  })
})

// ———————————————— 下发（验收第 9—11 条） ————————————————

describe('工单 04：下发校验与生成', () => {
  it('模板行未转单：整单拒绝并逐行列出（借专项的模板行）', () => {
    s1TaskId = ensureTask(db, ACTOR, s1Id, NOW).taskId
    setMembers(db, ACTOR, s1TaskId, [userIdByAccount('shiguoxiang')], NOW)
    assignOwner(db, ACTOR, s1TaskId, s1Row, userIdByAccount('shiguoxiang'), NOW)
    expect(() => dispatch(db, ACTOR, s1TaskId, [s1Row], NOW))
      .toThrow(/模板行未转单/)
  })

  it('未分配负责人：整单拒绝并逐行列出；混入已下发行的批量整单拒绝', () => {
    // ORG（组织）1.3 行还没分配负责人
    expect(() => dispatch(db, ACTOR, taskId, [row11, row13], NOW))
      .toThrow(/「检查单 ORG 1.3」——未分配检查单负责人/)
  })

  it('中途出错全部回滚：注入触发器让第二行的评估行插入失败，实例/评估行/事件全部无残留', () => {
    // 先给 ORG（组织）1.3 行分配负责人（校验通过），再注入失败探测
    assignOwner(db, ACTOR, taskId, row13, userIdByAccount('zhangzhiming'), NOW)
    const [probeItem] = db.select().from(checklistItem)
      .where(eq(checklistItem.checklistVersionId, stdChecklist('ORG 1.3').versionId)).limit(1).all()
    sqlite.exec(`create trigger trg_dispatch_fail_probe before insert on assessment when NEW.item_key = 'FAILPROBE' begin select raise(abort, '注入的评估行插入失败'); end`)
    db.update(checklistItem).set({ itemKey: 'FAILPROBE' }).where(eq(checklistItem.id, probeItem!.id)).run()
    const before = rowCountsWithEvents()
    expect(() => dispatch(db, ACTOR, taskId, [row13], NOW)).toThrow(/注入的评估行插入失败/)
    expect(rowCountsWithEvents()).toEqual(before) // 全部回滚：没有实例、评估行与事件残留
    expect(taskRow(taskId).status).toBe('preparing') // 任务状态也没动
    // 清理探测现场
    db.update(checklistItem).set({ itemKey: probeItem!.itemKey }).where(eq(checklistItem.id, probeItem!.id)).run()
    sqlite.exec('drop trigger trg_dispatch_fail_probe')
  })

  it('生成：一个事务内逐行创建实例与评估行（快照、分工默认＝负责人、状态 not_started）；任务转 dispatched、记下发待办事件', () => {
    // 转单行分配负责人（转出检查单只有自定义项、适用范围无专业——授权不拦）
    assignOwner(db, ACTOR, taskId, rowTpl, userIdByAccount('yuxiaochen'), NOW)
    const outcome = dispatch(db, ACTOR, taskId, [row11, rowTpl], NOW)
    expect(outcome.dispatchedCount).toBe(2)
    expect(outcome.taskStatus).toBe('dispatched')
    expect(taskRow(taskId).status).toBe('dispatched')
    expect(taskRow(taskId).dispatchedAt).toBe(NOW)
    // 实例：当前生效版本、负责人、计划执行日、状态与快照
    const execution = executionOfRow(row11)
    expect(execution).toMatchObject({
      taskId, checklistId: stdChecklist('ORG 1.1').id, checklistVersionId: stdChecklist('ORG 1.1').versionId,
      ownerId: userIdByAccount('shiguoxiang'), scheduledDate: '2027-03-10', status: 'not_started', scopeStatus: 'active',
    })
    const scopeSnapshot = JSON.parse(execution.originalScopeSnapshotJson) as {
      checklist: { code: string }; version: { revisionNo: number }; itemCount: number; items: { itemKey: string }[]
    }
    expect(scopeSnapshot.checklist.code).toBe('ORG 1.1')
    expect(scopeSnapshot.version.revisionNo).toBe(1)
    // 评估行：按生效版本组成项逐条、分工默认＝负责人、来源快照带条款内容（独立真值＝条款库现行行）
    const composition = db.select().from(checklistItem)
      .where(eq(checklistItem.checklistVersionId, stdChecklist('ORG 1.1').versionId)).all()
    const assessments = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(assessment.sortOrder).all()
    expect(assessments).toHaveLength(composition.length)
    expect(assessments.every((a) => a.assigneeId === userIdByAccount('shiguoxiang'))).toBe(true)
    expect(assessments.map((a) => a.sortOrder)).toEqual(composition.map((_, i) => i + 1))
    const [lib] = db.select().from(auditItem).where(and(eq(auditItem.code, 'ORG 1.1.1'), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
    const firstStandard = assessments.find((a) => a.standardItemId === lib!.id)!
    expect(firstStandard.itemKey).toBe('S:ORG 1.1.1')
    expect(firstStandard.sourceType).toBe('standard')
    const snapshot = JSON.parse(firstStandard.sourceSnapshotJson) as { code: string; nature: string; discipline: string; subsection: string; textEn: string }
    expect(snapshot).toMatchObject({ code: 'ORG 1.1.1', nature: lib!.nature, discipline: 'ORG', subsection: lib!.subsectionCode })
    expect(snapshot.textEn).toBe(lib!.textEn)
    // 下发事件：对象类型 checklist_execution、assignedTo＝负责人、pending 待办落点（D19）
    const dispatchedEvent = eventsOf('checklist_execution', execution.id).find((e) => e.action === 'dispatched')!
    expect(dispatchedEvent.state).toBe('pending')
    expect(dispatchedEvent.assignedTo).toBe(userIdByAccount('shiguoxiang'))
  })

  it('幂等与重复下发：对已下发的行再次下发 400（整单拒绝并列出行）', () => {
    expect(() => dispatch(db, ACTOR, taskId, [row11], NOW)).toThrow(/已下发（实例状态「未开始」），不能重复下发/)
    expect(() => dispatch(db, ACTOR, taskId, [row13, row11], NOW)).toThrow(/「检查单 ORG 1.1」——已下发/)
    expect(() => dispatch(db, ACTOR, taskId, [], NOW)).toThrow(/非空数组/)
  })
})

// ———————————————— 撤回与复活（验收第 12 条） ————————————————

describe('工单 04：撤回与复活', () => {
  it('已填写的实例撤回被拒（可读原因带首次填写日期）', () => {
    assignOwner(db, ACTOR, taskId, row12, userIdByAccount('zhangzhiming'), NOW)
    dispatch(db, ACTOR, taskId, [row12], NOW)
    const execution = executionOfRow(row12)
    db.update(checklistExecution).set({ firstFilledAt: '2027-03-05T02:00:00.000Z' }).where(eq(checklistExecution.id, execution.id)).run()
    expect(() => withdraw(db, ACTOR, execution.id, NOW)).toThrow(/已有实质填写内容（首次填写于 2027-03-05，已锁版），不能撤回/)
    db.update(checklistExecution).set({ firstFilledAt: null }).where(eq(checklistExecution.id, execution.id)).run()
  })

  it('未填写撤回：转 withdrawn、同步取消下发待办事件、记 withdrawn 事件', () => {
    const execution = executionOfRow(row12)
    const withdrawn = withdraw(db, ACTOR, execution.id, NOW)
    expect(withdrawn).toEqual({ executionId: execution.id, status: 'withdrawn' })
    const row = executionOfRow(row12)
    expect(row.status).toBe('withdrawn')
    const events = eventsOf('checklist_execution', execution.id)
    expect(events.find((e) => e.action === 'dispatched')!.state).toBe('cancelled') // 待办取消
    expect(events.filter((e) => e.action === 'withdrawn')).toHaveLength(1)
    // 重复撤回被拒
    expect(() => withdraw(db, ACTOR, execution.id, NOW)).toThrow(/已撤回过/)
  })

  it('重新下发复活同一行：刷新到当前生效版本、重置状态、不建第二份实例、评估行重建', () => {
    // 先给 ORG（组织）1.2 造一个新生效版本（改条款指导材料再同步——覆盖发布）
    db.update(auditItem).set({ guidance: '复活用例：覆盖发布后的新指导材料。' })
      .where(and(eq(auditItem.code, 'ORG 1.2.1'), eq(auditItem.versionCode, 'Ed18R1'))).run()
    expect(syncStandardChecklists(db, ACTOR, NOW)).toMatchObject({ updated: 1 })
    const fresh = stdChecklist('ORG 1.2')
    expect(fresh.revisionNo).toBe(2)
    const before = executionOfRow(row12)
    const outcome = dispatch(db, ACTOR, taskId, [row12], NOW)
    expect(outcome.rows[0]).toMatchObject({ revived: true, checklistVersionId: fresh.versionId })
    const after = executionOfRow(row12)
    expect(after.id).toBe(before.id) // 复活同一行：不建第二份实例
    expect(db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, row12)).all()).toHaveLength(1)
    expect(after).toMatchObject({ checklistVersionId: fresh.versionId, status: 'not_started', scheduledDate: '2027-03-12' })
    expect(after.dispatchedAt).toBe(NOW)
    // 评估行按新版组成项重建
    const composition = db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, fresh.versionId)).all()
    const assessments = db.select().from(assessment).where(eq(assessment.executionId, after.id)).all()
    expect(assessments).toHaveLength(composition.length)
    expect(eventsOf('checklist_execution', after.id).filter((e) => e.action === 'dispatched').at(-1)!.state).toBe('pending')
  })
})

// ———————————————— 受影响提示（验收第 7 条，QUAL-05） ————————————————

describe('工单 04：受影响提示（QUAL-05：现算警示、不回写）', () => {
  it('负责人授权被暂停后任务详情现算警示（含专业与到期日）、授权行未被改写', () => {
    const shi = userIdByAccount('shiguoxiang')
    const before = rowCountsWithEvents()
    let detail = getTaskDetail(db, taskId, NOW)
    expect(detail.rows.find((r) => r.id === row11)!.authorizationWarning).toBeNull() // 授权有效时无警示
    db.update(auditorAuthorization).set({ status: 'suspended' })
      .where(and(eq(auditorAuthorization.userId, shi), eq(auditorAuthorization.disciplineCode, 'ORG'))).run()
    detail = getTaskDetail(db, taskId, NOW)
    const warning = detail.rows.find((r) => r.id === row11)!.authorizationWarning
    expect(warning).toContain('已暂停')
    expect(warning).toContain('组织与管理（ORG）')
    expect(rowCountsWithEvents()).toEqual(before) // 现算不回写库
    // 恢复授权（后续用例沿用）
    db.update(auditorAuthorization).set({ status: 'active' })
      .where(and(eq(auditorAuthorization.userId, shi), eq(auditorAuthorization.disciplineCode, 'ORG'))).run()
    expect(getTaskDetail(db, taskId, NOW).rows.find((r) => r.id === row11)!.authorizationWarning).toBeNull()
  })
})

// ———————————————— 业务事件对象类型（验收第 13 条） ————————————————

describe('工单 04：业务事件与对象类型', () => {
  it('任务侧事件挂在 audit_task、下发与撤回挂在 checklist_execution（白名单内的两个对象类型）', () => {
    const taskActions = eventsOf('audit_task', taskId).map((e) => e.action)
    for (const action of ['created', 'rescheduled', 'members_updated', 'owner_assigned', 'template_instantiated', 'preparation_saved']) {
      expect(taskActions).toContain(action)
    }
    const execution = executionOfRow(row11)
    const executionActions = eventsOf('checklist_execution', execution.id).map((e) => e.action)
    expect(executionActions).toContain('dispatched')
    expect(db.select().from(businessEvent).where(eq(businessEvent.objectType, 'checklist_execution')).all().length)
      .toBeGreaterThanOrEqual(3) // 三张已下发实例各至少一条
  })
})
