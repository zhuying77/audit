// SMS（安全管理体系）模拟集成服务的服务层测试（M3（里程碑 3，整改闭环）工单 08）。
// 覆盖票面验收里服务层能验的各条（从已入账问题起步——数据准备照工单 02 测试 confirmation-service.test.ts 的写法）：
// - 推送前提双拒（INT-03、D8）：未入账（草稿）与已撤销都被拒、没有确认单与确认单未生效都被拒——原因可读；
// - 一问题一行（INT-04）：首推建行并生成幂等键（idempotency_key）；重复推送被拒且不新建行；
//   重试沿用同一行与同一键（retry_count 递增、不新建行）；成功回执外部编号（external_id）落行；
//   mode 恒 simulated（模拟）；请求/响应快照、attempted_at（最近尝试时间）落行；
// - 模拟端点：进程内模拟接收函数（不出网）——确定性外部编号（同问题同日同回执）；演示失败开关
//   参数注入与环境变量 SMS_SIMULATE_FAIL 两路都验：开关开→失败、关→重试成功；
// - 本系统主控（确认记录第 2 节第 19 项）：推送与重试前后 issue 整行任何列都不变（整行前后比对）；
// - 事件（义务⑩使用侧）：每次推送/重试各记一条业务事件（对象类型 issue、快照含集成行标识与结果）；
// - 读路径：getSmsRecord（未推送为 null、已推送回视图、问题不存在 404 语义）与台账详情挂
//   smsIntegration 区块数据（getIssueDetail）。
// 权限（ledger.manage 的 403）与未登录（401）在接口层判——端到端断言在工单 09 统一落，本文件不重复。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m3-sms.db 与存档目录 data/test-m3-sms-uploads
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
  appUser, assessment, businessEvent, checklist, checklistExecution, integrationRecord,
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
  uploadConfirmationAttachment,
} from '../server/utils/confirmation-service'
import { getIssueDetail, IssueLedgerNotFound, withdrawIssue } from '../server/utils/issue-ledger-service'
import {
  getSmsRecord, pushSms, retrySms, simulateSmsReceive, simulationFailureSwitch,
  SmsIntegrationNotFound, SmsIntegrationRejected,
} from '../server/utils/sms-integration-service'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m3-sms.db'
const UPLOADS = 'data/test-m3-sms-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m3-sms）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-sms')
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
  delete process.env.SMS_SIMULATE_FAIL // 本文件验过环境变量开关的兜底路径——清掉不影响别的测试文件
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})

// 操作人（种子账号）：推送/重试的动作人是持 ledger.manage 的演示管理员（服务层不判权限——动作人事用于事件）；
// 史国向是 ORG（组织）1.1 负责人兼组长。确认单的编制与签认同由演示管理员办理（兼持 write/sign 双码，照工单 02 测试）。
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row
}
const admin = userIdByAccount('admin')
const ACTOR = { id: admin.id, account: 'admin', displayName: admin.displayName }
const shi = userIdByAccount('shiguoxiang')
const SHI = { id: shi.id, account: 'shiguoxiang', displayName: shi.displayName }
const PUSH_AT = '2026-11-27T01:00:00.000Z' // 中国时区 2026-11-27 09:00（外部编号的日期段＝20261127）
const RETRY_AT = '2026-11-27T02:00:00.000Z' // 同日的稍后时刻——重试后 attempted_at（最近尝试时间）应更新
const NOW = PUSH_AT

// ---------- 数据准备：发布真实分册、生成标准检查单、批次与下发链、填写与提交入账（四条已入账问题） ----------

const NJ = 'NJFGS' // 南京分公司（问题的责任单位）
/** 四条已入账问题：001（SMS（安全管理体系）主流程用——确认单走到生效、带一件依据附件）、
 *  002（主控断言用——确认单走到生效、无附件）、003（确认单未生效双拒用）、004（受控撤销用） */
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

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（SMS（安全管理体系）模拟集成）' }, NOW).batchId
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（SMS（安全管理体系）模拟集成）', auditedUnitId: nj.id,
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

  // ORG（组织）1.1（负责人史国向）：前四个检查项定为不符合，其余符合（草稿资料齐全）
  const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
  for (const [index, item] of items.entries()) {
    const isProblem = index < 4
    saveAssessment(db, SHI, execution.id, item.itemKey, {
      updatedRevision: item.updatedRevision,
      checklistVersionId: execution.checklistVersionId,
      conclusion: isProblem ? 'documented_only' : 'documented_implemented',
      assessedOn: '2027-03-10',
      ...(isProblem
        ? { draftIssue: { fact: `第 ${index + 1} 项：手册已更新但现场作业指导书未同步（SMS（安全管理体系）模拟集成测试）。`, severity: 2, likelihood: 3, departmentId: nj.id, responsiblePersonId: SHI.id } }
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

  // 001：确认单走到签认生效（带一件依据附件——附件归集计数断言用）；生效后问题转根因分析
  const first = issues[0]!
  createConfirmation(db, ACTOR, first.id, NOW)
  uploadConfirmationAttachment(db, ACTOR, first.id, {
    originalName: 'SMS（安全管理体系）测试依据附件.txt', mediaType: 'text/plain',
    data: Buffer.from('SMS（安全管理体系）模拟集成测试用确认单依据附件：现场照片清单。', 'utf8'),
  }, NOW)
  submitConfirmation(db, ACTOR, first.id, NOW)
  checkConfirmation(db, ACTOR, first.id, { decision: 'pass' }, NOW)
  signConfirmation(db, ACTOR, first.id, { comment: 'SMS（安全管理体系）测试签认：同意，按确认事实执行整改。' }, NOW)

  // 002：确认单走到签认生效（无附件——附件计数为 0 的断言用）
  const second = issues[1]!
  createConfirmation(db, ACTOR, second.id, NOW)
  submitConfirmation(db, ACTOR, second.id, NOW)
  checkConfirmation(db, ACTOR, second.id, { decision: 'pass' }, NOW)
  signConfirmation(db, ACTOR, second.id, {}, NOW)

  // 004：受控撤销（未签认可撤销——D6）——「已撤销不能推送」的拒绝用例
  withdrawIssue(db, ACTOR, issues[3]!.id, 'SMS（安全管理体系）测试撤销：源评估已变化，受控撤销。', NOW)
})

const reloadIssue = (id: number) => {
  const [row] = db.select().from(issue).where(eq(issue.id, id)).limit(1).all()
  if (!row) throw new Error(`问题 ${id} 不存在`)
  return row
}
const integrationRowCount = () =>
  db.select({ id: integrationRecord.id }).from(integrationRecord).all().length
const issueEventsOf = (issueId: number) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, issueId)))
    .orderBy(asc(businessEvent.id)).all()

describe('SMS（安全管理体系）模拟集成服务', () => {
  // ---------- 推送前提双拒（INT-03、D8） ----------

  it('推送前提双拒（问题侧）：未入账的草稿问题与已受控撤销的问题都被拒且原因可读', () => {
    // 未入账：直插一条合成符合评估行（内部项、符合结论——不派生问题）再挂一条草稿问题（纯测试数据准备：
    // 本检查单只有四个检查项且全部定为不符合，没有现成的未派生评估行）
    const [firstAssessment] = db.select({ executionId: assessment.executionId }).from(assessment)
      .where(eq(assessment.id, issues[0]!.assessmentId)).limit(1).all()
    const [conforming] = db.insert(assessment).values({
      executionId: firstAssessment!.executionId,
      itemKey: 'I:SMS-DRAFT-HOLDER',
      sourceType: 'internal',
      sourceSnapshotJson: '{}',
      sortOrder: 999,
      assigneeId: SHI.id,
      conclusion: 'conforming',
      assessedOn: '2027-03-10',
      updatedAt: NOW,
    }).returning({ id: assessment.id }).all()
    const [draft] = db.insert(issue).values({
      assessmentId: conforming!.id,
      number: 'SMS-TEST-DRAFT-0001',
      discoveredOn: '2027-03-10',
      sourceSnapshotJson: '{}',
      discoveredBy: SHI.id,
      createdAt: NOW,
      updatedAt: NOW,
    }).returning().all()
    expect(draft!.ledgerStatus).toBe('draft')
    expect(() => pushSms(db, ACTOR, draft!.id, PUSH_AT))
      .toThrowError(/还未入账（草稿由评估页管理），不能推送/)

    // 已撤销：004 已在数据准备里受控撤销——再推给可读拒绝
    expect(reloadIssue(issues[3]!.id).ledgerStatus).toBe('withdrawn')
    expect(() => pushSms(db, ACTOR, issues[3]!.id, PUSH_AT))
      .toThrowError(/已受控撤销，不再办理整改，不能推送/)
    expect(integrationRowCount()).toBe(0) // 两条被拒都不建行
  })

  it('推送前提双拒（确认单侧）：没有确认单与确认单未生效的问题都被拒且原因可读', () => {
    const third = issues[2]!
    // 还没有确认单
    expect(() => pushSms(db, ACTOR, third.id, PUSH_AT))
      .toThrowError(/还没有现场问题确认单——确认单签认生效后才能推送/)
    // 编制中（draft）——未生效（消息里给中文状态，不给原始编码）
    createConfirmation(db, ACTOR, third.id, NOW)
    expect(() => pushSms(db, ACTOR, third.id, PUSH_AT))
      .toThrowError(/现场问题确认单还未生效（当前状态：编制中）——单位领导签认生效后才能推送/)
    // 待核对（checking）——仍未生效
    submitConfirmation(db, ACTOR, third.id, NOW)
    expect(() => pushSms(db, ACTOR, third.id, PUSH_AT))
      .toThrowError(/还未生效（当前状态：待核对）/)
    expect(integrationRowCount()).toBe(0) // 三次被拒都不建行
  })

  // ---------- 一问题一行（INT-04）＋模拟端点两态＋重试（主流程：001） ----------

  it('首推（演示失败开关打开）建行即失败：一行、幂等键生成、mode 恒模拟、快照与失败原因落行、不写外部编号', () => {
    const first = issues[0]!
    const before = integrationRowCount()
    const outcome = pushSms(db, ACTOR, first.id, PUSH_AT, { simulateFailure: true })

    expect(integrationRowCount()).toBe(before + 1) // 首推建行（一问题一行）
    const record = outcome.record
    expect(record.objectId).toBe(first.id)
    expect(record.systemCode).toBe('SMS')
    expect(record.systemCodeLabel).toBe('安全管理体系')
    expect(record.mode).toBe('simulated')
    expect(record.modeLabel).toBe('模拟')
    expect(record.status).toBe('failure')
    expect(record.statusLabel).toBe('已失败')
    expect(record.idempotencyKey).toBe(`sms.push.${first.id}`) // 幂等键首推生成
    expect(record.externalId).toBeNull() // 失败没有外部编号
    expect(record.retryCount).toBe(0) // 首推不是重试
    expect(record.attemptedAt).toBe(PUSH_AT)
    // 请求快照：来源标识、问题编号、办理状态、附件关联引用（001 有一件确认单依据附件）
    expect(record.requestSnapshot?.issue).toMatchObject({ issueId: first.id, number: first.number, status: 'root_analysis', ledgerStatus: 'registered' })
    expect(record.requestSnapshot?.source.assessmentId).toBe(first.assessmentId)
    expect(record.requestSnapshot?.attachments).toEqual({ total: 1, confirmationAttachments: 1, actionEvidence: 0, verificationMaterials: 0 })
    // 响应快照：失败原因可读
    expect(record.responseSnapshot?.accepted).toBe(false)
    expect(record.responseSnapshot?.externalId).toBeNull()
    expect(record.responseSnapshot?.reason).toContain('演示失败开关')
    // 落库行与视图一致
    const [row] = db.select().from(integrationRecord).all()
    expect(row!.status).toBe('failure')
    expect(row!.externalId).toBeNull()
    expect(row!.retryCount).toBe(0)
  })

  it('演示失败开关的环境变量兜底：SMS_SIMULATE_FAIL=1 时模拟端点返回失败，清掉后恢复成功', () => {
    const request = {
      systemCode: 'SMS', mode: 'simulated', pushedAt: PUSH_AT,
      issue: { issueId: 999, number: 'X', status: 'rectifying', statusLabel: '整改中', ledgerStatus: 'registered' },
      source: { assessmentId: 1, executionId: null, taskId: null, taskCode: null, checklistCode: null, checklistVersionRevisionNo: null, itemKey: null, displayNo: null, sourceType: null, nature: null, discipline: null },
      attachments: { total: 0, confirmationAttachments: 0, actionEvidence: 0, verificationMaterials: 0 },
    } as const
    process.env.SMS_SIMULATE_FAIL = '1'
    expect(simulationFailureSwitch()).toBe(true) // 参数不传时读环境变量
    expect(simulateSmsReceive(request).accepted).toBe(false)
    delete process.env.SMS_SIMULATE_FAIL
    expect(simulationFailureSwitch()).toBe(false)
    const receipt = simulateSmsReceive(request)
    expect(receipt.accepted).toBe(true)
    // 确定性外部编号：同问题同日同回执（不引入随机数）
    expect(receipt.externalId).toBe('SMSR-20261127-000999')
    expect(simulateSmsReceive(request).externalId).toBe(receipt.externalId)
  })

  it('失败后重试成功：沿用同一行与同一幂等键、重试次数递增、不新建行、成功回执外部编号与最近尝试时间落行', () => {
    const first = issues[0]!
    const [failedRow] = db.select().from(integrationRecord).all()
    const before = integrationRowCount()

    const outcome = retrySms(db, ACTOR, first.id, RETRY_AT) // 开关关（默认）——重试成功
    expect(integrationRowCount()).toBe(before) // 重试不新建行（一行一问题）
    const record = outcome.record
    expect(record.integrationRecordId).toBe(failedRow!.id) // 同一行
    expect(record.idempotencyKey).toBe(failedRow!.idempotencyKey) // 同一幂等键
    expect(record.status).toBe('success')
    expect(record.statusLabel).toBe('已成功')
    expect(record.retryCount).toBe(1) // 重试次数递增（0 → 1）
    expect(record.attemptedAt).toBe(RETRY_AT) // 最近尝试时间更新
    // 成功回执外部编号（确定性：同问题同日）与响应快照
    expect(record.externalId).toBe(`SMSR-20261127-${String(first.id).padStart(6, '0')}`)
    expect(record.responseSnapshot?.accepted).toBe(true)
    expect(record.responseSnapshot?.externalId).toBe(record.externalId)
    expect(record.responseSnapshot?.reason).toBeNull()
    // 落库行：source_event_id 指向本次（重试）事件
    const [row] = db.select().from(integrationRecord).all()
    expect(row!.status).toBe('success')
    expect(row!.externalId).toBe(record.externalId)
    expect(row!.retryCount).toBe(1)
    expect(row!.sourceEventId).not.toBe(failedRow!.sourceEventId) // 重试后指向重试事件
  })

  it('成功后重试被拒、重复推送被拒：都给可读原因且不新建行', () => {
    const first = issues[0]!
    const before = integrationRowCount()
    // 成功后重试——可读拒因
    expect(() => retrySms(db, ACTOR, first.id, RETRY_AT))
      .toThrowError(/已收到成功回执（外部编号 SMSR-20261127-\d{6}）——无需重试/)
    // 重复推送——可读拒因（一问题一行：失败用重试入口、成功无需再推；消息是纯业务语、不带条目号）
    expect(() => pushSms(db, ACTOR, first.id, RETRY_AT))
      .toThrowError(/已有推送记录（一问题一行）：失败请用重试入口，成功无需再推/)
    expect(integrationRowCount()).toBe(before) // 两条被拒都不新建行
  })

  it('事件记账：首推与重试各记一条业务事件（对象类型 issue、快照含集成行标识与结果），行上 source_event_id 指向最新尝试', () => {
    const first = issues[0]!
    const [row] = db.select().from(integrationRecord).all()
    const events = issueEventsOf(first.id)
    // 推送问题名下恰好两条集成事件：sms_pushed（失败）→ sms_retried（成功）
    const smsEvents = events.filter((e) => e.action === 'sms_pushed' || e.action === 'sms_retried')
    expect(smsEvents).toHaveLength(2)
    const [pushed, retried] = smsEvents
    expect(pushed!.action).toBe('sms_pushed')
    expect(pushed!.objectType).toBe('issue')
    expect(pushed!.actorId).toBe(ACTOR.id)
    const pushedSnapshot = JSON.parse(pushed!.contentSnapshotJson!) as Record<string, unknown>
    expect(pushedSnapshot.integrationRecordId).toBe(row!.id) // 快照含集成行标识
    expect(pushedSnapshot.idempotencyKey).toBe(row!.idempotencyKey)
    expect(pushedSnapshot.attemptNo).toBe(1)
    expect(pushedSnapshot.result).toBe('failure') // 首推在开关开时失败
    expect((pushedSnapshot.receipt as Record<string, unknown>).accepted).toBe(false)
    expect(retried!.action).toBe('sms_retried')
    const retriedSnapshot = JSON.parse(retried!.contentSnapshotJson!) as Record<string, unknown>
    expect(retriedSnapshot.integrationRecordId).toBe(row!.id)
    expect(retriedSnapshot.attemptNo).toBe(2)
    expect(retriedSnapshot.result).toBe('success')
    expect((retriedSnapshot.receipt as Record<string, unknown>).externalId).toBe(row!.externalId)
    expect(row!.sourceEventId).toBe(retried!.id) // 行上指向产生当前状态的事件（重试事件）
  })

  // ---------- 本系统主控（确认记录第 2 节第 19 项）：外部响应不改写问题任何字段 ----------

  it('主控断言：推送前后问题整行任何列都不变（外部回执不改写办理状态、期限或其余列）', () => {
    const second = issues[1]!
    const before = reloadIssue(second.id)
    expect(before.status).toBe('root_analysis') // 确认单生效后的状态（前置事实）
    const outcome = pushSms(db, ACTOR, second.id, PUSH_AT) // 开关关——直接成功
    expect(outcome.record.status).toBe('success')
    expect(outcome.record.externalId).toBe(`SMSR-20261127-${String(second.id).padStart(6, '0')}`)
    const after = reloadIssue(second.id)
    expect(after).toEqual(before) // 整行深比对：updated_at/updated_revision 等全部列不变
    // 002 的确认单没有附件——请求快照附件计数为 0
    expect(outcome.record.requestSnapshot?.attachments).toEqual({ total: 0, confirmationAttachments: 0, actionEvidence: 0, verificationMaterials: 0 })
  })

  // ---------- 读路径：getSmsRecord 与台账详情挂区块 ----------

  it('读路径：未推送问题返回 null、已推送问题回视图、问题不存在给 404 语义；台账详情挂 smsIntegration', () => {
    const first = issues[0]!
    const second = issues[1]!
    // 未推送（003 未生效推不进来）→ null
    expect(getSmsRecord(db, issues[2]!.id)).toBeNull()
    // 已推送 → 视图（成功行）
    const view = getSmsRecord(db, first.id)
    expect(view?.status).toBe('success')
    expect(view?.externalId).toBe(`SMSR-20261127-${String(first.id).padStart(6, '0')}`)
    expect(view?.retryCount).toBe(1)
    expect(view?.idempotencyKey).toBe(`sms.push.${first.id}`)
    // 问题不存在 → 404 语义
    expect(() => getSmsRecord(db, 999999)).toThrowError(SmsIntegrationNotFound)
    // 台账详情挂 smsIntegration（工单 08 区块数据源）
    const detail = getIssueDetail(db, second.id)
    expect(detail.smsIntegration?.integrationRecordId).toBe(getSmsRecord(db, second.id)?.integrationRecordId)
    expect(detail.smsIntegration?.status).toBe('success')
    const detailThird = getIssueDetail(db, issues[2]!.id)
    expect(detailThird.smsIntegration).toBeNull()
    // 不存在问题读详情仍是台账自己的 404 语义（不受本票影响）
    expect(() => getIssueDetail(db, 999999)).toThrowError(IssueLedgerNotFound)
  })
})
