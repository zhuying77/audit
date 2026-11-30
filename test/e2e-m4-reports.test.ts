// 报告与门户切片（M4（里程碑 4，报告））工单 09「收尾」的端到端测试（本切片唯一新增端到端文件）：
// 真实构建、装种子、真实登录，从 M2（里程碑 2，计划与执行）建链（发布分册→生成标准检查单→计划→
// 下发→评估→提交→复核通过；含 M3（里程碑 3，整改闭环）链关闭一条问题）起步，把报告与门户全链串通：
// - 数据准备：发布真实 ORG（组织）分册（77 条）→ 年度批次（三张标准检查单）→ 排期下发 → 两张单填写
//   提交复核通过（一条发现项问题经 M3（里程碑 3，整改闭环）链关闭、一条保持开放）→ 专项条目第二任务
//   再评估同一条款（重复候选与稳定取数的伏笔）→ M2（里程碑 2，计划与执行）任务催办与 M3（里程碑 3，
//   整改闭环）问题催办各落一行通知（D19 只写数据的消费原料）；
// - 报告地基（工单 01）：注册期创建与防重叠 400、报告模板两类创建/修订/发布（旧修订转历史）、
//   JSON（JavaScript 对象表示法）导出带机器交换格式标记 audit-report-template、输出参数写入出新修订
//   ＋config.update（配置修改）操作日志；
// - CR（符合性报告）（工单 02—04）：汇编（覆盖计数手工重算、缺口条款三空行）、候选下钻（被采用与
//   落选候选、关联未关闭问题）、正文编辑（声明/机队/逐条补充说明）、定稿（缺口仅定格不拦截、警示快照）、
//   新修订→原 final（有效）转历史（每期一份有效）、历史版本只读保留；
// - AR（审计报告）（工单 05）：任务组长（无 report.write 码——D6 先例）起草、编号写 name 列、
//   预填（完成率与 M2（里程碑 2，计划与执行）推导直连、未实施范围单独列示、关联问题当前状态快照）、
//   提交审核（流程快照＋角色待办＋通知行）、退回（意见必填 400）→重提→办结（签署留痕）；
// - 文档输出（工单 06）：CR（符合性报告）Word（微软文字处理格式）与 PDF（便携文档格式）、AR（审计报告）
//   Word（微软文字处理格式）导出＋受控下载＋report.export（报告文件导出）留痕、看板明细 Excel
//   （表格软件格式）导出＋analysis.export（看板明细导出）留痕；
// - 门户（工单 07）：工作台待办随 AR（审计报告）流转出现与消失（审核侧角色待办＋退回侧个人待办）、
//   M2（里程碑 2，计划与执行）催办与 M3（里程碑 3，整改闭环）催办通知行被工作台与通知中心消费、
//   逐条已读只写 read_at（已读时间）（业务行不变）；
// - 看板（工单 08）：趋势/TOP10（前十）/关闭天数与整改关闭率/覆盖率四页各取一次数（手工重算比对、
//   覆盖率与 CR（符合性报告）快照同源一致、空态如实提示）；
// - 落点对号（义务①）：评估行/提交复核状态/实例状态/first_submitted_at（首次提交时间）与 closed_at
//   （关闭时间）/archived_at（归档时间）取数前后只读不变；完成率三处直连一致（AR（审计报告）预填＝
//   按条目推导、工作台进度＝总体推导）；M3（里程碑 3，整改闭环）六权限码与 M4（里程碑 4，报告）五码
//   共存（种子幂等复跑 NO-DIFF（无差异））；业务事件对象类型白名单二十项；
// - 形态断言（照 M3（里程碑 3，整改闭环）工单 09 先例，链路覆盖到的逐一断言）：各写接口未登录 401、
//   无权 403、入参不合法 400、对象不存在 404；登记核对（配置十三类、权限码二十三、日志动作十三之内、
//   机器交换标记）随链落证。
// 隔离约定同既有端到端文件：只用 data/test-m4-e2e 前缀的专属库与存档目录，结束时比对真实存档与
// 开发库一族三文件的快照。
import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { FetchError } from 'ofetch'
import { and, eq, sql } from 'drizzle-orm'
import {
  appSetting, appUser, assessment, auditorAuthorization, auditItem, auditTask, businessEvent, calendarDay,
  checklistExecution, checklistItem, checklistVersion, executionSubmission, fileLink, issue, notification,
  operationLog, organization, registrationPeriod, role, standardDiscipline, userRole,
} from '../server/db/schema'
import { seed } from '../server/db/seed'
import type { CreatedCrDraft, CrPreview, CrReportDetail, CrReportListRow } from '../server/utils/cr-report-service'
import type { ArDraftableTask, ArReportDetail, ArReportListRow } from '../server/utils/ar-report-service'
import type { PeriodListRow } from '../server/utils/registration-period-service'
import type { TodoListResult, NotificationListResult, UpcomingView, WorkbenchSummary } from '../server/utils/portal-service'
import type { ClosingStatsResult, CoverageViewResult, RepeatTopResult, TrendStatsResult } from '../server/utils/analysis-service'
import type { EntryCompletionRow } from '../server/utils/plan-derivation'
import { completionRate, completionRateByEntry } from '../server/utils/plan-derivation'
import { PERMISSIONS } from '../server/utils/permission-service'
import { OPERATION_ACTIONS } from '../server/utils/operation-log-service'
import { BUSINESS_EVENT_OBJECT_TYPES, NOTIFICATION_OBJECT_TYPES } from '../server/utils/rectification-object-types'
import { REPORT_EVENT_OBJECT_TYPES, REPORT_FILE_LINK_USAGES } from '../server/utils/report-object-types'
import type { ExecutionDetailView, AssessmentItemView, SubmissionCheck } from '../server/utils/execution-service'
import type { TaskDetailView } from '../server/utils/task-dispatch-service'
import type { OrgNode, UserProfile } from '../server/utils/user-service'
import type { RootCauseView } from '../server/utils/root-cause-service'
import type { ActionIssueView } from '../server/utils/action-service'
import type { VerificationIssueView } from '../server/utils/verification-service'
import { chinaDateOf, shiftDays, todayInChina } from '../shared/utils/china-date'
// 组织树拍平走前端同一份工具（类型导入是纯类型、运行时不解析 ~~ 别名）
import { flattenOrgs } from '../app/utils/org-tree'
import { apiFetch, apiRequest, clearSession, loginAs, SEEDED_AT, setupSeededServer } from './helpers/api-session'
// 标准导入四步骤辅助（上传、评审定位、整批推进、拒绝原因串）——里程碑末清理提取的共用件
import { rejectReason, reviewAll, uploadFile } from './helpers/import-steps'
import { createTestIsolation } from './helpers/test-isolation'

const TEST_DB = 'data/test-m4-e2e.db'
const TEST_UPLOADS = 'data/test-m4-e2e-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB_FILES = ['data/audit.db', 'data/audit.db-wal', 'data/audit.db-shm']
const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'

// 测试隔离辅助（白名单前缀 data/test-m4-e2e）：真实数据的快照与指纹在 afterAll 里比对（一族三文件＋存档目录）
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-e2e')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = REAL_DB_FILES.map(fileStamp)

// 引导：清掉上一次留下的专属库与存档目录，专属库跑完整条迁移链、装入种子，起真实构建的服务，
// 服务起来后以演示管理员真实登录；返回装好种子的专属库句柄——用例直接改测试库时用（与服务进程同一个库文件）
const { db } = await setupSeededServer({ dbPath: TEST_DB, uploadsPath: TEST_UPLOADS, isolationPrefix: 'data/test-m4-e2e' })

// 「今天」锚定服务端口径的中国时区日（日期全部相对它平移——测试机时区不影响）
const TODAY = todayInChina()
/** 任务一的填写日期（注册期内、截止日之前、距今 9 天——关闭天数手工重算的已知真值） */
const FILL1 = shiftDays(TODAY, -9)
/** 任务二的填写日期（更晚——CR（符合性报告）稳定取数按实际评估日期倒序采用任务二的评估） */
const FILL2 = shiftDays(TODAY, -4)
const PLAN_YEAR = Number(TODAY.slice(0, 4))
const THIS_MONTH = TODAY.slice(0, 7)

// 共享状态：前置数据与主链对象
let versionId = 0
let versionCode = ''
let checklist11 = 0
let checklist12 = 0
let checklist15 = 0
let unitNJ = 0
let adminId = 0
let shiId = 0
let zhangId = 0
let batchId = 0
let entryId = 0
let taskId = 0
let exec11 = 0
let exec15 = 0
let issueA = 0 // ORG（组织）1.1.1 的发现项——走 M3（里程碑 3，整改闭环）链关闭
let issueB = 0 // ORG（组织）1.5.1 的发现项（任务一）——保持开放（催办与关联未关闭问题的样本）
let issueC = 0 // ORG（组织）1.5.1 的发现项（任务二）——重复候选的第二任务样本
let closedIssueBaseline: string | null = null
let m2FactsBaseline: string | null = null
/** 跨 describe 共享的报告侧对象（工单 01 → 03/04/05/06 的期、模板与报告标识） */
const sharedIds = { periodId: 0, conformanceTemplateId: 0, taskTemplateId: 0, crFinalId: 0, arId: 0, arNumber: '' }

/** 一张标准检查单当前生效版本的组成项数（覆盖计数的独立真值原料——照 M2（里程碑 2，计划与执行）端到端的直查写法） */
const itemCountOf = (checklistId: number): number => {
  const [effective] = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, checklistId), eq(checklistVersion.status, 'effective'))).all()
  if (!effective) throw new Error(`检查单 ${checklistId} 没有生效版本`)
  const [row] = db.select({ n: sql<number>`count(*)` }).from(checklistItem)
    .where(eq(checklistItem.checklistVersionId, effective.id)).all()
  return Number(row?.n ?? 0)
}

/** 两个日期（「年-月-日」）之间的自然日数（独立实现——关闭天数手工重算用，不引用服务的函数） */
const naturalDays = (from: string, to: string): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** 把一组行按标识排序后序列化（只读不重写的基线比对用——与物理顺序无关） */
const sortedJson = <T extends { id: number }>(rows: T[]): string =>
  JSON.stringify([...rows].sort((a, z) => a.id - z.id))

/** 按计划检查单行定位其实例标识 */
const executionOfRow = (planChecklistId: number): number => {
  const [row] = db.select({ id: checklistExecution.id }).from(checklistExecution)
    .where(eq(checklistExecution.planChecklistId, planChecklistId)).all()
  if (!row) throw new Error(`计划行 ${planChecklistId} 没有实例`)
  return row.id
}

afterAll(() => {
  // 测试期间真实存档目录与开发库一族三文件不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(REAL_DB_FILES.map(fileStamp)).toEqual(realDbBefore)
})

// ———————————————— 数据准备：M2（里程碑 2，计划与执行）建链＋M3（里程碑 3，整改闭环）关闭一条问题 ————————————————

describe('数据准备：发布分册、计划、下发、评估、提交、复核通过；关闭一条问题；两行催办通知', () => {
  it('发布真实 ORG（组织）分册（77 条）→ 年度批次三张标准检查单 → 审批发布 → 排期下发', async () => {
    const golden = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
    expect(golden.status).toBe('created')
    await reviewAll(golden.batchId!)
    expect(await apiFetch(`/api/import/batches/${golden.batchId}/publish`, { method: 'POST', body: {} }))
      .toMatchObject({ status: 'published' })
    expect(await apiFetch('/api/checklists/standard/sync', { method: 'POST' })).toMatchObject({ created: 22 })

    const versions = await apiFetch<{ items: { id: number; code: string }[] }>('/api/standard/versions')
    versionId = versions.items[0]!.id
    versionCode = versions.items[0]!.code
    expect(db.select({ n: sql<number>`count(*)` }).from(auditItem).where(eq(auditItem.versionCode, versionCode)).all()[0]!.n).toBe(77)

    const selectable = await apiFetch<{ items: { id: number; code: string }[] }>('/api/checklists?selectable=true&size=100')
    checklist11 = selectable.items.find((r) => r.code === 'ORG 1.1')!.id
    checklist12 = selectable.items.find((r) => r.code === 'ORG 1.2')!.id
    checklist15 = selectable.items.find((r) => r.code === 'ORG 1.5')!.id
    expect([checklist11, checklist12, checklist15].every((id) => id > 0)).toBe(true)

    const orgs = await apiFetch<{ items: OrgNode[] }>('/api/roster/organizations')
    unitNJ = flattenOrgs(orgs.items).find((n) => n.code === 'NJFGS')!.id
    adminId = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, 'admin')).all()[0]!.id
    const auditors = await apiFetch<{ items: UserProfile[] }>('/api/roster/auditors')
    shiId = auditors.items.find((u) => u.account === 'shiguoxiang')!.id
    zhangId = auditors.items.find((u) => u.account === 'zhangzhiming')!.id

    // 年度批次：一张条目挂三张标准检查单（ORG〔组织〕1.1 填写并关闭问题、1.5 填写、1.2 留未实施）
    const batch = await apiFetch<{ batchId: number; code: string }>('/api/plans/batches', {
      method: 'POST', body: { planYear: PLAN_YEAR, name: `${PLAN_YEAR} 年度审计计划（M4 端到端）` },
    })
    batchId = batch.batchId
    const entry = await apiFetch<{ entryId: number; code: string }>(`/api/plans/batches/${batchId}/entries`, {
      method: 'POST',
      body: {
        name: `${PLAN_YEAR} 南京系统审计（M4 端到端）`, auditedUnitId: unitNJ, auditType: 'SA', disciplineCodes: ['ORG'],
        plannedMonthFrom: shiftDays(TODAY, -11).slice(0, 7), plannedMonthUntil: shiftDays(TODAY, 1).slice(0, 7),
        proposedLeaderId: shiId, background: '说明：M4（里程碑 4，报告）端到端建链。',
        planChecklists: [{ checklistId: checklist11 }, { checklistId: checklist15 }, { checklistId: checklist12 }],
      },
    })
    entryId = entry.entryId
    await apiFetch(`/api/plans/batches/${batchId}/submit`, { method: 'POST' })
    await apiFetch(`/api/plans/batches/${batchId}/review`, { method: 'POST', body: { decision: 'approve' } })
    expect((await apiFetch<{ status: string }>(`/api/plans/batches/${batchId}/publish`, { method: 'POST' })).status).toBe('published')

    // 任务一：排期（结束日＝今天＋1 → 三日临期档，M2〔里程碑 2，计划与执行〕催办的原料）、组长史国向、成员张志明
    const task = await apiFetch<{ taskId: number; code: string }>('/api/tasks', { method: 'POST', body: { planEntryId: entryId } })
    taskId = task.taskId
    const detail0 = await apiFetch<TaskDetailView>(`/api/tasks/${taskId}`)
    const row11 = detail0.rows.find((r) => r.checklistCode === 'ORG 1.1')!.id
    const row15 = detail0.rows.find((r) => r.checklistCode === 'ORG 1.5')!.id
    const row12 = detail0.rows.find((r) => r.checklistCode === 'ORG 1.2')!.id
    await apiFetch(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      body: { schedule: { startDate: shiftDays(TODAY, -11), endDate: shiftDays(TODAY, 1), leaderId: shiId, dates: { [String(row11)]: FILL1, [String(row15)]: FILL1, [String(row12)]: FILL1 } } },
    })
    await apiFetch(`/api/tasks/${taskId}`, { method: 'PATCH', body: { members: [shiId, zhangId] } })
    for (const rowId of [row11, row15, row12]) {
      await apiFetch(`/api/tasks/${taskId}`, {
        method: 'PATCH', body: { owner: { planChecklistId: rowId, userId: rowId === row15 ? zhangId : shiId } },
      })
    }
    const dispatched = await apiFetch<{ dispatchedCount: number }>(`/api/tasks/${taskId}/dispatch`, {
      method: 'POST', body: { planChecklistIds: [row11, row15, row12] },
    })
    expect(dispatched.dispatchedCount).toBe(3)
    exec11 = executionOfRow(row11)
    exec15 = executionOfRow(row15)
  })

  it('ORG（组织）1.1 填写（首项不符合派生草稿问题）→ 提交入账 → 组长复核通过', async () => {
    await loginAs('shiguoxiang')
    let detail = await apiFetch<ExecutionDetailView>(`/api/executions/${exec11}`)
    const first = detail.items[0]!
    await apiFetch<AssessmentItemView>(`/api/executions/${exec11}/assessments/${encodeURIComponent(first.itemKey)}`, {
      method: 'PATCH',
      body: {
        updatedRevision: first.updatedRevision, checklistVersionId: detail.version.id,
        conclusion: 'documented_only', assessedOn: FILL1,
        comment: '手册已更新但现场作业指导书未同步（M4 端到端）。',
        draftIssue: { fact: '手册已更新但现场未同步（M4 端到端）。', severity: 2, likelihood: 3, departmentId: unitNJ, responsiblePersonId: shiId },
      },
    })
    for (const item of detail.items.slice(1)) {
      await apiFetch(`/api/executions/${exec11}/assessments/${encodeURIComponent(item.itemKey)}`, {
        method: 'PATCH',
        body: { updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'documented_implemented', assessedOn: FILL1 },
      })
    }
    detail = await apiFetch<ExecutionDetailView>(`/api/executions/${exec11}`)
    expect((await apiFetch<SubmissionCheck>(`/api/executions/${exec11}/submit-check`)).ready).toBe(true)
    const outcome = await apiFetch<{ submissionNo: number; registeredIssues: { number: string }[] }>(
      `/api/executions/${exec11}/submit`, { method: 'POST' })
    expect(outcome.registeredIssues).toHaveLength(1)
    const [rowA] = db.select().from(issue).where(eq(issue.number, outcome.registeredIssues[0]!.number)).all()
    issueA = rowA!.id
    expect(rowA).toMatchObject({ ledgerStatus: 'registered', category: 'finding', discoveredOn: FILL1 })
    const approved = await apiFetch<{ executionStatus: string }>(`/api/executions/${exec11}/review`, {
      method: 'POST', body: { decision: 'approve', comment: '同意（M4 端到端）' },
    })
    expect(approved.executionStatus).toBe('approved')
  })

  it('问题 A 走 M3（里程碑 3，整改闭环）链关闭：确认单→签认→根因→措施→验证通过→关闭归档', async () => {
    await loginAs('admin')
    await apiFetch(`/api/issues/${issueA}/confirmation`, { method: 'POST', body: {} })
    await apiFetch(`/api/issues/${issueA}/confirmation/submit`, { method: 'POST' })
    await apiFetch(`/api/issues/${issueA}/confirmation/check`, { method: 'POST', body: { decision: 'pass' } })
    await apiFetch(`/api/issues/${issueA}/confirmation/sign`, { method: 'POST', body: { comment: 'M4 端到端签认。' } })
    await apiFetch<RootCauseView>(`/api/issues/${issueA}/root-analysis`, {
      method: 'PUT',
      body: {
        method: 'five_why', process: 'M4 端到端：发布流程缺少现场核对环节。', analyst: '史国向', evidenceNote: '确认单附件。',
        causes: [{ description: '手册发布流程缺少现场核对环节（M4 端到端）', basis: '发布清单' }],
      },
    })
    await apiFetch(`/api/issues/${issueA}/root-analysis/submit`, { method: 'POST' })
    const approvedRoot = await apiFetch<RootCauseView>(`/api/issues/${issueA}/root-analysis/approve`, {
      method: 'POST', body: { comment: 'M4 端到端批准。' },
    })
    await apiFetch<ActionIssueView>(`/api/issues/${issueA}/actions`, {
      method: 'POST', body: { rootCauseId: approvedRoot.causes[0]!.id, actionType: 'corrective', description: 'M4 端到端纠正措施：更新作业指导书并核对签署。' },
    })
    const actions = await apiFetch<ActionIssueView>(`/api/issues/${issueA}/actions`)
    const corrective = actions.groups[0]!.actions[0]!
    await apiFetch(`/api/actions/${corrective.id}/transition`, { method: 'POST', body: { to: 'in_progress' } })
    await apiFetch(`/api/actions/${corrective.id}/transition`, {
      method: 'POST', body: { to: 'completed', executionNote: 'M4 端到端执行说明：指导书已换版。' },
    })
    const fd = new FormData()
    fd.append('file', new Blob([new Uint8Array([3, 4, 5, 6])]), '纠正证据.png')
    await apiFetch(`/api/actions/${corrective.id}/evidence`, { method: 'POST', body: fd })
    expect((await apiFetch<{ ready: boolean }>(`/api/issues/${issueA}/verify-readiness`)).ready).toBe(true)
    const materials = await apiFetch<VerificationIssueView>(`/api/issues/${issueA}/verification/materials`, { method: 'POST' })
    const verificationId = materials.verification!.id
    expect(materials.defaultVerifier).toMatchObject({ id: shiId }) // 默认带出原发现审计员
    await loginAs('shiguoxiang') // 审计员持 rectify.verify（验证办理）
    const passed = await apiFetch<VerificationIssueView>(`/api/verifications/${verificationId}/records/1/conclude`, {
      method: 'POST', body: { method: 'document', conclusion: 'pass', comment: 'M4 端到端验证通过。' },
    })
    expect(passed.verification).toMatchObject({ status: 'passed' })
    // 关闭归档事实（M3〔里程碑 3，整改闭环〕落点——关闭天数与关闭率的取数事实）：关闭/归档/保留期齐落值
    const [closed] = db.select().from(issue).where(eq(issue.id, issueA)).all()
    expect(closed!.status).toBe('closed')
    expect(closed!.closedAt).not.toBeNull()
    expect(closed!.archivedAt).not.toBeNull()
    expect(closed!.retentionUntil).not.toBeNull()
    closedIssueBaseline = JSON.stringify(closed)
  })

  it('ORG（组织）1.5 填写（1.5.1 不符合＋1.5.2 有效不适用）→ 提交入账 → 复核通过；问题 B 保持开放', async () => {
    await loginAs('zhangzhiming')
    let detail = await apiFetch<ExecutionDetailView>(`/api/executions/${exec15}`)
    const gapItem = detail.items.find((i) => i.displayNo === 'ORG 1.5.1')!
    const naItem = detail.items.find((i) => i.displayNo === 'ORG 1.5.2')!
    await apiFetch(`/api/executions/${exec15}/assessments/${encodeURIComponent(gapItem.itemKey)}`, {
      method: 'PATCH',
      body: {
        updatedRevision: gapItem.updatedRevision, checklistVersionId: detail.version.id,
        conclusion: 'documented_only', assessedOn: FILL1,
        draftIssue: { fact: '记录缺失（M4 端到端，任务一）。', severity: 2, likelihood: 3, departmentId: unitNJ, responsiblePersonId: zhangId },
      },
    })
    await apiFetch(`/api/executions/${exec15}/assessments/${encodeURIComponent(naItem.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: naItem.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'not_applicable', assessedOn: FILL1, notApplicableReason: '演示不适用：公司无对应业务场景。' },
    })
    for (const item of detail.items.filter((i) => i !== gapItem && i !== naItem)) {
      await apiFetch(`/api/executions/${exec15}/assessments/${encodeURIComponent(item.itemKey)}`, {
        method: 'PATCH',
        body: { updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'documented_implemented', assessedOn: FILL1 },
      })
    }
    detail = await apiFetch<ExecutionDetailView>(`/api/executions/${exec15}`)
    expect((await apiFetch<SubmissionCheck>(`/api/executions/${exec15}/submit-check`)).ready).toBe(true)
    const outcome = await apiFetch<{ registeredIssues: { number: string }[] }>(`/api/executions/${exec15}/submit`, { method: 'POST' })
    expect(outcome.registeredIssues).toHaveLength(1)
    const [rowB] = db.select().from(issue).where(eq(issue.number, outcome.registeredIssues[0]!.number)).all()
    issueB = rowB!.id
    await loginAs('shiguoxiang') // 组长复核
    expect((await apiFetch<{ executionStatus: string }>(`/api/executions/${exec15}/review`, {
      method: 'POST', body: { decision: 'approve' },
    })).executionStatus).toBe('approved')
  })

  it('专项条目第二任务再评估 ORG（组织）1.5（更晚日期、1.5.1 不符合派生问题 C）→ 提交复核通过；落 M2（里程碑 2，计划与执行）落点基线', async () => {
    await loginAs('admin')
    const special = await apiFetch<{ entryId: number; code: string }>('/api/plans/specials', {
      method: 'POST',
      body: {
        name: '组织专业专项核对（M4 端到端）', auditedUnitId: unitNJ, auditType: 'SP', disciplineCodes: ['ORG'],
        plannedMonthFrom: THIS_MONTH, plannedMonthUntil: THIS_MONTH, background: '目的：重复候选与稳定取数样本。',
        planChecklists: [{ checklistId: checklist15 }],
      },
    })
    await apiFetch(`/api/plans/specials/${special.entryId}/submit`, { method: 'POST' })
    expect((await apiFetch<{ status: string }>(`/api/plans/specials/${special.entryId}/review`, {
      method: 'POST', body: { decision: 'approve' },
    })).status).toBe('active')
    const task2 = await apiFetch<{ taskId: number; code: string }>('/api/tasks', { method: 'POST', body: { planEntryId: special.entryId } })
    const detail0 = await apiFetch<TaskDetailView>(`/api/tasks/${task2.taskId}`)
    const rowId = detail0.rows[0]!.id
    await apiFetch(`/api/tasks/${task2.taskId}`, {
      method: 'PATCH',
      body: { schedule: { startDate: shiftDays(TODAY, -5), endDate: shiftDays(TODAY, 2), leaderId: shiId, dates: { [String(rowId)]: FILL2 } } },
    })
    await apiFetch(`/api/tasks/${task2.taskId}`, { method: 'PATCH', body: { members: [shiId, zhangId] } })
    await apiFetch(`/api/tasks/${task2.taskId}`, { method: 'PATCH', body: { owner: { planChecklistId: rowId, userId: zhangId } } })
    await apiFetch(`/api/tasks/${task2.taskId}/dispatch`, { method: 'POST', body: { planChecklistIds: [rowId] } })
    const execT2 = executionOfRow(rowId)

    await loginAs('zhangzhiming')
    const detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execT2}`)
    const gapItem = detail.items.find((i) => i.displayNo === 'ORG 1.5.1')!
    const naItem = detail.items.find((i) => i.displayNo === 'ORG 1.5.2')!
    await apiFetch(`/api/executions/${execT2}/assessments/${encodeURIComponent(gapItem.itemKey)}`, {
      method: 'PATCH',
      body: {
        updatedRevision: gapItem.updatedRevision, checklistVersionId: detail.version.id,
        conclusion: 'documented_only', assessedOn: FILL2,
        draftIssue: { fact: '记录缺失（M4 端到端，任务二）。', severity: 2, likelihood: 3, departmentId: unitNJ, responsiblePersonId: zhangId },
      },
    })
    await apiFetch(`/api/executions/${execT2}/assessments/${encodeURIComponent(naItem.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: naItem.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'not_applicable', assessedOn: FILL2, notApplicableReason: '演示不适用（任务二同样不适用）。' },
    })
    for (const item of detail.items.filter((i) => i !== gapItem && i !== naItem)) {
      await apiFetch(`/api/executions/${execT2}/assessments/${encodeURIComponent(item.itemKey)}`, {
        method: 'PATCH',
        body: { updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'documented_implemented', assessedOn: FILL2 },
      })
    }
    const outcome = await apiFetch<{ registeredIssues: { number: string }[] }>(`/api/executions/${execT2}/submit`, { method: 'POST' })
    expect(outcome.registeredIssues).toHaveLength(1)
    const [rowC] = db.select().from(issue).where(eq(issue.number, outcome.registeredIssues[0]!.number)).all()
    issueC = rowC!.id
    await loginAs('shiguoxiang')
    expect((await apiFetch<{ executionStatus: string }>(`/api/executions/${execT2}/review`, {
      method: 'POST', body: { decision: 'approve' },
    })).executionStatus).toBe('approved')

    // M2（里程碑 2，计划与执行）落点基线（义务①）：评估行、实例状态、提交复核状态、first_submitted_at
    //（首次提交时间）——报告侧全程只读，收尾用例逐行比对不变
    const [exec11Row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, exec11)).all()
    expect(exec11Row!.firstSubmittedAt).not.toBeNull()
    m2FactsBaseline = JSON.stringify({
      assessments: sortedJson(db.select().from(assessment).where(eq(assessment.executionId, exec11)).all()
        .concat(db.select().from(assessment).where(eq(assessment.executionId, exec15)).all())),
      executions: sortedJson([exec11Row!, db.select().from(checklistExecution).where(eq(checklistExecution.id, exec15)).all()[0]!]),
      submissions: sortedJson(db.select().from(executionSubmission).where(eq(executionSubmission.executionId, exec11)).all()
        .concat(db.select().from(executionSubmission).where(eq(executionSubmission.executionId, exec15)).all())),
    })
  })

  it('两行催办通知落库（D19 消费原料）：M2（里程碑 2，计划与执行）任务催办给史国向、M3（里程碑 3，整改闭环）问题催办给张志明', async () => {
    await loginAs('admin')
    // M2（里程碑 2，计划与执行）任务催办：任务一临期（结束日＝今天＋1），未提交实例 ORG（组织）1.2 的负责人史国向
    const remind = await apiFetch<{ notifiedCount: number; recipients: { displayName: string }[] }>(`/api/tasks/${taskId}/remind`, { method: 'POST' })
    expect(remind).toMatchObject({ notifiedCount: 1 })
    expect(remind.recipients.map((r) => r.displayName)).toEqual(['史国向'])
    const [taskRemindRow] = db.select().from(notification)
      .where(and(eq(notification.objectType, 'audit_task'), eq(notification.objectId, taskId))).all()
    expect(taskRemindRow).toMatchObject({ category: '临期', recipientId: shiId })
    // M3（里程碑 3，整改闭环）问题催办：问题 B 期限直改进逾期档（照门户服务测试的期限直改先例——期限列
    // 经服务一落值无改写入口，测试构造唯一途径），催办给整改责任人张志明
    db.update(issue).set({ dueOn: shiftDays(TODAY, -1) }).where(eq(issue.id, issueB)).run()
    const issueRemind = await apiFetch<{ notifiedCount: number; kind: string }>(`/api/issues/${issueB}/remind`, { method: 'POST' })
    expect(issueRemind).toMatchObject({ notifiedCount: 1, kind: 'overdue_normal' })
    const [issueRemindRow] = db.select().from(notification)
      .where(and(eq(notification.objectType, 'issue'), eq(notification.objectId, issueB))).all()
    expect(issueRemindRow).toMatchObject({ category: '逾期', recipientId: zhangId })
  })
})

// ———————————————— 报告地基（工单 01）：注册期与模板 ————————————————

describe('报告地基：注册期（防重叠）、模板（修订转历史、机器交换标记）、输出参数写入', () => {
  it('注册期：创建（公司资料带公司名）→ 撞期 400 可读 → 起止倒挂 400 → 列表带目标版本', async () => {
    const created = await apiFetch<{ periodId: number; code: string }>('/api/reports/registration-periods', {
      method: 'POST',
      body: {
        code: 'RP-M4-E2E', name: `${PLAN_YEAR} 注册期（M4 端到端）`,
        startsOn: shiftDays(TODAY, -30), endsOn: shiftDays(TODAY, +300),
        standardVersionId: versionId, companyInfo: { companyName: '演示货运航空' },
      },
    })
    sharedIds.periodId = created.periodId
    const overlap = await apiFetch('/api/reports/registration-periods', {
      method: 'POST',
      body: { code: 'RP-M4-E2E-2', name: '撞期', startsOn: shiftDays(TODAY, -1), endsOn: shiftDays(TODAY, +1), standardVersionId: versionId },
    }).catch((e: unknown) => e)
    expect((overlap as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(overlap)).toContain('重叠')
    const reversed = await apiFetch('/api/reports/registration-periods', {
      method: 'POST',
      body: { code: 'RP-M4-E2E-3', name: '倒挂', startsOn: shiftDays(TODAY, +10), endsOn: shiftDays(TODAY, -10), standardVersionId: versionId },
    }).catch((e: unknown) => e)
    expect((reversed as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(reversed)).toContain('必须晚于起始日期')
    const periods = await apiFetch<{ items: PeriodListRow[] }>('/api/reports/registration-periods')
    expect(periods.items.find((r) => r.id === sharedIds.periodId)).toMatchObject({
      code: 'RP-M4-E2E', status: 'active', standardVersionId: versionId, reportCount: 0,
    })
  })

  it('模板：两类创建 → 发布；修订成第 2 版 → 发布后旧修订自动转历史；导出带机器交换格式标记', async () => {
    const conformance = await apiFetch<{ templateId: number; code: string; revisionNo: number }>('/api/reports/templates', {
      method: 'POST', body: { reportType: 'conformance', name: 'e2e 符合性报告模板' },
    })
    expect(conformance.code).toBe('RT-001')
    await apiFetch(`/api/reports/templates/${conformance.templateId}/publish`, { method: 'POST' })
    const taskTpl = await apiFetch<{ templateId: number; code: string }>('/api/reports/templates', {
      method: 'POST', body: { reportType: 'task', name: 'e2e 任务报告模板' },
    })
    expect(taskTpl.code).toBe('RT-002')
    await apiFetch(`/api/reports/templates/${taskTpl.templateId}/publish`, { method: 'POST' })
    sharedIds.taskTemplateId = taskTpl.templateId

    // 修订：同编码第 2 修订草稿 → 发布 → 第 1 修订自动转 historical（历史）
    const revision = await apiFetch<{ templateId: number; code: string; revisionNo: number }>('/api/reports/templates', {
      method: 'POST',
      body: { source: { type: 'report_template', id: conformance.templateId }, asNewRevision: true, name: 'e2e 符合性报告模板（修订）' },
    })
    expect(revision).toMatchObject({ code: 'RT-001', revisionNo: 2 })
    await apiFetch(`/api/reports/templates/${revision.templateId}/publish`, { method: 'POST' })
    sharedIds.conformanceTemplateId = revision.templateId
    expect((await apiFetch<{ status: string }>(`/api/reports/templates/${conformance.templateId}`)).status).toBe('historical')
    expect((await apiFetch<{ status: string }>(`/api/reports/templates/${revision.templateId}`)).status).toBe('published')

    // 机器交换格式标记（EXPORT-06）：导出 JSON（JavaScript 对象表示法）带 audit-report-template 与结构版本 1
    const exported = await apiRequest(`/api/reports/templates/${revision.templateId}/export`)
    expect(exported.status).toBe(200)
    expect(exported.headers.get('content-type')).toContain('application/json')
    const file = JSON.parse(await exported.text()) as { format: string; version: number; template: { reportType: string } }
    expect(file.format).toBe('audit-report-template')
    expect(file.version).toBe(1)
    expect(file.template.reportType).toBe('conformance')
  })

  it('输出参数写入（D8）：全量取值写第 2 修订（旧版转历史）＋config.update（配置修改）操作日志落库', async () => {
    const before = await apiFetch<{ current: { revisionNo: number; value: Record<string, unknown> } | null }>('/api/reports/output')
    expect(before.current).toMatchObject({ revisionNo: 1 })
    const value = before.current!.value as { fonts: unknown[]; watermark: Record<string, unknown>; page: Record<string, unknown> }
    const saved = await apiFetch<{ revisionNo: number }>('/api/reports/output', {
      method: 'PUT', body: { ...value, watermark: { ...value.watermark, content: 'e2e 水印文案（M4 端到端）' } },
    })
    expect(saved.revisionNo).toBe(2)
    const after = await apiFetch<{ current: { revisionNo: number; value: { watermark: { content: string } } }; revisions: { revisionNo: number; status: string }[] }>('/api/reports/output')
    expect(after.current).toMatchObject({ revisionNo: 2 })
    expect(after.current!.value.watermark.content).toBe('e2e 水印文案（M4 端到端）')
    expect(after.revisions.find((r) => r.revisionNo === 1)!.status).toBe('historical')
    const [logRow] = db.select().from(operationLog)
      .where(and(eq(operationLog.action, 'config.update'), eq(operationLog.result, 'success'))).all()
    expect(logRow).toBeDefined()
    expect(logRow!.objectType).toBe(null) // 对象配置编码记在日志详情（登记取舍 5——工单 01 Comments）
  })
})

// ———————————————— CR（符合性报告）：汇编 → 编辑 → 定稿 → 新修订 → 历史版本（工单 02—04） ————————————————

describe('CR（符合性报告）：汇编（覆盖与缺口）、候选下钻、正文编辑、定稿、新修订与历史版本', () => {
  let reportR1 = 0
  let reportR2 = 0

  it('汇编第 1 修订：覆盖计数手工重算（总数 77、有效不适用双排除、不符合 2）、缺口条款三空行、关联未关闭问题', async () => {
    const n11 = itemCountOf(checklist11)
    const n15 = itemCountOf(checklist15)
    const created = await apiFetch<CreatedCrDraft>('/api/reports/cr', {
      method: 'POST',
      body: {
        periodId: sharedIds.periodId, templateId: sharedIds.conformanceTemplateId,
        language: 'en', assessmentCutoffOn: TODAY, name: `e2e ${PLAN_YEAR} 符合性报告`,
      },
    })
    reportR1 = created.reportId
    expect(created.revisionNo).toBe(1)
    expect(created.templateHint).toBe(null)
    expect(created.previousFinal).toBe(null)
    // 手工重算：采用行＝两张已批准实例的全部组成项；1.5.2 有效不适用从分子分母双排除；1.1.1 与 1.5.1 不符合
    expect(created.totals).toMatchObject({
      totalTargets: 77, validNotApplicable: 1,
      auditedApplicable: n11 + n15 - 1,
      uncovered: 77 - n11 - n15,
      nonconforming: 2,
    })
    const detail = await apiFetch<CrReportDetail>(`/api/reports/cr/${reportR1}`)
    // 缺口条款（无有效评估）三空行：assessmentId/submissionId/mappingId 全空（ck_report_assessment_pair 允许）
    const gap = detail.entries.find((e) => e.assessmentId === null)!
    expect(gap).toBeDefined()
    expect(gap.submissionId).toBe(null)
    expect(gap.mappingId).toBe(null)
    // ORG（组织）1.5.1：被采用评估来自任务二（更晚日期——稳定选择按实际评估日期倒序）、关联未关闭问题两条（B 与 C）
    const adopted151 = detail.entries.find((e) => e.entryKey === 'ORG 1.5.1')!
    expect(adopted151.assessmentId).not.toBe(null)
    expect(adopted151.source.assessedOn).toBe(FILL2)
    expect(adopted151.relatedIssues.map((r) => r.issueId).sort()).toEqual([issueB, issueC].sort())
    // 预览八章节齐（CR-09）：章节照模板快照渲染、封面带注册期与公司资料
    const preview = await apiFetch<CrPreview>(`/api/reports/cr/${reportR1}/preview`)
    expect(preview.sections.map((s) => s.key)).toEqual([
      'cover', 'declaration', 'roster', 'overview', 'references', 'assessments', 'issues', 'coverage',
    ])
    expect(preview.cover).toMatchObject({ periodCode: 'RP-M4-E2E', standardVersionCode: versionCode })
    expect(preview.cover.company).toMatchObject({ companyName: '演示货运航空' })
  })

  it('候选下钻（CR-03/07）：ORG（组织）1.5.1 的候选清单含任务二的被采用与任务一的落选候选', async () => {
    const candidates = await apiFetch<{ targetItemCode: string; adopted: { assessedOn: string } | null; candidates: { taskCode: string | null; assessedOn: string | null; adopted: boolean; exclusionEntries: { reason: string }[] }[] }>(
      `/api/reports/cr/${reportR1}/candidates?entryKey=${encodeURIComponent('ORG 1.5.1')}`)
    expect(candidates.targetItemCode).toBe('ORG 1.5.1')
    expect(candidates.adopted).toMatchObject({ assessedOn: FILL2 })
    expect(candidates.candidates).toHaveLength(2)
    const adoptedRow = candidates.candidates.find((c) => c.adopted)!
    expect(adoptedRow.assessedOn).toBe(FILL2)
    expect(adoptedRow.exclusionEntries).toEqual([]) // 通过五门槛
    const loser = candidates.candidates.find((c) => !c.adopted)!
    expect(loser.assessedOn).toBe(FILL1)
    expect(loser.exclusionEntries).toEqual([]) // 同过五门槛——只是不是最近一次（落选不等于被排除）
  })

  it('正文编辑（CR-10）：声明/运行概况/机队/逐条补充说明；过期乐观锁 400 可读', async () => {
    const before = await apiFetch<CrReportDetail>(`/api/reports/cr/${reportR1}`)
    const saved = await apiFetch<{ updatedRevision: number }>(`/api/reports/cr/${reportR1}/body`, {
      method: 'PUT',
      body: {
        updatedRevision: before.report.updatedRevision,
        declarationText: 'e2e 声明：本报告由邮航质量审计系统按注册期内有效评估自动生成（M4 端到端）。',
        overviewText: 'e2e 运行概况：演示货运航空按计划实施了组织专业系统审计。',
        fleet: ['B757-200／B-2888G'],
        supplementalNotes: { 'ORG 1.5.1': 'e2e 逐条补充说明：该项已列入整改跟踪。' },
      },
    })
    expect(saved.updatedRevision).toBe(before.report.updatedRevision + 1)
    const stale = await apiFetch(`/api/reports/cr/${reportR1}/body`, {
      method: 'PUT', body: { updatedRevision: before.report.updatedRevision, declarationText: '过期版本' },
    }).catch((e: unknown) => e)
    expect((stale as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(stale)).toContain('内容已被他人更新')
  })

  it('定稿第 1 修订（CR-12/15）：缺口仅定格不拦截、警示快照含缺口清单；第 2 修订定稿后原有效转历史', async () => {
    // 声明已在上一用例写入——直接定稿
    const before = await apiFetch<CrReportDetail>(`/api/reports/cr/${reportR1}`)
    const finalized = await apiFetch<{ revisionNo: number; finalizedAt: string; previousFinalRevisionNo: number | null; warnings: { gapEntryKeys: string[] } }>(
      `/api/reports/cr/${reportR1}/finalize`, { method: 'POST', body: { updatedRevision: before.report.updatedRevision } })
    expect(finalized).toMatchObject({ revisionNo: 1, previousFinalRevisionNo: null })
    expect(finalized.finalizedAt).not.toBeNull()
    expect(finalized.warnings.gapEntryKeys.length).toBe(77 - itemCountOf(checklist11) - itemCountOf(checklist15))
    const detailR1 = await apiFetch<CrReportDetail>(`/api/reports/cr/${reportR1}`)
    expect(detailR1.report.status).toBe('final')
    expect(detailR1.report.statusLabel).toBe('有效（已定稿）')
    expect(detailR1.report.finalizedByName).toBe('演示管理员')

    // 新修订（CR-13）：同注册期第 2 修订草稿；声明为空时定稿被基础字段完整性拦下（400 逐项报出）
    const r2 = await apiFetch<CreatedCrDraft>('/api/reports/cr', {
      method: 'POST',
      body: { periodId: sharedIds.periodId, templateId: sharedIds.conformanceTemplateId, language: 'en', assessmentCutoffOn: TODAY, name: `e2e ${PLAN_YEAR} 符合性报告（修订 2）` },
    })
    reportR2 = r2.reportId
    expect(r2.revisionNo).toBe(2)
    expect(r2.previousFinal).toMatchObject({ revisionNo: 1, sourceChanged: false }) // 新建修订时现算比对——源未变化
    // 新修订从上一有效修订带入人工编辑的正文与公司资料（2026-11-30 起：不再从空白开始）
    const detailR2 = await apiFetch<CrReportDetail>(`/api/reports/cr/${reportR2}`)
    expect(detailR2.body.declarationText).toBe(detailR1.body.declarationText)
    expect(detailR2.companySnapshot).toEqual(detailR1.companySnapshot)
    expect(detailR2.entries.find((e) => e.entryKey === 'ORG 1.5.1')?.supplementalNote).toBe('e2e 逐条补充说明：该项已列入整改跟踪。')
    // 声明清空时定稿被基础字段完整性拦下（400 逐项报出）
    const cleared = await apiFetch<{ updatedRevision: number }>(`/api/reports/cr/${reportR2}/body`, {
      method: 'PUT', body: { updatedRevision: 1, declarationText: null },
    })
    const missing = await apiFetch(`/api/reports/cr/${reportR2}/finalize`, { method: 'POST', body: { updatedRevision: cleared.updatedRevision } })
      .catch((e: unknown) => e)
    expect((missing as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(missing)).toContain('符合性声明正文为空')
    const bodyR2 = await apiFetch<{ updatedRevision: number }>(`/api/reports/cr/${reportR2}/body`, {
      method: 'PUT', body: { updatedRevision: cleared.updatedRevision, declarationText: 'e2e 声明（修订 2）：内容同第 1 修订口径。' },
    })
    const finalizedR2 = await apiFetch<{ previousFinalRevisionNo: number | null }>(`/api/reports/cr/${reportR2}/finalize`, {
      method: 'POST', body: { updatedRevision: bodyR2.updatedRevision },
    })
    expect(finalizedR2.previousFinalRevisionNo).toBe(1) // 同一事务：原 final（有效）转 historical（历史）

    // 历史版本（CR-13）：R1 只读保留（内容互不覆盖）、列表与详情标识正确、每期一份有效
    const detailR1After = await apiFetch<CrReportDetail>(`/api/reports/cr/${reportR1}`)
    expect(detailR1After.report.status).toBe('historical')
    expect(detailR1After.report.statusLabel).toBe('历史')
    expect(detailR1After.body.declarationText).toBe(detailR1.body.declarationText) // 正文不变
    expect(sortedJson(detailR1After.entries)).toBe(sortedJson(detailR1.entries)) // 采用行不变
    const list = await apiFetch<CrReportListRow[]>('/api/reports/cr')
    expect(list.find((r) => r.id === reportR2)).toMatchObject({ status: 'final', finalRevisionNo: 2, sourceChanged: false })
    expect(list.find((r) => r.id === reportR1)).toMatchObject({ status: 'historical', sourceChanged: false })
    sharedIds.crFinalId = reportR2
  })
})

// ———————————————— AR（审计报告）：起草 → 提交 → 退回 → 重提 → 办结（工单 05） ————————————————

describe('AR（审计报告）：组长起草（D6）、预填直连、退回重提、办结签署', () => {
  let arId = 0
  let arNumber = ''

  it('任务状态直改进进行中（测试构造——生产写路径不在本票面）→ 台账可起草清单与 403 形态（非组长无码）', async () => {
    db.update(auditTask).set({ status: 'in_progress' }).where(eq(auditTask.id, taskId)).run()
    const ledger = await apiFetch<{ reports: ArReportListRow[]; draftableTasks: ArDraftableTask[] }>('/api/reports/ar')
    expect(ledger.draftableTasks.find((t) => t.taskId === taskId)).toMatchObject({ status: 'in_progress', reportCount: 0, latestStatus: null })
    // 非组长（张志明——审计员无 report.write）起草 403：可读权限名
    await loginAs('zhangzhiming')
    const forbidden = await apiFetch('/api/reports/ar', {
      method: 'POST', body: { taskId, templateId: sharedIds.taskTemplateId },
    }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbidden)).toContain('AR（审计报告）起草与提交')
    await loginAs('admin')
  })

  it('组长（史国向——无 report.write 码，D6 任务角色先例）起草：编号写 name 列、预填完成率与 M2（里程碑 2，计划与执行）推导直连、未实施范围单独列示', async () => {
    await loginAs('shiguoxiang')
    const created = await apiFetch<{ reportId: number; revisionNo: number; number: string; stats: { numerator: number; denominator: number }; entryCount: number; issueCount: number }>(
      '/api/reports/ar', { method: 'POST', body: { taskId, templateId: sharedIds.taskTemplateId } })
    arId = created.reportId
    arNumber = created.number
    expect(created.revisionNo).toBe(1)
    expect(arNumber).toMatch(new RegExp(`^${TODAY.slice(0, 4)}${TODAY.slice(5, 7)}-SA-AR-NJFGS-\\d{3}$`))
    // 预填完成率＝按条目推导直连（任务一条目：三行两提交＝2/3——未实施的 ORG〔组织〕1.2 在分母）
    const entryRate = completionRateByEntry(db, {}, new Date().toISOString()).find((e: EntryCompletionRow) => e.entryId === entryId)!
    expect(created.stats).toMatchObject({ numerator: entryRate.numerator, denominator: entryRate.denominator })
    expect(entryRate).toMatchObject({ numerator: 2, denominator: 3 })
    const detail = await apiFetch<ArReportDetail>(`/api/reports/ar/${arId}`)
    // 未实施范围单独列示（AR-02：不把未实施表述为已完成）
    expect(detail.prefill.unimplemented.map((u) => u.checklistCode)).toEqual(['ORG 1.2'])
    // 关联问题按当前状态快照：问题 A（已关闭）仍列出、问题 B（开放）在列
    expect(detail.prefill.issues.map((i) => i.issueId).sort()).toEqual([issueA, issueB].sort())
    expect(detail.prefill.issues.find((i) => i.issueId === issueA)!.status).toBe('closed')
    // 采用行按评估标识不按条款去重：两张已提交实例的全部评估行都在
    expect(detail.entries.length).toBe(created.entryCount)
    expect(created.entryCount).toBe(itemCountOf(checklist11) + itemCountOf(checklist15))
    await loginAs('admin')
  })

  it('提交审核：流程快照、角色待办（工作台出现）、通知行；退回意见必填 400 → 退回 → 重提 → 办结签署留痕（待办消失）', async () => {
    // 四章正文补一段（其余可空——办结不设完整性门槛，沿工单 05 取舍 11）
    await loginAs('shiguoxiang')
    await apiFetch(`/api/reports/ar/${arId}/body`, {
      method: 'PUT', body: { updatedRevision: 1, qualityText: 'e2e 质量评价：整体符合性良好，个别条款已列问题跟踪。' },
    })
    const submitted = await apiFetch<{ status: string }>(`/api/reports/ar/${arId}/submit`, { method: 'POST' })
    expect(submitted.status).toBe('under_review')
    // 流程快照（report_workflow 单节点 review——义务⑩）
    const detail = await apiFetch<ArReportDetail>(`/api/reports/ar/${arId}`)
    expect(detail.report.workflow?.nodes[0]).toMatchObject({ code: 'review', permission: 'report.review' })
    // 角色待办（assigned_to 空——D7）＋给持 report.review 的用户写通知行（对象类型 audit_report）
    const [pendingEvent] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'audit_report'), eq(businessEvent.objectId, arId), eq(businessEvent.action, 'submitted'), eq(businessEvent.state, 'pending'))).all()
    expect(pendingEvent).toBeDefined()
    expect(pendingEvent!.assignedTo).toBe(null)
    const [notifyRow] = db.select().from(notification)
      .where(and(eq(notification.objectType, 'audit_report'), eq(notification.objectId, arId))).all()
    expect(notifyRow).toMatchObject({ category: '待办', recipientId: adminId })
    // 工作台（持码者演示管理员）出现报告审核角色待办
    await loginAs('admin')
    const todosWithReview = await apiFetch<TodoListResult>('/api/portal/todos')
    expect(todosWithReview.items.find((t) => t.objectType === 'audit_report' && t.objectId === arId))
      .toMatchObject({ kind: 'role', stageLabel: '报告审核' })

    // 审核退回：意见必填 400 → 带意见退回（起草人得个人待办）
    const noComment = await apiFetch(`/api/reports/ar/${arId}/review`, { method: 'POST', body: { decision: 'return' } })
      .catch((e: unknown) => e)
    expect((noComment as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noComment)).toContain('退回必须填写审核意见')
    const returned = await apiFetch<{ status: string }>(`/api/reports/ar/${arId}/review`, {
      method: 'POST', body: { decision: 'return', comment: 'e2e 退回：执行情况请补充一段。' },
    })
    expect(returned.status).toBe('returned')
    await loginAs('shiguoxiang')
    const shiTodos = await apiFetch<TodoListResult>('/api/portal/todos')
    expect(shiTodos.items.find((t) => t.objectType === 'audit_report' && t.objectId === arId)).toMatchObject({ kind: 'personal' })

    // 修改重提 → 办结（签署留痕：办结人/时间/所签内容修订）
    await apiFetch(`/api/reports/ar/${arId}/body`, {
      method: 'PUT', body: { updatedRevision: 2, executionText: 'e2e 执行情况（补充）：两单按计划实施，一单未实施已单独列示。' },
    })
    expect((await apiFetch<{ status: string }>(`/api/reports/ar/${arId}/submit`, { method: 'POST' })).status).toBe('under_review')
    await loginAs('admin')
    const finalized = await apiFetch<{ status: string; signedSnapshot: { finalizedBy: { account: string }; signedRevisionNo: number } | null; previousFinalRevisionNo: number | null }>(
      `/api/reports/ar/${arId}/review`, { method: 'POST', body: { decision: 'pass', comment: 'e2e 同意办结。' } })
    expect(finalized.status).toBe('final')
    expect(finalized.signedSnapshot).toMatchObject({ finalizedBy: { account: 'admin' }, signedRevisionNo: 1 })
    expect(finalized.previousFinalRevisionNo).toBe(null)
    // 待办消失（办理置完成）＋台账终态
    const todosAfter = await apiFetch<TodoListResult>('/api/portal/todos')
    expect(todosAfter.items.find((t) => t.objectType === 'audit_report' && t.objectId === arId)).toBeUndefined()
    const ledger = await apiFetch<{ reports: ArReportListRow[] }>('/api/reports/ar')
    expect(ledger.reports.find((r) => r.id === arId)).toMatchObject({
      status: 'final', statusLabel: '已办结（有效）', number: arNumber, sourceChanged: false,
    })
    sharedIds.arId = arId
    sharedIds.arNumber = arNumber
  })
})

// ———————————————— 文档输出（工单 06）：Word（微软文字处理格式）/PDF（便携文档格式）与 Excel（表格软件格式）导出 ————————————————

describe('文档输出：CR（符合性报告）双格式、AR（审计报告）Word（微软文字处理格式）、看板明细 Excel（表格软件格式）', () => {
  it('CR（符合性报告）有效修订导出双格式＋受控下载（文件头核对）；AR（审计报告）已办结导出；report.export（报告文件导出）留痕', async () => {
    const wordFile = await apiFetch<{ fileId: number; fileName: string; mediaType: string; byteSize: number }>(`/api/reports/cr/${sharedIds.crFinalId}/export`, {
      method: 'POST', body: { format: 'word' },
    })
    expect(wordFile.fileName).toBe(`CR-${sharedIds.crFinalId}-R2-正式.docx`)
    expect(wordFile.byteSize).toBeGreaterThan(0)
    const pdfFile = await apiFetch<{ fileId: number; fileName: string; byteSize: number }>(`/api/reports/cr/${sharedIds.crFinalId}/export`, {
      method: 'POST', body: { format: 'pdf' },
    })
    expect(pdfFile.fileName).toBe(`CR-${sharedIds.crFinalId}-R2-正式.pdf`)
    expect(pdfFile.byteSize).toBeGreaterThan(1_000_000) // 中文字体全量嵌入（工单 06 取舍 1）
    const arWord = await apiFetch<{ fileId: number; fileName: string }>(`/api/reports/ar/${sharedIds.arId}/export`, {
      method: 'POST', body: { format: 'word' },
    })
    expect(arWord.fileName).toBe(`${sharedIds.arNumber}-R1-正式.docx`)
    // 受控下载：docx（Word（微软文字处理格式）文件）是 zip（压缩包）魔数 PK（压缩包魔数）、PDF（便携文档格式）头 %PDF
    const download = await apiRequest(`/api/reports/files/${wordFile.fileId}`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-type')).toContain('wordprocessingml.document')
    expect(new Uint8Array(await download.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]))
    const pdfDownload = await apiRequest(`/api/reports/files/${pdfFile.fileId}`)
    expect(pdfDownload.status).toBe(200)
    expect((await pdfDownload.text()).startsWith('%PDF')).toBe(true)
    // 操作日志：报告文件导出至少三行（CR〔符合性报告〕Word（微软文字处理格式）＋PDF（便携文档格式）＋AR〔审计报告〕Word），对象类型 audit_report
    const exportLogs = db.select().from(operationLog).where(and(eq(operationLog.action, 'report.export'), eq(operationLog.result, 'success'))).all()
    expect(exportLogs.length).toBeGreaterThanOrEqual(3)
    expect(exportLogs.every((l) => l.objectType === 'audit_report')).toBe(true)
  })

  it('看板明细 Excel（表格软件格式）导出（panel=trend）：PK（压缩包魔数）头、analysis.export（看板明细导出）留痕；坏面板 400', async () => {
    const excel = await apiRequest('/api/analysis/export?panel=trend')
    expect(excel.status).toBe(200)
    expect(excel.headers.get('content-type')).toContain('spreadsheetml.sheet')
    expect(new Uint8Array(await excel.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]))
    const [logRow] = db.select().from(operationLog).where(eq(operationLog.action, 'analysis.export')).all()
    expect(logRow).toBeDefined()
    const badPanel = await apiFetch('/api/analysis/export?panel=unknown').catch((e: unknown) => e)
    expect((badPanel as FetchError<any>).statusCode).toBe(400)
  })
})

// ———————————————— 门户（工单 07）：工作台与通知中心消费 D19（M2〔里程碑 2，计划与执行〕）攒下的通知行 ————————————————

describe('门户：工作台计数与进度直连、通知行消费与已读（业务行不变）', () => {
  it('史国向的通知箱：M2（里程碑 2，计划与执行）任务催办行可见（D19 兑现）→ 逐条已读只写 read_at（已读时间）', async () => {
    await loginAs('shiguoxiang')
    const unreadBefore = await apiFetch<{ unread: number }>('/api/portal/notifications/unread-count')
    expect(unreadBefore.unread).toBeGreaterThanOrEqual(1)
    const inbox = await apiFetch<NotificationListResult>('/api/portal/notifications?box=all')
    const remindRow = inbox.items.find((n) => n.objectType === 'audit_task' && n.objectId === taskId)!
    expect(remindRow).toMatchObject({ category: '临期', readAt: null })
    expect(remindRow.title).toContain('催办')
    // 已读不改变业务状态（PORTAL-07）：业务事件与问题行在已读前后逐字节不变
    const eventsBefore = db.select({ n: sql<number>`count(*)` }).from(businessEvent).all()[0]!.n
    const issueBBefore = JSON.stringify(db.select().from(issue).where(eq(issue.id, issueB)).all())
    const read = await apiFetch<{ readAt: string }>(`/api/portal/notifications/${remindRow.id}/read`, { method: 'POST' })
    expect(read.readAt).not.toBeNull()
    expect(db.select({ n: sql<number>`count(*)` }).from(businessEvent).all()[0]!.n).toBe(eventsBefore)
    expect(JSON.stringify(db.select().from(issue).where(eq(issue.id, issueB)).all())).toBe(issueBBefore)
    expect((await apiFetch<NotificationListResult>('/api/portal/notifications?box=unread')).items.find((n) => n.id === remindRow.id)).toBeUndefined()
  })

  it('张志明的通知箱：M3（里程碑 3，整改闭环）问题催办行（逾期）可见；史国向的待办含未实施实例的下发待办', async () => {
    await loginAs('zhangzhiming')
    const inbox = await apiFetch<NotificationListResult>('/api/portal/notifications?box=all')
    const issueRemind = inbox.items.find((n) => n.objectType === 'issue' && n.objectId === issueB)!
    expect(issueRemind).toMatchObject({ category: '逾期' })
    expect(issueRemind.route).toContain('/issues')
    await loginAs('shiguoxiang')
    const todos = await apiFetch<TodoListResult>('/api/portal/todos')
    expect(todos.items.find((t) => t.objectType === 'checklist_execution' && t.stageLabel.includes('检查实施'))).toBeDefined()
  })

  it('工作台汇总与进度（PORTAL-06）：进度与 M2（里程碑 2，计划与执行）总体推导直连一致（RULE-04：不因整改未关闭扣减）', async () => {
    await loginAs('admin')
    const upcoming = await apiFetch<UpcomingView>('/api/portal/upcoming')
    const overall = completionRate(db, {}, new Date().toISOString())
    expect(upcoming.progress).toMatchObject({ numerator: overall.numerator, denominator: overall.denominator })
    expect(overall).toMatchObject({ numerator: 3, denominator: 4 }) // 年度三行两提交＋专项一行已提交
    const summary = await apiFetch<WorkbenchSummary>('/api/portal/summary')
    expect(summary.todos).toMatchObject({ total: expect.any(Number), personal: expect.any(Number), role: expect.any(Number) })
    expect(summary.unreadNotifications).toBeGreaterThanOrEqual(1) // AR（审计报告）提审通知行待读
  })
})

// ———————————————— 四页看板各取一次数（工单 08） ————————————————

describe('四页看板各取一次数：趋势、TOP10（前十）、关闭天数与整改关闭率、覆盖率', () => {
  it('不符合项趋势：三条发现项落填写月、口径说明与截至日期在场；无命中筛选的空态如实提示', async () => {
    const trend = await apiFetch<TrendStatsResult>('/api/analysis/trend')
    expect(trend.totals).toMatchObject({ finding: 3, observation: 0, total: 3 })
    const month = FILL1.slice(0, 7)
    expect(trend.months.find((m) => m.month === month)).toMatchObject({ finding: 3, total: 3 })
    expect(trend.caliber.method).toContain('撤销问题单独计数')
    expect(trend.asOf).toBe(TODAY)
    const empty = await apiFetch<TrendStatsResult>(`/api/analysis/trend?discoveredFrom=${shiftDays(TODAY, 365)}`)
    expect(empty.empty).toBe(true)
    expect(empty.emptyReason).toContain('筛选条件')
  })

  it('重复问题 TOP10（前十）：ORG（组织）1.5.1 跨两任务居首（任务数 2、次数 2）、候选标注不推断同根因', async () => {
    const repeat = await apiFetch<RepeatTopResult>('/api/analysis/repeat-top')
    expect(repeat.rows[0]).toMatchObject({ clauseNo: 'ORG 1.5.1', taskCount: 2, issueCount: 2 })
    expect(repeat.rows[0]!.taskCodes).toHaveLength(2)
    expect(repeat.notice).toContain('不据此推断')
  })

  it('平均关闭天数与整改关闭率：天数按关闭事实手工重算、未关闭不入均值（积压另示）、关闭率手工重算', async () => {
    const closing = await apiFetch<ClosingStatsResult>('/api/analysis/closing')
    const [closedRow] = db.select().from(issue).where(eq(issue.id, issueA)).all()
    const expectedDays = naturalDays(closedRow!.discoveredOn, chinaDateOf(closedRow!.closedAt!))
    expect(expectedDays).toBe(9) // 填写日距今 9 天、关闭发生在今天——独立真值
    expect(closing.avg).toMatchObject({ count: 1, avgDays: expectedDays, minDays: expectedDays, maxDays: expectedDays })
    expect(closing.openNow).toMatchObject({ total: 2 }) // 问题 B 与 C 未关闭——不入均值
    expect(closing.backlog.map((b) => b.openCount).reduce((s, n) => s + n, 0)).toBe(2)
    expect(closing.rate).toMatchObject({ closed: 1, open: 2, rate: Math.round((1 / 3) * 10000) / 10000 })
  })

  it('审计覆盖率：与 CR（符合性报告）定稿快照同源一致、非完整标准库明示、注册期选择器含本链注册期', async () => {
    const coverage = await apiFetch<CoverageViewResult>(`/api/analysis/coverage?periodId=${sharedIds.periodId}`)
    expect(coverage.overall).toMatchObject({ totalTargets: 77, validNotApplicable: 1, nonconforming: 2 })
    // 同源一致（设计 8.3：与 CR〔符合性报告〕共用同一取数引擎——不得另写第二套）：定稿 R2 的覆盖快照逐字段相等
    const crDetail = await apiFetch<CrReportDetail>(`/api/reports/cr/${sharedIds.crFinalId}`)
    const snapshotOverall = crDetail.coverage?.overall as Record<string, unknown>
    for (const key of ['totalTargets', 'validNotApplicable', 'auditedApplicable', 'uncovered', 'nonconforming']) {
      expect(coverage.overall[key as keyof typeof coverage.overall]).toBe(snapshotOverall[key])
    }
    expect(coverage.libraryNotice).toContain('非完整标准库')
    expect(coverage.librarySummary.disciplinesMissing.length).toBe(6) // 货运七专业缺六个分册
    const periods = await apiFetch<{ items: { periodId: number; code: string }[] }>('/api/analysis/coverage/periods')
    expect(periods.items.find((p) => p.code === 'RP-M4-E2E')).toMatchObject({ periodId: sharedIds.periodId })
  })
})

// ———————————————— 接口形态：未登录 401、无权 403、入参不合法 400、对象不存在 404（照 M3〔里程碑 3，整改闭环〕工单 09 先例） ————————————————

describe('接口形态：未登录 401、无权 403、入参不合法 400、对象不存在 404', () => {
  it('读接口与写接口的未登录 401（链路上的报告侧与门户读面各代表性一条）', async () => {
    clearSession()
    for (const [path, init] of [
      ['/api/reports/cr', { method: 'POST', body: {} }],
      ['/api/reports/cr/1/finalize', { method: 'POST', body: {} }],
      ['/api/reports/ar/1/review', { method: 'POST', body: {} }],
      ['/api/reports/cr/1/export', { method: 'POST', body: {} }],
      ['/api/reports/registration-periods', { method: 'POST', body: {} }],
      ['/api/reports/templates', { method: 'POST', body: {} }],
      ['/api/reports/output', { method: 'PUT', body: {} }],
      ['/api/portal/summary', {}],
      ['/api/portal/notifications', {}],
      ['/api/analysis/trend', {}],
      ['/api/analysis/export?panel=trend', {}],
    ] as const) {
      const res = await apiFetch(path, { ...init }).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode, path).toBe(401)
    }
  })

  it('写接口无权 403（五个报告侧权限码各至少一条——审计员不持任何报告码）与 permission.denied（权限拒绝）留痕', async () => {
    await loginAs('zhangzhiming')
    const cases: Array<[string, string, string, unknown]> = [
      ['report.template.manage', '/api/reports/registration-periods', 'POST', { code: 'X', name: 'x', startsOn: '2030-01-01', endsOn: '2030-12-31', standardVersionId: versionId }],
      ['report.template.manage', '/api/reports/templates', 'POST', { reportType: 'conformance', name: 'x' }],
      ['report.write', '/api/reports/cr', 'POST', { periodId: sharedIds.periodId, templateId: sharedIds.conformanceTemplateId, name: 'x' }],
      ['report.finalize', `/api/reports/cr/${sharedIds.crFinalId}/finalize`, 'POST', { updatedRevision: 1 }],
      ['report.review', `/api/reports/ar/${sharedIds.arId}/review`, 'POST', { decision: 'pass' }],
      ['report.export', `/api/reports/cr/${sharedIds.crFinalId}/export`, 'POST', { format: 'word' }],
      ['report.export', '/api/analysis/export?panel=trend', 'GET', undefined],
    ]
    const expectDenied: Record<string, string> = {
      'report.template.manage': '注册期维护、报告模板管理与输出参数配置',
      'report.write': 'CR（符合性报告）汇编与草稿编辑、AR（审计报告）起草与提交',
      'report.finalize': 'CR（符合性报告）定稿',
      'report.review': 'AR（审计报告）审核与办结',
      'report.export': '报告文件（Word（微软文字处理格式）/PDF（便携文档格式））与看板明细导出',
    }
    for (const [code, path, method, body] of cases) {
      const res = await apiFetch(path, { method, ...(body === undefined ? {} : { body }) }).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode, `${code} ${path}`).toBe(403)
      expect(rejectReason(res), code).toContain(expectDenied[code]!)
    }
    const denials = db.select().from(operationLog).where(eq(operationLog.action, 'permission.denied')).all()
      .filter((l) => ((JSON.parse(l.detailsJson) as { permission?: string }).permission ?? '').startsWith('report.'))
    expect(denials.length).toBeGreaterThanOrEqual(5) // 权限判定服务复用（M1〔里程碑 1，检查单〕那一套）＋留痕
  })

  it('入参不合法 400 与对象不存在 404（链路覆盖到的逐一断言）', async () => {
    await loginAs('admin')
    // 400：CR（符合性报告）坏语言、坏截止日；AR（审计报告）坏决定；导出坏格式；候选下钻缺条目键；历史报告再定稿
    const badLanguage = await apiFetch('/api/reports/cr', {
      method: 'POST', body: { periodId: sharedIds.periodId, templateId: sharedIds.conformanceTemplateId, language: 'fr', name: 'x' },
    }).catch((e: unknown) => e)
    expect((badLanguage as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badLanguage)).toContain('zh（中文）或 en（英文）')
    const badCutoff = await apiFetch('/api/reports/cr', {
      method: 'POST', body: { periodId: sharedIds.periodId, templateId: sharedIds.conformanceTemplateId, assessmentCutoffOn: '2027-02-30', name: 'x' },
    }).catch((e: unknown) => e)
    expect((badCutoff as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badCutoff)).toContain('真实日历日')
    const badDecision = await apiFetch(`/api/reports/ar/${sharedIds.arId}/review`, { method: 'POST', body: { decision: 'maybe' } })
      .catch((e: unknown) => e)
    expect((badDecision as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badDecision)).toContain('只有审核中（under_review）的报告可以办理审核') // 状态闸先于决定校验（已办结报告的 400 形态）
    const badFormat = await apiFetch(`/api/reports/cr/${sharedIds.crFinalId}/export`, { method: 'POST', body: { format: 'xlsx' } })
      .catch((e: unknown) => e)
    expect((badFormat as FetchError<any>).statusCode).toBe(400)
    const missingKey = await apiFetch(`/api/reports/cr/${sharedIds.crFinalId}/candidates`).catch((e: unknown) => e)
    expect((missingKey as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(missingKey)).toContain('条目键')
    const refinalize = await apiFetch(`/api/reports/cr/${sharedIds.crFinalId}/finalize`, { method: 'POST', body: { updatedRevision: 999 } })
      .catch((e: unknown) => e)
    expect((refinalize as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(refinalize)).toContain('内容冻结')
    // 404：报告、注册期、文件各一条（有权限的人探测不到不存在的对象）
    for (const [path, init] of [
      ['/api/reports/cr/999999', {}],
      ['/api/reports/ar/999999', {}],
      ['/api/reports/registration-periods/999999', { method: 'PUT', body: {} }],
      ['/api/reports/files/999999', {}],
    ] as const) {
      const res = await apiFetch(path, { ...init }).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode, path).toBe(404)
    }
  })
})

// ———————————————— 落点对号汇总与登记核对（义务①⑨） ————————————————

describe('M2（里程碑 2，计划与执行）/M3（里程碑 3，整改闭环）落点消费核对与登记核对', () => {
  it('落点核对：评估行/提交复核状态/实例状态/first_submitted_at（首次提交时间）与关闭归档事实取数前后只读不变', async () => {
    await loginAs('admin')
    // M2（里程碑 2，计划与执行）落点：报告侧全程只读（义务①）——基线与当前逐行比对
    const current = {
      assessments: sortedJson(db.select().from(assessment).where(eq(assessment.executionId, exec11)).all()
        .concat(db.select().from(assessment).where(eq(assessment.executionId, exec15)).all())),
      executions: sortedJson([db.select().from(checklistExecution).where(eq(checklistExecution.id, exec11)).all()[0]!,
        db.select().from(checklistExecution).where(eq(checklistExecution.id, exec15)).all()[0]!]),
      submissions: sortedJson(db.select().from(executionSubmission).where(eq(executionSubmission.executionId, exec11)).all()
        .concat(db.select().from(executionSubmission).where(eq(executionSubmission.executionId, exec15)).all())),
    }
    expect(JSON.stringify(current)).toBe(m2FactsBaseline)
    const [exec11Row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, exec11)).all()
    expect(exec11Row!.status).toBe('approved') // 实例状态不被报告侧改写
    // M3（里程碑 3，整改闭环）落点：closed_at（关闭时间）/archived_at（归档时间）/retention_until（保留期）
    // 是关闭天数与关闭率的取数事实——看板取数前后逐字节不变
    expect(JSON.stringify(db.select().from(issue).where(eq(issue.id, issueA)).all()[0])).toBe(closedIssueBaseline)
  })

  it('M3（里程碑 3，整改闭环）六权限码与 M4（里程碑 4，报告）五码共存：种子幂等复跑 NO-DIFF（无差异）、矩阵合并正确', async () => {
    const m3Codes = ['confirmation.write', 'confirmation.sign', 'rectify.execute', 'rectify.approve', 'rectify.verify', 'ledger.manage']
    const m4Codes = ['report.template.manage', 'report.write', 'report.review', 'report.finalize', 'report.export']
    // 权限码登记处（permission-service 的 PERMISSIONS）：二十三个、两批码都在、无码名冲突（类型检查另拦）
    expect(Object.keys(PERMISSIONS)).toHaveLength(23)
    for (const code of [...m3Codes, ...m4Codes]) expect(PERMISSIONS).toHaveProperty(code)
    // 角色矩阵合并正确：M3（里程碑 3，整改闭环）六码仍归各自角色（矩阵不因 M4〔里程碑 4，报告〕并互改写）、
    // M4（里程碑 4，报告）五码归质量审计管理人员（D2）＋report.export 另归管理层/查询人员（D3）
    const rolesOf = Object.fromEntries(db.select().from(role).all()
      .map((r) => [r.code, JSON.parse(r.permissionsJson) as string[]]))
    for (const [code, holder] of [
      ['confirmation.write', 'qa_manager'], ['ledger.manage', 'qa_manager'],
      ['confirmation.sign', 'unit_signer'], ['rectify.approve', 'unit_signer'],
      ['rectify.execute', 'rectifier'], ['rectify.verify', 'verifier'],
    ] as const) expect(rolesOf[holder]!, code).toContain(code)
    for (const code of m4Codes) expect(rolesOf.qa_manager!, code).toContain(code)
    expect(rolesOf.viewer!).toEqual(['report.export'])
    // 种子幂等复跑 NO-DIFF（无差异）：种子八表（组织、用户、角色、绑定、专业、配置、日历、授权）逐行不变
    const snapshotSeed = (): string => JSON.stringify({
      organizations: db.select().from(organization).all(),
      users: db.select().from(appUser).all(),
      roles: db.select().from(role).all(),
      bindings: db.select().from(userRole).all(),
      disciplines: db.select().from(standardDiscipline).all(),
      settings: db.select().from(appSetting).all(),
      calendar: db.select().from(calendarDay).all(),
      authorizations: db.select().from(auditorAuthorization).all(),
    })
    const before = snapshotSeed()
    seed(db, SEEDED_AT) // 幂等复跑（与首次装种子同一时刻——内容不因复跑改写）
    expect(snapshotSeed()).toBe(before) // NO-DIFF（无差异）
    // 注册期行也在（注册期由页面创建、非种子管理——本断言钉住复跑不误删业务行）
    expect(db.select().from(registrationPeriod).where(eq(registrationPeriod.id, sharedIds.periodId)).all()).toHaveLength(1)
  })

  it('登记核对：配置编码十三类、操作日志动作十三个之内、事件白名单二十项、notification/file_link 对象类型、numbering 含 AR（审计报告）键', async () => {
    await loginAs('admin')
    // 配置编码十三类（既有十一类＋report_workflow、report_output）
    const settings = await apiFetch<{ items: { code: string; value: unknown }[] }>('/api/settings?size=50')
    const codes = [...new Set(settings.items.map((s) => s.code))]
    expect(codes.sort()).toEqual(['audit_frequency', 'calendar', 'checklist_workflow', 'company_profile', 'confirmation_workflow', 'deadline_rule', 'notification_thresholds', 'numbering', 'plan_workflow', 'rectify_workflow', 'report_output', 'report_workflow', 'risk_matrix'])
    // report_workflow（任务报告审核流程）的节点权限＝report.review
    const workflow = settings.items.find((s) => s.code === 'report_workflow')!.value as { nodes: { code: string; permission: string }[] }
    expect(workflow.nodes[0]).toMatchObject({ code: 'review', permission: 'report.review' })
    // numbering 种类键含 AR（审计报告）（自 M0（里程碑 0，地基）种子即有——登记核对「不扩 kinds」）
    const numbering = settings.items.find((s) => s.code === 'numbering')!.value as { pattern: string; kinds: Record<string, string> }
    expect(numbering.pattern).toBe('{YYYYMM}-{TYPE}-{KIND}-{SITE}-{SEQ}')
    expect(numbering.kinds.AR).toBe('审计报告')
    // 操作日志动作：登记十三个、本链产生的每个动作都在登记清单之内（反向形态——不在即代码与登记脱节）
    expect(Object.keys(OPERATION_ACTIONS)).toHaveLength(13)
    const logs = await apiFetch<{ items: { action: string }[] }>('/api/logs/operations?size=400')
    for (const action of [...new Set(logs.items.map((l) => l.action))]) expect(Object.keys(OPERATION_ACTIONS)).toContain(action)
    // 本链必触发的代表性新动作（正向形态）
    for (const expected of ['report.export', 'analysis.export', 'config.update']) {
      expect(logs.items.map((l) => l.action)).toContain(expected)
    }
    // 业务事件对象类型白名单二十项（M3〔里程碑 3，整改闭环〕十七＋M4〔里程碑 4，报告〕三——整册清单在
    // rectification-object-types 一处定义、report-object-types 就地扩它）；本链产生者全在清单内
    expect(BUSINESS_EVENT_OBJECT_TYPES).toHaveLength(20)
    for (const type of REPORT_EVENT_OBJECT_TYPES) expect(BUSINESS_EVENT_OBJECT_TYPES).toContain(type)
    const produced = [...new Set(db.select({ t: businessEvent.objectType }).from(businessEvent).all().map((r) => r.t))]
    for (const type of produced) expect([...BUSINESS_EVENT_OBJECT_TYPES]).toContain(type)
    for (const type of ['registration_period', 'report_template', 'audit_report']) expect(produced, type).toContain(type)
    // notification 对象类型（audit_task、issue、audit_report——M2〔里程碑 2，计划与执行〕D19 与本切片的行）
    expect([...NOTIFICATION_OBJECT_TYPES]).toEqual(['audit_task', 'issue', 'audit_report'])
    expect([...new Set(db.select({ t: notification.objectType }).from(notification).all().map((r) => r.t))].sort())
      .toEqual(['audit_report', 'audit_task', 'issue'])
    // file_link 对象类型新增 audit_report（三种用途）——本链经报告文件导出落了 attachment（材料附件）行
    expect(REPORT_FILE_LINK_USAGES.audit_report).toEqual(['declaration', 'scan', 'attachment'])
    const attachmentRows = db.select().from(fileLink)
      .where(and(eq(fileLink.objectType, 'audit_report'), eq(fileLink.usage, 'attachment'))).all()
    expect(attachmentRows.length).toBeGreaterThanOrEqual(3) // CR（符合性报告）Word（微软文字处理格式）＋PDF（便携文档格式）＋AR（审计报告）Word（微软文字处理格式）
  })
})
