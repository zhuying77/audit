// 整改闭环切片（M3（里程碑 3，整改闭环））工单 09「收尾」的接口层端到端测试（本切片唯一端到端文件）：
// 真实构建、装种子、真实登录（演示管理员兼演质量审计管理人员与单位侧三角色；张志明／史国向兼演审计员），
// 从 M2（里程碑 2，计划与执行）链产出已入账问题起步（数据准备复用 M2（里程碑 2，计划与执行）端到端文件
// test/e2e-m2-plan-execution.test.ts 的步骤写法：发布真实 ORG（组织）分册→标准检查单→批次审批发布→
// 排期下发→填写→提交入账），产出八条已入账问题——主链四条发现项（ORG（组织）1.1）与四条混合问题
//（ORG（组织）2.2：两条 S（强制标准）发现项＋两条 RP（建议措施）观察项），随后：
// - 主链一个 test 块（发现项 A）：台账查看与详情追溯 → 确认单编制（补充事实、上传附件、调整风险）→ 核对退回
//   → 补充重提（内容版本加一）→ 核对通过 → 签认生效（签认快照绑定人与内容版本；期限三列同事务落值——
//   对照快照里的工作日清单独立重算核对届满日；台账状态转「根因分析」）→ 根因填报（两条根因）→ 提交 →
//   单位领导退回 → 补充重提 → 批准（内容锁定——再改被拒）→ 措施（纠正、预防各一）→ 执行中 → 完成（说明＋证据）→
//   提交验证材料（缺证据时被拒、缺项逐条定位）→ 验证失败（意见必填、回整改）→ 补证据再提交 → 第二次记录通过 →
//   关闭归档（归档快照、文件保留期取最晚）——办理状态按规格「办理状态映射」表逐行断言；
// - 支线独立 test 块：延期申请与单位领导批准（旧值保留、updated_revision 递增、预警档位变化）→ 预警页分级列表
//   与催办（站内通知行写入、责任人收到）→ SMS（安全管理体系）推送（成功回执外部编号；演示开关制造失败→重试成功；
//   外部状态不回写问题——issue 整行深比对）→ 来源差异（源评估翻转 → 台账「源评估已变化」标记 → 未签认的一条
//   受控撤销；已签认的一条保持并展示前后结论对比）→ 观察项升级（原编号保留、original_category 留痕）与
//   不整改关闭（归档保留期落值）；
// - 接口形态：工单 01—08 每个新接口至少一条通路径，加未登录 401、无权 403、入参不合法 400 的形态
//  （服务层已覆盖的逻辑不重复铺）；
// - M2（里程碑 2，计划与执行）落点消费核对汇总（义务①的汇总侧）：issue 行各落点（编号、来源快照、风险三值、
//   责任、discovered_by/discovered_on 只读不重写；due_on 等空位由工单 03、root_* 与 observation_disposition 由
//   工单 04、closed_at 等由工单 04/06 落值；编号沿用不重排；权限判定、操作日志、业务事件、「今天」、报错映射复用）
//   以断言逐点钉住；
// - 登记核对：配置编码十一类、numbering 种类含 CF（现场问题确认单）/VR（整改验证单）且延期单不编号、
//   操作日志动作十个之内、业务事件对象类型白名单十七（本切片六个在列）、file_link 三对象、notification 的 issue、
//   integration_record 取值、检查项键 S: 前缀不变。
// 隔离约定同既有端到端文件：只用 data/test-m3-rect-e2e 前缀的专属库与存档目录，结束时比对真实存档与开发库快照。
import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { FetchError } from 'ofetch'
import { and, eq, inArray } from 'drizzle-orm'
import {
  appSetting, appUser, assessment, businessEvent, calendarDay, checklistExecution,
  extensionRequest, fileLink, integrationRecord, issue, notification, operationLog,
  role, rootCause, storedFile, userRole,
} from '../server/db/schema'
import type { IssueDetail, IssueLedgerRow } from '../server/utils/issue-ledger-service'
import type { ConfirmationView } from '../server/utils/confirmation-service'
import type { RootCauseView } from '../server/utils/root-cause-service'
import type { ActionIssueView } from '../server/utils/action-service'
import type { VerificationIssueView } from '../server/utils/verification-service'
import type { ExtensionIssueView, ExtensionView } from '../server/utils/extension-service'
import type { AlertView, AlertSyncOutcome, IssueRemindOutcome } from '../server/utils/alert-derivation'
import type { DeadlineView } from '../server/utils/deadline-service'
import type { SmsRecordView } from '../server/utils/sms-integration-service'
import type { VerifyReadiness } from '../server/utils/action-service'
import type { ChecklistListRow } from '../server/utils/checklist-query-service'
import type { TaskDetailView } from '../server/utils/task-dispatch-service'
import type { ExecutionDetailView, AssessmentItemView } from '../server/utils/execution-service'
import type { OrgNode } from '../server/utils/user-service'
import { addCalendarYears, chinaDateOf, nextDay, todayInChina, weekdayNameOf } from '../shared/utils/china-date'
import { pushSms } from '../server/utils/sms-integration-service'
import { BUSINESS_EVENT_OBJECT_TYPES } from '../server/utils/rectification-object-types'
import { apiFetch, apiRequest, clearSession, loginAs, SEEDED_AT, setupSeededServer } from './helpers/api-session'
import { createTestIsolation } from './helpers/test-isolation'

const TEST_DB = 'data/test-m3-rect-e2e.db'
const TEST_UPLOADS = 'data/test-m3-rect-e2e-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'

// 测试隔离辅助（白名单前缀 data/test-m3-rect-e2e）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m3-rect-e2e')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 引导：清掉上一次留下的专属库与存档目录，专属库跑完整条迁移链、装入种子，起真实构建的服务，
// 服务起来后以演示管理员真实登录；返回装好种子的专属库句柄（与服务进程同一个库文件）
const { db } = await setupSeededServer({ dbPath: TEST_DB, uploadsPath: TEST_UPLOADS, isolationPrefix: 'data/test-m3-rect-e2e' })

const uploadFile = async (name: string, data: Buffer) => {
  const fd = new FormData()
  fd.append('file', new Blob([data]), name)
  return apiFetch<{ status: string; batchId?: number }>('/api/import/upload', { method: 'POST', body: fd })
}
const reviewUrl = (id: number) => `/api/import/batches/${id}/review`
/** 把一个批次的全部条款推进到「已校核」：逐条处置残余（忽略+原因）并批量确认 */
async function reviewAll(batchId: number) {
  const ov = await apiFetch<{ items: { id: number }[] }>(reviewUrl(batchId))
  for (const it of ov.items) {
    const d = await apiFetch<{ residuals: { index: number; disposition: unknown }[] }>(`${reviewUrl(batchId)}/${it.id}`)
    for (const r of d.residuals) {
      if (!r.disposition)
        await apiFetch(`${reviewUrl(batchId)}/${it.id}/residuals`, { method: 'POST', body: { index: r.index, action: 'ignored', note: '测试处置：已对照原件核对' } })
    }
  }
  await apiFetch(`${reviewUrl(batchId)}/confirm-batch`, { method: 'POST', body: {} })
}
const rejectReason = (e: unknown) => JSON.stringify((e as FetchError<any>).data)
const enc = encodeURIComponent

// 共享状态：数据准备产物与各支线对象
let unitIdNJ = 0
let leaderId = 0
let adminId = 0
let zhangId = 0
/** 主链发现项（确认→根因→措施→验证→关闭归档） */
let issueA = 0
/** 延期与预警支线发现项 */
let issueB = 0
/** 接口形态支线发现项（确认单停在「待核对」——核对／风险入参形态用） */
let issueC = 0
/** 来源差异支线——未签认的一条（受控撤销） */
let issueD = 0
/** 来源差异支线——已签认的一条（保持并对比）＋SMS（安全管理体系）失败重试 */
let issueE = 0
/** SMS（安全管理体系）首推支线发现项 */
let issueF = 0
/** 观察项升级支线 */
let issueO1 = 0
/** 观察项不整改关闭支线 */
let issueO2 = 0
/** 主链确认单与验证单的编号（形状断言用） */
let confirmationNumberOfA = ''
let verificationNumberOfA = ''
/** M2（里程碑 2，计划与执行）落点核对：主链问题入账时的基线行（入账后立刻定格） */
let issueABaseline: typeof issue.$inferSelect | null = null

afterAll(() => {
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})

// ———————————————— 数据准备：发布分册、排期下发、填写入账（复用 M2（里程碑 2，计划与执行）端到端的步骤写法） ————————————————

describe('数据准备：发布真实 ORG（组织）分册并从 M2（里程碑 2，计划与执行）链产出八条已入账问题', () => {
  it('发布分册→批次审批发布→排期下发→两张单填写提交：ORG（组织）1.1 四条发现项＋ORG（组织）2.2 两条发现项与两条观察项；D／E 的源评估翻转构造差异场景', async () => {
    adminId = (await loginAs('admin')).id
    const golden = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
    expect(golden.status).toBe('created')
    await reviewAll(golden.batchId!)
    expect(await apiFetch(`/api/import/batches/${golden.batchId}/publish`, { method: 'POST', body: {} }))
      .toMatchObject({ status: 'published' })
    expect(await apiFetch('/api/checklists/standard/sync', { method: 'POST' })).toMatchObject({ created: 22 })

    // 计划批次与条目：预挂 ORG（组织）1.1（四项全 S（强制标准））与 ORG（组织）2.2（两项 S（强制标准）＋两项 RP（建议措施））
    const orgs = await apiFetch<{ items: OrgNode[] }>('/api/roster/organizations')
    const flat: OrgNode[] = []
    const walk = (nodes: OrgNode[]) => { for (const n of nodes) { flat.push(n); walk(n.children) } }
    walk(orgs.items)
    unitIdNJ = flat.find((n) => n.code === 'NJFGS')!.id
    const roster = await apiFetch<{ items: { id: number; account: string }[] }>('/api/roster/auditors')
    leaderId = roster.items.find((u) => u.account === 'shiguoxiang')!.id
    zhangId = roster.items.find((u) => u.account === 'zhangzhiming')!.id

    const selectable = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?selectable=true&size=100')
    const org11 = selectable.items.find((r) => r.code === 'ORG 1.1')!
    const org22 = selectable.items.find((r) => r.code === 'ORG 2.2')!
    expect(org22).toBeDefined()
    const batch = await apiFetch<{ batchId: number; code: string }>('/api/plans/batches', {
      method: 'POST', body: { planYear: 2027, name: '2027 年度审计计划（整改闭环 e2e）' },
    })
    expect(batch.code).toBe('PB-2027-001')
    const entry = await apiFetch<{ entryId: number; code: string }>(`/api/plans/batches/${batch.batchId}/entries`, {
      method: 'POST',
      body: {
        name: '2027 南京系统审计（整改闭环 e2e）', auditedUnitId: unitIdNJ, auditType: 'SA', disciplineCodes: ['ORG'],
        plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03', proposedLeaderId: leaderId,
        planChecklists: [{ checklistId: org11.id }, { checklistId: org22.id }],
      },
    })
    expect(entry.code).toBe('PE-2027-0001')
    await apiFetch(`/api/plans/batches/${batch.batchId}/submit`, { method: 'POST' })
    await apiFetch(`/api/plans/batches/${batch.batchId}/review`, { method: 'POST', body: { decision: 'approve' } })
    expect((await apiFetch<{ status: string }>(`/api/plans/batches/${batch.batchId}/publish`, { method: 'POST' })).status).toBe('published')

    // 任务、排期、成员、负责人与下发：ORG（组织）1.1 归张志明（发现人）、ORG（组织）2.2 归史国向
    const task = await apiFetch<{ taskId: number; code: string }>('/api/tasks', { method: 'POST', body: { planEntryId: entry.entryId } })
    expect(task.code).toBe('AP-2026-001')
    const detail = await apiFetch<TaskDetailView>(`/api/tasks/${task.taskId}`)
    const row11 = detail.rows.find((r) => r.checklistCode === 'ORG 1.1')!
    const row22 = detail.rows.find((r) => r.checklistCode === 'ORG 2.2')!
    await apiFetch(`/api/tasks/${task.taskId}`, {
      method: 'PATCH',
      body: { schedule: { startDate: '2027-03-01', endDate: '2027-03-31', leaderId, dates: { [String(row11.id)]: '2027-03-10', [String(row22.id)]: '2027-03-11' } } },
    })
    await apiFetch(`/api/tasks/${task.taskId}`, { method: 'PATCH', body: { members: [leaderId, zhangId] } })
    await apiFetch(`/api/tasks/${task.taskId}`, { method: 'PATCH', body: { owner: { planChecklistId: row11.id, userId: zhangId } } })
    await apiFetch(`/api/tasks/${task.taskId}`, { method: 'PATCH', body: { owner: { planChecklistId: row22.id, userId: leaderId } } })
    const dispatched = await apiFetch<{ dispatchedCount: number }>(`/api/tasks/${task.taskId}/dispatch`, {
      method: 'POST', body: { planChecklistIds: [row11.id, row22.id] },
    })
    expect(dispatched.dispatchedCount).toBe(2)
    const execOf = (planChecklistId: number) =>
      db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, planChecklistId)).all()[0]!.id
    const exec11 = execOf(row11.id)
    const exec22 = execOf(row22.id)

    // 填写 ORG（组织）1.1（张志明）：四项全部定为不符合（发现项）——责任人是史国向（预警通知双收件人用）
    await loginAs('zhangzhiming')
    const detail11 = await apiFetch<ExecutionDetailView>(`/api/executions/${exec11}`)
    const triples11 = [[2, 3], [4, 5], [3, 3], [2, 2]] as const
    for (const [index, item] of detail11.items.entries()) {
      await apiFetch<AssessmentItemView>(`/api/executions/${exec11}/assessments/${enc(item.itemKey)}`, {
        method: 'PATCH',
        body: {
          updatedRevision: item.updatedRevision, checklistVersionId: detail11.version.id,
          conclusion: 'documented_only',
          assessedOn: '2027-03-10',
          draftIssue: { fact: `整改闭环 e2e：第 ${index + 1} 项手册已更新但现场作业指导书未同步。`, severity: triples11[index]![0], likelihood: triples11[index]![1], departmentId: unitIdNJ, responsiblePersonId: leaderId },
        },
      })
    }
    const submitted11 = await apiFetch<{ registeredIssues: { issueId: number; number: string; itemKey: string }[] }>(
      `/api/executions/${exec11}/submit`, { method: 'POST' })
    expect(submitted11.registeredIssues).toHaveLength(4)

    // 填写 ORG（组织）2.2（史国向）：S（强制标准）项与 RP（建议措施）项全部定为不符合——S（强制标准）派生发现项、RP（建议措施）派生观察项
    await loginAs('shiguoxiang')
    const detail22 = await apiFetch<ExecutionDetailView>(`/api/executions/${exec22}`)
    const isRp = (it: AssessmentItemView) => {
      const source = db.select().from(assessment).where(eq(assessment.executionId, exec22)).all()
        .find((a) => a.itemKey === it.itemKey)!
      return ((JSON.parse(source.sourceSnapshotJson ?? '{}') as { nature?: string }).nature) === 'RP'
    }
    const rpKeys: string[] = []
    for (const [index, item] of detail22.items.entries()) {
      const rp = isRp(item)
      if (rp) rpKeys.push(item.itemKey)
      await apiFetch<AssessmentItemView>(`/api/executions/${exec22}/assessments/${enc(item.itemKey)}`, {
        method: 'PATCH',
        body: {
          updatedRevision: item.updatedRevision, checklistVersionId: detail22.version.id,
          conclusion: 'documented_only', assessedOn: '2027-03-11',
          draftIssue: { fact: `整改闭环 e2e：ORG（组织）2.2 第 ${index + 1} 项未按要求执行。`, severity: rp ? 2 : (index === 0 ? 2 : 3), likelihood: rp ? 2 : (index === 0 ? 2 : 4), departmentId: unitIdNJ, responsiblePersonId: zhangId },
        },
      })
    }
    expect(rpKeys).toHaveLength(2) // ORG（组织）2.2 恰两项 RP（建议措施）——观察项由此派生
    const submitted22 = await apiFetch<{ registeredIssues: { issueId: number; number: string; itemKey: string }[] }>(
      `/api/executions/${exec22}/submit`, { method: 'POST' })
    expect(submitted22.registeredIssues).toHaveLength(4)

    // 按执行实例与检查项键归类八条问题：exec11＝A／B／C／D（发现项）、exec22 的发现项＝F／E、观察项＝O1／O2
    await loginAs('admin')
    const byNumber = new Map(submitted11.registeredIssues.concat(submitted22.registeredIssues).map((r) => [r.number, r]))
    const allRegistered = db.select().from(issue).where(inArray(issue.number, [...byNumber.keys()])).all()
    const ofExec = (executionId: number, category: 'finding' | 'observation') =>
      allRegistered
        .filter((row) => {
          const snapshot = JSON.parse(row.sourceSnapshotJson) as { executionId?: number }
          return snapshot.executionId === executionId && row.category === category
        })
        .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
    const findings11 = ofExec(exec11, 'finding')
    expect(findings11).toHaveLength(4)
    issueA = findings11[0]!.id
    issueB = findings11[1]!.id
    issueC = findings11[2]!.id
    issueD = findings11[3]!.id
    const findings22 = ofExec(exec22, 'finding')
    expect(findings22).toHaveLength(2)
    issueF = findings22[0]!.id
    issueE = findings22[1]!.id
    const observations22 = ofExec(exec22, 'observation')
    expect(observations22).toHaveLength(2)
    issueO1 = observations22[0]!.id
    issueO2 = observations22[1]!.id
    // 编号沿用 M2（里程碑 2，计划与执行）派生时已分配值（FO（问题编号）种类、SA（系统审计）类型、NJFGS（南京分公司）站点）
    for (const row of [issueA, issueB, issueC, issueD, issueE, issueF, issueO1, issueO2]) {
      const [found] = db.select().from(issue).where(eq(issue.id, row)).all()
      expect(found!.number).toMatch(/^\d{6}-SA-FO-NJFGS-\d{3}$/)
      expect(found!.status).toBe('awaiting_confirmation')
      expect(found!.dueOn).toBeNull() // M2（里程碑 2，计划与执行）不消费期限配置，due_on 留空
    }
    // M2（里程碑 2，计划与执行）落点核对基线：主链问题入账时的整行定格（后续对照只读不重写）
    issueABaseline = db.select().from(issue).where(eq(issue.id, issueA)).all()[0]!

    // 源评估翻转（照 tools/smoke-m3-prep.ts 的数据准备先例直改评估行——M2（里程碑 2，计划与执行）D21 场景）：
    // D（未签认将撤销）与 E（将签认后保持并对比）各翻一条；A／B／F／O1／O2 的源评估保持不符合
    for (const row of [issueD, issueE]) {
      const [target] = db.select().from(issue).where(eq(issue.id, row)).all()
      db.update(assessment).set({ conclusion: 'documented_implemented' }).where(eq(assessment.id, target!.assessmentId)).run()
    }

    // 无整改权限的对照账号（403 形态用）：角色只持 checklist.custom.write——六个整改侧权限码与
    // evidence.download（证据下载）都不持有
    const [noPermRole] = db.insert(role).values({
      code: 'e2e_m3_noperm', name: '无整改权限角色（e2e 构造）', permissionsJson: '["checklist.custom.write"]',
      status: 'active', createdAt: SEEDED_AT, updatedAt: SEEDED_AT,
    }).returning({ id: role.id }).all()
    const [noPermUser] = db.insert(appUser).values({
      organizationId: unitIdNJ, account: 'norectify', displayName: '无整改权限账号', status: 'active',
      createdAt: SEEDED_AT, updatedAt: SEEDED_AT,
    }).returning({ id: appUser.id }).all()
    db.insert(userRole).values({
      userId: noPermUser!.id, roleId: noPermRole!.id, scopeMode: 'all', validFrom: '2000-01-01', validUntil: null,
      status: 'active', grantedBy: adminId, grantedAt: SEEDED_AT,
    }).run()

    // C 的确认单编制并提交核对后停在「待核对」（接口形态用例的核对／风险入参形态用——不再往后办）
    await apiFetch(`/api/issues/${issueC}/confirmation`, { method: 'POST', body: {} })
    const cSubmitted = await apiFetch<ConfirmationView>(`/api/issues/${issueC}/confirmation/submit`, { method: 'POST' })
    expect(cSubmitted.status).toBe('checking')
  })
})

// ———————————————— 主链：确认→根因→措施→验证→关闭归档（一个 test 块逐步断言） ————————————————

describe('主链：台账查看→确认单→根因→措施→验证→关闭归档（办理状态逐行对照规格映射表）', () => {
  /** 期限的独立重算（期望值取独立真值——不引用服务的计算，只引用种子配置的事实）：生效日的次一工作日起
   *  数满 defaultWorkdays（期限规则配置）个工作日；工作日＝按 calendar 的 weekendDays 排周末、
   *  calendar_day 例外日修正（放假转休、补班转班），未覆盖年份按周末规则（与服务口径同一条规则，独立实现） */
  function recomputeDeadline(effectiveOn: string): { workdays: string[]; dueOn: string } {
    const [calendarSetting] = db.select().from(appSetting)
      .where(and(eq(appSetting.code, 'calendar'), eq(appSetting.status, 'active'))).all()
    const calendar = JSON.parse(calendarSetting.valueJson) as { year: number; weekendDays: string[] }
    const exceptions = new Map<string, boolean>(
      db.select({ date: calendarDay.calendarDate, isWorkday: calendarDay.isWorkday }).from(calendarDay)
        .where(eq(calendarDay.settingId, calendarSetting.id)).all().map((r) => [r.date, r.isWorkday]),
    )
    const isWorkday = (date: string): boolean => {
      if (date.slice(0, 4) === String(calendar.year)) {
        const exception = exceptions.get(date)
        if (exception !== undefined) return exception
      }
      return !calendar.weekendDays.includes(weekdayNameOf(date))
    }
    const workdays: string[] = []
    let cursor = effectiveOn
    while (workdays.length < 10) {
      cursor = nextDay(cursor)
      if (isWorkday(cursor)) workdays.push(cursor)
    }
    return { workdays, dueOn: workdays[workdays.length - 1]! }
  }

  it('台账查看与详情追溯 → 确认单编制（补充／附件／调险）→ 退回 → 重提 → 通过 → 签认生效（期限三列同事务落值、'
    + '对照快照工作日清单独立重算届满日）→ 根因（两条）→ 退回 → 重提 → 批准锁定 → 措施（纠正＋预防）→ 执行中 → '
    + '完成 → 提交验证（缺项逐条定位）→ 验证失败回整改 → 补证据再提 → 第二次通过 → 关闭归档（快照、保留期取最晚）', async () => {
    await loginAs('admin')

    // —— 台账查看与详情追溯（剧本第 1 步）：列表行与详情的来源追溯、办理时间线（M2（里程碑 2，计划与执行）入账事件在列）
    const ledger = await apiFetch<{ total: number; items: IssueLedgerRow[] }>('/api/issues')
    const rowA = ledger.items.find((r) => r.issueId === issueA)!
    expect(rowA).toMatchObject({
      ledgerStatus: 'registered', status: 'awaiting_confirmation', statusLabel: '待确认',
      category: 'finding', categoryLabel: '发现项', dueOn: null, canWithdraw: true,
    })
    expect(rowA.riskLevel).toBe(2) // 严重度 2×可能性 3＝6 → 二级（种子矩阵 4—12）
    expect(rowA.discoveredByName).toBe('张志明')
    const detail1 = await apiFetch<IssueDetail>(`/api/issues/${issueA}`)
    expect(detail1.source).toMatchObject({ taskCode: 'AP-2026-001', checklistCode: 'ORG 1.1', itemKey: 'S:ORG 1.1.1' })
    expect(detail1.discoveredBy.id).toBe(zhangId)
    expect(detail1.timeline.map((e) => e.action)).toContain('registered') // M2（里程碑 2，计划与执行）入账事件
    expect(detail1.confirmation).toBeNull()
    expect(detail1.rootCauseAnalysis).toBeNull()
    expect(detail1.actions).toEqual([])
    expect(detail1.verification).toBeNull()
    expect(detail1.smsIntegration).toBeNull()

    // —— 确认单编制（剧本第 2 步）：创建（服务端组装初始内容、CF（现场问题确认单）编号）→ 补充事实 →
    //    上传依据附件 → 调整风险（改严重度/可能性按当时矩阵重算）→ 提交核对
    const created = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation`, { method: 'POST', body: {} })
    expect(created.number).toMatch(/^\d{6}-SA-CF-NJFGS-\d{3}$/) // 编号规则：{年月}-{类型}-{种类}-{站点}-{序号}
    confirmationNumberOfA = created.number
    expect(created).toMatchObject({ status: 'draft', statusLabel: '编制中', contentRevision: 1 })
    expect(created.content).toMatchObject({ fact: detail1.fact, category: 'finding' })
    expect(created.content!.basis).toMatchObject({ checklistCode: 'ORG 1.1', itemKey: 'S:ORG 1.1.1' })
    expect(created.content!.risk).toMatchObject({ severity: 2, likelihood: 3, riskValue: 6, automaticRiskLevel: 2 })

    const patched = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation`, {
      method: 'POST', body: { fact: '主链 e2e（补充后）：手册已更新，现场作业指导书残留一处签署缺失。' },
    })
    expect(patched.contentRevision).toBe(2)
    expect(patched.content!.fact).toContain('补充后')

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]) // PNG（便携式网络图形）魔数开头
    const fd = new FormData()
    fd.append('file', new Blob([pngBytes]), '确认依据.png')
    const attachment = await apiFetch<{ fileId: number; fileName: string; contentRevision: number }>(
      `/api/issues/${issueA}/confirmation/attachment`, { method: 'POST', body: fd })
    expect(attachment).toMatchObject({ fileName: '确认依据.png', contentRevision: 2 })

    const riskAdjusted = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation`, {
      method: 'POST', body: { risk: { severity: 3, likelihood: 3 } }, // 3×3＝9 → 二级（4—12），矩阵快照随调整更新
    })
    expect(riskAdjusted.content!.risk).toMatchObject({ severity: 3, likelihood: 3, riskValue: 9, automaticRiskLevel: 2 })
    const riskEvent = riskAdjusted.events.find((e) => e.action === 'risk_adjusted')!
    expect(riskEvent.snapshot).toMatchObject({ before: { severity: 2, likelihood: 3, riskValue: 6 } }) // 旧值留事件快照

    const submitted = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation/submit`, { method: 'POST' })
    expect(submitted).toMatchObject({ status: 'checking', statusLabel: '待核对' })
    expect(submitted.workflowSnapshot).toMatchObject({
      settingId: expect.any(Number), revisionNo: 1,
      nodes: [{ code: 'check', permission: 'confirmation.sign' }, { code: 'sign', permission: 'confirmation.sign' }],
    })
    expect(submitted.events.find((e) => e.action === 'submitted')).toMatchObject({ state: 'pending', assignedTo: adminId }) // 待办落点＝同树第一位持码人

    // —— 核对退回（写意见）→ 补充重提（内容版本加一）→ 核对通过（剧本第 3 步）
    const returned = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation/check`, {
      method: 'POST', body: { decision: 'return', comment: 'e2e 退回：补充一句影响范围说明。' },
    })
    expect(returned).toMatchObject({ status: 'returned', statusLabel: '已退回' })
    expect(returned.events.find((e) => e.action === 'checked_returned')).toMatchObject({ state: 'pending', assignedTo: adminId })
    const resubmittedContent = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation`, {
      method: 'POST', body: { fact: '主链 e2e（重提）：手册已更新，残留签署缺失已定位到南京基地一处。' },
    })
    expect(resubmittedContent.contentRevision).toBe(4) // 编制补充（2）→ 风险调整（3）→ 退回重提（4）：每次内容修订加一
    const resubmitted = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation/submit`, { method: 'POST' })
    expect(resubmitted.status).toBe('checking')
    expect(resubmitted.events.filter((e) => e.action === 'checked_returned').every((e) => e.state === 'completed')).toBe(true) // 退回待办随重提办结
    const checked = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation/check`, {
      method: 'POST', body: { decision: 'pass' },
    })
    expect(checked).toMatchObject({ status: 'signing', statusLabel: '待签认' })

    // —— 签认生效：签认快照绑定人与内容版本；期限三列同事务落值（对照快照里的工作日清单独立重算届满日）；
    //    台账状态转「根因分析」（办理状态映射表第 2 行）
    const signed = await apiFetch<ConfirmationView>(`/api/issues/${issueA}/confirmation/sign`, {
      method: 'POST', body: { comment: 'e2e 签认：同意，按确认事实执行整改。' },
    })
    expect(signed).toMatchObject({ status: 'effective', statusLabel: '已生效' })
    expect(signed.signerSnapshot).toMatchObject({
      signerAccount: 'admin', rolesWithPermission: ['unit_signer'], signedContentRevision: 4,
    })
    const effectiveAt = signed.effectiveAt!
    const deadlineView = await apiFetch<DeadlineView>(`/api/issues/${issueA}/deadline`)
    expect(deadlineView.dueOn).toBe(deadlineView.originalDueOn) // 初始期限＝当前期限（首算）
    const basis = deadlineView.basisSnapshot!
    expect(basis).toMatchObject({ effectiveOn: chinaDateOf(effectiveAt), defaultWorkdays: 10, startRule: 'next_workday_after_confirmation_effective' })
    expect(basis.workdays).toHaveLength(10)
    const recomputed = recomputeDeadline(basis.effectiveOn) // 独立重算：种子日历例外日＋周末规则
    expect(basis.workdays).toEqual(recomputed.workdays)
    expect(basis.dueOn).toBe(recomputed.dueOn)
    expect(deadlineView.dueOn).toBe(basis.workdays[9]) // 届满日＝第 10 个工作日（对照快照清单手工核对）
    const [rowAAfterSign] = db.select().from(issue).where(eq(issue.id, issueA)).all()
    expect(rowAAfterSign!.status).toBe('root_analysis')
    expect((await apiFetch<IssueDetail>(`/api/issues/${issueA}`)).statusLabel).toBe('根因分析')
    expect((await apiFetch<{ items: IssueLedgerRow[] }>('/api/issues')).items.find((r) => r.issueId === issueA)!.dueOn).toBe(deadlineView.dueOn)

    // —— 根因填报（两条根因）→ 提交 → 单位领导退回 → 补充重提 → 批准（内容锁定）（剧本第 4 步）
    const analysisSaved = await apiFetch<RootCauseView>(`/api/issues/${issueA}/root-analysis`, {
      method: 'PUT',
      body: {
        method: 'five_why', process: 'e2e：为什么未同步→发布无现场核对→发布清单缺检查点→流程设计缺陷。',
        analyst: '史国向', evidenceNote: '确认单依据附件与发布记录。',
        causes: [
          { description: '手册发布流程缺少现场核对环节（e2e）', basis: '发布清单' },
          { description: '作业指导书版本管理责任不明确（e2e）', basis: '访谈记录' },
        ],
      },
    })
    expect(analysisSaved.causes).toHaveLength(2)
    expect(analysisSaved.causes.map((c) => c.sortOrder)).toEqual([1, 2])
    expect(analysisSaved.rootApprovalStatus).toBe('draft')
    const analysisSubmitted = await apiFetch<RootCauseView>(`/api/issues/${issueA}/root-analysis/submit`, { method: 'POST' })
    expect(analysisSubmitted.rootApprovalStatus).toBe('submitted')
    const rootPending = analysisSubmitted.events.find((e) => e.action === 'root_submitted')!
    expect(rootPending.state).toBe('pending')
    expect(rootPending.snapshot).toMatchObject({ approvePermission: 'rectify.approve' })
    const rootReturned = await apiFetch<RootCauseView>(`/api/issues/${issueA}/root-analysis/return`, {
      method: 'POST', body: { comment: 'e2e 退回：第二条根因请补充依据。' },
    })
    expect(rootReturned.rootApprovalStatus).toBe('returned')
    expect(rootReturned.approvalComment).toBe('e2e 退回：第二条根因请补充依据。')
    const resubmittedAnalysis = await apiFetch<RootCauseView>(`/api/issues/${issueA}/root-analysis`, {
      method: 'PUT',
      body: {
        method: 'five_why', process: 'e2e（重提）：分析过程已补充第二问依据。', analyst: '史国向', evidenceNote: '确认单依据附件与发布记录。',
        causes: [
          { id: analysisSaved.causes[0]!.id, description: '手册发布流程缺少现场核对环节（e2e）', basis: '发布清单' },
          { description: '作业指导书版本管理责任不明确（e2e，补充依据）', basis: '访谈记录与版本台账' },
        ],
      },
    })
    expect(resubmittedAnalysis.causes[1]!.basis).toBe('访谈记录与版本台账')
    await apiFetch<RootCauseView>(`/api/issues/${issueA}/root-analysis/submit`, { method: 'POST' })
    const rootApproved = await apiFetch<RootCauseView>(`/api/issues/${issueA}/root-analysis/approve`, {
      method: 'POST', body: { comment: 'e2e 批准：根因分析到位。' },
    })
    expect(rootApproved).toMatchObject({ rootApprovalStatus: 'approved', rootApprovalStatusLabel: '已批准' })
    expect((await apiFetch<IssueDetail>(`/api/issues/${issueA}`)).statusLabel).toBe('措施计划') // 根因批准 → action_planning
    // 内容锁定（domain-002 第 4 条）：批准后分析内容与条目不得增删改
    const lockedSave = await apiFetch(`/api/issues/${issueA}/root-analysis`, {
      method: 'PUT',
      body: { method: 'free', process: 'x', analyst: 'x', causes: [{ description: 'y' }] },
    }).catch((e: unknown) => e)
    expect((lockedSave as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(lockedSave)).toContain('批准后锁定')

    // —— 措施（纠正、预防各一）→ 执行中 → 完成（说明＋证据）（剧本第 6 步前半）
    const actionsCreated = await apiFetch<ActionIssueView>(`/api/issues/${issueA}/actions`, {
      method: 'POST', body: { rootCauseId: rootApproved.causes[0]!.id, actionType: 'corrective', description: 'e2e 纠正措施：更新现场作业指导书并逐项核对签署。' },
    })
    expect(actionsCreated.groups[0]!.actions).toHaveLength(1)
    const actionsCreated2 = await apiFetch<ActionIssueView>(`/api/issues/${issueA}/actions`, {
      method: 'POST', body: { rootCauseId: rootApproved.causes[0]!.id, actionType: 'preventive', description: 'e2e 预防措施：发布流程加入现场核对检查点。' },
    })
    const corrective = actionsCreated2.groups[0]!.actions.find((a) => a.actionType === 'corrective')!
    const preventive = actionsCreated2.groups[0]!.actions.find((a) => a.actionType === 'preventive')!
    expect(corrective.actionTypeLabel).toBe('纠正措施')
    expect(preventive.actionTypeLabel).toBe('预防措施')
    expect(actionsCreated2.dueOn).toBe(deadlineView.dueOn) // 措施不设独立期限——页面展示问题的当前期限
    // 读接口登录态通路径（工单 05 的 GET /api/issues/[id]/actions）：按根因分组（两条根因各一组、措施挂在第一组）与前提校验字段在场
    const actionsRead = await apiFetch<ActionIssueView>(`/api/issues/${issueA}/actions`)
    expect(actionsRead.groups).toHaveLength(2)
    expect(actionsRead.groups[0]!.rootCauseId).toBe(rootApproved.causes[0]!.id)
    expect(actionsRead.groups[0]!.actions.map((a) => a.actionType).sort()).toEqual(['corrective', 'preventive'])
    expect(actionsRead.groups[1]!.actions).toEqual([]) // 第二条根因下暂无措施
    expect(actionsRead.readiness).toMatchObject({ ready: expect.any(Boolean), missing: expect.any(Array) })

    const started = await apiFetch<ActionIssueView>(`/api/actions/${corrective.id}/transition`, {
      method: 'POST', body: { to: 'in_progress' },
    })
    expect(started.status).toBe('rectifying')
    expect((await apiFetch<IssueDetail>(`/api/issues/${issueA}`)).statusLabel).toBe('整改中') // 首条措施转执行中 → rectifying
    const completed = await apiFetch<ActionIssueView>(`/api/actions/${corrective.id}/transition`, {
      method: 'POST', body: { to: 'completed', executionNote: 'e2e 执行说明：两处指导书已换版，签署补齐。' },
    })
    expect(completed.groups[0]!.actions.find((a) => a.id === corrective.id)).toMatchObject({
      executionStatus: 'completed', executionStatusLabel: '已完成', completedAt: expect.any(String),
    })
    const evidenceFd = new FormData()
    evidenceFd.append('file', new Blob([new Uint8Array([5, 6, 7, 8])]), '纠正证据.png')
    const correctiveEvidence = await apiFetch<{ fileId: number; fileName: string }>(`/api/actions/${corrective.id}/evidence`, {
      method: 'POST', body: evidenceFd,
    })
    expect(correctiveEvidence.fileName).toBe('纠正证据.png')

    // —— 提交验证材料：缺证据时被拒、缺项逐条定位（D9）；补齐后首提建验证单与第 1 条记录（剧本第 6 步后半）
    const readiness = await apiFetch<VerifyReadiness>(`/api/issues/${issueA}/verify-readiness`)
    expect(readiness.ready).toBe(false)
    expect(readiness.missing).toHaveLength(3) // 预防措施：未完成＋缺执行说明＋缺证据——逐条报出
    expect(readiness.missing[0]).toContain('预防措施：发布流程加入现场核对检查点')
    expect(readiness.missing.join(' ')).toContain('没有证据附件')
    const missingSubmit = await apiFetch(`/api/issues/${issueA}/verification/materials`, { method: 'POST' }).catch((e: unknown) => e)
    expect((missingSubmit as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(missingSubmit)).toContain('预防措施')
    // 补齐：预防措施执行说明走修改接口、证据走上传接口
    await apiFetch(`/api/actions/${preventive.id}`, { method: 'PUT', body: { executionNote: 'e2e 执行说明（预防）：检查点已纳入发布清单第 4 项并宣贯。' } })
    await apiFetch<ActionIssueView>(`/api/actions/${preventive.id}/transition`, { method: 'POST', body: { to: 'in_progress' } })
    await apiFetch<ActionIssueView>(`/api/actions/${preventive.id}/transition`, { method: 'POST', body: { to: 'completed' } })
    const preventiveFd = new FormData()
    preventiveFd.append('file', new Blob([new Uint8Array([9, 10])]), '预防证据.png')
    await apiFetch(`/api/actions/${preventive.id}/evidence`, { method: 'POST', body: preventiveFd })
    expect((await apiFetch<VerifyReadiness>(`/api/issues/${issueA}/verify-readiness`)).ready).toBe(true)

    const materialsSubmitted = await apiFetch<VerificationIssueView>(`/api/issues/${issueA}/verification/materials`, { method: 'POST' })
    verificationNumberOfA = materialsSubmitted.verification!.number
    expect(verificationNumberOfA).toMatch(/^\d{6}-SA-VR-NJFGS-\d{3}$/) // VR（整改验证单）编号
    expect(materialsSubmitted.verification).toMatchObject({ status: 'awaiting_verification', statusLabel: '待验证' })
    expect(materialsSubmitted.records).toHaveLength(1)
    expect(materialsSubmitted.defaultVerifier).toMatchObject({ id: zhangId, name: '张志明' }) // 默认带出原发现审计员（D5）
    expect(materialsSubmitted.issueStatusLabel).toBe('待验证') // 验证材料首提 → awaiting_verification
    const materialFd = new FormData()
    materialFd.append('file', new Blob([Buffer.from('e2e 另附验证材料：整改前后对比清单。', 'utf8')]), '另附材料.txt')
    const extraMaterial = await apiFetch<{ fileName: string }>(`/api/verifications/${materialsSubmitted.verification!.id}/materials`, {
      method: 'POST', body: materialFd,
    })
    expect(extraMaterial.fileName).toBe('另附材料.txt')

    // —— 验证失败（意见必填、回整改）→ 补证据再提交 → 第二次记录通过（剧本第 7 步）
    const verificationId = materialsSubmitted.verification!.id
    const noComment = await apiFetch(`/api/verifications/${verificationId}/records/1/conclude`, {
      method: 'POST', body: { method: 'document', conclusion: 'fail' },
    }).catch((e: unknown) => e)
    expect((noComment as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noComment)).toContain('意见必填')
    await loginAs('zhangzhiming') // 原发现审计员办验证（rectify.verify——审计员持码）
    const failed = await apiFetch<VerificationIssueView>(`/api/verifications/${verificationId}/records/1/conclude`, {
      method: 'POST', body: { method: 'document', conclusion: 'fail', comment: 'e2e 验证不通过：旧版作业指导书仍在流转，退回补充整改。' },
    })
    expect(failed.verification).toMatchObject({ status: 'returned', statusLabel: '已退回' })
    expect(failed.records[0]).toMatchObject({
      conclusion: 'fail', conclusionLabel: '不通过', methodLabel: '文件审核',
      verifiedBy: { id: zhangId, name: '张志明' }, processingResult: 'return',
    })
    expect(failed.issueStatusLabel).toBe('整改中') // 验证失败 → rectifying（办理状态映射表）
    // 当次记录与材料冻结：再办第 1 次被拒（不能清空失败历史——VERIFY-03）
    const frozen = await apiFetch(`/api/verifications/${verificationId}/records/1/conclude`, {
      method: 'POST', body: { method: 'document', conclusion: 'pass' },
    }).catch((e: unknown) => e)
    expect((frozen as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(frozen)).toContain('不能清空失败历史')
    // 补证据再提交：同一验证单追加第 2 条记录（attempt_no 递增）——整改侧动作回到整改责任人办理
    await loginAs('admin')
    const supplementaryFd = new FormData()
    supplementaryFd.append('file', new Blob([new Uint8Array([11, 12])]), '补证据.png')
    await apiFetch<ActionIssueView>(`/api/actions/${corrective.id}`, { method: 'PUT', body: { executionNote: 'e2e 执行说明（补充）：旧版指导书已全部回收，附回收记录。' } })
    await apiFetch(`/api/actions/${corrective.id}/evidence`, { method: 'POST', body: supplementaryFd })
    const resubmittedMaterials = await apiFetch<VerificationIssueView>(`/api/issues/${issueA}/verification/materials`, { method: 'POST' })
    expect(resubmittedMaterials).toMatchObject({ issueStatus: 'awaiting_verification', issueStatusLabel: '待验证' }) // 再提：验证单与问题同事务回待验证（办理状态映射表）
    expect(resubmittedMaterials.verification!.number).toBe(verificationNumberOfA) // 再提沿用同一验证单
    expect(resubmittedMaterials.records.map((r) => r.attemptNo)).toEqual([1, 2])
    expect(resubmittedMaterials.records[0]!.conclusion).toBe('fail') // 历次结论保留
    await loginAs('zhangzhiming')
    const passed = await apiFetch<VerificationIssueView>(`/api/verifications/${verificationId}/records/2/conclude`, {
      method: 'POST', body: { method: 'onsite', conclusion: 'pass', comment: 'e2e 第二次验证通过：现场核对换版与签署齐全。' },
    })
    expect(passed.verification).toMatchObject({ status: 'passed', statusLabel: '已通过' })
    expect(passed.records[1]).toMatchObject({ conclusion: 'pass', processingResult: 'close', methodLabel: '现场验证' })

    // —— 关闭归档：归档快照、文件保留期取最晚；关闭不改评估（VERIFY-05／RULE-04）
    const [closedRow] = db.select().from(issue).where(eq(issue.id, issueA)).all()
    expect(closedRow!.status).toBe('closed')
    expect(closedRow!.closedAt).not.toBeNull()
    expect(closedRow!.archivedAt).not.toBeNull()
    const archivedOn = chinaDateOf(closedRow!.archivedAt!)
    expect(closedRow!.retentionUntil).toBe(addCalendarYears(archivedOn, 3)) // 归档日加三个日历年（独立重算）
    const archiveSnapshot = JSON.parse(closedRow!.archiveSnapshotJson!) as {
      confirmation: { number: string } | null; rootCauses: unknown[]; correctiveActions: unknown[]
      verification: { number: string } | null; verificationRecords: unknown[]; events: unknown[]; cause: { kind: string }
    }
    expect(archiveSnapshot.confirmation!.number).toBe(confirmationNumberOfA)
    expect(archiveSnapshot.rootCauses).toHaveLength(2)
    expect(archiveSnapshot.correctiveActions).toHaveLength(2)
    expect(archiveSnapshot.verification!.number).toBe(verificationNumberOfA)
    expect(archiveSnapshot.verificationRecords).toHaveLength(2)
    expect(archiveSnapshot.events.length).toBeGreaterThan(10) // 全程事件收齐
    expect(archiveSnapshot.cause).toMatchObject({ kind: 'verification_pass' })
    // 存档文件保留期取最晚（只延不缩）：确认单附件＋措施证据×3＋验证材料 → 全部落到同一保留期
    const linkedFiles = db.select({ id: storedFile.id, retention: storedFile.retentionUntil })
      .from(fileLink).innerJoin(storedFile, eq(fileLink.fileId, storedFile.id))
      .where(and(eq(fileLink.objectType, 'corrective_action'), inArray(fileLink.objectId, [corrective.id, preventive.id]))).all()
    const confirmationFileId = db.select({ id: storedFile.id, retention: storedFile.retentionUntil }).from(fileLink)
      .innerJoin(storedFile, eq(fileLink.fileId, storedFile.id))
      .where(and(eq(fileLink.objectType, 'problem_confirmation'), eq(fileLink.usage, 'attachment'))).all()
    const verificationFiles = db.select({ id: storedFile.id, retention: storedFile.retentionUntil }).from(fileLink)
      .innerJoin(storedFile, eq(fileLink.fileId, storedFile.id))
      .where(and(eq(fileLink.objectType, 'problem_verification'), eq(fileLink.usage, 'evidence'))).all()
    for (const file of [...linkedFiles, ...confirmationFileId, ...verificationFiles]) {
      expect(file.retention).toBe(closedRow!.retentionUntil)
    }
    // 关闭不改评估：源评估结论与实际评估日期不动、入账编号不重排（VERIFY-05、RULE-04——义务①汇总侧）
    const [baselineAssessment] = db.select().from(assessment).where(eq(assessment.id, issueABaseline!.assessmentId)).all()
    expect(baselineAssessment!.conclusion).toBe('documented_only')
    expect(baselineAssessment!.assessedOn).toBe('2027-03-10')
    expect(closedRow!.number).toBe(issueABaseline!.number)

    // 台账终态：已关闭（办理状态映射表最后一行——观察项不整改关闭与本行走同一 closed 态）
    const finalLedger = await apiFetch<{ items: IssueLedgerRow[] }>('/api/issues?status=closed')
    expect(finalLedger.items.find((r) => r.issueId === issueA)).toMatchObject({
      statusLabel: '已关闭', canWithdraw: false,
    })
    // 关闭日期区间筛选按关闭日落表
    expect((await apiFetch<{ items: IssueLedgerRow[] }>(`/api/issues?closedFrom=${todayInChina()}&closedTo=${todayInChina()}`))
      .items.some((r) => r.issueId === issueA)).toBe(true)
    await loginAs('admin')
  })
})

// ———————————————— 支线一：延期与预警、催办（工单 03＋07） ————————————————

describe('支线：延期申请与批准、预警页分级列表与催办', () => {
  it('B 走确认生效与根因批准（措施执行中）→ 期限直改进逾期升级档（数据准备先例）→ 预警页分级与双收件人通知行'
    + '→ 延期申请与单位领导批准（旧值保留在延期单、updated_revision 递增、预警档位变化）→ 催办（责任人收到）', async () => {
    await loginAs('admin')
    // B 的前置链（简办：编制→提交→核对通过→签认生效→根因→批准→措施执行中）
    await apiFetch(`/api/issues/${issueB}/confirmation`, { method: 'POST', body: {} })
    await apiFetch(`/api/issues/${issueB}/confirmation`, { method: 'POST', body: { fact: '延期支线 e2e：备件到货延期影响整改。' } })
    await apiFetch(`/api/issues/${issueB}/confirmation/submit`, { method: 'POST' })
    await apiFetch(`/api/issues/${issueB}/confirmation/check`, { method: 'POST', body: { decision: 'pass' } })
    await apiFetch(`/api/issues/${issueB}/confirmation/sign`, { method: 'POST', body: {} })
    await apiFetch<RootCauseView>(`/api/issues/${issueB}/root-analysis`, {
      method: 'PUT',
      body: { method: 'fishbone', process: '延期支线 e2e：鱼骨图分析。', analyst: '史国向', evidenceNote: '', causes: [{ description: '延期支线根因（e2e）', basis: '' }] },
    })
    await apiFetch(`/api/issues/${issueB}/root-analysis/submit`, { method: 'POST' })
    const bApproved = await apiFetch<RootCauseView>(`/api/issues/${issueB}/root-analysis/approve`, { method: 'POST', body: {} })
    const bAction = await apiFetch<ActionIssueView>(`/api/issues/${issueB}/actions`, {
      method: 'POST', body: { rootCauseId: bApproved.causes[0]!.id, actionType: 'corrective', description: '延期支线措施：更换备件并复训。' },
    })
    const bActionId = bAction.groups[0]!.actions[0]!.id
    await apiFetch(`/api/actions/${bActionId}/transition`, { method: 'POST', body: { to: 'in_progress' } })

    // 数据准备（照 tools/smoke-m3-prep.ts --with-alerts 先例直改期限列）：真实链路算出的期限都在未来十来天、
    // 够不到预警窗；把 B 的当前期限直改到今天−3 天（逾期升级 3 日档——种子演示阈值临期 [2,5]、升级 [3,7]）
    const today = todayInChina()
    const shiftDays = (date: string, n: number) =>
      new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
    db.update(issue).set({ dueOn: shiftDays(today, -3) }).where(eq(issue.id, issueB)).run()

    // 预警页（打开即现算并同步通知行——推导不回写，issue 无任何列被写）
    const alerts1 = await apiFetch<AlertView & { sync: AlertSyncOutcome }>('/api/issues/alerts')
    expect(alerts1.today).toBe(today) // 「今天」复用 shared/utils 那一份（中国时区日历日）
    const bAlert1 = alerts1.rows.find((r) => r.issueId === issueB)!
    expect(bAlert1).toMatchObject({
      kind: 'overdue_escalated', escalationDays: 3, daysLate: 3,
      responsiblePersonId: leaderId, discoveredById: zhangId,
    })
    expect(bAlert1.levelLabel).toContain('逾期升级')
    const [bRowBefore] = db.select().from(issue).where(eq(issue.id, issueB)).all()
    const bAlertRows = alerts1.sync.items.find((i) => i.issueId === issueB)!
    expect(bAlertRows.eventAction).toBe('overdue_escalated') // 逾期升级记业务事件（dedupKey 幂等）
    const bNotifications = db.select().from(notification).where(eq(notification.objectId, issueB)).all()
    expect(bNotifications).toHaveLength(2) // 双收件人（D7）：整改责任人＋原发现审计员各一行
    expect(new Set(bNotifications.map((n) => n.recipientId))).toEqual(new Set([leaderId, zhangId]))
    expect(bNotifications.every((n) => n.objectType === 'issue' && n.urgency === 'high')).toBe(true)
    expect(bNotifications.some((n) => n.title.includes('已逾期 3 天'))).toBe(true)

    // 延期申请：整改责任人（演示管理员兼演）对整改中的 B 申请；申请前期限不变
    const [bRowAtRequest] = db.select().from(issue).where(eq(issue.id, issueB)).all()
    const revisionBeforeApprove = bRowAtRequest!.updatedRevision
    const requested = await apiFetch<ExtensionView>(`/api/issues/${issueB}/extensions`, {
      method: 'POST', body: { requestedDueOn: shiftDays(today, 2), reason: 'e2e 延期：备件到货延期，需顺延整改完成日期。' },
    })
    expect(requested).toMatchObject({ status: 'submitted', statusLabel: '待审批', oldDueOn: shiftDays(today, -3) })
    expect(db.select().from(issue).where(eq(issue.id, issueB)).all()[0]!.dueOn).toBe(shiftDays(today, -3)) // 批准前不改当前期限
    // 同一时刻仅一项待审批
    const dupRequest = await apiFetch(`/api/issues/${issueB}/extensions`, {
      method: 'POST', body: { requestedDueOn: shiftDays(today, 9), reason: 'e2e 再次申请' },
    }).catch((e: unknown) => e)
    expect((dupRequest as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(dupRequest)).toContain('待审批的延期申请')
    // 单位领导批准：同一事务更新当前期限、旧值与新值保留在延期单行与业务事件（ACTION-05）
    const approved = await apiFetch<ExtensionView>(`/api/extensions/${requested.extensionId}/approve`, {
      method: 'POST', body: { comment: 'e2e 批准：情况属实，同意顺延。' },
    })
    expect(approved).toMatchObject({ status: 'approved', statusLabel: '已批准', oldDueOn: shiftDays(today, -3), requestedDueOn: shiftDays(today, 2) })
    const [bRowAfter] = db.select().from(issue).where(eq(issue.id, issueB)).all()
    expect(bRowAfter!.dueOn).toBe(shiftDays(today, 2))
    expect(bRowAfter!.originalDueOn).toBe(bRowBefore!.originalDueOn) // 初始期限不动（确认生效时首算）
    expect(bRowAfter!.updatedRevision).toBe(revisionBeforeApprove + 1) // updated_revision 递增
    const extensionList = await apiFetch<ExtensionIssueView>(`/api/issues/${issueB}/extensions`)
    expect(extensionList.approvedCount).toBe(1)
    expect(extensionList.pending).toBeNull()
    expect(extensionList.items[0]!.approvedBy!.name).toBe('演示管理员')
    // 延期单不编号：extension_request 行没有编号列（「字段撑不住」清单第 2 条——登记核对）
    expect(Object.keys(db.select().from(extensionRequest).where(eq(extensionRequest.id, requested.extensionId)).all()[0]!))
      .not.toContain('number')

    // 预警档位变化：再开预警页——B 从「逾期升级 3 日档」变为「临期 2 日档」（eventKey 不同→新通知行）
    const alerts2 = await apiFetch<AlertView & { sync: AlertSyncOutcome }>('/api/issues/alerts')
    const bAlert2 = alerts2.rows.find((r) => r.issueId === issueB)!
    expect(bAlert2).toMatchObject({ kind: 'due_soon', windowDays: 2, daysLeft: 2 })
    expect(bAlert2.levelLabel).toContain('临期')
    expect(alerts2.summary.overdueEscalated).toBe(0)
    const bNotifications2 = db.select().from(notification).where(eq(notification.objectId, issueB)).all()
    expect(bNotifications2).toHaveLength(3) // 旧逾期两行保留＋新临期一行（整改责任人）
    expect(bNotifications2.filter((n) => n.category === '临期').map((n) => n.recipientId)).toEqual([leaderId])

    // 催办：持 ledger.manage 者对临期/逾期问题催办——整改责任人收站内通知行并记业务事件
    const remind = await apiFetch<IssueRemindOutcome>(`/api/issues/${issueB}/remind`, { method: 'POST' })
    expect(remind).toMatchObject({ kind: 'due_soon', notifiedCount: 1, skippedCount: 0 })
    expect(remind.recipients[0]).toMatchObject({ userId: leaderId, role: 'responsible' })
    const remindRows = db.select().from(notification)
      .where(and(eq(notification.objectId, issueB), eq(notification.eventKey, `issue.remind.${issueB}.${today}`))).all()
    expect(remindRows).toHaveLength(1)
    expect(remindRows[0]!.content).toContain(shiftDays(today, 2))
    const [remindEvent] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, issueB), eq(businessEvent.action, 'reminded'))).all()
    expect(remindEvent).toBeDefined()
    // 同日重复催办：通知行幂等（uq_notification_event 兜底）、调用成功、事件仍记
    const remindAgain = await apiFetch<IssueRemindOutcome>(`/api/issues/${issueB}/remind`, { method: 'POST' })
    expect(remindAgain).toMatchObject({ notifiedCount: 0, skippedCount: 1 })
    // 批量催办：清单去重后逐项落库
    const batch = await apiFetch<IssueRemindOutcome[]>('/api/issues/remind-batch', {
      method: 'POST', body: { issueIds: [issueB, issueB] },
    })
    expect(batch).toHaveLength(1)
    // 不在预警范围的问题催办被拒（可读 400——O1 此刻还没有期限：确认单未生效）
    const notDue = await apiFetch(`/api/issues/${issueO1}/remind`, { method: 'POST' }).catch((e: unknown) => e)
    expect((notDue as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(notDue)).toContain('还没有期限')

    // —— 延期驳回接口（工单 03，四形态——R23（第 23 轮）必改补位）：对 B（当前期限＝今天＋2）再申请一项，
    //    缺意见 400、未登录 401、审计员（无 rectify.approve）403，单位领导驳回（意见必填入延期单行与业务事件、
    //    不改当前期限），驳回不阻止按当前期限重新申请（无次数硬上限——待审批唯一约束随办结解除）
    const secondRequest = await apiFetch<ExtensionView>(`/api/issues/${issueB}/extensions`, {
      method: 'POST', body: { requestedDueOn: shiftDays(today, 9), reason: 'e2e 第二次延期：备件仍在途，需再顺延。' },
    })
    expect(secondRequest).toMatchObject({ status: 'submitted', statusLabel: '待审批', oldDueOn: shiftDays(today, 2) })
    const noRejectComment = await apiFetch(`/api/extensions/${secondRequest.extensionId}/reject`, {
      method: 'POST', body: {},
    }).catch((e: unknown) => e)
    expect((noRejectComment as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noRejectComment)).toContain('驳回意见必填')
    clearSession()
    const unauthReject = await apiFetch(`/api/extensions/${secondRequest.extensionId}/reject`, {
      method: 'POST', body: { comment: 'x' },
    }).catch((e: unknown) => e)
    expect((unauthReject as FetchError<any>).statusCode).toBe(401)
    await loginAs('hejia') // 审计员：没有 rectify.approve（权限闸在取 body 之前）
    const forbiddenReject = await apiFetch(`/api/extensions/${secondRequest.extensionId}/reject`, {
      method: 'POST', body: { comment: 'x' },
    }).catch((e: unknown) => e)
    expect((forbiddenReject as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbiddenReject)).toContain('根因整体审批与延期审批')
    await loginAs('admin')
    const rejectedExtension = await apiFetch<ExtensionView>(`/api/extensions/${secondRequest.extensionId}/reject`, {
      method: 'POST', body: { comment: 'e2e 驳回：第二次顺延理由不充分，先按当前期限完成整改。' },
    })
    expect(rejectedExtension).toMatchObject({
      status: 'rejected', statusLabel: '已驳回',
      approvalComment: 'e2e 驳回：第二次顺延理由不充分，先按当前期限完成整改。',
    })
    expect(db.select().from(issue).where(eq(issue.id, issueB)).all()[0]!.dueOn).toBe(shiftDays(today, 2)) // 驳回不改当前期限
    const [rejectedEvent] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'extension_request'), eq(businessEvent.objectId, secondRequest.extensionId), eq(businessEvent.action, 'rejected'))).all()
    expect(rejectedEvent!.comment).toContain('e2e 驳回') // 驳回意见同时留业务事件
    const afterRejectList = await apiFetch<ExtensionIssueView>(`/api/issues/${issueB}/extensions`)
    expect(afterRejectList).toMatchObject({ pending: null, approvedCount: 1 }) // 驳回后无待审批项、已批准数不变
    const thirdRequest = await apiFetch<ExtensionView>(`/api/issues/${issueB}/extensions`, {
      method: 'POST', body: { requestedDueOn: shiftDays(today, 9), reason: 'e2e 驳回后再申请：补充备件到货证明后重新申请。' },
    })
    expect(thirdRequest).toMatchObject({ status: 'submitted', oldDueOn: shiftDays(today, 2) }) // 驳回后可再申请
  })
})

// ———————————————— 支线二：SMS（安全管理体系）模拟推送（工单 08） ————————————————

describe('支线：SMS（安全管理体系）推送（成功回执、失败重试、外部状态不回写问题）', () => {
  it('F 首推成功（外部编号、请求快照含来源标识与附件归集计数）→ E 用演示失败开关制造失败 → 重试成功'
    + '（同一行同一幂等键、retry_count 递增）→ issue 整行任何列不写（本系统主控）', async () => {
    await loginAs('admin')
    // F 与 E 的前置：确认单签认生效（推送前提＝已入账＋确认单已生效）
    for (const issueId of [issueF, issueE]) {
      await apiFetch(`/api/issues/${issueId}/confirmation`, { method: 'POST', body: {} })
      await apiFetch(`/api/issues/${issueId}/confirmation/submit`, { method: 'POST' })
      await apiFetch(`/api/issues/${issueId}/confirmation/check`, { method: 'POST', body: { decision: 'pass' } })
      await apiFetch(`/api/issues/${issueId}/confirmation/sign`, { method: 'POST', body: {} })
    }

    // 首推成功：外部编号确定性（SMSR（模拟回执编号前缀）-年月日-问题标识补零）、请求快照带来源标识与办理状态（INT-03）
    const [fBefore] = db.select().from(issue).where(eq(issue.id, issueF)).all()
    const pushed = await apiFetch<{ record: SmsRecordView }>(`/api/issues/${issueF}/sms-push`, { method: 'POST' })
    const today = todayInChina().replaceAll('-', '')
    expect(pushed.record).toMatchObject({
      systemCode: 'SMS', objectType: 'issue', mode: 'simulated', status: 'success',
      externalId: `SMSR-${today}-${String(issueF).padStart(6, '0')}`, retryCount: 0,
    })
    expect(pushed.record.requestSnapshot!.issue).toMatchObject({ issueId: issueF, number: fBefore!.number, status: 'root_analysis' })
    expect(pushed.record.requestSnapshot!.source).toMatchObject({ checklistCode: 'ORG 2.2' })
    expect(pushed.record.requestSnapshot!.attachments.total).toBe(0) // 链上还没有附件
    // 外部状态不回写问题（确认记录第 19 项——本系统主控）：issue 整行任何列不写（深比对）
    const [fAfter] = db.select().from(issue).where(eq(issue.id, issueF)).all()
    expect(fAfter).toEqual(fBefore)
    // 重复推送被拒（一问题一行）：成功无需再推
    const dupPush = await apiFetch(`/api/issues/${issueF}/sms-push`, { method: 'POST' }).catch((e: unknown) => e)
    expect((dupPush as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(dupPush)).toContain('已有推送记录')
    // 成功后重试给可读拒因
    const retryAfterSuccess = await apiFetch(`/api/issues/${issueF}/sms-retry`, { method: 'POST' }).catch((e: unknown) => e)
    expect((retryAfterSuccess as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(retryAfterSuccess)).toContain('无需重试')

    // 演示失败开关制造失败（服务层参数注入——开关不经接口入参）：E 首推失败、外部编号为空
    const actor = { id: adminId, account: 'admin', displayName: '演示管理员' }
    const failed = pushSms(db, actor, issueE, new Date().toISOString(), { simulateFailure: true })
    expect(failed.record).toMatchObject({ status: 'failure', externalId: null, retryCount: 0 })
    expect(failed.record.responseSnapshot!.reason).toContain('演示失败开关')
    // 读接口：已推送的回集成行视图、未推送的问题 record:null（空态不是 404）
    expect((await apiFetch<{ record: SmsRecordView | null }>(`/api/issues/${issueE}/sms-record`)).record!.status).toBe('failure')
    expect((await apiFetch<{ record: SmsRecordView | null }>(`/api/issues/${issueO1}/sms-record`)).record).toBeNull()

    // 重试成功（经接口——关闭开关后）：沿用同一行与同一幂等键、retry_count 递增
    const [eBefore] = db.select().from(issue).where(eq(issue.id, issueE)).all()
    const retried = await apiFetch<{ record: SmsRecordView }>(`/api/issues/${issueE}/sms-retry`, { method: 'POST' })
    expect(retried.record).toMatchObject({
      status: 'success', retryCount: 1,
      externalId: `SMSR-${today}-${String(issueE).padStart(6, '0')}`,
      idempotencyKey: `sms.push.${issueE}`,
    })
    expect(db.select().from(integrationRecord).where(eq(integrationRecord.objectId, issueE)).all()).toHaveLength(1) // 一问题一行
    // 外部状态不回写问题：重试前后 issue 整行不变（深比对）
    const [eAfter] = db.select().from(issue).where(eq(issue.id, issueE)).all()
    expect(eAfter).toEqual(eBefore)
    // 推送与重试各记一条业务事件（对象类型 issue、快照含集成行标识）
    const smsEvents = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, issueE))).all()
      .filter((e) => e.action === 'sms_pushed' || e.action === 'sms_retried')
    expect(smsEvents.map((e) => e.action).sort()).toEqual(['sms_pushed', 'sms_retried'])
  })
})

// ———————————————— 支线三：来源差异与受控撤销（工单 01 的 D21 侧）＋观察项处置（工单 04） ————————————————

describe('支线：来源差异标记、受控撤销、观察项升级与不整改关闭', () => {
  it('台账「源评估已变化」标记与两边结论 → 未签认的 D 受控撤销（未生效确认单行保留、原因与受影响单据留事件）'
    + '→ 已签认的 E 保持并展示前后结论对比（撤销被拒）→ O1 升级为发现项（原编号保留、original_category 留痕）'
    + '→ O2 不整改关闭（归档保留期落值、归因 observation_no_action）', async () => {
    await loginAs('admin')
    // 台账标记：D（未签认）与 E（已签认——支线二里已生效）都命中「源评估已变化」，展示两边结论
    const ledger = await apiFetch<{ items: IssueLedgerRow[] }>('/api/issues')
    const rowD = ledger.items.find((r) => r.issueId === issueD)!
    const rowE = ledger.items.find((r) => r.issueId === issueE)!
    for (const row of [rowD, rowE]) {
      expect(row.divergence).toMatchObject({ currentConclusion: 'documented_implemented', currentConclusionLabel: '已文件化且已实施' })
      expect(row!.divergence!.registeredConclusionLabel).toContain('不符合')
    }
    const detailE = await apiFetch<IssueDetail>(`/api/issues/${issueE}`)
    expect(detailE.divergence!.currentConclusionLabel).toBe('已文件化且已实施') // 前后结论对比（详情区块）
    expect(detailE.confirmation!.status).toBe('effective')

    // 未签认的一条受控撤销（D6）：D 还在待确认、无确认单——可撤销；原因必填、记业务事件
    const noReason = await apiFetch(`/api/issues/${issueD}/withdraw`, { method: 'POST', body: { reason: ' ' } }).catch((e: unknown) => e)
    expect((noReason as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noReason)).toContain('撤销原因必填')
    const withdrawn = await apiFetch<{ ledgerStatus: string; status: string }>(`/api/issues/${issueD}/withdraw`, {
      method: 'POST', body: { reason: 'e2e 撤销：源评估退回补充后结论已翻转为符合，问题不再成立。' },
    })
    expect(withdrawn).toMatchObject({ ledgerStatus: 'withdrawn', status: 'withdrawn' })
    const rowDAfter = (await apiFetch<{ items: IssueLedgerRow[] }>('/api/issues')).items.find((r) => r.issueId === issueD)!
    expect(rowDAfter).toMatchObject({ ledgerStatusLabel: '已撤销', statusLabel: '已撤销', canWithdraw: false }) // 撤销的问题保留展示（ISSUE-05）
    const detailD = await apiFetch<IssueDetail>(`/api/issues/${issueD}`)
    expect(detailD.withdrawal).toMatchObject({ reason: 'e2e 撤销：源评估退回补充后结论已翻转为符合，问题不再成立。', byName: '演示管理员' })
    expect(detailD.withdrawal!.at).not.toBeNull()
    // 撤销不释放 assessment_id 唯一键：同一评估不会再派生新问题（ISSUE-02——服务层细则不重复铺，此处核行）
    const dRow = db.select().from(issue).where(eq(issue.id, issueD)).all()[0]!
    expect(db.select().from(issue).where(eq(issue.assessmentId, dRow.assessmentId)).all()).toHaveLength(1)

    // 已签认的一条保持：E 的撤销被拒（已进入根因分析——D6 阶段窗外，COMMON-05 从严：只保持并展示差异）
    const keepAttempt = await apiFetch(`/api/issues/${issueE}/withdraw`, {
      method: 'POST', body: { reason: 'x' },
    }).catch((e: unknown) => e)
    expect((keepAttempt as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(keepAttempt)).toContain('不能撤销')

    // 观察项 O1：确认生效 → 根因批准 → 升级为发现项（原编号保留、original_category 留痕、升级理由必填）
    for (const issueId of [issueO1, issueO2]) {
      await apiFetch(`/api/issues/${issueId}/confirmation`, { method: 'POST', body: {} })
      await apiFetch(`/api/issues/${issueId}/confirmation/submit`, { method: 'POST' })
      await apiFetch(`/api/issues/${issueId}/confirmation/check`, { method: 'POST', body: { decision: 'pass' } })
      await apiFetch(`/api/issues/${issueId}/confirmation/sign`, { method: 'POST', body: {} })
      await apiFetch<RootCauseView>(`/api/issues/${issueId}/root-analysis`, {
        method: 'PUT',
        body: { method: 'free', process: `观察项支线 e2e（${issueId === issueO1 ? '升级' : '不整改'}）：现状核对已满足要求。`, analyst: '史国向', evidenceNote: '', causes: [{ description: `观察项根因（e2e ${issueId}）`, basis: '' }] },
      })
      await apiFetch(`/api/issues/${issueId}/root-analysis/submit`, { method: 'POST' })
      await apiFetch(`/api/issues/${issueId}/root-analysis/approve`, { method: 'POST', body: {} })
    }
    const [o1Before] = db.select().from(issue).where(eq(issue.id, issueO1)).all()
    const upgraded = await apiFetch<{ decision: string; issueStatus: string }>(`/api/issues/${issueO1}/observation-disposition`, {
      method: 'POST', body: { decision: 'upgrade', reason: 'e2e 升级：该建议措施缺失已影响强制标准符合性，升级为发现项走完整闭环。' },
    })
    expect(upgraded).toMatchObject({ decision: 'upgrade', issueStatus: 'action_planning' })
    const [o1After] = db.select().from(issue).where(eq(issue.id, issueO1)).all()
    expect(o1After!.category).toBe('finding') // 类别翻发现项
    expect(o1After!.originalCategory).toBe('observation') // original_category 留痕（OBS-02）
    expect(o1After!.number).toBe(o1Before!.number) // 原编号保留、问题身份不变
    expect(o1After!.observationDisposition).toBe('upgrade')
    const rowO1 = (await apiFetch<{ items: IssueLedgerRow[] }>('/api/issues')).items.find((r) => r.issueId === issueO1)!
    expect(rowO1).toMatchObject({ categoryLabel: '发现项', originalCategoryLabel: '观察项', categoryUpgraded: true }) // 升级前后两列都展示

    // 观察项 O2：不整改关闭——同一事务关闭归档（可没有措施与验证单——domain-001 第 5 条）、保留期落值
    const noAction = await apiFetch<{ decision: string; issueStatus: string; archive: { retentionUntil: string; snapshotSections: string[] } | null }>(
      `/api/issues/${issueO2}/observation-disposition`, {
        method: 'POST', body: { decision: 'no_action', reason: 'e2e 不整改：该建议措施属前瞻性建议，当前阶段暂不安排，记录理由后关闭。' },
      })
    expect(noAction).toMatchObject({ decision: 'no_action', issueStatus: 'closed' })
    expect(noAction.archive!.snapshotSections).toEqual(['issue', 'confirmation', 'rootCauses', 'correctiveActions', 'verification', 'verificationRecords', 'extensionRequests', 'events'])
    const [o2Row] = db.select().from(issue).where(eq(issue.id, issueO2)).all()
    expect(o2Row!.status).toBe('closed')
    expect(o2Row!.closedAt).not.toBeNull()
    expect(o2Row!.retentionUntil).toBe(addCalendarYears(chinaDateOf(o2Row!.archivedAt!), 3)) // 归档保留期落值（独立重算）
    const o2Snapshot = JSON.parse(o2Row!.archiveSnapshotJson!) as { cause: { kind: string }; correctiveActions: unknown[]; verification: unknown }
    expect(o2Snapshot.cause).toMatchObject({ kind: 'observation_no_action' })
    expect(o2Snapshot.correctiveActions).toHaveLength(0) // 可没有措施与验证单
    expect(o2Snapshot.verification).toBeNull()
    // 处置决定人/理由/时间落列并记事件（OBS-01）
    expect(o2Row!.dispositionBy).toBe(adminId)
    expect(o2Row!.dispositionReason).toContain('e2e 不整改')
    const o2Events = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, issueO2))).all()
    expect(o2Events.map((e) => e.action)).toEqual(expect.arrayContaining(['observation_disposed', 'closed_archived']))
    // 决定记录后不提供反改：已关闭的 O2 再处置被拒（重开属后续受控流程——ARCH-04）
    const reDispose = await apiFetch(`/api/issues/${issueO2}/observation-disposition`, {
      method: 'POST', body: { decision: 'no_action', reason: 'x' },
    }).catch((e: unknown) => e)
    expect((reDispose as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(reDispose)).toContain('已关闭')
    // 发现项不能处置（OBS-01 只有观察项可处置——B 是整改中的发现项）
    const notObservation = await apiFetch(`/api/issues/${issueB}/observation-disposition`, {
      method: 'POST', body: { decision: 'no_action', reason: 'x' },
    }).catch((e: unknown) => e)
    expect((notObservation as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(notObservation)).toContain('只有观察项')
  })
})

// ———————————————— 接口形态：401／403／400／404（工单 01—08 每个新接口） ————————————————

describe('接口形态：未登录 401、无权 403、入参不合法 400、对象不存在 404', () => {
  it('台账与读接口（工单 01／03／04／06／07／08 读侧）：未登录 401；筛选值不合法 400；对象不存在 404；登录即可全量读', async () => {
    clearSession()
    for (const path of ['/api/issues', `/api/issues/${issueA}`, `/api/issues/${issueA}/deadline`, `/api/issues/${issueA}/extensions`,
      `/api/issues/${issueA}/root-analysis`, `/api/issues/${issueA}/actions`, `/api/issues/${issueA}/verification`,
      `/api/issues/${issueA}/sms-record`, '/api/issues/alerts']) {
      const res = await apiFetch(path).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode, path).toBe(401)
    }
    await loginAs('norectify') // 无整改权限账号：读接口只要登录（4.1 节管理层/查询人员行）
    expect((await apiFetch<{ total: number }>('/api/issues')).total).toBeGreaterThanOrEqual(6)
    expect((await apiFetch<AlertView>('/api/issues/alerts')).rows.length).toBeGreaterThanOrEqual(0)
    await loginAs('admin')
    for (const [name, bad] of [['类别', 'category=xx'], ['办理状态', 'status=xx'], ['风险等级', 'riskLevel=9'],
      ['发现日期', 'discoveredFrom=20270230'], ['责任单位', 'departmentId=abc']] as const) {
      const res = await apiFetch(`/api/issues?${bad}`).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode, name).toBe(400)
    }
    for (const path of ['/api/issues/999999', '/api/issues/999999/deadline', '/api/issues/999999/extensions',
      '/api/issues/999999/root-analysis', '/api/issues/999999/actions', '/api/issues/999999/verification',
      '/api/issues/999999/sms-record', '/api/issues/999999/remind', '/api/issues/999999/withdraw']) {
      const isPost = path.includes('remind') || path.includes('withdraw')
      const res = await apiFetch(path, isPost
        ? { method: 'POST', body: { reason: 'x' } } as const
        : {}).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode, path).toBe(404)
    }
  })

  it('写接口无权 403（六个权限码各至少一条；permission.denied 留痕）与未登录 401；入参不合法 400 的形态', async () => {
    // 未登录 401（写接口代表性形态）
    clearSession()
    const unauthCreate = await apiFetch(`/api/issues/${issueO1}/confirmation`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect((unauthCreate as FetchError<any>).statusCode).toBe(401)
    const unauthSubmit = await apiFetch(`/api/issues/${issueB}/extensions`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect((unauthSubmit as FetchError<any>).statusCode).toBe(401)
    const unauthSms = await apiFetch(`/api/issues/${issueO1}/sms-push`, { method: 'POST' }).catch((e: unknown) => e)
    expect((unauthSms as FetchError<any>).statusCode).toBe(401)

    // 无权 403：norectify 只持 checklist.custom.write——六个整改侧权限码都不持有
    await loginAs('norectify')
    const cases: [string, string, unknown][] = [
      ['confirmation.write', `/api/issues/${issueO1}/confirmation`, { method: 'POST', body: {} }],
      ['confirmation.sign', `/api/issues/${issueO1}/confirmation/check`, { method: 'POST', body: { decision: 'pass' } }],
      ['rectify.execute', `/api/issues/${issueB}/extensions`, { method: 'POST', body: { requestedDueOn: '2027-01-01', reason: 'x' } }],
      ['rectify.approve', `/api/extensions/999/approve`, { method: 'POST', body: {} }],
      ['rectify.verify', `/api/verifications/1/records/1/conclude`, { method: 'POST', body: { method: 'document', conclusion: 'pass' } }],
      ['ledger.manage', `/api/issues/${issueO1}/withdraw`, { method: 'POST', body: { reason: 'x' } }],
    ]
    const expectDeniedMessages: Record<string, string> = {
      'confirmation.write': '编制与提交确认单',
      'confirmation.sign': '确认单核对与签认',
      'rectify.execute': '根因填报与提交',
      'rectify.approve': '根因整体审批与延期审批',
      'rectify.verify': '验证办理',
      'ledger.manage': '台账管理动作',
    }
    for (const [code, path, init] of cases) {
      const res = await apiFetch(path, init).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode, `${code} ${path}`).toBe(403)
      expect(rejectReason(res), code).toContain(expectDeniedMessages[code]!)
    }
    // 审计员（何佳）对单位侧与管理侧写接口的 403（角色边界形态：审计员持 confirmation.write 但不持签认码）
    await loginAs('hejia')
    const auditorDenied = await apiFetch(`/api/issues/${issueO1}/confirmation/check`, { method: 'POST', body: { decision: 'pass' } }).catch((e: unknown) => e)
    expect((auditorDenied as FetchError<any>).statusCode).toBe(403)
    const auditorExtensionDenied = await apiFetch(`/api/issues/${issueB}/extensions`, { method: 'POST', body: { requestedDueOn: '2027-01-01', reason: 'x' } }).catch((e: unknown) => e)
    expect((auditorExtensionDenied as FetchError<any>).statusCode).toBe(403)
    // permission.denied 操作日志留痕（权限判定服务复用——M1（里程碑 1，检查单）那一套）
    const denials = db.select().from(operationLog).where(eq(operationLog.action, 'permission.denied')).all()
    expect(denials.length).toBeGreaterThanOrEqual(8)
    expect(denials.some((l) => (JSON.parse(l.detailsJson) as { permission?: string }).permission === 'rectify.verify')).toBe(true)

    await loginAs('admin')
    // 入参不合法 400（各接口的代表性形态——服务层已覆盖的细则不重复铺）
    const badDecision = await apiFetch(`/api/issues/${issueC}/confirmation/check`, { method: 'POST', body: { decision: 'maybe' } }).catch((e: unknown) => e)
    expect((badDecision as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badDecision)).toContain('pass（通过转签认）或 return（退回）')
    const badRisk = await apiFetch(`/api/issues/${issueC}/confirmation`, { method: 'POST', body: { risk: { severity: 9 } } }).catch((e: unknown) => e)
    expect((badRisk as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badRisk)).toContain('1—5 的整数')
    const badDate = await apiFetch(`/api/issues/${issueB}/extensions`, { method: 'POST', body: { requestedDueOn: '2027-02-30', reason: 'x' } }).catch((e: unknown) => e)
    expect((badDate as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badDate)).toContain('真实日期')
    const backwardDate = await apiFetch(`/api/issues/${issueB}/extensions`, { method: 'POST', body: { requestedDueOn: '2026-01-01', reason: 'x' } }).catch((e: unknown) => e)
    expect((backwardDate as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(backwardDate)).toContain('只能后延')
    const badMethod = await apiFetch(`/api/issues/${issueC}/root-analysis`, { method: 'PUT', body: { method: 'guess', process: 'x', analyst: 'x', causes: [] } }).catch((e: unknown) => e)
    expect((badMethod as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badMethod)).toContain('根因填报只在根因分析阶段')
    const bRootCause = db.select().from(rootCause).where(eq(rootCause.issueId, issueB)).all()[0]!
    const badActionType = await apiFetch(`/api/issues/${issueB}/actions`, { method: 'POST', body: { rootCauseId: bRootCause.id, actionType: 'huge', description: 'x' } }).catch((e: unknown) => e)
    expect((badActionType as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badActionType)).toContain('纠正）或 preventive（预防）')
    const badTransition = await apiFetch(`/api/actions/999999/transition`, { method: 'POST', body: { to: 'completed' } }).catch((e: unknown) => e)
    expect((badTransition as FetchError<any>).statusCode).toBe(404)
    const badConclusion = await apiFetch('/api/verifications/999999/records/1/conclude', {
      method: 'POST', body: { method: 'phone', conclusion: 'pass' },
    }).catch((e: unknown) => e)
    expect((badConclusion as FetchError<any>).statusCode).toBe(404)
    const badDisposition = await apiFetch(`/api/issues/${issueO2}/observation-disposition`, { method: 'POST', body: { decision: 'magic', reason: 'x' } }).catch((e: unknown) => e)
    expect((badDisposition as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badDisposition)).toContain('已关闭')
    const badBatch = await apiFetch('/api/issues/remind-batch', { method: 'POST', body: { issueIds: [] } }).catch((e: unknown) => e)
    expect((badBatch as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badBatch)).toContain('至少一个问题标识')
    // 前提不满足 400：SMS（安全管理体系）推送须已入账且确认单已生效（D 已受控撤销）
    const smsPrecondition = await apiFetch(`/api/issues/${issueD}/sms-push`, { method: 'POST' }).catch((e: unknown) => e)
    expect((smsPrecondition as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(smsPrecondition)).toContain('不能推送')
    // 已有确认单的问题再走编制分流：已生效确认单的受控补充被状态闸拦下（重复建单的一对一拒绝在服务层覆盖）
    const emptyPatch = await apiFetch(`/api/issues/${issueE}/confirmation`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect((emptyPatch as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(emptyPatch)).toContain('受控补充')
  })

  it('附件与材料的受控下载（工单 02／05／06）：三类对象各走一条通路径并记操作日志（evidence.download）', async () => {
    await loginAs('admin')
    // 确认单附件（对象类型 problem_confirmation）
    const confirmationLink = db.select().from(fileLink)
      .where(and(eq(fileLink.objectType, 'problem_confirmation'), eq(fileLink.usage, 'attachment'))).all()[0]!
    const confirmationDetail = await apiFetch<IssueDetail>(`/api/issues/${issueA}`)
    const confirmationId = confirmationDetail.confirmation!.confirmationId
    const attachmentDownload = await apiRequest(`/api/issues/${issueA}/confirmation/attachment/${confirmationLink.fileId}`)
    expect(attachmentDownload.status).toBe(200)
    expect(attachmentDownload.headers.get('content-disposition')).toContain('attachment')
    const inlinePreview = await apiRequest(`/api/issues/${issueA}/confirmation/attachment/${confirmationLink.fileId}?disposition=inline`)
    expect(inlinePreview.headers.get('content-disposition')).toContain('inline')
    // 措施证据（对象类型 corrective_action）与验证材料（对象类型 problem_verification）
    const actionLink = db.select().from(fileLink)
      .where(and(eq(fileLink.objectType, 'corrective_action'), eq(fileLink.usage, 'evidence'))).all()[0]!
    const actionDownload = await apiRequest(`/api/actions/${actionLink.objectId}/evidence/${actionLink.fileId}`)
    expect(actionDownload.status).toBe(200)
    const verificationLink = db.select().from(fileLink)
      .where(and(eq(fileLink.objectType, 'problem_verification'), eq(fileLink.usage, 'evidence'))).all()[0]!
    const materialDownload = await apiRequest(`/api/verifications/${verificationLink.objectId}/materials/${verificationLink.fileId}`)
    expect(materialDownload.status).toBe(200)
    // 操作日志：三类对象各记 evidence.download（义务⑦——动作沿用 evidence.download）
    const logs = db.select().from(operationLog).where(eq(operationLog.action, 'evidence.download')).all()
    const objectTypes = new Set(logs.map((l) => l.objectType))
    expect(objectTypes.has('problem_confirmation')).toBe(true)
    expect(objectTypes.has('corrective_action')).toBe(true)
    expect(objectTypes.has('problem_verification')).toBe(true)
    // 无下载权限 403（norectify 不持 evidence.download）
    await loginAs('norectify')
    const denied = await apiRequest(`/api/issues/${issueA}/confirmation/attachment/${confirmationLink.fileId}`)
    expect(denied.status).toBe(403)
    // 对象不存在 404 与路径归属 404（文件不属于路径中的对象）
    await loginAs('admin')
    expect((await apiRequest(`/api/issues/${issueA}/confirmation/attachment/999999`)).status).toBe(404)
    expect((await apiRequest(`/api/actions/${actionLink.objectId}/evidence/${verificationLink.fileId}`)).status).toBe(404)
    expect(confirmationId).toBeGreaterThan(0)
  })
})

// ———————————————— M2（里程碑 2，计划与执行）落点消费核对汇总＋登记核对（义务①⑩） ————————————————

describe('M2（里程碑 2，计划与执行）落点消费核对汇总与登记核对（义务①的汇总侧）', () => {
  it('落点核对：只读不重写的列整行比对；各空位由工单 03／04／06 落值；编号沿用不重排；复用件（权限、日志、事件、「今天」、报错映射）逐点钉住', async () => {
    await loginAs('admin')
    const baseline = issueABaseline!
    const [final] = db.select().from(issue).where(eq(issue.id, issueA)).all()
    // 只读不重写（M2（里程碑 2，计划与执行）写齐、本切片只读的列——ck_issue_registered_complete 把关的落点）
    expect(final!.number).toBe(baseline.number)
    expect(final!.sourceSnapshotJson).toBe(baseline.sourceSnapshotJson)
    expect(final!.assessmentId).toBe(baseline.assessmentId)
    expect(final!.discoveredBy).toBe(baseline.discoveredBy)
    expect(final!.discoveredOn).toBe(baseline.discoveredOn)
    expect(final!.originalCategory).toBe(baseline.originalCategory)
    expect(final!.createdAt).toBe(baseline.createdAt)
    expect(final!.registeredAt).toBe(baseline.registeredAt)
    // 受控写路径（确认单编制阶段的调整——D3 签认前）：风险三值按调整后的矩阵快照重算（3×3＝9）
    expect(final!.severity).toBe(3)
    expect(final!.likelihood).toBe(3)
    expect(final!.riskValue).toBe(9)
    expect(final!.automaticRiskLevel).toBe(2)
    // 空位落值分工：due_on 三列＝工单 03（确认生效事务）、root_*＝工单 04、关闭归档四列＝工单 06、
    // observation_disposition＝工单 04（发现项 A 恒空）
    expect(final!.dueOn).not.toBeNull()
    expect(final!.originalDueOn).not.toBeNull()
    expect(final!.deadlineBasisSnapshotJson).not.toBeNull()
    expect(final!.rootAnalysisJson).not.toBeNull()
    expect(final!.rootApprovalStatus).toBe('approved')
    expect(final!.rootSubmittedAt).not.toBeNull()
    expect(final!.rootApprovedAt).not.toBeNull()
    expect(final!.closedAt).not.toBeNull()
    expect(final!.archivedAt).not.toBeNull()
    expect(final!.retentionUntil).not.toBeNull()
    expect(final!.archiveSnapshotJson).not.toBeNull()
    expect(final!.observationDisposition).toBeNull()
    expect(final!.updatedRevision).toBeGreaterThan(baseline.updatedRevision)
    // 检查项键规则不变（S: 前缀沿 M1（里程碑 1，检查单）/M2（里程碑 2，计划与执行））
    const [aAssessment] = db.select().from(assessment).where(eq(assessment.id, final!.assessmentId)).all()
    expect(aAssessment!.itemKey).toMatch(/^S:ORG /)
    // 业务事件对象类型白名单十七（义务⑩）：本链产生的每个对象类型都在登记清单内；本切片六个登记类型中
    // 五个由本链实际写出（root_cause 在登记清单里——根因侧事件按服务设计记在 issue 名下、动作前缀 root_）
    const produced = [...new Set(db.select({ t: businessEvent.objectType }).from(businessEvent).all().map((r) => r.t))]
    for (const type of produced) expect(BUSINESS_EVENT_OBJECT_TYPES).toContain(type)
    for (const type of ['problem_confirmation', 'corrective_action', 'problem_verification', 'verification_record', 'extension_request']) {
      expect(produced, type).toContain(type)
    }
    expect(BUSINESS_EVENT_OBJECT_TYPES).toHaveLength(17)
    expect(BUSINESS_EVENT_OBJECT_TYPES).toContain('root_cause')
    const rootActions = db.select({ a: businessEvent.action }).from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'issue'), eq(businessEvent.objectId, issueA))).all()
      .map((r) => r.a)
    expect(rootActions).toEqual(expect.arrayContaining(['root_analysis_saved', 'root_submitted', 'root_returned', 'root_approved']))
    // 「今天」复用：期限快照的生效日与预警页的今天都是同一份中国时区日历日
    const basis = (await apiFetch<DeadlineView>(`/api/issues/${issueA}/deadline`)).basisSnapshot!
    expect(chinaDateOf(basis.computedAt)).toBe(basis.effectiveOn)
    expect(basis.effectiveOn).toBe(chinaDateOf(new Date().toISOString()))
  })

  it('登记核对：配置编码十一类、numbering 种类含 CF（现场问题确认单）/VR（整改验证单）、操作日志动作十个之内、'
    + 'integration_record 取值、notification 的 issue、file_link 三对象；权限码十八经 403 文案与角色种子核对', async () => {
    await loginAs('admin')
    // 配置编码十一类（M3（里程碑 3，整改闭环）工单 01 起 confirmation_workflow、rectify_workflow 并入）
    const settings = await apiFetch<{ items: { code: string; value: unknown }[] }>('/api/settings?size=50')
    const codes = [...new Set(settings.items.map((s) => s.code))]
    expect(codes.sort()).toEqual(['audit_frequency', 'calendar', 'checklist_workflow', 'company_profile', 'confirmation_workflow', 'deadline_rule', 'notification_thresholds', 'numbering', 'plan_workflow', 'rectify_workflow', 'risk_matrix'])
    // numbering 修订号 1 的种类键就地扩 CF（现场问题确认单）/VR（整改验证单）——序号分组键加种类、延期单不在种类表
    const numbering = settings.items.find((s) => s.code === 'numbering' && s.value !== null)!
    const value = numbering.value as { pattern: string; kinds: Record<string, string>; auditTypes: string[] }
    expect(value.pattern).toBe('{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}')
    expect(Object.keys(value.kinds).sort()).toEqual(['AR', 'CF', 'FO', 'VR'])
    expect(value.kinds.CF).toBe('现场问题确认单')
    expect(value.kinds.VR).toBe('整改验证单')
    // 操作日志动作：本链产生过的每个动作都在十个登记动作之内（反向形态——不在即代码与登记脱节）
    const logs = await apiFetch<{ items: { action: string }[] }>('/api/logs/operations?size=300')
    const registered = ['login.success', 'login.failure', 'logout', 'standard.publish', 'archive.download', 'permission.denied', 'template.export', 'evidence.download', 'offline.export', 'offline.return']
    for (const action of [...new Set(logs.items.map((l) => l.action))]) expect(registered).toContain(action)
    // integration_record 取值：systemCode=SMS（安全管理体系）、objectType=issue、mode=simulated（模拟）
    const integrations = db.select().from(integrationRecord).all()
    expect(integrations.length).toBeGreaterThanOrEqual(2)
    for (const row of integrations) {
      expect(row.systemCode).toBe('SMS')
      expect(row.objectType).toBe('issue')
      expect(row.mode).toBe('simulated')
    }
    // notification 对象类型 issue（工单 07 的预警与催办通知行挂在问题上）
    expect(db.select().from(notification).where(eq(notification.objectType, 'issue')).all().length).toBeGreaterThanOrEqual(4)
    // file_link 三对象（problem_confirmation／corrective_action／problem_verification）与各自用途
    const links = db.select().from(fileLink).all()
    expect(links.some((l) => l.objectType === 'problem_confirmation' && l.usage === 'attachment')).toBe(true)
    expect(links.some((l) => l.objectType === 'corrective_action' && l.usage === 'evidence')).toBe(true)
    expect(links.some((l) => l.objectType === 'problem_verification' && l.usage === 'evidence')).toBe(true)
    // 权限码十八：403 文案逐码核对已在上面的接口形态用例覆盖六个整改侧码；
    // 种子角色权限集合与 permission-service 的 PERMISSIONS 一致性由服务层测试把关（不重复铺）
  })
})
