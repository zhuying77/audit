// 整改预警与催办的服务层测试（M3（里程碑 3，整改闭环）工单 07）。
// 覆盖票面验收里服务层能验的各条（数据准备照工单 03 测试 deadline-extension-service.test.ts 的写法——
// 发布真实分册、标准检查单、批次审批发布、任务下发、填写提交入账六条已入账问题）：
// - 推导（义务⑧、ARCH-01）：对象＝due_on 非空且未关闭未撤销的已入账问题；「今天」传参固定 2026-11-27
//   钉档位——临期两档（5 日/2 日）、到期当天命中 2 日档、普通逾期、逾期升级两档（3 日/7 日）、不在预警窗；
//   消费 notification_thresholds 整改两键（种子演示值 [2,5]/[3,7]）；
// - 推导不回写（domain-003 同款）：deriveAlerts＋syncNotifications 跑前后 issue 整行逐字节不变；
// - 通知行（D7、M2（里程碑 2，计划与执行）D19 先例）：临期通知整改责任人、逾期升级通知整改责任人＋
//   原发现审计员（对象类型 issue——义务⑩使用侧）；eventKey 带问题标识与档位、uq_notification_event
//   天然幂等——两次打开只一行、档位变化才是新事件键；普通逾期不写通知行；
// - 逾期事件（dedupKey 幂等）：逾期首次出现记 overdue_detected、每越一个升级阈值记 overdue_escalated——
//   同档不重复、升档新事件；快照带已通知收件人清单（已通知状态在事件里可查）、操作者为系统预警（无人工操作者）；
// - 催办（ARCH-01、D7）：单项与批量——通知行只给整改责任人（收件人不配置化）、记业务事件（对象类型 issue）、
//   同日重复催办不重复建行；非预警对象（期限未算/已关闭/已撤销/不在预警窗）被拒、批量任一不合规整批拒绝。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m3-alerts.db 与存档目录 data/test-m3-alerts-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, businessEvent, checklist, checklistExecution, issue, notification, organization, planChecklist,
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
  AlertNotFound, AlertRejected, deriveAlerts, remindIssue, remindIssues, syncNotifications,
} from '../server/utils/alert-derivation'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m3-alerts.db'
const UPLOADS = 'data/test-m3-alerts-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m3-alerts）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-alerts')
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

// 操作人（种子账号）：演示管理员（经质量审计管理人员持 ledger.manage——催办权限码在接口层判，服务层直调）
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row
}
const admin = userIdByAccount('admin')
const ACTOR = { id: admin.id, account: 'admin', displayName: admin.displayName }
const shi = userIdByAccount('shiguoxiang')
const SHI = { id: shi.id, account: 'shiguoxiang', displayName: shi.displayName }
/** 另一名审计员（D7 收件人口径测试用——把一条问题的整改责任人与原发现审计员设为不同人） */
const zhang = userIdByAccount('zhangzhiming')
/** 「今天」固定：中国时区 2026-11-27（周五）——各档位按此钉死（临期 [2,5]＝11-29/12-02；升级 [3,7]＝11-24/11-20） */
const NOW = '2026-11-27T02:00:00.000Z'

// ---------- 数据准备：发布真实分册、标准检查单、批次与下发链、填写与提交入账（六条已入账问题） ----------

const NJ = 'NJFGS' // 南京分公司（问题的责任单位）
/** 六条已入账问题（ORG（组织）1.1 四个检查项定为不符合〔发现项〕＋ORG（组织）2.2 两个建议措施项定为不符合〔观察项〕） */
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

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（整改预警）' }, NOW).batchId
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（整改预警）', auditedUnitId: nj.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1, [{ checklistId: checklistIdOf('ORG 1.1') }, { checklistId: checklistIdOf('ORG 2.2') }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  const taskId = ensureTask(db, ACTOR, e1, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id], NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, e1)).orderBy(asc(planChecklist.id)).all()
  const scheduleDates: Record<string, string> = {}
  for (const row of rows) scheduleDates[String(row.id)] = '2027-03-10'
  updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates: scheduleDates }, NOW)
  for (const row of rows) assignOwner(db, ACTOR, taskId, row.id, SHI.id, NOW)
  expect(dispatch(db, ACTOR, taskId, rows.map((r) => r.id), NOW).dispatchedCount).toBe(2)

  // 第一张（ORG（组织）1.1）：四个检查项全部不符合（发现项）；第二张（ORG（组织）2.2）：两个建议措施项
  // 不符合（观察项）、两个强制标准项符合——共六条已入账问题
  const registeredNumbers: string[] = []
  for (const [rowIndex, row] of rows.entries()) {
    const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, row.id)).limit(1).all()
    if (!execution) throw new Error('没有实例')
    const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
    for (const [index, item] of items.entries()) {
      const isProblem = rowIndex === 0 || isRpItem(item)
      saveAssessment(db, SHI, execution.id, item.itemKey, {
        updatedRevision: item.updatedRevision,
        checklistVersionId: execution.checklistVersionId,
        conclusion: isProblem ? 'documented_only' : 'documented_implemented',
        assessedOn: '2027-03-10',
        ...(isProblem
          ? { draftIssue: { fact: `第 ${index + 1} 项：手册已更新但现场作业指导书未同步（整改预警测试）。`, severity: 2, likelihood: 3, departmentId: nj.id, responsiblePersonId: SHI.id } }
          : {}),
      }, NOW)
    }
    const submitted = submit(db, SHI, execution.id, NOW)
    const expected = rowIndex === 0 ? 4 : 2
    if (submitted.registeredIssues.length !== expected) throw new Error(`入账问题数不对：${submitted.registeredIssues.length}（期望 ${expected}）`)
    registeredNumbers.push(...submitted.registeredIssues.map((r) => r.number))
  }
  issues = registeredNumbers.map((number) => {
    const [row] = db.select().from(issue).where(eq(issue.number, number)).limit(1).all()
    if (!row) throw new Error(`问题 ${number} 不存在`)
    return row
  })
  const sortedIds = sortedIssues().map((r) => r.id)
  ;(Object.keys(ISSUE_IDS) as (keyof typeof ISSUE_IDS)[]).forEach((key, index) => {
    ISSUE_IDS[key] = sortedIds[index]!
  })
}, 300_000)

/** 来源快照的宽松解析（读 nature（来源性质）判 RP（建议措施）——观察项类别由此而来） */
function isRpItem(item: typeof assessment.$inferSelect): boolean {
  try {
    const parsed = JSON.parse(item.sourceSnapshotJson ?? '{}') as { nature?: string | null }
    return parsed.nature === 'RP'
  } catch {
    return false
  }
}

// ---------- 夹具：每个用例前把六条问题重置到基线、清预警侧的通知行与问题名下事件 ----------

/** 直接写期限列构造档位（数据准备——期限落值链路在工单 03 测试已覆盖，本文件测的是对 due_on 现值的推导） */
function setDue(issueId: number, dueOn: string | null) {
  db.update(issue).set({ dueOn }).where(eq(issue.id, issueId)).run()
}

/** 六条问题按标识升序（夹具与断言的稳定顺序） */
const sortedIssues = () => [...issues].sort((a, z) => a.id - z.id)

/** 六条问题的稳定标识（beforeAll 装好数据后赋值；i1—i6 按问题标识升序） */
const ISSUE_IDS = { i1: 0, i2: 0, i3: 0, i4: 0, i5: 0, i6: 0 } as { i1: number; i2: number; i3: number; i4: number; i5: number; i6: number }

beforeEach(() => {
  for (const row of sortedIssues()) {
    db.update(issue).set({
      dueOn: null,
      status: 'awaiting_confirmation',
      ledgerStatus: 'registered',
      closedAt: null,
      responsiblePersonId: SHI.id, // D7 收件人口径测试各自改；基线回整改责任人＝史国向
    }).where(eq(issue.id, row.id)).run()
  }
  db.delete(notification).run()
  db.delete(businessEvent).where(eq(businessEvent.objectType, 'issue')).run()
})

/** 预警侧通知行（对象类型 issue 的全部行） */
const issueNotifications = () => db.select().from(notification).where(eq(notification.objectType, 'issue')).all()
/** 问题名下业务事件（按发生顺序） */
const issueEvents = (issueId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, issueId)))
    .orderBy(asc(businessEvent.id)).all()

/** 六档基线（每个档位各一条：临期 5 日/临期 2 日/到期当天/普通逾期/升级 3 日/升级 7 日） */
function assignSixTiers() {
  setDue(ISSUE_IDS.i1, '2026-12-02') // 剩 5 天 → 临期 5 日档
  setDue(ISSUE_IDS.i2, '2026-11-29') // 剩 2 天 → 临期 2 日档
  setDue(ISSUE_IDS.i3, '2026-11-27') // 剩 0 天 → 到期当天，命中 2 日档
  setDue(ISSUE_IDS.i4, '2026-11-26') // 逾期 1 天 → 普通逾期
  setDue(ISSUE_IDS.i5, '2026-11-24') // 逾期 3 天 → 升级 3 日档
  setDue(ISSUE_IDS.i6, '2026-11-20') // 逾期 7 天 → 升级 7 日档
}

// —————————————————————————————— 推导（只读、不回写） ——————————————————————————————

describe('工单 07：推导档位判定（deriveAlerts——「今天」固定 2026-11-27、消费种子整改两键）', () => {
  it('各档位全表：临期两档、到期当天命中最小档、普通逾期、升级两档——档位/天数/标注与排序逐行断言', () => {
    assignSixTiers()
    const view = deriveAlerts(db, NOW)
    // 配置回显：消费 notification_thresholds 的整改两键（种子演示值）
    expect(view.today).toBe('2026-11-27')
    expect(view.remindDays).toEqual([2, 5])
    expect(view.escalationDays).toEqual([3, 7])
    expect(view.rows.map((r) => r.issueId)).toEqual([
      ISSUE_IDS.i6, ISSUE_IDS.i5, ISSUE_IDS.i4, ISSUE_IDS.i3, ISSUE_IDS.i2, ISSUE_IDS.i1,
    ]) // 排序：升级两档按逾期天数降序 → 普通逾期 → 临期按剩余天数升序（最紧的前面）
    const byId = new Map(view.rows.map((r) => [r.issueId, r]))
    expect(byId.get(ISSUE_IDS.i1)).toMatchObject({
      kind: 'due_soon', windowDays: 5, escalationDays: null, daysLeft: 5, daysLate: null, levelLabel: '临期·5 日档',
    })
    expect(byId.get(ISSUE_IDS.i2)).toMatchObject({
      kind: 'due_soon', windowDays: 2, daysLeft: 2, levelLabel: '临期·2 日档',
    })
    expect(byId.get(ISSUE_IDS.i3)).toMatchObject({
      kind: 'due_soon', windowDays: 2, daysLeft: 0, levelLabel: '临期·2 日档', // 到期当天仍算临期（次日才是逾期）
    })
    expect(byId.get(ISSUE_IDS.i4)).toMatchObject({
      kind: 'overdue_normal', windowDays: null, escalationDays: null, daysLeft: null, daysLate: 1, levelLabel: '普通逾期',
    })
    expect(byId.get(ISSUE_IDS.i5)).toMatchObject({
      kind: 'overdue_escalated', escalationDays: 3, daysLate: 3, levelLabel: '逾期升级·3 日档',
    })
    expect(byId.get(ISSUE_IDS.i6)).toMatchObject({
      kind: 'overdue_escalated', escalationDays: 7, daysLate: 7, levelLabel: '逾期升级·7 日档',
    })
    expect(view.summary).toEqual({ dueSoon: 3, overdueNormal: 1, overdueEscalated: 2, total: 6 })
    // 行里带展示字段（责任部门/责任人/办理状态——预警页分级列表直接消费）
    expect(byId.get(ISSUE_IDS.i1)).toMatchObject({
      departmentId: issues[0]!.departmentId, responsiblePersonId: SHI.id, responsiblePersonName: shi.displayName,
      discoveredById: SHI.id, discoveredByName: shi.displayName, statusLabel: '待确认',
      categoryLabel: '发现项', // ORG（组织）1.1 的强制标准项入账即发现项
    })
    expect(byId.get(ISSUE_IDS.i1)!.departmentName).toBeTruthy()
  })

  it('对象口径：期限未算（due_on 空）、已关闭、已撤销的问题不参与', () => {
    setDue(ISSUE_IDS.i1, null) // 期限未算（确认单未生效的常态）
    setDue(ISSUE_IDS.i2, '2026-11-29')
    setDue(ISSUE_IDS.i3, '2026-11-24')
    db.update(issue).set({ status: 'closed', closedAt: NOW }).where(eq(issue.id, ISSUE_IDS.i4)).run()
    db.update(issue).set({ dueOn: '2026-11-24', ledgerStatus: 'withdrawn', status: 'withdrawn' }).where(eq(issue.id, ISSUE_IDS.i5)).run()
    setDue(ISSUE_IDS.i6, '2026-11-20')
    const view = deriveAlerts(db, NOW)
    expect(view.rows.map((r) => r.issueId).sort((a, z) => a - z)).toEqual([ISSUE_IDS.i2, ISSUE_IDS.i3, ISSUE_IDS.i6])
  })

  it('不在预警窗：距期限超过最外档（剩 6 天）不派生行', () => {
    setDue(ISSUE_IDS.i1, '2026-12-03') // 剩 6 天 > 最外档 5
    const view = deriveAlerts(db, NOW)
    expect(view.rows).toEqual([])
    expect(view.summary).toEqual({ dueSoon: 0, overdueNormal: 0, overdueEscalated: 0, total: 0 })
  })

  it('中间边界（R18（第 18 轮）存疑③补测）：逾期 6 天越过 3 日档未到 7 日档——恒挂 3 日升级档', () => {
    setDue(ISSUE_IDS.i1, '2026-11-21') // 逾期 6 天
    const view = deriveAlerts(db, NOW)
    const row = view.rows.find((r) => r.issueId === ISSUE_IDS.i1)
    expect(row?.kind).toBe('overdue_escalated')
    expect(row?.escalationDays).toBe(3)
    expect(row?.daysLate).toBe(6)
  })

  it('推导不回写：deriveAlerts＋syncNotifications 跑前后六条问题整行逐字节不变（domain-003 同款）', () => {
    assignSixTiers()
    db.update(issue).set({ responsiblePersonId: zhang.id }).where(eq(issue.id, ISSUE_IDS.i5)).run() // 升级档双收件人也开着
    const before = db.select().from(issue).orderBy(asc(issue.id)).all().map((r) => ({ ...r }))
    const view = deriveAlerts(db, NOW)
    const sync = syncNotifications(db, view, NOW)
    expect(sync.notificationsCreated).toBeGreaterThan(0) // 确实写了通知行与事件（下一组用例细断言）
    expect(sync.eventsCreated).toBe(3) // 普通逾期 1 条＋升级两档各 1 条
    const after = db.select().from(issue).orderBy(asc(issue.id)).all().map((r) => ({ ...r }))
    expect(after).toEqual(before) // issue 无任何列被写
  })
})

// —————————————————————————————— 通知行（幂等与收件人口径——D7） ——————————————————————————————

describe('工单 07：通知行（syncNotifications——临期通知责任人、逾期升级通知责任人＋原发现审计员）', () => {
  it('临期通知整改责任人：一行、事件键带问题标识与档位、对象类型 issue、分类临期', () => {
    setDue(ISSUE_IDS.i2, '2026-11-29') // 临期 2 日档
    const view = deriveAlerts(db, NOW)
    syncNotifications(db, view, NOW)
    const rows = issueNotifications()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      recipientId: SHI.id, // 整改责任人
      eventKey: `issue.alert.due_soon.${ISSUE_IDS.i2}.2`,
      category: '临期', urgency: 'normal',
      objectType: 'issue', objectId: ISSUE_IDS.i2,
    })
    expect(rows[0]!.title).toMatch(/距期限还有 2 天/)
    expect(rows[0]!.content).toContain('2026-11-29') // 通知文案带当前期限（站内行自足可读）
  })

  it('逾期升级通知整改责任人＋原发现审计员（D7）：两条通知行、事件键带升级档；责任人与审计员同一人时只记一条', () => {
    db.update(issue).set({ responsiblePersonId: zhang.id }).where(eq(issue.id, ISSUE_IDS.i5)).run() // 责任人≠原发现审计员
    db.update(issue).set({ responsiblePersonId: SHI.id }).where(eq(issue.id, ISSUE_IDS.i6)).run() // 同一人
    setDue(ISSUE_IDS.i5, '2026-11-24') // 升级 3 日档
    setDue(ISSUE_IDS.i6, '2026-11-20') // 升级 7 日档
    const view = deriveAlerts(db, NOW)
    syncNotifications(db, view, NOW)
    const rows = issueNotifications().sort((a, z) => a.eventKey.localeCompare(z.eventKey))
    expect(rows).toHaveLength(3) // i5 两条（责任人＋审计员）＋i6 一条（同一人不重复）
    const i5Rows = rows.filter((r) => r.eventKey.startsWith(`issue.alert.overdue.${ISSUE_IDS.i5}.`))
    expect(i5Rows.map((r) => r.recipientId).sort((a, z) => a - z)).toEqual([SHI.id, zhang.id].sort((a, z) => a - z))
    expect(i5Rows.every((r) => r.eventKey === `issue.alert.overdue.${ISSUE_IDS.i5}.3`)).toBe(true)
    expect(i5Rows.every((r) => r.category === '逾期' && r.urgency === 'high')).toBe(true)
    expect(rows.filter((r) => r.eventKey === `issue.alert.overdue.${ISSUE_IDS.i6}.7`)).toHaveLength(1)
  })

  it('普通逾期不写通知行（规格只列临期与逾期升级两口径）、只记逾期事件', () => {
    setDue(ISSUE_IDS.i4, '2026-11-26') // 普通逾期
    const view = deriveAlerts(db, NOW)
    const sync = syncNotifications(db, view, NOW)
    expect(issueNotifications()).toEqual([])
    expect(sync.notificationsCreated).toBe(0)
    expect(sync.eventsCreated).toBe(1)
    expect(issueEvents(ISSUE_IDS.i4)).toHaveLength(1)
  })

  it('两次打开只一行（幂等）：重复「现算＋同步」通知行数与事件数不变——uq_notification_event 与 dedupKey 兜底', () => {
    assignSixTiers()
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    const rowsAfterFirst = issueNotifications()
    const eventsAfterFirst = db.select().from(businessEvent).where(eq(businessEvent.objectType, 'issue')).all()
    expect(rowsAfterFirst.length).toBe(5) // 临期三条＋升级两档双收件人（i5/i6 责任人与审计员同为史国向各一条）
    expect(eventsAfterFirst.length).toBe(3) // 普通逾期 1＋升级两档各 1
    syncNotifications(db, deriveAlerts(db, NOW), NOW) // 第二次打开（同一天）
    expect(issueNotifications()).toHaveLength(rowsAfterFirst.length)
    expect(db.select().from(businessEvent).where(eq(businessEvent.objectType, 'issue')).all()).toHaveLength(eventsAfterFirst.length)
    // 第二次的落库结果里新建数为零（被幂等跳过）
    const second = syncNotifications(db, deriveAlerts(db, NOW), NOW)
    expect(second.notificationsCreated).toBe(0)
    expect(second.eventsCreated).toBe(0)
  })

  it('档位变化才是新事件键：临期 5 日档收窄到 2 日档给同一收件人再建一行（两行并存）', () => {
    setDue(ISSUE_IDS.i1, '2026-12-02') // 5 日档
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    setDue(ISSUE_IDS.i1, '2026-11-29') // 收窄到 2 日档（「今天」不变）
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    const keys = issueNotifications().map((r) => r.eventKey)
    expect(keys).toContain(`issue.alert.due_soon.${ISSUE_IDS.i1}.5`)
    expect(keys).toContain(`issue.alert.due_soon.${ISSUE_IDS.i1}.2`)
    expect(issueNotifications()).toHaveLength(2)
  })
})

// —————————————————————————————— 逾期业务事件（dedupKey 幂等） ——————————————————————————————

describe('工单 07：逾期业务事件（对象类型 issue、操作者＝系统预警——dedupKey 同档不重复、升档新事件）', () => {
  it('逾期首次出现记 overdue_detected：同档再算不重复（逾期 1 天与 2 天都未越阈值，只有一条）', () => {
    setDue(ISSUE_IDS.i4, '2026-11-26') // 逾期 1 天
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    setDue(ISSUE_IDS.i4, '2026-11-25') // 逾期 2 天（同档：未越 3 日阈值）
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    const events = issueEvents(ISSUE_IDS.i4)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      action: 'overdue_detected',
      dedupKey: `issue.overdue.${ISSUE_IDS.i4}.normal`,
      actorId: null, // 无人工操作者——系统预警推导
      state: 'completed',
    })
    expect(events[0]!.actorSnapshotJson).toContain('系统预警')
  })

  it('升档新事件：3 日档记 overdue_escalated、越过 7 日再记一条；快照带已通知收件人清单（已通知状态在事件里可查）', () => {
    db.update(issue).set({ responsiblePersonId: zhang.id }).where(eq(issue.id, ISSUE_IDS.i5)).run()
    setDue(ISSUE_IDS.i5, '2026-11-24') // 逾期 3 天 → 升级 3 日档
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    setDue(ISSUE_IDS.i5, '2026-11-20') // 逾期 7 天 → 升级 7 日档（通知行也换事件键）
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    setDue(ISSUE_IDS.i5, '2026-11-19') // 逾期 8 天（同在 7 日档）
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    const events = issueEvents(ISSUE_IDS.i5)
    expect(events.map((e) => [e.action, e.dedupKey])).toEqual([
      ['overdue_escalated', `issue.overdue.${ISSUE_IDS.i5}.escalated.3`],
      ['overdue_escalated', `issue.overdue.${ISSUE_IDS.i5}.escalated.7`],
    ])
    // 已通知状态在事件里可查：升级 7 日档的事件快照带双收件人（责任人＝张志明＋原发现审计员＝史国向）
    const escalated7 = events[1]!
    const snapshot = JSON.parse(escalated7.contentSnapshotJson!) as {
      notified: { userId: number; role: string; notified: boolean }[]
      daysLate: number
    }
    expect(snapshot.daysLate).toBe(7)
    expect(snapshot.notified.map((n) => n.role).sort()).toEqual(['discoverer', 'responsible'])
    expect(snapshot.notified.every((n) => n.notified)).toBe(true)
  })

  it('首次直接出现在升级档的问题只记升级事件（它的首次出现就是升级，如实记、不补普通档事件）', () => {
    setDue(ISSUE_IDS.i6, '2026-11-20') // 逾期 7 天（跳过普通与 3 日档——预警页从未打开过的情形）
    syncNotifications(db, deriveAlerts(db, NOW), NOW)
    const events = issueEvents(ISSUE_IDS.i6)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ action: 'overdue_escalated', dedupKey: `issue.overdue.${ISSUE_IDS.i6}.escalated.7` })
  })
})

// —————————————————————————————— 催办（单项/批量——D7：催办通知整改责任人） ——————————————————————————————

describe('工单 07：催办（remindIssue/remindIssues——通知行只给整改责任人并记事件）', () => {
  it('单项催办（临期）：通知行给整改责任人、事件键按问题＋日期、记 reminded 事件（操作者＝催办人）', () => {
    setDue(ISSUE_IDS.i2, '2026-11-29')
    const outcome = remindIssue(db, ACTOR, ISSUE_IDS.i2, NOW)
    expect(outcome).toMatchObject({
      issueId: ISSUE_IDS.i2, kind: 'due_soon', levelLabel: '临期·2 日档', notifiedCount: 1, skippedCount: 0,
    })
    const rows = issueNotifications()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      recipientId: SHI.id,
      eventKey: `issue.remind.${ISSUE_IDS.i2}.2026-11-27`,
      category: '临期', urgency: 'normal',
    })
    const [event] = issueEvents(ISSUE_IDS.i2)
    expect(event).toMatchObject({ action: 'reminded', actorId: ACTOR.id, dedupKey: null })
  })

  it('单项催办（逾期升级档）：只通知整改责任人（催办口径——不给原发现审计员，D7 收件人不配置化）', () => {
    db.update(issue).set({ responsiblePersonId: zhang.id }).where(eq(issue.id, ISSUE_IDS.i5)).run()
    setDue(ISSUE_IDS.i5, '2026-11-24')
    const outcome = remindIssue(db, ACTOR, ISSUE_IDS.i5, NOW)
    expect(outcome.kind).toBe('overdue_escalated')
    expect(outcome.recipients).toHaveLength(1)
    expect(outcome.recipients[0]).toMatchObject({ userId: zhang.id, role: 'responsible' })
    const rows = issueNotifications()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.recipientId).toBe(zhang.id)
  })

  it('同日重复催办：通知行不重复建（uq_notification_event 兜底）、调用仍成功、事件再记一条', () => {
    setDue(ISSUE_IDS.i2, '2026-11-29')
    remindIssue(db, ACTOR, ISSUE_IDS.i2, NOW)
    const again = remindIssue(db, ACTOR, ISSUE_IDS.i2, NOW)
    expect(again.notifiedCount).toBe(0)
    expect(again.skippedCount).toBe(1)
    expect(issueNotifications()).toHaveLength(1)
    expect(issueEvents(ISSUE_IDS.i2).filter((e) => e.action === 'reminded')).toHaveLength(2)
  })

  it('批量催办（临期与逾期混合）：一次写多行通知＋每问题一条事件；标识清单自动去重', () => {
    setDue(ISSUE_IDS.i2, '2026-11-29')
    setDue(ISSUE_IDS.i4, '2026-11-26')
    setDue(ISSUE_IDS.i6, '2026-11-20')
    const outcomes = remindIssues(db, ACTOR, [ISSUE_IDS.i2, ISSUE_IDS.i4, ISSUE_IDS.i6, ISSUE_IDS.i2], NOW)
    expect(outcomes.map((o) => o.issueId)).toEqual([ISSUE_IDS.i2, ISSUE_IDS.i4, ISSUE_IDS.i6])
    expect(outcomes.every((o) => o.notifiedCount === 1)).toBe(true)
    expect(issueNotifications().map((r) => r.eventKey).sort()).toEqual([
      `issue.remind.${ISSUE_IDS.i2}.2026-11-27`,
      `issue.remind.${ISSUE_IDS.i4}.2026-11-27`,
      `issue.remind.${ISSUE_IDS.i6}.2026-11-27`,
    ].sort())
    for (const id of [ISSUE_IDS.i2, ISSUE_IDS.i4, ISSUE_IDS.i6]) {
      expect(issueEvents(id).filter((e) => e.action === 'reminded')).toHaveLength(1)
    }
  })

  it('批量整批拒绝：清单里混入不在预警窗的对象时全部不落库、原因点名该问题', () => {
    setDue(ISSUE_IDS.i2, '2026-11-29')
    setDue(ISSUE_IDS.i1, '2026-12-15') // 距 18 天：不在预警窗
    expect(() => remindIssues(db, ACTOR, [ISSUE_IDS.i2, ISSUE_IDS.i1], NOW)).toThrow(/尚未临期/)
    expect(issueNotifications()).toEqual([]) // 全有或全无——合规的 i2 也没有落库
    expect(issueEvents(ISSUE_IDS.i2).filter((e) => e.action === 'reminded')).toEqual([])
  })

  it('非预警对象催办被拒：期限未算/已关闭/已撤销/不在预警窗各给可读原因；找不到 404、标识不合法 400、清单缺失拒绝', () => {
    setDue(ISSUE_IDS.i1, '2026-12-15')
    setDue(ISSUE_IDS.i2, '2026-11-26')
    setDue(ISSUE_IDS.i3, '2026-11-26')
    expect(() => remindIssue(db, ACTOR, ISSUE_IDS.i4, NOW)).toThrow(/还没有期限/) // due_on 空（确认单未生效的常态）
    db.update(issue).set({ status: 'closed', closedAt: NOW }).where(eq(issue.id, ISSUE_IDS.i2)).run()
    expect(() => remindIssue(db, ACTOR, ISSUE_IDS.i2, NOW)).toThrow(/已关闭/)
    db.update(issue).set({ ledgerStatus: 'withdrawn', status: 'withdrawn' }).where(eq(issue.id, ISSUE_IDS.i3)).run()
    expect(() => remindIssue(db, ACTOR, ISSUE_IDS.i3, NOW)).toThrow(/已受控撤销/)
    expect(() => remindIssue(db, ACTOR, ISSUE_IDS.i1, NOW)).toThrow(/尚未临期/)
    expect(() => remindIssue(db, ACTOR, 999999, NOW)).toThrow(AlertNotFound)
    expect(() => remindIssue(db, ACTOR, 0, NOW)).toThrow(AlertRejected)
    expect(() => remindIssues(db, ACTOR, [], NOW)).toThrow(AlertRejected)
    expect(() => remindIssues(db, ACTOR, undefined, NOW)).toThrow(AlertRejected)
    expect(() => remindIssues(db, ACTOR, ['x'], NOW)).toThrow(/正整数/)
    expect(issueNotifications()).toEqual([])
  })
})
