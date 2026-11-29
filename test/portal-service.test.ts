// 我的工作台与通知中心的服务层测试（M4（里程碑 4，报告）工单 07——M2（里程碑 2，计划与执行）D19
// 「只写数据」的兑现位）。覆盖票面验收里服务层各条：
// - 待办两类（D7）：八类环节（计划审批、检查单审批、检查实施〔下发〕、评估复核、确认单核对、根因审批、
//   延期审批、报告审核）各一条待办逐类断言（环节、来源编号、责任单位、期限、状态与办理入口）；
//   角色待办对持码者（演示管理员持 report.review／checklist.custom.approve）可见、无码者（审计员）不可见
//   ——含 M1（里程碑 1，检查单）检查单审批事件的快照回退（快照写在版本行上——事件本身不带）；
// - 数量与标记（PORTAL-03）：待办/逾期/临期计数；逾期临期标记按「今天」传参固定日期钉住——任务侧
//   （scheduled_date）用 taskDueRemindDays 最外档（7 日）、整改侧（issue.due_on／延期申请新期限）用
//   rectificationDueRemindDays 最外档（5 日）；
// - 同步（PORTAL-05）：复核办结后待办消失（提交待办随办理置完成）；重复调用不重复（同一事件只一行）；
// - 直达（PORTAL-04）：每条待办带办理入口路由（断言路由存在——returnUrl 由页面拼）；
// - 已办（PORTAL-08）：只含本人动作（A 的已办不含 B 的提交事件）、带时间与结果；
// - 通知（PORTAL-07）：列表档位（未读/全部）、分类筛选与分页、未读数；逐条已读只动 read_at——业务行
//   （business_event／issue）逐字节不变（断言）；已读的再点不重写首次已读时间；全部已读后未读归零；
//   他人通知 404（PortalNotFound）、坏标识 400（PortalRejected）；
// - 近期与进度（PORTAL-06）：本人相关近期任务（任务成员或实例负责人、未来窗内未提交）；实施进度与
//   M2（里程碑 2，计划与执行）推导函数直连一致（completionRate／completionRateByEntry——RULE-04：
//   进度不因整改未关闭扣减，构造的未关闭问题在场也不影响等值）；
// - 筛选校验：坏环节／坏页码给可读拒绝。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m4-portal.db 与存档目录 data/test-m4-portal-uploads（先清
// 旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），不触碰真实开发库
// data/audit.db 一族文件与真实存档 data/uploads；结束时比对前后状态（真实数据守卫）。
// 数据准备照 M2／M3（里程碑 2／3）测试的下发与确认单写法（test/helpers/report-test-chain.ts 的建链助手）：
// 发布真实 ORG（组织）分册 → 标准检查单 → 年度批次 → 审批发布 → 任务（组长＝张志明、负责人＝史国向）
// → 排期（四行计划执行日分别取「过去／未来窗内／未来窗内／窗外」四种）→ 下发 → 填写与提交（ORG 1.5
// 两个不符合项带草稿问题 → 正式入账）→ 确认单（一份走完生效进根因＋延期、一份停在核对中）→ AR（审计
// 报告）提交审核。两处直改构造记工单 Comments：任务状态转 completed（AR 起草门槛，沿工单 05 测试先例）、
// 问题 due_on 直改钉逾期标记（期限三列一经落值不改写——服务没有改写入口）。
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
  auditItem, auditReport, businessEvent, checklist, issue, notification, planChecklist, standardVersion,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry,
} from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { submit, review } from '../server/utils/submission-service'
import { createChecklist, saveDraftVersion, submitVersion } from '../server/utils/custom-checklist-service'
import {
  checkConfirmation, createConfirmation, signConfirmation, submitConfirmation,
} from '../server/utils/confirmation-service'
import { saveAnalysis, submitRootCause } from '../server/utils/root-cause-service'
import { request as requestExtension } from '../server/utils/extension-service'
import { createReportTemplate, publishReportTemplate } from '../server/utils/report-template-service'
import { createArDraft, submitArReview } from '../server/utils/ar-report-service'
import { completionRate, completionRateByEntry } from '../server/utils/plan-derivation'
import {
  PortalNotFound, PortalRejected, listDone, listNotifications, listTodos, listUpcoming, markAllRead,
  markRead, normalizeTodoFilter, unreadCount, workbenchSummary,
} from '../server/utils/portal-service'
import { createTestIsolation } from './helpers/test-isolation'
import { createReportTestChain } from './helpers/report-test-chain'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m4-portal.db'
const UPLOADS = 'data/test-m4-portal-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'

// 测试隔离辅助（白名单前缀 data/test-m4-portal）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-portal')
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

// ---------- 固定时点与操作人 ----------

const CHAIN_NOW = '2027-03-01T08:00:00.000Z' // 建链时刻（批次、任务、下发）
const FILL_NOW = '2027-03-12T08:00:00.000Z' // 填写与提交时刻
const CONFIRM_NOW = '2027-03-14T08:00:00.000Z' // 确认单与根因、延期时刻
const AR_NOW = '2027-03-14T09:00:00.000Z' // AR（审计报告）起草与提交时刻
const TODAY_NOW = '2027-03-15T08:00:00.000Z' // 门户查询的「今天」（2027-03-15——固定日期钉逾期临期档）
const TODAY = '2027-03-15'

// 操作人：演示管理员（持全部报告侧＋审批侧权限码——角色待办的持码者）＋两名审计员
//（史国向＝实例负责人／发现审计员／确认单编制；张志明＝任务组长——评估复核的待办落点）
const { adminId, ACTOR, SHI, ZHANG, unitNJ, itemRow, executionOfRow, issueOf, fillExecution } =
  createReportTestChain(db, { now: CHAIN_NOW, siteCode: 'NJFGS' })

// ---------- 数据准备：一条覆盖八类环节的链 ----------

const ids = {
  customChecklist: 0,
  batch1: 0, batch2: 0, entry1: 0, entry2: 0,
  task1: 0,
  row11: 0, row15: 0, row31: 0, row32: 0, // entry1 的四张预挂行（计划执行日：过去／窗内／窗内／窗外）
  ex11: 0, ex15: 0, ex31: 0, ex32: 0,
  issueA: 0, issueB: 0, // ORG 1.5 的两个不符合项：A 走到根因＋延期；B 停在确认单核对中
  arReport: 0,
  noticeIds: [] as number[], // 直插的补充通知行（分页与筛选用）
}

beforeAll(async () => {
  // 1) 发布真实 ORG（组织）分册 → 77 条款 → 22 张标准检查单
  const out = await importDocx('ism-org-en.docx', readFileSync(join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, CHAIN_NOW).created).toBe(22)

  // 2) 自制检查单：提交审批后停住（检查单审批环节的待办——事件快照在版本行上的 M1 先例形态）
  const libItemId = (code: string) => {
    const [row] = db.select({ id: auditItem.id }).from(auditItem)
      .where(and(eq(auditItem.code, code), eq(auditItem.versionCode, 'Ed18R1'))).limit(1).all()
    if (!row) throw new Error(`条款 ${code} 不存在`)
    return row.id
  }
  const custom = createChecklist(db, ACTOR, { name: '门户用例自制单' }, CHAIN_NOW)
  saveDraftVersion(db, ACTOR, custom.checklistId, 1, {
    name: '门户用例自制单',
    items: [{ sourceType: 'standard', standardItemId: libItemId('ORG 3.1.1'), checkInstruction: '对照手册原文。' }],
  }, CHAIN_NOW)
  submitVersion(db, ACTOR, custom.checklistId, 1, CHAIN_NOW)
  ids.customChecklist = custom.checklistId

  // 3) 年度批次一（四行预挂——走完整链到下发）＋批次二（提交审批后停住——计划审批环节的待办）
  const checklistIdOf = (code: string) => {
    const [row] = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()
    if (!row) throw new Error(`检查单 ${code} 不存在`)
    return row.id
  }
  ids.batch1 = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（门户用例一）' }, CHAIN_NOW).batchId
  ids.entry1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId: ids.batch1, name: '2027 审计（门户用例一）', auditedUnitId: unitNJ,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: ZHANG.id, background: '计划背景（门户用例一）：年度例行安排。',
  }, CHAIN_NOW).entryId
  setPlanChecklists(db, ACTOR, ids.entry1, [
    { checklistId: checklistIdOf('ORG 1.1') }, { checklistId: checklistIdOf('ORG 1.5') },
    { checklistId: checklistIdOf('ORG 3.1') }, { checklistId: checklistIdOf('ORG 3.2') },
  ], CHAIN_NOW)
  submitBatch(db, ACTOR, ids.batch1, CHAIN_NOW)
  reviewBatch(db, ACTOR, ids.batch1, { decision: 'approve' }, CHAIN_NOW)
  publishPlanBatch(db, ACTOR, ids.batch1, CHAIN_NOW)

  ids.batch2 = createBatch(db, ACTOR, { planYear: 2028, name: '2028 年度审计计划（门户用例二——停审批）' }, CHAIN_NOW).batchId
  ids.entry2 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId: ids.batch2, name: '2028 审计（门户用例二）', auditedUnitId: unitNJ,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2028-03', plannedMonthUntil: '2028-03',
    proposedLeaderId: ZHANG.id, background: '计划背景（门户用例二）：审批停住留待办。',
  }, CHAIN_NOW).entryId
  setPlanChecklists(db, ACTOR, ids.entry2, [{ checklistId: checklistIdOf('ORG 3.2') }], CHAIN_NOW)
  submitBatch(db, ACTOR, ids.batch2, CHAIN_NOW) // 提交后停住——计划审批待办（assignedTo＝审批人）

  // 4) 任务与排期：组长＝张志明；四行的计划执行日分别取「过去／窗内／窗内／窗外」（查询日 2027-03-15）
  ids.task1 = ensureTask(db, ACTOR, ids.entry1, CHAIN_NOW).taskId
  setMembers(db, ACTOR, ids.task1, [SHI.id, ZHANG.id], CHAIN_NOW)
  const rows = db.select().from(planChecklist).where(eq(planChecklist.planEntryId, ids.entry1)).orderBy(planChecklist.id).all()
  ;[ids.row11, ids.row15, ids.row31, ids.row32] = rows.map((r) => r.id)
  for (const rowId of [ids.row11, ids.row15, ids.row31, ids.row32]) assignOwner(db, ACTOR, ids.task1, rowId, SHI.id, CHAIN_NOW)
  updateSchedule(db, ACTOR, ids.task1, {
    dates: {
      [ids.row11]: '2027-03-08', // 过去 7 天——逾期标记
      [ids.row15]: '2027-03-18', // 未来 3 天——临期（任务窗最外档 7 日内）
      [ids.row31]: '2027-03-20', // 未来 5 天——临期＋近期安排
      [ids.row32]: '2027-04-05', // 未来 21 天——窗外不标记、不进近期安排
    },
  }, CHAIN_NOW)
  dispatch(db, ACTOR, ids.task1, rows.map((r) => r.id), CHAIN_NOW) // 每行一条 dispatched 待办（负责人＝史国向）
  ids.ex11 = executionOfRow(ids.row11).id
  ids.ex15 = executionOfRow(ids.row15).id
  ids.ex31 = executionOfRow(ids.row31).id
  ids.ex32 = executionOfRow(ids.row32).id

  // 5) ORG 1.5 填写并提交（两个不符合项带草稿问题→正式入账）；其余三张不提交（下发待办留置）
  fillExecution(ids.ex15, SHI, {
    defaultDate: '2027-03-11',
    perKey: {
      'S:ORG 1.5.1': { conclusion: 'neither', draft: true },
      'S:ORG 1.5.2': { conclusion: 'neither', draft: true },
    },
  })
  submit(db, SHI, ids.ex15, FILL_NOW) // 提交待办（评估复核）落给组长张志明；1.5 的下发待办随提交办结

  // 6) 问题 A：确认单走完生效（期限按工作日历落值）→ 直改 due_on 钉「2027-03-10」（逾期 5 天——服务无
  //    改写入口，直改构造记工单 Comments）→ 根因提交审批＋延期申请（新期限 2027-03-17——临期）
  ids.issueA = issueOf(itemRow(ids.ex15, 'S:ORG 1.5.1').id).id
  createConfirmation(db, ACTOR, ids.issueA, CONFIRM_NOW)
  submitConfirmation(db, ACTOR, ids.issueA, CONFIRM_NOW) // 确认单核对待办（落点＝同树持码第一人＝演示管理员）
  checkConfirmation(db, ACTOR, ids.issueA, { decision: 'pass' }, CONFIRM_NOW)
  signConfirmation(db, ACTOR, ids.issueA, { comment: '同意生效。' }, CONFIRM_NOW)
  sqlite.prepare('update issue set due_on = ? where id = ?').run('2027-03-10', ids.issueA)
  saveAnalysis(db, ACTOR, ids.issueA, {
    method: 'five_why', process: '逐问分析（门户用例）。', analyst: '演示管理员',
    causes: [{ description: '制度未覆盖该场景', basis: '手册现行版本无对应条款' }],
  }, CONFIRM_NOW)
  submitRootCause(db, ACTOR, ids.issueA, CONFIRM_NOW) // 根因审批待办（落点＝rectify.approve 持码同树第一人）
  requestExtension(db, ACTOR, ids.issueA, { requestedDueOn: '2027-03-17', reason: '备件采购周期延长，申请顺延。' }, CONFIRM_NOW)

  // 7) 问题 B：确认单提交核对后停住（确认单核对环节的待办留存）
  ids.issueB = issueOf(itemRow(ids.ex15, 'S:ORG 1.5.2').id).id
  createConfirmation(db, ACTOR, ids.issueB, CONFIRM_NOW)
  submitConfirmation(db, ACTOR, ids.issueB, CONFIRM_NOW)

  // 8) AR（审计报告）：任务直改 completed（起草门槛——沿工单 05 测试先例）→ 起草 → 提交审核
  //   （角色待办：assigned_to 空＋快照节点权限 report.review；并给持码者写站内通知行）
  sqlite.prepare("update audit_task set status = 'completed' where id = ?").run(ids.task1)
  const template = createReportTemplate(db, ACTOR, { reportType: 'task', name: '门户用例任务报告模板' }, CHAIN_NOW)
  publishReportTemplate(db, ACTOR, template.templateId, CHAIN_NOW)
  ids.arReport = createArDraft(db, ACTOR, { taskId: ids.task1, templateId: template.templateId }, AR_NOW).reportId
  submitArReview(db, ACTOR, ids.arReport, AR_NOW)

  // 9) 补充通知行（分页、分类筛选与已读断言用——对象类型取四类登记路由各一，另两行给史国向做隔离断言）
  const insertNotice = (n: {
    recipientId: number; eventKey: string; category: string; urgency: string
    objectType: string; objectId: number; readAt?: string
  }) => {
    const result = db.insert(notification).values({
      recipientId: n.recipientId, eventKey: n.eventKey, category: n.category, urgency: n.urgency,
      title: `门户用例通知（${n.category}）`, content: `门户用例通知内容：${n.eventKey}`,
      objectType: n.objectType, objectId: n.objectId, createdAt: '2027-03-14T10:00:00.000Z',
      readAt: n.readAt ?? null,
    }).returning({ id: notification.id }).all()
    ids.noticeIds.push(result[0]!.id)
  }
  insertNotice({ recipientId: adminId, eventKey: 'portal-test:assign:1', category: '分派', urgency: 'normal', objectType: 'audit_task', objectId: ids.task1 })
  insertNotice({ recipientId: adminId, eventKey: 'portal-test:due:1', category: '临期', urgency: 'normal', objectType: 'issue', objectId: ids.issueA })
  insertNotice({ recipientId: adminId, eventKey: 'portal-test:overdue:1', category: '逾期', urgency: 'high', objectType: 'issue', objectId: ids.issueA })
  insertNotice({ recipientId: adminId, eventKey: 'portal-test:read:1', category: '待办', urgency: 'normal', objectType: 'audit_task', objectId: ids.task1, readAt: '2027-03-14T12:00:00.000Z' })
  insertNotice({ recipientId: SHI.id, eventKey: 'portal-test:shi:1', category: '分派', urgency: 'normal', objectType: 'checklist_execution', objectId: ids.ex11 })
}, 300_000)

// ---------- 断言小助手 ----------

const todosOf = (userId: number) => listTodos(db, userId, TODAY_NOW, normalizeTodoFilter({ pageSize: 100 })).items
const findTodo = (userId: number, predicate: (row: ReturnType<typeof todosOf>[number]) => boolean) =>
  todosOf(userId).find(predicate)

// ———————————————— 待办：八类环节逐类断言（PORTAL-01/02） ————————————————

describe('待办两类（D7）：八类环节各一条待办逐类断言', () => {
  it('计划审批（audit_plan_batch 提交待办）：个人待办落审批人，展示来源编号与状态', () => {
    const row = findTodo(adminId, (r) => r.stage === 'plan_review')
    expect(row).toBeDefined()
    expect(row!.kind).toBe('personal')
    expect(row!.objectType).toBe('audit_plan_batch')
    expect(row!.sourceNumber).toMatch(/^PB-/) // 批次编号（numbering 种类码 PB——计划批次）
    expect(row!.statusLabel).toBe('审批中')
    expect(row!.route).toBe('/plans/annual-approval') // 审批中的批次直达「计划审批」页签（2026-11-30 年度计划按原型拆页签）
    expect(row!.title).toContain('2028')
  })

  it('检查单审批（checklist 提交待办）：角色待办——快照回退读版本行（M1 先例形态），持 checklist.custom.approve 者可见', () => {
    const row = findTodo(adminId, (r) => r.stage === 'checklist_review' && r.objectId === ids.customChecklist)
    expect(row).toBeDefined()
    expect(row!.kind).toBe('role') // 事件 assigned_to 空＋快照在版本行上——回退读版本快照后按持码归入角色待办
    expect(row!.sourceNumber).toBe(db.select({ code: checklist.code }).from(checklist).where(eq(checklist.id, ids.customChecklist)).all()[0]!.code)
    expect(row!.statusLabel).toBe('审批中')
    expect(row!.route).toBe('/items/custom-checklists')
  })

  it('检查实施（checklist_execution 下发待办）：个人待办落负责人，期限取计划执行日并标逾期/临期', () => {
    const rows = todosOf(SHI.id).filter((r) => r.stage === 'execution_dispatch')
    expect(rows).toHaveLength(3) // 1.1（逾期）、3.1（临期）、3.2（窗外）——1.5 已随提交办结
    const byObject = new Map(rows.map((r) => [r.objectId, r]))
    expect(byObject.get(ids.ex11)).toMatchObject({ dueMark: 'overdue', daysLeft: 7, statusLabel: '未开始' })
    expect(byObject.get(ids.ex31)).toMatchObject({ dueMark: 'due_soon', daysLeft: 5 })
    expect(byObject.get(ids.ex32)).toMatchObject({ dueMark: null, daysLeft: null, dueOn: '2027-04-05' })
    expect(byObject.get(ids.ex11)!.route).toBe(`/execution/assessment?id=${ids.ex11}`)
    expect(byObject.get(ids.ex11)!.unitName).toBe('南京分公司')
    expect(byObject.get(ids.ex11)!.sourceNumber).toBe('ORG 1.1')
  })

  it('评估复核（execution_submission 提交待办）：个人待办落任务组长（张志明），期限取实例计划执行日', () => {
    const row = findTodo(ZHANG.id, (r) => r.stage === 'submission_review')
    expect(row).toBeDefined()
    expect(row!.kind).toBe('personal')
    expect(row!.objectType).toBe('execution_submission')
    expect(row!.sourceNumber).toBe('ORG 1.5')
    expect(row!.dueOn).toBe('2027-03-18')
    expect(row!.dueMark).toBe('due_soon')
    expect(row!.route).toBe(`/execution/assessment?id=${ids.ex15}`)
  })

  it('确认单核对（problem_confirmation 提交待办）：个人待办落同树持码第一人，来源编号＝确认单编号', () => {
    const rows = todosOf(adminId).filter((r) => r.stage === 'confirmation_check')
    expect(rows).toHaveLength(1) // 问题 B 的确认单停核对中；问题 A 的已随核对办结
    const row = rows[0]!
    expect(row.kind).toBe('personal')
    expect(row.sourceNumber).toContain('CF') // 确认单编号（numbering〔编号样式配置〕的种类码 CF＝现场问题确认单）
    expect(row.statusLabel).toBe('待核对')
    expect(row.unitName).toBe('南京分公司')
    expect(row.route).toBe('/issues/rectify')
  })

  it('根因审批（issue 提交待办）：个人待办，期限取问题当前期限（整改窗）标逾期', () => {
    const row = findTodo(adminId, (r) => r.stage === 'root_approval' && r.objectId === ids.issueA)
    expect(row).toBeDefined()
    expect(row!.kind).toBe('personal')
    expect(row!.dueOn).toBe('2027-03-10')
    expect(row!.dueMark).toBe('overdue')
    expect(row!.daysLeft).toBe(5)
    expect(row!.statusLabel).toBe('待审批')
    expect(row!.route).toBe('/issues/rectify')
  })

  it('延期审批（extension_request 申请待办）：个人待办，期限取申请新期限（整改窗）标临期', () => {
    const row = findTodo(adminId, (r) => r.stage === 'extension_approval')
    expect(row).toBeDefined()
    expect(row!.kind).toBe('personal')
    expect(row!.dueOn).toBe('2027-03-17')
    expect(row!.dueMark).toBe('due_soon')
    expect(row!.daysLeft).toBe(2)
    expect(row!.title).toContain('延期申请')
    expect(row!.route).toBe('/issues/rectify')
  })

  it('报告审核（audit_report 提交待办）：角色待办（assigned_to 空＋快照节点权限 report.review），来源编号＝报告编号（name 列）', () => {
    const row = findTodo(adminId, (r) => r.stage === 'report_review' && r.objectId === ids.arReport)
    expect(row).toBeDefined()
    expect(row!.kind).toBe('role')
    expect(row!.statusLabel).toBe('审核中')
    expect(row!.route).toBe('/reports/ar')
    const report = db.select().from(auditReport).where(eq(auditReport.id, ids.arReport)).all()[0]!
    expect(row!.sourceNumber).toBe(report.name)
  })
})

// ———————————————— 角色待办可见性（D7）：持码可见、无码不可见 ————————————————

describe('角色待办：持码者可见、无码者不可见', () => {
  it('审计员（史国向、张志明）不持 report.review／checklist.custom.approve——看不到报告审核与检查单审批的角色待办', () => {
    for (const user of [SHI.id, ZHANG.id]) {
      const rows = todosOf(user)
      expect(rows.some((r) => r.stage === 'report_review')).toBe(false)
      expect(rows.some((r) => r.stage === 'checklist_review')).toBe(false)
      expect(rows.every((r) => r.kind === 'personal')).toBe(true)
    }
  })

  it('演示管理员持两码——两条角色待办都在（counts.role 口径）', () => {
    const result = listTodos(db, adminId, TODAY_NOW, normalizeTodoFilter({ pageSize: 100 }))
    expect(result.counts.role).toBe(2)
    expect(result.counts.personal).toBe(4) // 计划审批＋确认单核对＋根因审批＋延期审批
    expect(result.counts.total).toBe(6)
  })
})

// ———————————————— 数量、筛选与分页（PORTAL-03） ————————————————

describe('数量与筛选：待办/逾期/临期计数、环节/期限/关键词筛选、分页', () => {
  it('史国向的计数：3 条下发待办（1 逾期＋2 临期中 3.1 与 3.2 各一——3.2 窗外不计临期）', () => {
    const result = listTodos(db, SHI.id, TODAY_NOW, normalizeTodoFilter({}))
    expect(result.counts).toEqual({ total: 3, overdue: 1, dueSoon: 1, personal: 3, role: 0 })
  })

  it('环节筛选（stage=execution_dispatch）与期限筛选（due=overdue）', () => {
    const dispatchOnly = listTodos(db, SHI.id, TODAY_NOW, normalizeTodoFilter({ stage: 'execution_dispatch', pageSize: 100 }))
    expect(dispatchOnly.total).toBe(3)
    const overdueOnly = listTodos(db, SHI.id, TODAY_NOW, normalizeTodoFilter({ due: 'overdue', pageSize: 100 }))
    expect(overdueOnly.total).toBe(1)
    expect(overdueOnly.items[0]!.objectId).toBe(ids.ex11)
  })

  it('关键词筛选（编号／单位名）与分页（pageSize=2 第二页）', () => {
    const byCode = listTodos(db, SHI.id, TODAY_NOW, normalizeTodoFilter({ keyword: 'ORG 1.1', pageSize: 100 }))
    expect(byCode.total).toBe(1)
    const byUnit = listTodos(db, adminId, TODAY_NOW, normalizeTodoFilter({ keyword: '南京分公司', pageSize: 100 }))
    expect(byUnit.total).toBe(4) // 确认单核对＋根因审批＋延期审批＋报告审核（责任单位都是南京分公司）
    const paged = listTodos(db, adminId, TODAY_NOW, normalizeTodoFilter({ page: 2, pageSize: 2 }))
    expect(paged.total).toBe(6)
    expect(paged.items).toHaveLength(2)
    expect(paged.page).toBe(2)
  })

  it('坏环节与坏页码给可读拒绝（PortalRejected——接口层转 400）', () => {
    expect(() => normalizeTodoFilter({ stage: 'nonsense' })).toThrow(PortalRejected)
    expect(() => normalizeTodoFilter({ page: 0 })).toThrow(PortalRejected)
    expect(() => normalizeTodoFilter({ pageSize: 0 })).toThrow(PortalRejected)
  })
})

// ———————————————— 同步（PORTAL-05）：办结后消失、重复打开不重复 ————————————————

describe('同步：办结后待办消失、重复打开不重复', () => {
  it('评估复核办结后（组长审批通过）提交待办消失', () => {
    expect(todosOf(ZHANG.id).some((r) => r.stage === 'submission_review')).toBe(true)
    review(db, ZHANG, ids.ex15, { decision: 'approve' }, TODAY_NOW)
    expect(todosOf(ZHANG.id).some((r) => r.stage === 'submission_review')).toBe(false)
    expect(todosOf(ZHANG.id)).toHaveLength(0)
  })

  it('重复调用不重复（同一事件只一行—— eventId 去重口径）', () => {
    const first = listTodos(db, adminId, TODAY_NOW, normalizeTodoFilter({ pageSize: 100 }))
    const second = listTodos(db, adminId, TODAY_NOW, normalizeTodoFilter({ pageSize: 100 }))
    expect(second.total).toBe(first.total)
    expect(new Set(second.items.map((r) => r.eventId)).size).toBe(second.items.length)
    expect(workbenchSummary(db, adminId, TODAY_NOW).todos.total).toBe(first.total)
  })
})

// ———————————————— 按本人过滤（PORTAL-01：A 的待办不含 B 的） ————————————————

describe('按本人过滤：A 的待办不含 B 的', () => {
  it('史国向（负责人）与张志明（组长）的待办互不串、演示管理员的角色待办不落他人', () => {
    const shi = todosOf(SHI.id)
    const zhang = todosOf(ZHANG.id)
    const admin = todosOf(adminId)
    const shiIds = new Set(shi.map((r) => r.eventId))
    const zhangIds = new Set(zhang.map((r) => r.eventId))
    const adminIds = new Set(admin.map((r) => r.eventId))
    for (const id of zhangIds) expect(shiIds.has(id)).toBe(false)
    for (const id of shiIds) expect(zhangIds.has(id)).toBe(false)
    for (const id of adminIds) expect(shiIds.has(id)).toBe(false)
    expect(shi.every((r) => r.objectType === 'checklist_execution')).toBe(true)
  })
})

// ———————————————— 已办（PORTAL-08）：只含本人动作 ————————————————

describe('已办：本人办理动作＋时间、结果、来源；只含本人', () => {
  it('史国向的已办只含本人的提交动作（含时间与结果），不含他人事件', () => {
    const result = listDone(db, SHI.id, { page: 1, pageSize: 50 })
    expect(result.total).toBeGreaterThan(0)
    const actorIds = new Set(
      db.select().from(businessEvent).all().filter((e) => result.items.some((r) => r.eventId === e.id)).map((e) => e.actorId))
    expect(actorIds).toEqual(new Set([SHI.id])) // 行行对回事件——全部是本人动作
    const submitted = result.items.find((r) => r.objectType === 'execution_submission')
    expect(submitted).toBeDefined()
    expect(submitted!.actionLabel).toBe('提交')
    expect(submitted!.resultLabel).toBe('已办结')
    expect(submitted!.occurredAt).toBe(FILL_NOW)
    expect(submitted!.sourceNumber).toBe('ORG 1.5')
  })

  it('演示管理员的已办含审批与签认等动作；不含史国向的提交事件（A 的已办不含 B 的）', () => {
    const adminDone = listDone(db, adminId, { page: 1, pageSize: 100 })
    const shiEventIds = db.select({ id: businessEvent.id }).from(businessEvent)
      .where(eq(businessEvent.actorId, SHI.id)).all().map((r) => r.id)
    expect(adminDone.items.some((r) => shiEventIds.includes(r.eventId))).toBe(false)
    const labels = adminDone.items.map((r) => r.actionLabel)
    expect(labels).toContain('审批通过') // 批次审批
    expect(labels).toContain('签认生效') // 确认单签认
    expect(adminDone.items.every((r) => r.resultLabel === '已办结' || r.resultLabel === '已取消')).toBe(true)
  })

  it('已办分页：第二页续排', () => {
    const all = listDone(db, adminId, { page: 1, pageSize: 100 })
    const page1 = listDone(db, adminId, { page: 1, pageSize: 3 })
    const page2 = listDone(db, adminId, { page: 2, pageSize: 3 })
    expect(page1.items[0]!.eventId).toBe(all.items[0]!.eventId)
    expect(page2.items[0]!.eventId).toBe(all.items[3]!.eventId)
  })
})

// ———————————————— 通知（PORTAL-07）：列表、未读数、已读只动 read_at ————————————————

describe('消息通知：档位、分类筛选、分页与未读数', () => {
  it('列表（全部档）：本人的 5 行（AR 待办＋分派＋临期＋逾期＋已读的待办）按时间倒序；未读数＝4', () => {
    const result = listNotifications(db, adminId, { box: 'all', page: 1, pageSize: 20 })
    expect(result.total).toBe(5)
    expect(result.unread).toBe(4)
    const arNotice = result.items.find((n) => n.objectType === 'audit_report')
    expect(arNotice).toBeDefined()
    expect(arNotice!.category).toBe('待办')
    expect(arNotice!.route).toBe('/reports/ar')
    expect(result.items.find((n) => n.objectType === 'audit_task')!.route).toBe('/plans/tracking')
    expect(result.items.find((n) => n.objectType === 'checklist_execution' && n.objectId === ids.ex11)).toBeUndefined() // 史国向的行不在
  })

  it('未读档与分类筛选（临期）＋分页（pageSize=2 第二页）', () => {
    const unread = listNotifications(db, adminId, { box: 'unread', page: 1, pageSize: 20 })
    expect(unread.total).toBe(4)
    expect(unread.items.every((n) => n.readAt === null)).toBe(true)
    const dueSoon = listNotifications(db, adminId, { box: 'all', category: '临期', page: 1, pageSize: 20 })
    expect(dueSoon.total).toBe(1)
    expect(dueSoon.items[0]!.objectType).toBe('issue')
    const paged = listNotifications(db, adminId, { box: 'all', page: 2, pageSize: 2 })
    expect(paged.total).toBe(5)
    expect(paged.items).toHaveLength(2)
  })

  it('未读数与本人隔离：史国向只有自己那 1 行', () => {
    expect(unreadCount(db, SHI.id)).toBe(1)
    expect(listNotifications(db, SHI.id, { box: 'all', page: 1, pageSize: 20 }).total).toBe(1)
  })

  it('逐条已读只动 read_at：业务行（business_event／issue）与其他通知行逐字节不变', () => {
    const target = listNotifications(db, adminId, { box: 'unread', page: 1, pageSize: 20 }).items[0]!
    const eventsBefore = JSON.stringify(db.select().from(businessEvent).all())
    const issuesBefore = JSON.stringify(db.select().from(issue).all())
    const noticesBefore = JSON.stringify(db.select().from(notification).all())
    const row = markRead(db, adminId, target.id, TODAY_NOW)
    expect(row.readAt).toBe(TODAY_NOW)
    expect(JSON.stringify(db.select().from(businessEvent).all())).toBe(eventsBefore) // 业务行不变（PORTAL-07 断言）
    expect(JSON.stringify(db.select().from(issue).all())).toBe(issuesBefore)
    const noticesAfter = db.select().from(notification).all()
    const before = JSON.parse(noticesBefore) as { id: number; readAt: string | null }[]
    for (const b of before) {
      const a = noticesAfter.find((n) => n.id === b.id)!
      if (b.id === target.id) expect(a.readAt).toBe(TODAY_NOW)
      else expect(a.readAt).toBe(b.readAt) // 其他通知行不变
    }
    // 已读的再点不重写首次已读时间
    const again = markRead(db, adminId, target.id, '2027-03-16T08:00:00.000Z')
    expect(again.readAt).toBe(TODAY_NOW)
  })

  it('他人通知 404（PortalNotFound）、坏标识 400（PortalRejected）', () => {
    const shiNotice = db.select().from(notification).where(eq(notification.recipientId, SHI.id)).all()[0]!
    expect(() => markRead(db, adminId, shiNotice.id, TODAY_NOW)).toThrow(PortalNotFound)
    expect(() => markRead(db, adminId, 'abc', TODAY_NOW)).toThrow(PortalRejected)
    expect(() => markRead(db, adminId, 0, TODAY_NOW)).toThrow(PortalRejected)
  })

  it('全部已读后未读数归零（只写本人未读行的 read_at——同一时刻）', () => {
    const marked = markAllRead(db, adminId, TODAY_NOW)
    expect(marked).toBe(3) // 5 行中 1 行本来就已读、上一用例又已读 1 行
    expect(unreadCount(db, adminId)).toBe(0)
    expect(listNotifications(db, adminId, { box: 'unread', page: 1, pageSize: 20 }).total).toBe(0)
    expect(unreadCount(db, SHI.id)).toBe(1) // 他人的未读不受影响
  })
})

// ———————————————— 近期安排与进度（PORTAL-06、RULE-04） ————————————————

describe('近期安排与实施进度：本人相关、未来窗内；进度与 M2（里程碑 2，计划与执行）推导直连一致', () => {
  it('史国向（负责人）：未来窗内的未提交实例 1 条（ORG 3.1，剩 5 天）；窗外与已提交不计', () => {
    const view = listUpcoming(db, SHI.id, TODAY_NOW)
    expect(view.today).toBe(TODAY)
    expect(view.windowDays).toBe(7) // taskDueRemindDays 演示值 [3,7] 的最外档
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0]).toMatchObject({
      executionId: ids.ex31, checklistCode: 'ORG 3.1', scheduledDate: '2027-03-20', daysLeft: 5,
    })
  })

  it('张志明（任务成员）同样看到该安排；演示管理员（非成员非负责人）近期为空', () => {
    expect(listUpcoming(db, ZHANG.id, TODAY_NOW).rows.map((r) => r.executionId)).toEqual([ids.ex31])
    expect(listUpcoming(db, adminId, TODAY_NOW).rows).toHaveLength(0)
  })

  it('实施进度与 M2（里程碑 2，计划与执行）推导函数直连一致（RULE-04：进度不因整改未关闭扣减——未关闭问题在场亦等值）', () => {
    const view = listUpcoming(db, SHI.id, TODAY_NOW)
    const direct = completionRate(db, {}, TODAY_NOW)
    expect(view.progress).toEqual({
      numerator: direct.numerator, denominator: direct.denominator,
      rateLabel: direct.rate === null ? '—（无有效计划行）' : `${Math.round(direct.rate * 100)}%`,
    })
    // 有效计划行：批次一 4 行（1 已提交）＋批次二停在审批（未发布不计）——分子 1 分母 4
    expect(view.progress).toMatchObject({ numerator: 1, denominator: 4 })
    // 未关闭的已入账问题在场（问题 A/B），进度仍与推导函数一致（同一函数直连，不因整改未关闭扣减）
    expect(db.select().from(issue).where(eq(issue.ledgerStatus, 'registered')).all().length).toBe(2)
    // 本人参与条目的行视图与 completionRateByEntry 直连一致
    const byEntry = completionRateByEntry(db, {}, TODAY_NOW)
    const entryRow = byEntry.find((r) => r.entryId === ids.entry1)!
    expect(view.entryProgress.find((r) => r.entryId === ids.entry1)).toMatchObject({
      numerator: entryRow.numerator, denominator: entryRow.denominator,
      rateLabel: `${Math.round((entryRow.numerator / entryRow.denominator) * 100)}%`,
    })
    expect(view.entryProgress.find((r) => r.entryId === ids.entry2)).toBeUndefined() // 停在审批的条目与本人无关
  })
})
