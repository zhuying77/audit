// 期限计算与延期的服务层测试（M3（里程碑 3，整改闭环）工单 03）。
// 覆盖票面验收里服务层能验的各条（从已入账问题起步——数据准备照工单 02 测试 confirmation-service.test.ts 的写法）：
// - 工作日推算（义务④⑧）：期望值按 2026 年日历例外日（种子摘录的国务院安排）手工重算比对——
//   跨国庆节假日＋调休补班（10-10）、跨春节＋两个补班日（02-14/02-28）、生效日落在周六、
//   日历未覆盖年份（整窗口在 2027）与窗口跨出覆盖年份（2026-12 起算、届满落在 2027-01-01）各一例；
//   配置缺失/取值不合法给可读拒绝；
// - 生效事务落值：确认单生效（默认注入真实现 applyOnEffective）同一事务写期限三列与计算依据快照；
//   构造中途失败（调用位先落值再抛错）时事务回滚、三列不落；期限三列一经落值拒绝再次落值（不提供重算入口）；
// - 配置变化不静默重算历史：改 deadline_rule 后旧问题三列逐字节不变，新确认按新配置计算；
// - 延期（ACTION-04—06、D1）：每个约束一个被拒用例（日期不合法/倒延/平移/理由必填/同一时刻仅一项待审批/
//   已关闭/期限未算）＋批准（当前期限更新、初始期限不动、updated_revision 递增、旧值新值留延期单行与业务事件）、
//   驳回（意见必填）、旧值漂移拒绝（提示重新申请）、连续两次延期（无次数硬上限）；
// - 延期单不编号：extension_request 表没有编号列（PRAGMA（SQLite 编译指令）查表结构）＋视图不带编号；
// - 事件：申请（pending 待办、assignedTo＝审批权限第一人、流程快照记事件）、批准/驳回（待办置完成），
//   对象类型 extension_request。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m3-deadline.db 与存档目录 data/test-m3-deadline-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appSetting, appUser, assessment, businessEvent, checklist, checklistExecution, extensionRequest,
  issue, organization, planChecklist,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { saveAssessment } from '../server/utils/execution-service'
import { submit } from '../server/utils/submission-service'
import {
  checkConfirmation, createConfirmation, signConfirmation, submitConfirmation,
} from '../server/utils/confirmation-service'
import {
  applyOnEffective, computeDeadline, getDeadlineView, DeadlineNotFound, DeadlineRejected,
} from '../server/utils/deadline-service'
import {
  approve, listByIssue, rejectRequest, request, ExtensionNotFound, ExtensionRejected,
} from '../server/utils/extension-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m3-deadline.db'
const UPLOADS = 'data/test-m3-deadline-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m3-deadline）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-deadline')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL；存档目录同查（UPLOAD_DIR 也显式指向测试目录）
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

// 操作人（种子账号）：演示管理员兼绑整改责任人（rectify.execute）与被审计单位授权签认人员
//（rectify.approve——D1 单位领导），挂公司根组织（问题责任单位南京分公司同树——D2 签认同树可过）
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row
}
const admin = userIdByAccount('admin')
const ACTOR = { id: admin.id, account: 'admin', displayName: admin.displayName }
const shi = userIdByAccount('shiguoxiang')
const SHI = { id: shi.id, account: 'shiguoxiang', displayName: shi.displayName }
/** 签认生效时刻：中国时区 2026-09-30（周三）——期限窗口跨国庆长假＋10-10 调休补班（期望值手工重算见各用例） */
const NOW = '2026-09-30T02:00:00.000Z'

// ---------- 数据准备：发布真实分册、标准检查单、批次与下发链、填写与提交入账（四条已入账问题） ----------

const NJ = 'NJFGS' // 南京分公司（问题的责任单位——与演示管理员同属公司根组织树）
/** 四条已入账问题（ORG（组织）1.1 的四个检查项全部定为不符合，草稿资料齐全） */
let issues: (typeof issue.$inferSelect)[] = []

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: admin.id })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  const checklistIdOf = (code: string) => {
    const [row] = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()
    if (!row) throw new Error(`检查单 ${code} 不存在`)
    return row.id
  }
  const [nj] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, NJ)).limit(1).all()
  if (!nj) throw new Error('组织 NJFGS 不存在')

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（期限与延期）' }, NOW).batchId
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（期限与延期）', auditedUnitId: nj.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1, [{ checklistId: checklistIdOf('ORG 1.1') }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  const taskId = ensureTask(db, ACTOR, e1, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id], NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, e1)).orderBy(asc(planChecklist.id)).all()
  updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates: { [String(rows[0]!.id)]: '2027-03-10' } }, NOW)
  assignOwner(db, ACTOR, taskId, rows[0]!.id, SHI.id, NOW)
  expect(dispatch(db, ACTOR, taskId, [rows[0]!.id], NOW).dispatchedCount).toBe(1)
  const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, rows[0]!.id)).limit(1).all()
  if (!execution) throw new Error('没有实例')

  // ORG（组织）1.1（负责人史国向）：四个检查项全部定为不符合（草稿资料齐全）
  const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
  expect(items.length).toBeGreaterThanOrEqual(4)
  for (const [index, item] of items.entries()) {
    const isProblem = index < 4
    saveAssessment(db, SHI, execution.id, item.itemKey, {
      updatedRevision: item.updatedRevision,
      checklistVersionId: execution.checklistVersionId,
      conclusion: isProblem ? 'documented_only' : 'documented_implemented',
      assessedOn: '2027-03-10',
      ...(isProblem
        ? { draftIssue: { fact: `第 ${index + 1} 项：手册已更新但现场作业指导书未同步（期限与延期测试）。`, severity: 2, likelihood: 3, departmentId: nj.id, responsiblePersonId: SHI.id } }
        : {}),
    }, NOW)
  }
  const submitted = submit(db, SHI, execution.id, NOW)
  expect(submitted.registeredIssues).toHaveLength(4)
  issues = submitted.registeredIssues.map((r) => {
    const [row] = db.select().from(issue).where(eq(issue.number, r.number)).limit(1).all()
    if (!row) throw new Error(`问题 ${r.number} 不存在`)
    return row
  })
}, 300_000)

const reloadIssue = (id: number) => {
  const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
  if (!row) throw new Error(`问题 ${id} 不存在`)
  return row
}
const extensionEvents = (extensionId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'extension_request'), eq(businessEvent.objectId, extensionId)))
    .orderBy(asc(businessEvent.id)).all()
const extensionRowsOf = (issueId: number) =>
  db.select().from(extensionRequest).where(eq(extensionRequest.issueId, issueId)).orderBy(asc(extensionRequest.id)).all()

/** 把一条问题走完「编制→提交核对→核对通过」（到 signing 态——留给各用例自行签认生效） */
function prepareToSigning(issueId: number, effectiveAt: string) {
  createConfirmation(db, ACTOR, issueId, effectiveAt)
  submitConfirmation(db, ACTOR, issueId, effectiveAt)
  checkConfirmation(db, ACTOR, issueId, { decision: 'pass' }, effectiveAt)
}

// ———————————————— 工作日推算（纯函数；期望值按 2026 年日历例外日手工重算） ————————————————

describe('工单 03：工作日推算（computeDeadline 纯函数——生效日、起算日、届满日、例外日修正、未覆盖年份）', () => {
  it('跨国庆长假＋调休补班：生效 2026-09-30（周三）→ 起算 10-08、届满 10-20（10-10 补班计入、10-01..07 放假跳过）', () => {
    // 手工重算：国庆 10-01（周四）至 10-07（周三）放假（03、04 本就是周末），10-08（周四）起算；
    // 工作日依次 08、09、10（周六补班）、12、13、14、15、16、19、20——第 10 个是 10-20（周二）
    const result = computeDeadline(db, NOW)
    expect(result.effectiveOn).toBe('2026-09-30')
    expect(result.startOn).toBe('2026-10-08')
    expect(result.workdays).toEqual([
      '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-12', '2026-10-13',
      '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-19', '2026-10-20',
    ])
    expect(result.dueOn).toBe('2026-10-20')
    expect(result.snapshot).toMatchObject({
      effectiveOn: '2026-09-30',
      startRule: 'next_workday_after_confirmation_effective',
      defaultWorkdays: 10,
      calendar: { year: 2026, weekendDays: ['saturday', 'sunday'] },
      startOn: '2026-10-08',
      dueOn: '2026-10-20',
      beyondCalendarNote: null,
    })
    expect(result.snapshot.calendar.settingId).toBeGreaterThan(0)
    expect(result.snapshot.calendar.revisionNo).toBe(1)
  })

  it('跨春节＋两个补班日：生效 2026-02-13（周五）→ 起算 02-14（周六补班）、届满 03-05', () => {
    // 手工重算：02-14（周六）春节调休补班＝起算日；02-16..20、02-23 放假；02-28（周六）补班计入；
    // 工作日依次 02-14、02-24、25、26、27、28、03-02、03、04、05——第 10 个是 03-05（周四）
    const result = computeDeadline(db, '2026-02-13')
    expect(result.startOn).toBe('2026-02-14')
    expect(result.workdays).toEqual([
      '2026-02-14', '2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27',
      '2026-02-28', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05',
    ])
    expect(result.dueOn).toBe('2026-03-05')
  })

  it('生效日落在周六：生效 2026-11-28 → 起算次一工作日 11-30（周一）、届满 12-11', () => {
    // 手工重算：11-28（周六）、11-29（周日）休息，11-30（周一）起算；12-05/06、12-12/13 为周末
    const result = computeDeadline(db, '2026-11-28')
    expect(result.startOn).toBe('2026-11-30')
    expect(result.workdays).toEqual([
      '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04',
      '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11',
    ])
    expect(result.dueOn).toBe('2026-12-11')
  })

  it('日历未覆盖年份（整窗口在 2027）：按周末规则推算并在快照注明「超出日历覆盖年份」', () => {
    // 手工重算：日历只覆盖 2026；2027-01-05（周二）生效 → 01-06（周三）起算，
    // 工作日 06、07、08、11、12、13、14、15、18、19——第 10 个是 2027-01-19（周二）
    const result = computeDeadline(db, '2027-01-05')
    expect(result.startOn).toBe('2027-01-06')
    expect(result.workdays).toEqual([
      '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12',
      '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-18', '2027-01-19',
    ])
    expect(result.dueOn).toBe('2027-01-19')
    expect(result.snapshot.beyondCalendarNote).toMatch(/超出日历覆盖年份/)
  })

  it('窗口跨出覆盖年份：生效 2026-12-18 → 届满 2027-01-01（未覆盖年份按周末规则、注明跨出）', () => {
    // 手工重算：12-19/20 周末，12-21（周一）起算；工作日 21..25、28..31、2027-01-01（周五）——第 10 个落在未覆盖年
    const result = computeDeadline(db, '2026-12-18')
    expect(result.startOn).toBe('2026-12-21')
    expect(result.workdays[result.workdays.length - 1]).toBe('2027-01-01')
    expect(result.dueOn).toBe('2027-01-01')
    expect(result.snapshot.beyondCalendarNote).toMatch(/超出日历覆盖年份/)
  })

  it('配置缺失或取值不合法给可读拒绝：无生效期限规则／defaultWorkdays 非法／startRule 未知／无生效日历', () => {
    const [rule] = db.select().from(appSetting).where(and(eq(appSetting.code, 'deadline_rule'), eq(appSetting.status, 'active'))).limit(1).all()
    const [calendar] = db.select().from(appSetting).where(and(eq(appSetting.code, 'calendar'), eq(appSetting.status, 'active'))).limit(1).all()
    // 无生效期限规则
    db.update(appSetting).set({ status: 'draft' }).where(eq(appSetting.id, rule.id)).run()
    try {
      expect(() => computeDeadline(db, NOW)).toThrow(DeadlineRejected)
      expect(() => computeDeadline(db, NOW)).toThrow(/期限规则配置/)
    } finally {
      db.update(appSetting).set({ status: 'active' }).where(eq(appSetting.id, rule.id)).run()
    }
    // defaultWorkdays 非法
    const originalRuleValue = rule.valueJson
    db.update(appSetting).set({ valueJson: JSON.stringify({ ...JSON.parse(originalRuleValue), defaultWorkdays: 0 }) }).where(eq(appSetting.id, rule.id)).run()
    try {
      expect(() => computeDeadline(db, NOW)).toThrow(/defaultWorkdays 必须是正整数/)
    } finally {
      db.update(appSetting).set({ valueJson: originalRuleValue }).where(eq(appSetting.id, rule.id)).run()
    }
    // startRule 未知
    db.update(appSetting).set({ valueJson: JSON.stringify({ ...JSON.parse(originalRuleValue), startRule: 'from_effective_day' }) }).where(eq(appSetting.id, rule.id)).run()
    try {
      expect(() => computeDeadline(db, NOW)).toThrow(/不是本切片实现的起算规则/)
    } finally {
      db.update(appSetting).set({ valueJson: originalRuleValue }).where(eq(appSetting.id, rule.id)).run()
    }
    // 无生效日历
    db.update(appSetting).set({ status: 'draft' }).where(eq(appSetting.id, calendar.id)).run()
    try {
      expect(() => computeDeadline(db, NOW)).toThrow(/工作日历配置/)
    } finally {
      db.update(appSetting).set({ status: 'active' }).where(eq(appSetting.id, calendar.id)).run()
    }
    // 恢复后可正常计算
    expect(computeDeadline(db, NOW).dueOn).toBe('2026-10-20')
  })
})

// ———————————————— 延期申请的前置拒绝（期限未算——确认单未生效） ————————————————

describe('工单 03：期限未算（确认单未生效）的延期申请被拒（问题二还没有确认单——本组先于其签认生效跑）', () => {
  it('due_on 为空申请被拒；期限视图对未生效问题给空期限与空快照', () => {
    expect(reloadIssue(issues[1]!.id).dueOn).toBeNull()
    expect(() => request(db, ACTOR, issues[1]!.id, { requestedDueOn: '2026-12-31', reason: '还没生效就想延' }, NOW)).toThrow(/期限还没算出来/)
    expect(extensionRowsOf(issues[1]!.id)).toHaveLength(0)
    const view = getDeadlineView(db, issues[1]!.id)
    expect(view!.dueOn).toBeNull()
    expect(view!.originalDueOn).toBeNull()
    expect(view!.basisSnapshot).toBeNull()
  })
})

// ———————————————— 生效事务落值与回滚（工单 02 调用位接入真实现） ————————————————

describe('工单 03：生效事务落期限三列（默认注入真实现；回滚时三列不落）', () => {
  it('确认单生效：同一事务落三列——due_on＝original_due_on＝届满日、快照与 computeDeadline 逐字段一致、updated_revision 递增', () => {
    prepareToSigning(issues[0]!.id, NOW)
    const before = reloadIssue(issues[0]!.id)
    signConfirmation(db, ACTOR, issues[0]!.id, { comment: '同意，按确认事实执行整改。' }, NOW) // 不传计算位——默认真实现
    const after = reloadIssue(issues[0]!.id)
    expect(after.status).toBe('root_analysis')
    expect(after.dueOn).toBe('2026-10-20')
    expect(after.originalDueOn).toBe('2026-10-20')
    expect(after.updatedRevision).toBe(before.updatedRevision + 2) // 状态翻转一次＋期限落值一次（两次写各递增一）
    const snapshot = JSON.parse(after.deadlineBasisSnapshotJson!) as ReturnType<typeof computeDeadline>['snapshot']
    expect(snapshot).toEqual(computeDeadline(db, NOW).snapshot)
  })

  it('中途失败回滚：调用位先落值再抛错 → 整个生效事务回滚（状态、签认列与期限三列都不落）', () => {
    prepareToSigning(issues[2]!.id, NOW)
    expect(() => signConfirmation(db, ACTOR, issues[2]!.id, {}, NOW, (d, issueId, effectiveAt) => {
      applyOnEffective(d, issueId, effectiveAt) // 先按真实现落值
      throw new Error('生效事务后半段失败（模拟）') // 再失败——证明三列的写入也在同一事务里
    })).toThrow(/生效事务后半段失败/)
    const issueAfter = reloadIssue(issues[2]!.id)
    expect(issueAfter.status).toBe('awaiting_confirmation')
    expect([issueAfter.dueOn, issueAfter.originalDueOn, issueAfter.deadlineBasisSnapshotJson]).toEqual([null, null, null])
  })

  it('回滚后重新签认生效照常落值：生效 2026-02-13（周五）→ 届满 2026-03-05（春节用例走真实路径）', () => {
    const FEB = '2026-02-13T02:00:00.000Z' // 中国时区 2026-02-13
    signConfirmation(db, ACTOR, issues[2]!.id, {}, FEB)
    const after = reloadIssue(issues[2]!.id)
    expect(after.status).toBe('root_analysis')
    expect(after.dueOn).toBe('2026-03-05')
    expect(after.originalDueOn).toBe('2026-03-05')
  })

  it('期限三列一经落值拒绝再次落值（不提供重算入口——既有期限保留当时规则和结果）', () => {
    const before = reloadIssue(issues[0]!.id)
    expect(() => applyOnEffective(db, issues[0]!.id, NOW)).toThrow(DeadlineRejected)
    expect(() => applyOnEffective(db, issues[0]!.id, NOW)).toThrow(/一经落值不改写/)
    expect(reloadIssue(issues[0]!.id)).toEqual(before) // 三列与整行不变
    expect(() => applyOnEffective(db, 999999, NOW)).toThrow(/不存在/)
    expect(() => applyOnEffective(db, 0, NOW)).toThrow(DeadlineRejected)
  })
})

// ———————————————— 配置变化不静默重算历史 ————————————————

describe('工单 03：配置变化不静默重算历史（旧问题三列不变、新确认按新配置）', () => {
  it('改 deadline_rule 后：旧问题的三列逐字节不变；同一事务里按新配置签认的新问题按 5 个工作日计算', () => {
    prepareToSigning(issues[3]!.id, NOW) // 先把第四条走到 signing（配置还是 10 个工作日时期）
    const oldIssueBefore = reloadIssue(issues[0]!.id)
    const [rule] = db.select().from(appSetting).where(and(eq(appSetting.code, 'deadline_rule'), eq(appSetting.status, 'active'))).limit(1).all()
    const originalRuleValue = rule.valueJson
    try {
      db.update(appSetting).set({ valueJson: JSON.stringify({ ...JSON.parse(originalRuleValue), defaultWorkdays: 5 }) }).where(eq(appSetting.id, rule.id)).run()
      signConfirmation(db, ACTOR, issues[3]!.id, {}, NOW)
      const newIssue = reloadIssue(issues[3]!.id)
      // 手工重算：5 个工作日（生效 2026-09-30 → 起算 10-08）：08、09、10（补班）、12、13——届满 2026-10-13
      expect(newIssue.dueOn).toBe('2026-10-13')
      expect((JSON.parse(newIssue.deadlineBasisSnapshotJson!) as { defaultWorkdays: number }).defaultWorkdays).toBe(5)
      // 旧问题三列逐字节不变（含快照里的 defaultWorkdays=10）
      expect(reloadIssue(issues[0]!.id)).toEqual(oldIssueBefore)
    } finally {
      db.update(appSetting).set({ valueJson: originalRuleValue }).where(eq(appSetting.id, rule.id)).run()
    }
  })
})

// ———————————————— 延期申请（ACTION-04：约束逐项被拒＋成功） ————————————————

describe('工单 03：延期申请（旧值快照、只能后延、理由必填、同一时刻仅一项）', () => {
  it('入参校验逐项被拒：日期不合法／早于旧值／等于旧值／理由必填（不建行）', () => {
    expect(() => request(db, ACTOR, issues[0]!.id, { requestedDueOn: '2026-11-31', reason: '日期不存在' }, NOW)).toThrow(/年-月-日/)
    expect(() => request(db, ACTOR, issues[0]!.id, { requestedDueOn: '2026-10-01', reason: '倒着延' }, NOW)).toThrow(/必须晚于当前期限/)
    expect(() => request(db, ACTOR, issues[0]!.id, { requestedDueOn: '2026-10-20', reason: '平移' }, NOW)).toThrow(/必须晚于当前期限/)
    expect(() => request(db, ACTOR, issues[0]!.id, { requestedDueOn: '2026-11-30', reason: '   ' }, NOW)).toThrow(/延期理由必填/)
    expect(extensionRowsOf(issues[0]!.id)).toHaveLength(0)
  })

  it('申请成功：old_due_on 取当前 due_on、行落 submitted、记 pending 事件（assignedTo＝审批权限第一人、流程快照记事件）', () => {
    const view = request(db, ACTOR, issues[0]!.id, { requestedDueOn: '2026-11-30', reason: '备件到货延期，需顺延整改完成日期。' }, NOW)
    expect(view.status).toBe('submitted')
    expect(view.statusLabel).toBe('待审批')
    expect(view.oldDueOn).toBe('2026-10-20')
    expect(view.requestedDueOn).toBe('2026-11-30')
    const [row] = extensionRowsOf(issues[0]!.id)
    expect(row!.oldDueOn).toBe('2026-10-20')
    expect(row!.status).toBe('submitted')
    expect(row!.requestedBy).toBe(admin.id)
    // 批准前不改当前期限
    expect(reloadIssue(issues[0]!.id).dueOn).toBe('2026-10-20')
    // 事件：对象类型 extension_request、pending、assignedTo＝持 rectify.approve 的第一人（演示管理员兼绑 unit_signer）
    const events = extensionEvents(row!.id)
    expect(events.map((e) => e.action)).toEqual(['requested'])
    expect(events[0]!.state).toBe('pending')
    expect(events[0]!.assignedTo).toBe(admin.id)
    expect(events[0]!.comment).toBe('备件到货延期，需顺延整改完成日期。')
    // 流程快照记在事件上（extension_request 无快照列——rectify_workflow 与根因审批共用）
    expect(events[0]!.workflowSettingId).not.toBeNull()
    const workflowSnapshot = JSON.parse(events[0]!.workflowSnapshotJson!) as { nodes: { code: string; permission: string }[] }
    expect(workflowSnapshot.nodes[0]!.permission).toBe('rectify.approve')
  })

  it('同一时刻仅一项待审批：已有 submitted 期间再申请被拒（uq_extension_pending 之上先查先拒）', () => {
    expect(() => request(db, ACTOR, issues[0]!.id, { requestedDueOn: '2026-12-15', reason: '再要一次' }, NOW)).toThrow(/已有一项待审批的延期申请/)
    expect(extensionRowsOf(issues[0]!.id)).toHaveLength(1)
  })

  it('找不到与标识不合法：不存在的问题 404、非正整数 400', () => {
    expect(() => request(db, ACTOR, 999999, { requestedDueOn: '2026-12-31', reason: 'x' }, NOW)).toThrow(ExtensionNotFound)
    expect(() => request(db, ACTOR, 0, { requestedDueOn: '2026-12-31', reason: 'x' }, NOW)).toThrow(ExtensionRejected)
  })
})

// ———————————————— 逐次审批（ACTION-05、ACTION-06、D1） ————————————————

describe('工单 03：批准（旧值核对、同事务更新、旧值新值留行与事件、updated_revision 递增）', () => {
  it('旧值漂移拒绝：期间当前期限被改动（模拟其他批准）→ 拒绝并提示重新申请；问题期限与申请状态都不变', () => {
    const [row] = extensionRowsOf(issues[0]!.id)
    const drifted = reloadIssue(issues[0]!.id)
    db.update(issue).set({ dueOn: '2026-10-25', updatedAt: NOW, updatedRevision: drifted.updatedRevision + 1 })
      .where(eq(issue.id, issues[0]!.id)).run() // 直改构造漂移（期间被其他批准改动的等价形态）
    try {
      expect(() => approve(db, ACTOR, row!.id, {}, NOW)).toThrow(/当前期限已变化/)
      expect(() => approve(db, ACTOR, row!.id, {}, NOW)).toThrow(/重新申请/)
      expect(reloadIssue(issues[0]!.id).dueOn).toBe('2026-10-25') // 批准未改写
      expect(extensionRowsOf(issues[0]!.id)[0]!.status).toBe('submitted')
    } finally {
      db.update(issue).set({ dueOn: '2026-10-20', updatedAt: NOW, updatedRevision: drifted.updatedRevision + 2 })
        .where(eq(issue.id, issues[0]!.id)).run() // 恢复旧值（构造回未漂移形态）
    }
  })

  it('批准成功：同一事务更新 due_on＝申请值（updated_revision 递增）、初始期限不动、旧值新值留行与事件、待办置完成', () => {
    const [row] = extensionRowsOf(issues[0]!.id)
    const before = reloadIssue(issues[0]!.id)
    const view = approve(db, ACTOR, row!.id, { comment: '情况属实，同意顺延。' }, NOW)
    expect(view.status).toBe('approved')
    expect(view.approvalComment).toBe('情况属实，同意顺延。')
    expect(view.approvedBy?.id).toBe(admin.id)
    const after = reloadIssue(issues[0]!.id)
    expect(after.dueOn).toBe('2026-11-30')
    expect(after.originalDueOn).toBe('2026-10-20') // 初始期限不改写
    expect(after.updatedRevision).toBe(before.updatedRevision + 1)
    const [decided] = extensionRowsOf(issues[0]!.id)
    expect(decided!.status).toBe('approved')
    expect(decided!.approvedAt).toBe(NOW)
    const events = extensionEvents(row!.id)
    expect(events.map((e) => e.action)).toEqual(['requested', 'approved'])
    expect(events[0]!.state).toBe('completed') // 待办置完成
    const approvedSnapshot = JSON.parse(events[1]!.contentSnapshotJson!) as { oldDueOn: string; newDueOn: string }
    expect(approvedSnapshot).toMatchObject({ oldDueOn: '2026-10-20', newDueOn: '2026-11-30' })
  })

  it('连续两次延期（无次数与时长硬上限）：第二次按新当前期限申请并批准', () => {
    const second = request(db, ACTOR, issues[0]!.id, { requestedDueOn: '2026-12-31', reason: '复查发现遗留项，再顺延一次。' }, NOW)
    expect(second.oldDueOn).toBe('2026-11-30') // 旧值取当前 due_on
    approve(db, ACTOR, second.extensionId, {}, NOW)
    const after = reloadIssue(issues[0]!.id)
    expect(after.dueOn).toBe('2026-12-31')
    expect(after.originalDueOn).toBe('2026-10-20')
    const list = listByIssue(db, issues[0]!.id)
    expect(list.items).toHaveLength(2)
    expect(list.items.every((item) => item.status === 'approved')).toBe(true)
    expect(list.approvedCount).toBe(2)
    expect(list.pending).toBeNull()
  })

  it('重复审批被拒：已办结的申请不能再次批准或驳回', () => {
    const [first] = extensionRowsOf(issues[0]!.id)
    expect(() => approve(db, ACTOR, first!.id, {}, NOW)).toThrow(/已办结/)
    expect(() => rejectRequest(db, ACTOR, first!.id, { comment: '再驳一次' }, NOW)).toThrow(/已办结/)
  })
})

describe('工单 03：驳回（意见必填；不改当前期限；不阻止重新申请）与已关闭问题', () => {
  it('问题一：申请→驳回（意见必填、状态 rejected、当前期限不变、待办置完成）；驳回后可重新申请并批准', () => {
    prepareToSigning(issues[1]!.id, NOW)
    signConfirmation(db, ACTOR, issues[1]!.id, {}, NOW)
    expect(reloadIssue(issues[1]!.id).dueOn).toBe('2026-10-20')
    const first = request(db, ACTOR, issues[1]!.id, { requestedDueOn: '2026-11-20', reason: '人手不足，申请顺延。' }, NOW)
    expect(() => request(db, ACTOR, issues[1]!.id, { requestedDueOn: '2026-11-25', reason: '同时再报一项' }, NOW)).toThrow(/已有一项待审批/)
    expect(() => rejectRequest(db, ACTOR, first.extensionId, { comment: '  ' }, NOW)).toThrow(/驳回意见必填/)
    const rejected = rejectRequest(db, ACTOR, first.extensionId, { comment: '现有资源可内部调配，不同意顺延。' }, NOW)
    expect(rejected.status).toBe('rejected')
    expect(rejected.approvalComment).toBe('现有资源可内部调配，不同意顺延。')
    expect(reloadIssue(issues[1]!.id).dueOn).toBe('2026-10-20') // 驳回不改期限
    const events = extensionEvents(first.extensionId)
    expect(events.map((e) => e.action)).toEqual(['requested', 'rejected'])
    expect(events[0]!.state).toBe('completed')
    expect(events[1]!.comment).toBe('现有资源可内部调配，不同意顺延。')
    // 驳回不阻止重新申请（无次数硬上限）
    const second = request(db, ACTOR, issues[1]!.id, { requestedDueOn: '2026-11-15', reason: '补充证据：外部检测排期到 11 月中。' }, NOW)
    approve(db, ACTOR, second.extensionId, { comment: '有客观依据，同意。' }, NOW)
    expect(reloadIssue(issues[1]!.id).dueOn).toBe('2026-11-15')
  })

  it('已关闭问题被拒：直改构造关闭状态后申请延期给可读拒绝', () => {
    const closed = reloadIssue(issues[1]!.id)
    db.update(issue).set({ status: 'closed', closedAt: NOW, updatedAt: NOW, updatedRevision: closed.updatedRevision + 1 })
      .where(eq(issue.id, issues[1]!.id)).run() // 直改构造已关闭状态（关闭归档服务随工单 06 落地）
    expect(() => request(db, ACTOR, issues[1]!.id, { requestedDueOn: '2026-12-31', reason: '关闭后想延' }, NOW)).toThrow(/已关闭/)
    expect(extensionRowsOf(issues[1]!.id)).toHaveLength(2) // 只有驳回与批准两条，关闭后不建行
  })

  it('找不到与标识不合法：不存在的延期申请 404、非正整数 400', () => {
    expect(() => approve(db, ACTOR, 999999, {}, NOW)).toThrow(ExtensionNotFound)
    expect(() => rejectRequest(db, ACTOR, -1, { comment: 'x' }, NOW)).toThrow(ExtensionRejected)
  })
})

// ———————————————— 延期单不编号与清单视图 ————————————————

describe('工单 03：延期单不编号（extension_request 没有编号列——以延期申请行为准）', () => {
  it('表结构无编号列；服务视图只带延期申请标识，不产出编号', () => {
    // PRAGMA（SQLite 编译指令）查表结构——独立于服务实现核对「字段撑不住」清单第 2 条
    const columns = (sqlite.prepare('PRAGMA table_info(extension_request)').all() as { name: string }[]).map((c) => c.name)
    expect(columns).not.toContain('number')
    expect(columns).toEqual(expect.arrayContaining(['issue_id', 'old_due_on', 'requested_due_on', 'reason', 'status']))
    const list = listByIssue(db, issues[0]!.id)
    for (const item of list.items) {
      expect(Object.keys(item)).not.toContain('number')
      expect(Object.keys(item)).toContain('extensionId')
    }
  })
})

describe('工单 03：清单视图与期限视图（页面数据源）', () => {
  it('listByIssue：问题号、当前期限、待审批项、历史与已批准次数；不存在的问题 404', () => {
    const list = listByIssue(db, issues[1]!.id)
    expect(list.issueNumber).toBe(issues[1]!.number)
    expect(list.dueOn).toBe('2026-11-15')
    expect(list.approvedCount).toBe(1)
    expect(list.items).toHaveLength(2)
    expect(() => listByIssue(db, 999999)).toThrow(ExtensionNotFound)
  })

  it('getDeadlineView：延过后当前期限与初始期限分列、快照可读回；找不到抛 404 形态、标识不合法抛 400 形态（R10 判断题④改类型化异常）', () => {
    const extended = getDeadlineView(db, issues[0]!.id)
    expect(extended.dueOn).toBe('2026-12-31')
    expect(extended.originalDueOn).toBe('2026-10-20')
    expect(extended.basisSnapshot).toMatchObject({ startOn: '2026-10-08', dueOn: '2026-10-20', defaultWorkdays: 10 })
    expect(() => getDeadlineView(db, 999999)).toThrow(DeadlineNotFound)
    expect(() => getDeadlineView(db, 0)).toThrow(DeadlineRejected)
  })
})
