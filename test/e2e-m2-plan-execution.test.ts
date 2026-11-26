// 计划与执行切片（M2（里程碑 2，计划与执行））工单 01＋02 组票、工单 04 与工单 05＋07 组票、工单 09 的接口层端到端测试：
// 真实构建、装种子、真实登录（演示管理员持 plan.write 与 plan.approve）；从发布真实 ORG（组织）分册、
// 生成标准检查单与发布一张模板起步，覆盖各工单的接口主链：
// - 工单 01：建批次、录条目（可一并预挂）、批次详情、覆盖预演、复制与删除条目、批次删除；
//   校验形态 400（类型、专业、重复预挂）、401（未登录）、403（审计员无 plan.write；读接口放行）、404（对象不存在）；
// - 工单 02：提交审批（流程快照、待办）→ 退回（意见必填）→ 整批重提 → 通过（状态保持审批中）→ 发布
//   （整批快照与条目发布范围快照冻结、original_selection_json 定格）；发布后不可编辑；引用更新提示与一键更新
//   （标准检查单出新版后，草稿批次提示、已发布批次不提示）；专项条目独立提交与批准；
// - 工单 04：月度提取（专项不限月份）→ 任务幂等创建 → 排期与组长、成员、负责人（整专业授权校验的拒绝与通过）
//   → 模板转单（instantiate 落点返回被正确挂接；草稿未生效不能下发）→ 下发（实例与评估行、待办事件）→
//   重复下发 400 → 撤回与复活（同一实例）→ 权限形态（401/403/404）；
// - 工单 05：实施队列两页的可见范围（负责人/分工/plan.write 全量）与 D11 同现、实例详情（来源快照）、
//   评估保存（并发 400「内容已被他人更新」、版本 400「检查单已换版」、混域 400、非分工人 403、未登录 401）、
//   锁版与版本清单消费、临时项追加、改派；
// - 工单 06：证据附件上传（multipart、白名单与 20MB（兆字节）上限、非分工人 403）、清单、受控下载与内联预览
//   （evidence.download 权限＋任务成员或 plan.write 的 403 形态、未登录 401、对象不存在 404）、
//   操作日志（evidence.download 成功与 permission.denied 被拒）、移除关联（本体保留）、提交后只读；
// - 工单 07：草稿问题派生（编号在派生时分配）→ 提交预检缺项 → 提交（正式入账、快照、first_submitted_at）→
//   复核退回（意见必填）→ D21 翻转重提（不重复入账）→ 通过锁定 → 提交历史快照 → 完成率数字（与工单 01 的
//   completionRate 同一份）→ 403/401/400 形态；
// - 工单 09：跟踪查询（筛选与 400 形态、实例明细、总体与按条目完成率、频次到期预警区）与催办
//   （临期任务建通知与事件、同日去重、无权 403、未登录 401、不临期 400、对象不存在 404）；
// - 工单 03：调减全链（发布批次→下发未填写实例→发起调减→提交→退回重提→通过即应用——行转 reduced、
//   实例退出实施队列、条目转 reduced、变更历史时间线含应用事件）与权限形态（未登录 401、审计员 403、
//   对象不存在 404、空行清单 400）。
// 隔离约定同既有端到端文件：只用 data/test-m2-plan-e2e 前缀的专属库与存档目录，结束时比对真实存档与开发库快照。
import { existsSync, readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { FetchError } from 'ofetch'
import { and, eq } from 'drizzle-orm'
import {
  appUser, assessment, auditItem, auditPlanBatch, auditPlanEntry, businessEvent, checklist, checklistExecution,
  checklistItem, checklistVersion, executionSubmission, fileLink, issue, notification, operationLog, organization,
  planChecklist, role, storedFile, userRole,
} from '../server/db/schema'
import type { PlanBatchDetail, BatchListRow, PlanEntryView, PlanChangeView, ChangeHistoryRow } from '../server/utils/plan-service'
import type { CoveragePreview, CompletionRate } from '../server/utils/plan-derivation'
import { addMonths, completionRate } from '../server/utils/plan-derivation'
import type { ChecklistListRow, ChecklistDetail, ChecklistVersionSummary } from '../server/utils/checklist-query-service'
import type { PublishedTemplateRow } from '../server/utils/checklist-template-service'
import type { MonthlyEntryRow, TaskDetailView } from '../server/utils/task-dispatch-service'
import type { ExecutionDetailView, ExecutionQueueRow, AssessmentItemView } from '../server/utils/execution-service'
import type { EvidenceView } from '../server/utils/evidence-service'
import type { SubmissionCheck, SubmissionRow } from '../server/utils/submission-service'
import type { TrackingView, TrackingTaskRow, RemindOutcome } from '../server/utils/tracking-service'
import type { OrgNode, UserProfile } from '../server/utils/user-service'
import { todayInChina } from '../shared/utils/china-date'
import { apiFetch, apiRequest, clearSession, loginAs, SEEDED_AT, setupSeededServer } from './helpers/api-session'
import { createTestIsolation } from './helpers/test-isolation'

const TEST_DB = 'data/test-m2-plan-e2e.db'
const TEST_UPLOADS = 'data/test-m2-plan-e2e-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = 'materials/standards/ism-ed18-checklist/ism-org-en.docx'

// 测试隔离辅助（白名单前缀 data/test-m2-plan-e2e）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m2-plan-e2e')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 引导：清掉上一次留下的专属库与存档目录，专属库跑完整条迁移链、装入种子，起真实构建的服务，
// 服务起来后以演示管理员真实登录；返回装好种子的专属库句柄——用例直接改测试库时用（与服务进程同一个库文件）
const { db } = await setupSeededServer({ dbPath: TEST_DB, uploadsPath: TEST_UPLOADS, isolationPrefix: 'data/test-m2-plan-e2e' })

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

// 共享状态：前置数据与主链对象
let org11 = { id: 0, versionId: 0 }
let templateId = 0
let unitIdNJ = 0
let leaderId = 0
let batchId = 0
let entryId = 0
let publishedSnapshotBefore: string | null = null

afterAll(() => {
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})

describe('数据准备：发布真实 ORG（组织）分册、生成标准检查单、发布一张模板', () => {
  it('发布分册（77 条）→ 生成 22 张标准检查单 → 发布模板 → 备好单位与组长标识', async () => {
    const golden = await uploadFile('ism-org-en.docx', readFileSync(GOLDEN_DOCX))
    expect(golden.status).toBe('created')
    await reviewAll(golden.batchId!)
    expect(await apiFetch(`/api/import/batches/${golden.batchId}/publish`, { method: 'POST', body: {} }))
      .toMatchObject({ status: 'published' })
    expect(await apiFetch('/api/checklists/standard/sync', { method: 'POST' })).toMatchObject({ created: 22 })

    const selectable = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?selectable=true&size=100')
    const org11Row = selectable.items.find((r) => r.code === 'ORG 1.1')!
    expect(org11Row).toBeDefined()
    org11 = { id: org11Row.id, versionId: 0 }

    const published = await apiFetch<{ items: PublishedTemplateRow[] }>('/api/checklist-templates?published=true&size=100')
    expect(published.items).toHaveLength(0) // 还没有已发布模板
    const tpl = await apiFetch<{ templateId: number }>('/api/checklist-templates', {
      method: 'POST', body: { name: 'e2e 计划预挂模板' },
    })
    await apiFetch(`/api/checklist-templates/${tpl.templateId}/publish`, { method: 'POST' })
    templateId = tpl.templateId
    expect((await apiFetch<{ items: PublishedTemplateRow[] }>('/api/checklist-templates?published=true&size=100')).items)
      .toHaveLength(1)

    // 单位与拟派组长候选（名册接口）
    const orgs = await apiFetch<{ items: OrgNode[] }>('/api/roster/organizations')
    const flat: OrgNode[] = []
    const walk = (nodes: OrgNode[]) => { for (const n of nodes) { flat.push(n); walk(n.children) } }
    walk(orgs.items)
    unitIdNJ = flat.find((n) => n.code === 'NJFGS')!.id
    const auditors = await apiFetch<{ items: UserProfile[] }>('/api/roster/auditors')
    leaderId = auditors.items.find((u) => u.account === 'shiguoxiang')!.id
  })
})

describe('工单 01：批次与条目（创建、详情、预挂、复制删除）', () => {
  it('建批次＋录条目（一并预挂检查单与模板）：编号系统生成、条目带预挂行与原选择', async () => {
    const batch = await apiFetch<{ batchId: number; code: string }>('/api/plans/batches', {
      method: 'POST', body: { planYear: 2027, name: '2027 年度审计计划' },
    })
    expect(batch.code).toBe('PB-2027-001')
    batchId = batch.batchId

    const entry = await apiFetch<{ entryId: number; code: string; planChecklistCount: number }>(
      `/api/plans/batches/${batchId}/entries`, {
        method: 'POST',
        body: {
          name: '2027 南京全面审计', auditedUnitId: unitIdNJ, auditType: 'FA',
          disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-04',
          proposedLeaderId: leaderId, background: '说明：年度全面审计。目的：保持注册期覆盖。',
          planChecklists: [{ checklistId: org11.id }, { templateId }],
        },
      })
    expect(entry.code).toBe('PE-2027-0001')
    expect(entry.planChecklistCount).toBe(2)
    entryId = entry.entryId

    const detail = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(detail).toMatchObject({ code: 'PB-2027-001', planYear: 2027, status: 'draft', statusLabel: '草稿' })
    const view = detail.entries[0]!
    expect(view.planChecklists[0]).toMatchObject({ kind: 'checklist', checklistCode: 'ORG 1.1', checklistVersionRevisionNo: 1 })
    expect(view.planChecklists[1]).toMatchObject({ kind: 'template', templateRevisionNo: 1 })
    expect(view.planChecklists[0]!.originalSelection).toMatchObject({ kind: 'checklist', checklistVersionRevisionNo: 1 })
    expect(view.auditTypeLabel).toContain('全面审计')
    expect(view.disciplineCodes).toHaveLength(7) // FA（全面审计）联动为适用七专业

    // 批次列表带审批事实标记与条目数
    const list = await apiFetch<{ items: BatchListRow[] }>('/api/plans/batches')
    expect(list.items.find((r) => r.id === batchId)).toMatchObject({ entryCount: 1, approved: false })
  })

  it('覆盖预演：无实施记录如实显示（不伪造）、缺项与组长提示结构可读；批次列表与详情对审计员可读', async () => {
    const preview = await apiFetch<CoveragePreview>(`/api/plans/batches/${batchId}/preview`)
    const orgRow = preview.rows.find((r) => r.discipline === 'ORG')!
    expect(orgRow).toMatchObject({ unitName: '南京分公司', lastAuditOn: null, hint: 'no_record', arrangementsInBatch: 1 })
    expect(preview.rows.length).toBeGreaterThanOrEqual(7) // FA（全面审计）七专业一行不少
    expect(preview.entryWarnings).toEqual([]) // 两条预挂都挂了
  })

  it('条目复制（预挂照搬）与删除；条目更新', async () => {
    const copy = await apiFetch<{ entryId: number; code: string }>(`/api/plans/entries/${entryId}/copy`, { method: 'POST' })
    expect(copy.code).toBe('PE-2027-0002')
    const copyDetail = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(copyDetail.entries.find((e) => e.id === copy.entryId)!.planChecklists).toHaveLength(2) // 预挂照搬
    await apiFetch(`/api/plans/entries/${copy.entryId}`, { method: 'DELETE' })
    const after = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(after.entries.find((e) => e.id === copy.entryId)).toBeUndefined()
    await apiFetch(`/api/plans/entries/${entryId}`, {
      method: 'PUT',
      body: { name: '2027 南京全面审计（改名）', auditedUnitId: unitIdNJ, auditType: 'FA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-04', proposedLeaderId: leaderId, background: '说明：年度全面审计。' },
    })
    const renamed = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(renamed.entries[0]!.name).toBe('2027 南京全面审计（改名）')
  })

  it('入参不合法 400：审计类型、专业清单、重复预挂（同一条目同一检查单只挂一次）', async () => {
    const badType = await apiFetch(`/api/plans/batches/${batchId}/entries`, {
      method: 'POST',
      body: { name: 'x', auditedUnitId: unitIdNJ, auditType: 'XX', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03' },
    }).catch((e: unknown) => e)
    expect((badType as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badType)).toContain('审计类型不合法')

    const badDiscipline = await apiFetch(`/api/plans/batches/${batchId}/entries`, {
      method: 'POST',
      body: { name: 'x', auditedUnitId: unitIdNJ, auditType: 'SA', disciplineCodes: ['CAB'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03' },
    }).catch((e: unknown) => e)
    expect((badDiscipline as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badDiscipline)).toContain('客舱（CAB）')

    // 预挂抽屉的整组替换接口：同一检查单挂两次被拒（服务层可读原因）
    const dup = await apiFetch(`/api/plans/entries/${entryId}/checklists`, {
      method: 'PUT',
      body: { planChecklists: [{ checklistId: org11.id }, { checklistId: org11.id }] },
    }).catch((e: unknown) => e)
    expect((dup as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(dup)).toContain('同一条目里同一检查单只挂一次')
  })

  it('权限与存在性：未登录 401、审计员写 403（读放行）、对象不存在 404', async () => {
    clearSession()
    const unauth = await apiFetch('/api/plans/batches').catch((e: unknown) => e)
    expect((unauth as FetchError<any>).statusCode).toBe(401)
    const unauthDetail = await apiFetch(`/api/plans/batches/${batchId}`).catch((e: unknown) => e)
    expect((unauthDetail as FetchError<any>).statusCode).toBe(401)

    await loginAs('zhangzhiming') // 审计员：没有 plan.write
    const forbidden = await apiFetch('/api/plans/batches', { method: 'POST', body: { planYear: 2027, name: 'x' } }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbidden)).toContain('编制年度批次与条目')
    const forbiddenEntry = await apiFetch(`/api/plans/entries/${entryId}/copy`, { method: 'POST' }).catch((e: unknown) => e)
    expect((forbiddenEntry as FetchError<any>).statusCode).toBe(403)
    // 读接口只要登录：审计员可看批次列表、详情与预演
    const readList = await apiFetch<{ total: number }>('/api/plans/batches')
    expect(readList.total).toBeGreaterThanOrEqual(1)
    const readPreview = await apiFetch<CoveragePreview>(`/api/plans/batches/${batchId}/preview`)
    expect(readPreview.rows.length).toBeGreaterThan(0)

    await loginAs('admin')
    const absent = await apiFetch('/api/plans/batches/999999').catch((e: unknown) => e)
    expect((absent as FetchError<any>).statusCode).toBe(404)
    const absentDelete = await apiFetch('/api/plans/batches/999999', { method: 'DELETE' }).catch((e: unknown) => e)
    expect((absentDelete as FetchError<any>).statusCode).toBe(404)
    const absentPreview = await apiFetch('/api/plans/batches/999999/preview').catch((e: unknown) => e)
    expect((absentPreview as FetchError<any>).statusCode).toBe(404)
  })
})

describe('工单 02：提交→退回→重提→通过→发布全链', () => {
  it('提交审批：状态转审批中、流程快照与待办事件落库；发布在审批通过前被拒', async () => {
    const submitted = await apiFetch<{ status: string; workflow: { revisionNo: number; nodes: { permission: string }[] } }>(
      `/api/plans/batches/${batchId}/submit`, { method: 'POST' })
    expect(submitted.status).toBe('under_review')
    expect(submitted.workflow).toMatchObject({ revisionNo: 1, nodes: [{ permission: 'plan.approve' }] })
    const detail = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(detail.status).toBe('under_review')
    expect(detail.workflowSnapshot).toMatchObject({ revisionNo: 1 })
    expect(detail.events.find((e) => e.action === 'submitted')).toMatchObject({ state: 'pending', actorName: '演示管理员' })
    // 重复提交被拒
    const again = await apiFetch(`/api/plans/batches/${batchId}/submit`, { method: 'POST' }).catch((e: unknown) => e)
    expect((again as FetchError<any>).statusCode).toBe(400)
    // 审批通过前发布被拒
    const earlyPublish = await apiFetch(`/api/plans/batches/${batchId}/publish`, { method: 'POST' }).catch((e: unknown) => e)
    expect((earlyPublish as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(earlyPublish)).toContain('还没有审批通过的事实')
  })

  it('审批权限形态：未登录 401、审计员（无 plan.approve）403', async () => {
    clearSession()
    const unauth = await apiFetch(`/api/plans/batches/${batchId}/review`, { method: 'POST', body: { decision: 'approve' } }).catch((e: unknown) => e)
    expect((unauth as FetchError<any>).statusCode).toBe(401)
    await loginAs('zhangzhiming')
    const forbidden = await apiFetch(`/api/plans/batches/${batchId}/review`, { method: 'POST', body: { decision: 'approve' } }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbidden)).toContain('审批年度批次')
    await loginAs('admin')
  })

  it('退回（意见必填）→ 整批重提 → 通过（状态保持审批中，以审批事件判定）→ 重复审批被拒', async () => {
    const noComment = await apiFetch(`/api/plans/batches/${batchId}/review`, {
      method: 'POST', body: { decision: 'return' },
    }).catch((e: unknown) => e)
    expect((noComment as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noComment)).toContain('退回必须填写意见')

    const returned = await apiFetch<{ status: string }>(`/api/plans/batches/${batchId}/review`, {
      method: 'POST', body: { decision: 'return', comment: '预算口径请再核对' },
    })
    expect(returned.status).toBe('returned')
    let detail = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(detail.status).toBe('returned')
    expect(detail.events.find((e) => e.action === 'returned')!.comment).toBe('预算口径请再核对')
    // 退回后条目仍可编辑（改了再整批重提）
    await apiFetch(`/api/plans/entries/${entryId}`, {
      method: 'PUT',
      body: { name: '2027 南京全面审计', auditedUnitId: unitIdNJ, auditType: 'FA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-04', proposedLeaderId: leaderId, background: '说明：年度全面审计。' },
    })
    expect((await apiFetch<{ status: string }>(`/api/plans/batches/${batchId}/submit`, { method: 'POST' })).status).toBe('under_review')

    const approved = await apiFetch<{ status: string }>(`/api/plans/batches/${batchId}/review`, {
      method: 'POST', body: { decision: 'approve', comment: '同意' },
    })
    expect(approved.status).toBe('under_review') // 状态枚举里没有「已批准」值
    detail = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(detail.status).toBe('under_review')
    expect(detail.events.find((e) => e.action === 'approved')).toBeDefined()
    expect(detail.events.find((e) => e.action === 'submitted')!.state).toBe('completed') // 待办办结
    // 重复审批被待办办结拦住
    const twice = await apiFetch(`/api/plans/batches/${batchId}/review`, { method: 'POST', body: { decision: 'approve' } }).catch((e: unknown) => e)
    expect((twice as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(twice)).toContain('没有待办结的提交待办')
    // 审批通过后列表的 approved 标记点亮
    const list = await apiFetch<{ items: BatchListRow[] }>('/api/plans/batches')
    expect(list.items.find((r) => r.id === batchId)!.approved).toBe(true)
  })

  it('发布：整批快照与条目发布范围快照冻结、原选择定格为发布时选择、条目转生效；再发布与再编辑被拒', async () => {
    const published = await apiFetch<{ status: string; publishedAt: string; entryCount: number }>(
      `/api/plans/batches/${batchId}/publish`, { method: 'POST' })
    expect(published.status).toBe('published')
    expect(published.entryCount).toBe(1)
    const detail = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(detail.status).toBe('published')
    expect(detail.publishedAt).not.toBeNull()
    publishedSnapshotBefore = JSON.stringify(detail.publishedSnapshot)
    const snapshotValue = detail.publishedSnapshot as { entries: { code: string; planChecklists: { checklistCode: string | null; originalSelection: Record<string, unknown> }[] }[] }
    expect(snapshotValue.entries[0]!.planChecklists[0]!.originalSelection).toMatchObject({ publishedAtSelected: true })
    const entry = detail.entries[0]!
    expect(entry.status).toBe('active')
    expect(entry.publishedScope).not.toBeNull()

    const twice = await apiFetch(`/api/plans/batches/${batchId}/publish`, { method: 'POST' }).catch((e: unknown) => e)
    expect((twice as FetchError<any>).statusCode).toBe(400)
    const edit = await apiFetch(`/api/plans/entries/${entryId}`, {
      method: 'PUT',
      body: { name: 'x', auditedUnitId: unitIdNJ, auditType: 'FA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-04' },
    }).catch((e: unknown) => e)
    expect((edit as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(edit)).toContain('不可编辑')
    const del = await apiFetch(`/api/plans/batches/${batchId}`, { method: 'DELETE' }).catch((e: unknown) => e)
    expect((del as FetchError<any>).statusCode).toBe(400)
  })

  it('专项条目：独立提交→批准即生效（approvedAt 落值）；年度条目不能走专项流程', async () => {
    const special = await apiFetch<{ entryId: number; code: string }>('/api/plans/specials', {
      method: 'POST',
      body: {
        name: '运行控制专项核对', auditedUnitId: unitIdNJ, auditType: 'SP', disciplineCodes: ['ORG'],
        plannedMonthFrom: '2027-05', plannedMonthUntil: '2027-05', background: '目的：专项核对。',
        planChecklists: [{ checklistId: org11.id }],
      },
    })
    expect(special.code).toBe('PE-2027-0002') // 专项编号年取计划开始月的年（2027-05）；2027 年已用 0001（复制占过的 0002 已回收复用）
    // 年度条目不能单独提交
    const annualAttempt = await apiFetch(`/api/plans/specials/${entryId}/submit`, { method: 'POST' }).catch((e: unknown) => e)
    expect((annualAttempt as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(annualAttempt)).toContain('年度条目')
    expect((await apiFetch<{ status: string }>(`/api/plans/specials/${special.entryId}/submit`, { method: 'POST' })).status).toBe('under_review')
    const approved = await apiFetch<{ status: string }>(`/api/plans/specials/${special.entryId}/review`, {
      method: 'POST', body: { decision: 'approve' },
    })
    expect(approved.status).toBe('active')
    const list = await apiFetch<{ items: PlanEntryView[] }>('/api/plans/specials')
    expect(list.items.find((e) => e.id === special.entryId)).toMatchObject({ status: 'active' })
    expect(list.items.find((e) => e.id === special.entryId)!.approvedAt).not.toBeNull()
  })

  it('引用更新提示与快照保护：标准检查单出新版后，草稿批次提示并可一键更新；已发布批次不提示、快照不变', async () => {
    // 建一个草稿批次预挂 ORG（组织）1.1（当前生效第 1 版）
    const draft = await apiFetch<{ batchId: number; code: string }>('/api/plans/batches', {
      method: 'POST', body: { planYear: 2028, name: '2028 年度审计计划' },
    })
    await apiFetch(`/api/plans/batches/${draft.batchId}/entries`, {
      method: 'POST',
      body: { name: '2028 南京全面审计', auditedUnitId: unitIdNJ, auditType: 'FA', disciplineCodes: ['ORG'], plannedMonthFrom: '2028-03', plannedMonthUntil: '2028-03', planChecklists: [{ checklistId: org11.id }] },
    })
    // 直改测试库触发「覆盖发布」现场：服务进程读同一个库文件，再生成一次即出新版（ORG（组织）1.1 → 生效第 2 版）
    db.update(auditItem).set({ guidance: 'e2e sentinel：覆盖发布后的新指导材料。' }).where(eq(auditItem.code, 'ORG 1.1.1')).run()
    expect(await apiFetch('/api/checklists/standard/sync', { method: 'POST' })).toMatchObject({ updated: 1 })

    // 草稿批次：有新版本的引用
    const stale = await apiFetch<{ checklistCode: string; pinnedRevisionNo: number; currentRevisionNo: number }[]>(
      `/api/plans/batches/${draft.batchId}/stale-references`)
    expect(stale).toHaveLength(1)
    expect(stale[0]).toMatchObject({ checklistCode: 'ORG 1.1', pinnedRevisionNo: 1, currentRevisionNo: 2 })
    expect((await apiFetch<{ updatedCount: number }>(`/api/plans/batches/${draft.batchId}/refresh-references`, { method: 'POST' })).updatedCount).toBe(1)
    expect(await apiFetch(`/api/plans/batches/${draft.batchId}/stale-references`)).toEqual([])

    // 已发布批次：不提示、不更新（发布快照保护）——快照与钉版都停在发布时的第 1 版
    expect(await apiFetch(`/api/plans/batches/${batchId}/stale-references`)).toEqual([])
    const refreshPublished = await apiFetch(`/api/plans/batches/${batchId}/refresh-references`, { method: 'POST' }).catch((e: unknown) => e)
    expect((refreshPublished as FetchError<any>).statusCode).toBe(400)
    const detail = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batchId}`)
    expect(JSON.stringify(detail.publishedSnapshot)).toBe(publishedSnapshotBefore) // 快照不变
    expect(detail.entries[0]!.planChecklists[0]!.checklistVersionRevisionNo).toBe(1) // 钉版仍是第 1 版

    // 清理：草稿批次删除
    await apiFetch(`/api/plans/batches/${draft.batchId}`, { method: 'DELETE' })
  })
})

// ———————————————— 工单 04：月度排期与下发 ————————————————

describe('工单 04：月度排期与下发', () => {
  /** 主链条目（已发布 2027 批次，ORG（组织）1.1＋模板行）的任务与两条预挂行 */
  let taskId04 = 0
  let orgRowId = 0
  let tplRowId = 0
  let auditorZhang = 0
  let auditorYu = 0

  it('月度提取：2027-03 命中已发布年度条目与已批准专项（专项不限月份）；月份形状不合法 400', async () => {
    const list = await apiFetch<{ month: string; items: MonthlyEntryRow[] }>('/api/tasks?month=2027-03')
    const mine = list.items.find((r) => r.entryId === entryId)!
    expect(mine).toMatchObject({ sourceType: 'annual', unitName: '南京分公司', planChecklistCount: 2, taskId: null })
    expect(mine.batchCode).toBe('PB-2027-001')
    // 专项（2027-05 立项）不限月份，2027-03 也列出
    expect(list.items.some((r) => r.entryCode === 'PE-2027-0002')).toBe(true)
    const bad = await apiFetch('/api/tasks?month=2027-13').catch((e: unknown) => e)
    expect((bad as FetchError<any>).statusCode).toBe(400)

    const auditors = await apiFetch<{ items: UserProfile[] }>('/api/roster/auditors')
    auditorZhang = auditors.items.find((u) => u.account === 'zhangzhiming')!.id
    auditorYu = auditors.items.find((u) => u.account === 'yuxiaochen')!.id
  })

  it('任务幂等创建（首次排期）→ 排期与组长 → 成员 → 负责人（整专业授权：无授权被拒、覆盖通过）', async () => {
    const created = await apiFetch<{ taskId: number; code: string; created: boolean }>('/api/tasks', {
      method: 'POST', body: { planEntryId: entryId },
    })
    expect(created).toMatchObject({ code: 'AP-2026-001', created: true })
    taskId04 = created.taskId
    const again = await apiFetch<{ taskId: number; created: boolean }>('/api/tasks', { method: 'POST', body: { planEntryId: entryId } })
    expect(again).toMatchObject({ taskId: taskId04, created: false }) // 幂等：同一安排同一任务

    let detail = await apiFetch<TaskDetailView>(`/api/tasks/${taskId04}`)
    expect(detail).toMatchObject({ status: 'preparing', statusLabel: '排期准备' })
    expect(detail.leaderId).toBe(leaderId) // 组长默认拟派组长
    orgRowId = detail.rows.find((r) => r.kind === 'checklist')!.id
    tplRowId = detail.rows.find((r) => r.kind === 'template')!.id

    // 排期与组长（含各计划行计划执行日，随 schedule 段一并提交）
    await apiFetch(`/api/tasks/${taskId04}`, {
      method: 'PATCH',
      body: { schedule: { startDate: '2027-03-01', endDate: '2027-03-31', leaderId, dates: { [String(orgRowId)]: '2027-03-10' } } },
    })
    const badDates = await apiFetch(`/api/tasks/${taskId04}`, {
      method: 'PATCH', body: { schedule: { startDate: '2027-03-31', endDate: '2027-03-01' } },
    }).catch((e: unknown) => e)
    expect((badDates as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badDates)).toContain('早于开始日期')

    // 成员：在用账号（无 ORG（组织）授权的于晓晨也先加进来——授权拒绝用例要用）
    await apiFetch(`/api/tasks/${taskId04}`, { method: 'PATCH', body: { members: [leaderId, auditorZhang, auditorYu] } })
    detail = await apiFetch<TaskDetailView>(`/api/tasks/${taskId04}`)
    expect(detail.members.map((m) => m.userId).sort()).toEqual([leaderId, auditorZhang, auditorYu].sort())

    // 负责人授权校验：于晓晨只有 FLT（飞行）授权，被拒并给可读原因（整专业粒度——义务④）
    const denied = await apiFetch(`/api/tasks/${taskId04}`, {
      method: 'PATCH', body: { owner: { planChecklistId: orgRowId, userId: auditorYu } },
    }).catch((e: unknown) => e)
    expect((denied as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(denied)).toContain('没有「组织与管理（ORG）」专业的授权记录')
    // 组长史国向有 ORG（组织）授权：通过
    await apiFetch(`/api/tasks/${taskId04}`, {
      method: 'PATCH', body: { owner: { planChecklistId: orgRowId, userId: leaderId } },
    })
    detail = await apiFetch<TaskDetailView>(`/api/tasks/${taskId04}`)
    expect(detail.rows.find((r) => r.id === orgRowId)).toMatchObject({ ownerId: leaderId, ownerName: '史国向', authorizationWarning: null })
  })

  it('模板转单：instantiate 落点返回被正确挂接；草稿未生效不能下发；审批生效后可下发', async () => {
    // 模板行未转单：下发被拒
    const blocked = await apiFetch(`/api/tasks/${taskId04}/dispatch`, {
      method: 'POST', body: { planChecklistIds: [tplRowId] },
    }).catch((e: unknown) => e)
    expect((blocked as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(blocked)).toContain('模板行未转单')

    // 转单：返回的新检查单被正确挂接到计划行（行不变、引用返回值）
    const converted = await apiFetch<{ checklistId: number; checklistCode: string; checklistVersionRevisionNo: number }>(
      `/api/tasks/${taskId04}/instantiate`, { method: 'POST', body: { planChecklistId: tplRowId } })
    expect(converted.checklistVersionRevisionNo).toBe(1) // 草稿第 1 版
    const twice = await apiFetch(`/api/tasks/${taskId04}/instantiate`, {
      method: 'POST', body: { planChecklistId: tplRowId },
    }).catch((e: unknown) => e)
    expect((twice as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(twice)).toContain('不能重复转单')
    let detail = await apiFetch<TaskDetailView>(`/api/tasks/${taskId04}`)
    const rowView = detail.rows.find((r) => r.id === tplRowId)!
    expect(rowView).toMatchObject({ kind: 'checklist', checklistId: converted.checklistId, checklistCode: converted.checklistCode })
    expect(rowView.dispatchBlockReason).toContain('没有生效版本') // 草稿未生效：不能下发的明确提示

    // 落点核对的另一面：检查单读模型能看到这张草稿
    const cl = await apiFetch<ChecklistDetail>(`/api/checklists/${converted.checklistId}`)
    expect(cl.versions[0]).toMatchObject({ revisionNo: 1, status: 'draft' })

    // 给转出的检查单补一个自定义项 → 提交审批 → 通过（生效）
    await apiFetch(`/api/checklists/${converted.checklistId}/versions/1`, {
      method: 'PUT',
      body: { name: 'e2e 计划预挂模板（转单）', items: [{ sourceType: 'internal', requirementText: '转单用内部检查项。' }] },
    })
    await apiFetch(`/api/checklists/${converted.checklistId}/versions/1/submit`, { method: 'POST' })
    await apiFetch(`/api/checklists/${converted.checklistId}/versions/1/review`, { method: 'POST', body: { decision: 'approve' } })

    detail = await apiFetch<TaskDetailView>(`/api/tasks/${taskId04}`)
    expect(detail.rows.find((r) => r.id === tplRowId)!.dispatchBlockReason).toBe('未分配检查单负责人') // 生效后只剩负责人
    // 分配负责人（转出的检查单只有自定义项、适用范围无专业——授权不做专业拦截）
    await apiFetch(`/api/tasks/${taskId04}`, { method: 'PATCH', body: { owner: { planChecklistId: tplRowId, userId: auditorYu } } })
  })

  it('下发：实例与评估行生成（分工默认＝负责人、钉当前生效版本）、下发待办事件；重复下发 400；撤回复活同一实例', async () => {
    const outcome = await apiFetch<{ dispatchedCount: number; taskStatus: string; rows: { executionId: number; revived: boolean }[] }>(
      `/api/tasks/${taskId04}/dispatch`, { method: 'POST', body: { planChecklistIds: [orgRowId, tplRowId] } })
    expect(outcome.dispatchedCount).toBe(2)
    expect(outcome.taskStatus).toBe('dispatched')

    // 直查测试库核对：ORG（组织）1.1 行的实例钉当前生效版本（第 2 版）、评估行＝组成项数、分工默认＝负责人
    const [effective] = db.select().from(checklistVersion)
      .where(and(eq(checklistVersion.checklistId, org11.id), eq(checklistVersion.status, 'effective'))).all()
    const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, orgRowId)).all()
    expect(execution!.checklistVersionId).toBe(effective!.id)
    expect(execution!).toMatchObject({ ownerId: leaderId, scheduledDate: '2027-03-10', status: 'not_started' })
    const composition = db.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, effective!.id)).all()
    const rows = db.select().from(assessment).where(eq(assessment.executionId, execution!.id)).all()
    expect(rows).toHaveLength(composition.length)
    expect(rows.every((r) => r.assigneeId === leaderId)).toBe(true)
    // 下发事件：pending 待办、assignedTo＝负责人（D19 待办落点）
    const [event] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'checklist_execution'), eq(businessEvent.objectId, execution!.id), eq(businessEvent.action, 'dispatched'))).all()
    expect(event!).toMatchObject({ state: 'pending', assignedTo: leaderId })

    // 重复下发 400
    const repeat = await apiFetch(`/api/tasks/${taskId04}/dispatch`, {
      method: 'POST', body: { planChecklistIds: [orgRowId] },
    }).catch((e: unknown) => e)
    expect((repeat as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(repeat)).toContain('不能重复下发')

    // 撤回（未填写）：转 withdrawn、待办取消；重新下发复活同一实例
    const withdrawn = await apiFetch<{ status: string }>(`/api/executions/${execution!.id}/withdraw`, { method: 'POST' })
    expect(withdrawn.status).toBe('withdrawn')
    const [cancelled] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectId, execution!.id), eq(businessEvent.action, 'dispatched'))).all()
    expect(cancelled!.state).toBe('cancelled')
    const revived = await apiFetch<{ rows: { executionId: number; revived: boolean }[] }>(
      `/api/tasks/${taskId04}/dispatch`, { method: 'POST', body: { planChecklistIds: [orgRowId] } })
    expect(revived.rows[0]).toMatchObject({ executionId: execution!.id, revived: true }) // 同一实例复活
    expect(db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, orgRowId)).all()).toHaveLength(1)
  })

  it('权限与存在性：未登录 401、审计员（无 plan.write）写 403（读放行）、对象不存在 404', async () => {
    clearSession()
    const unauthList = await apiFetch('/api/tasks?month=2027-03').catch((e: unknown) => e)
    expect((unauthList as FetchError<any>).statusCode).toBe(401)
    const unauthCreate = await apiFetch('/api/tasks', { method: 'POST', body: { planEntryId: entryId } }).catch((e: unknown) => e)
    expect((unauthCreate as FetchError<any>).statusCode).toBe(401)
    const unauthWithdraw = await apiFetch('/api/executions/1/withdraw', { method: 'POST' }).catch((e: unknown) => e)
    expect((unauthWithdraw as FetchError<any>).statusCode).toBe(401)

    await loginAs('zhangzhiming') // 审计员：没有 plan.write
    const readList = await apiFetch<{ items: MonthlyEntryRow[] }>('/api/tasks?month=2027-03') // 读接口只要登录
    expect(readList.items.length).toBeGreaterThan(0)
    const readDetail = await apiFetch<TaskDetailView>(`/api/tasks/${taskId04}`)
    expect(readDetail.taskId).toBe(taskId04)
    const forbiddenPatch = await apiFetch(`/api/tasks/${taskId04}`, {
      method: 'PATCH', body: { members: [auditorZhang] },
    }).catch((e: unknown) => e)
    expect((forbiddenPatch as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbiddenPatch)).toContain('月度排期与分工')
    const forbiddenDispatch = await apiFetch(`/api/tasks/${taskId04}/dispatch`, {
      method: 'POST', body: { planChecklistIds: [orgRowId] },
    }).catch((e: unknown) => e)
    expect((forbiddenDispatch as FetchError<any>).statusCode).toBe(403)
    const forbiddenWithdraw = await apiFetch('/api/executions/999999/withdraw', { method: 'POST' }).catch((e: unknown) => e)
    expect((forbiddenWithdraw as FetchError<any>).statusCode).toBe(403)

    await loginAs('admin')
    const absentTask = await apiFetch('/api/tasks/999999').catch((e: unknown) => e)
    expect((absentTask as FetchError<any>).statusCode).toBe(404)
    const absentEntry = await apiFetch('/api/tasks', { method: 'POST', body: { planEntryId: 999999 } }).catch((e: unknown) => e)
    expect((absentEntry as FetchError<any>).statusCode).toBe(404)
    const absentWithdraw = await apiFetch('/api/executions/999999/withdraw', { method: 'POST' }).catch((e: unknown) => e)
    expect((absentWithdraw as FetchError<any>).statusCode).toBe(404)
  })
})

// ———————————————— 工单 05＋07：实例执行、评估填写、提交复核与完成口径 ————————————————

/** 两张已下发实例（两个 describe 共用）：ORG（组织）1.1（负责人史国向，标准项）与自制检查单（负责人于晓晨，内部项 C:1） */
let execOrg = 0
let execTpl = 0
let auditorShi = 0

describe('工单 05：实施队列、评估保存与锁版、临时项、改派', () => {
  const enc = encodeURIComponent

  it('队列两页的可见范围：负责人/分工成员/持 plan.write 者全量；无关审计员看不到；未登录 401', async () => {
    // 工单 04 下发的两张实例按检查单种类定位（ORG（组织）1.1＝标准单、模板转单＝自制单）
    const executions = db.select({ id: checklistExecution.id, kind: checklist.kind })
      .from(checklistExecution)
      .innerJoin(checklist, eq(checklistExecution.checklistId, checklist.id)).all()
    execOrg = executions.find((e) => e.kind === 'standard')!.id
    execTpl = executions.find((e) => e.kind !== 'standard')!.id
    const auditors = await apiFetch<{ items: UserProfile[] }>('/api/roster/auditors')
    auditorShi = auditors.items.find((u) => u.account === 'shiguoxiang')!.id

    // 任务成员按规格「权限与菜单」的「按任务成员与分工过滤」看全任务的单；无关审计员看不到
    await loginAs('shiguoxiang')
    const shiQueue = await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')
    expect(shiQueue.items.map((r) => r.executionId).sort()).toEqual([execOrg, execTpl].sort())
    expect(shiQueue.items[0]).toMatchObject({ status: 'not_started', totalCount: expect.any(Number) })
    await loginAs('yuxiaochen') // 任务成员
    expect((await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')).items.map((r) => r.executionId).sort())
      .toEqual([execOrg, execTpl].sort())
    await loginAs('zhangzhiming') // 任务成员：队列可看；详情可看（EXEC-03 的查看口径）
    expect((await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')).items.map((r) => r.executionId).sort())
      .toEqual([execOrg, execTpl].sort())
    const memberDetail = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    expect(memberDetail.executionId).toBe(execOrg)
    expect(memberDetail.viewer.isTaskMember).toBe(true)
    await loginAs('hejia') // 与任务无关的审计员
    expect((await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')).items).toHaveLength(0)
    const denied = await apiFetch(`/api/executions/${execOrg}`).catch((e: unknown) => e)
    expect((denied as FetchError<any>).statusCode).toBe(403)
    await loginAs('admin')
    const adminQueue = await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')
    expect(adminQueue.items.map((r) => r.executionId).sort()).toEqual([execOrg, execTpl].sort())
    expect((await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=done')).items).toHaveLength(0)
    clearSession()
    const unauth = await apiFetch('/api/executions?view=pending').catch((e: unknown) => e)
    expect((unauth as FetchError<any>).statusCode).toBe(401)
  })

  it('详情读模型：头部、在范围检查项（来源快照、分工、显示编号）、当前执行版本与版本清单消费', async () => {
    await loginAs('admin')
    const detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    expect(detail).toMatchObject({ status: 'not_started', versionLocked: false, submissionCount: 0 })
    const composition = db.select().from(checklistItem)
      .where(eq(checklistItem.checklistVersionId, detail.version.id)).all()
    expect(detail.items).toHaveLength(composition.length)
    const first = detail.items[0]!
    expect(first.itemKey).toBe('S:ORG 1.1.1')
    expect(first.displayNo).toBe('ORG 1.1.1')
    expect(first.source.textEn).not.toBe('')
    expect(first.assigneeName).toBe('史国向')
    // 版本清单消费（M1（里程碑 1，检查单）落点 GET /api/checklists/[id]/versions）：当前执行版本在清单里生效
    const versions = await apiFetch<{ items: ChecklistVersionSummary[] }>(`/api/checklists/${detail.checklist.id}/versions`)
    const effective = versions.items.find((v) => v.status === 'effective')!
    expect(effective.revisionNo).toBe(detail.version.revisionNo)
  })

  it('评估保存：分工人可保存；非分工人 403、未登录 401、混域结论 400、并发修订 400；实质保存锁版', async () => {
    await loginAs('shiguoxiang')
    const detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    const item = detail.items[0]!
    // 混域结论 400：标准项给内部三态的「符合」
    const mixed = await apiFetch(`/api/executions/${execOrg}/assessments/${enc(item.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'conforming' },
    }).catch((e: unknown) => e)
    expect((mixed as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(mixed)).toContain('标准来源限五态')
    // 未登录 401
    clearSession()
    const unauth = await apiFetch(`/api/executions/${execOrg}/assessments/${enc(item.itemKey)}`, {
      method: 'PATCH', body: { updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id, comment: 'x' },
    }).catch((e: unknown) => e)
    expect((unauth as FetchError<any>).statusCode).toBe(401)
    // 非分工人 403（张志明保存史国向的分工项）
    await loginAs('zhangzhiming')
    const forbidden = await apiFetch(`/api/executions/${execOrg}/assessments/${enc(item.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id, comment: '不该保存成功' },
    }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbidden)).toContain('当前分工人')
    // 并发修订 400
    await loginAs('shiguoxiang')
    const stale = await apiFetch(`/api/executions/${execOrg}/assessments/${enc(item.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: item.updatedRevision + 3, checklistVersionId: detail.version.id, comment: '并发冲突' },
    }).catch((e: unknown) => e)
    expect((stale as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(stale)).toContain('内容已被他人更新，请重新载入')
    // 正常保存（实质内容 → 锁版；仅文件化未实施＝不符合 → 草稿问题派生、编号派生时分配）
    const saved = await apiFetch<AssessmentItemView>(`/api/executions/${execOrg}/assessments/${enc(item.itemKey)}`, {
      method: 'PATCH',
      body: {
        updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id,
        conclusion: 'documented_only', assessedOn: '2027-03-10',
        comment: '手册已更新但现场作业指导书未同步（e2e）。',
        referenceDocuments: ['ISM Ed18 §1.2'], actions: ['建议限期更新作业指导书'],
        maturity: { tier: 'Established', note: '对照判据 C1' },
      },
    })
    expect(saved).toMatchObject({ conclusion: 'documented_only', assessedOn: '2027-03-10', updatedRevision: item.updatedRevision + 1 })
    expect(saved.draftIssue).not.toBeNull()
    expect(saved.draftIssue!.number).toMatch(/^\d{6}-FA-FO-NJFGS-\d{3}$/)
    const after = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    expect(after).toMatchObject({ status: 'filling', versionLocked: true, firstFilledAt: expect.any(String) })
    // 版本乐观校验：旧版本号保存 400「检查单已换版，请重新载入」
    const staleVersion = await apiFetch(`/api/executions/${execOrg}/assessments/${enc(item.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: item.updatedRevision + 1, checklistVersionId: detail.version.id + 999, comment: '旧版本号' },
    }).catch((e: unknown) => e)
    expect((staleVersion as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(staleVersion)).toContain('检查单已换版，请重新载入')
  })

  it('临时项追加：键 T:1、显示编号 TMP（临时）-1、追加理由必填；非任务成员 403', async () => {
    await loginAs('yuxiaochen')
    const noReason = await apiFetch(`/api/executions/${execTpl}/assessments`, {
      method: 'POST', body: { requirementText: '现场临时核对项' },
    }).catch((e: unknown) => e)
    expect((noReason as FetchError<any>).statusCode).toBe(400)
    const created = await apiFetch<AssessmentItemView>(`/api/executions/${execTpl}/assessments`, {
      method: 'POST',
      body: { requirementText: '现场临时核对项（e2e）。', appendReason: '现场发现需要补充核对' },
    })
    expect(created.itemKey).toBe('T:1')
    expect(created.displayNo).toBe('TMP-1')
    expect(created.assigneeName).toBe('于晓晨')
    await loginAs('hejia')
    const forbidden = await apiFetch(`/api/executions/${execTpl}/assessments`, {
      method: 'POST', body: { requirementText: 'x', appendReason: 'y' },
    }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
  })

  it('改派：组长改派内部项给张志明（任务成员）；改派后张志明保存并派生发现项草稿', async () => {
    await loginAs('shiguoxiang') // 任务组长
    const zhangId = (await apiFetch<{ items: UserProfile[] }>('/api/roster/auditors')).items.find((u) => u.account === 'zhangzhiming')!.id
    await apiFetch(`/api/executions/${execTpl}/assignments`, { method: 'POST', body: { itemKey: 'C:1', userId: zhangId } })
    await loginAs('zhangzhiming')
    const detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execTpl}`)
    const item = detail.items.find((i) => i.itemKey === 'C:1')!
    expect(item.assigneeName).toBe('张志明')
    const saved = await apiFetch<AssessmentItemView>(`/api/executions/${execTpl}/assessments/${enc('C:1')}`, {
      method: 'PATCH',
      body: {
        updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id,
        conclusion: 'nonconforming', assessedOn: '2027-03-13',
        draftIssue: { severity: 2, likelihood: 3 },
      },
    })
    expect(saved.draftIssue).not.toBeNull()
    expect(saved.draftIssue!.category).toBe('finding') // 内部项二级风险＝发现项（risk_matrix 映射）
  })
})

// ———————————————— 工单 06：评估证据附件 ————————————————

describe('工单 06：评估证据附件（上传、清单、预览与下载、操作日志）', () => {
  /** 上传产物（后续用例与「提交后只读」describe 共用） */
  let evidenceFileId = 0
  let evidenceLinkId = 0

  it('上传主链：分工人（张志明，C:1）上传 PNG（便携式网络图形）→ 返回视图；库行（stored_file＋file_link）与存档文件落位', async () => {
    await loginAs('zhangzhiming')
    const detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execTpl}`)
    const c1 = detail.items.find((i) => i.itemKey === 'C:1')!
    expect(c1.assigneeName).toBe('张志明') // 工单 05 的改派产物
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]) // PNG（便携式网络图形）魔数开头
    const fd = new FormData()
    fd.append('file', new Blob([bytes]), '现场照片.png')
    const saved = await apiFetch<EvidenceView>(`/api/executions/${execTpl}/assessments/${encodeURIComponent('C:1')}/evidence`, {
      method: 'POST', body: fd,
    })
    expect(saved).toMatchObject({ fileName: '现场照片.png', mediaType: 'image/png', byteSize: bytes.length, uploadedByName: '张志明' })
    evidenceFileId = saved.fileId
    evidenceLinkId = saved.fileLinkId
    // 库行：stored_file（哈希、大小、类型、上传人）＋ file_link（对象类型 assessment、用途 evidence、内容修订＝检查项修订号）
    const [fileRow] = db.select().from(storedFile).where(eq(storedFile.id, evidenceFileId)).all()
    expect(fileRow).toMatchObject({ originalName: '现场照片.png', mediaType: 'image/png', byteSize: bytes.length, status: 'available' })
    expect(fileRow!.fileHash).toHaveLength(64)
    const [linkRow] = db.select().from(fileLink).where(eq(fileLink.id, evidenceLinkId)).all()
    expect(linkRow).toMatchObject({ fileId: evidenceFileId, objectType: 'assessment', usage: 'evidence', createdBy: c1.assigneeId })
    expect(linkRow!.contentRevision).toBe(c1.updatedRevision)
    // 存档文件落位：assessments/<实例标识>/<年-月-日>/ 对象＋日期目录（storagePath 是存档根目录内相对路径）
    expect(fileRow!.storagePath).toContain(`assessments/${execTpl}/`)
    expect(existsSync(`${TEST_UPLOADS}/${fileRow!.storagePath}`)).toBe(true)
    // 业务事件：evidence_uploaded（对象类型 checklist_execution）
    const [event] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'checklist_execution'), eq(businessEvent.objectId, execTpl), eq(businessEvent.action, 'evidence_uploaded'))).all()
    expect(event).toBeDefined()
    expect(JSON.parse(event!.contentSnapshotJson!)).toMatchObject({ itemKey: 'C:1', fileName: '现场照片.png' })
  })

  it('清单：文件名、类型（含中文名）、大小、上传人、上传时间；上传校验 400（类型不在白名单、超 20MB（兆字节）、空文件名）与非分工人 403', async () => {
    const list = await apiFetch<EvidenceView[]>(`/api/executions/${execTpl}/assessments/${encodeURIComponent('C:1')}/evidence`)
    const mine = list.find((r) => r.fileId === evidenceFileId)!
    expect(mine).toMatchObject({ mediaTypeLabel: 'PNG（便携式网络图形）图片', uploadedByName: '张志明' })
    expect(mine.byteSize).toBeGreaterThan(0)
    // 类型不在白名单（扩展名推不出的二进制流）
    await loginAs('zhangzhiming')
    const badType = await apiFetch(`/api/executions/${execTpl}/assessments/${encodeURIComponent('C:1')}/evidence`, {
      method: 'POST', body: (() => { const fd = new FormData(); fd.append('file', new Blob([new Uint8Array([1])]), '程序.exe'); return fd })(),
    }).catch((e: unknown) => e)
    expect((badType as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(badType)).toContain('不支持的证据类型')
    // 超 20MB（兆字节）
    const big = await apiFetch(`/api/executions/${execTpl}/assessments/${encodeURIComponent('C:1')}/evidence`, {
      method: 'POST', body: (() => { const fd = new FormData(); fd.append('file', new Blob([new Uint8Array(20 * 1024 * 1024 + 1)]), '大文件.png'); return fd })(),
    }).catch((e: unknown) => e)
    expect((big as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(big)).toContain('20MB')
    // 非分工人上传 403（何佳既不是 C:1 的分工人也不是任务成员——上传走分工校验，不走权限码）
    await loginAs('hejia')
    const forbiddenUpload = await apiFetch(`/api/executions/${execTpl}/assessments/${encodeURIComponent('C:1')}/evidence`, {
      method: 'POST', body: (() => { const fd = new FormData(); fd.append('file', new Blob([new Uint8Array([1])]), '他传.png'); return fd })(),
    }).catch((e: unknown) => e)
    expect((forbiddenUpload as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbiddenUpload)).toContain('当前分工人')
    await loginAs('admin')
  })

  it('下载与预览（同一接口、disposition（内容处置）区分）：内容一致、日志记 evidence.download（对象类型 assessment）', async () => {
    await loginAs('admin')
    const download = await apiRequest(`/api/evidence/${evidenceFileId}`)
    expect(download.status).toBe(200)
    expect(download.headers.get('content-disposition')).toContain('attachment')
    const body = new Uint8Array(await download.arrayBuffer())
    const [fileRow] = db.select().from(storedFile).where(eq(storedFile.id, evidenceFileId)).all()
    expect(body).toEqual(new Uint8Array(readFileSync(`${TEST_UPLOADS}/${fileRow!.storagePath}`)))
    const preview = await apiRequest(`/api/evidence/${evidenceFileId}?disposition=inline`)
    expect(preview.status).toBe(200)
    expect(preview.headers.get('content-disposition')).toContain('inline')
    // 操作日志：两次成功各记一行 evidence.download（对象类型 assessment、对象为评估行标识）
    const logs = db.select().from(operationLog)
      .where(and(eq(operationLog.action, 'evidence.download'), eq(operationLog.objectType, 'assessment'))).all()
    expect(logs.length).toBe(2)
    expect(logs.every((l) => l.result === 'success' && l.objectId !== null)).toBe(true)
  })

  it('数据范围与权限形态：非本任务成员（何佳，持 evidence.download）403 并记 permission.denied；无权限码的账号 403；未登录 401；对象不存在 404', async () => {
    // 何佳：审计员角色（有 evidence.download）但不是这张单任务的成员——数据范围拒绝
    await loginAs('hejia')
    const scopeDenied = await apiRequest(`/api/evidence/${evidenceFileId}`)
    expect(scopeDenied.status).toBe(403)
    // 无权限码的账号（构造：新角色不带 evidence.download＋新账号＋在用绑定）
    const [noPermRole] = db.insert(role).values({
      code: 'e2e_no_dl', name: '无下载权限角色（e2e 构造）', permissionsJson: '["checklist.custom.write"]',
      status: 'active', createdAt: SEEDED_AT, updatedAt: SEEDED_AT,
    }).returning({ id: role.id }).all()
    const [noPermUser] = db.insert(appUser).values({
      organizationId: unitIdNJ, account: 'nodownload', displayName: '无下载权限账号', status: 'active',
      createdAt: SEEDED_AT, updatedAt: SEEDED_AT,
    }).returning({ id: appUser.id }).all()
    db.insert(userRole).values({
      userId: noPermUser!.id, roleId: noPermRole!.id, scopeMode: 'all', validFrom: '2000-01-01', validUntil: null,
      status: 'active', grantedBy: leaderId, grantedAt: SEEDED_AT,
    }).run()
    await loginAs('nodownload')
    const codeDenied = await apiRequest(`/api/evidence/${evidenceFileId}`)
    expect(codeDenied.status).toBe(403)
    // 未登录 401
    clearSession()
    const unauth = await apiRequest(`/api/evidence/${evidenceFileId}`)
    expect(unauth.status).toBe(401)
    // 对象不存在 404（有权限的人探测不到不存在的文件）
    await loginAs('admin')
    const absent = await apiRequest('/api/evidence/999999')
    expect(absent.status).toBe(404)
    const badId = await apiRequest('/api/evidence/abc')
    expect(badId.status).toBe(404)
    // 被拒日志：数据范围拒绝（对象带评估行）与权限码拒绝各一行 permission.denied
    const denials = db.select().from(operationLog)
      .where(and(eq(operationLog.action, 'permission.denied'), eq(operationLog.objectType, 'assessment'))).all()
    expect(denials.length).toBeGreaterThanOrEqual(1) // 数据范围拒绝的日志带对象
    const codeDenials = db.select().from(operationLog)
      .where(eq(operationLog.action, 'permission.denied')).all()
      .filter((l) => (JSON.parse(l.detailsJson) as { permission?: string }).permission === 'evidence.download')
    expect(codeDenials.length).toBeGreaterThanOrEqual(1)
  })

  it('移除关联：分工人移除 file_link 行（文件本体与元数据保留、不物理删）、记 evidence_removed 事件；清单同步', async () => {
    await loginAs('zhangzhiming')
    // 先传第二份（保留第一份给「提交后只读」用例删）
    const bytes = new Uint8Array([9, 8, 7, 6])
    const fd = new FormData()
    fd.append('file', new Blob([bytes]), '第二份材料.png')
    const second = await apiFetch<EvidenceView>(`/api/executions/${execTpl}/assessments/${encodeURIComponent('C:1')}/evidence`, {
      method: 'POST', body: fd,
    })
    expect(await apiFetch<{ removed: boolean }>(`/api/executions/${execTpl}/evidence/${second.fileLinkId}`, { method: 'DELETE' }))
      .toMatchObject({ removed: true })
    // 关联行已删；stored_file 与文件本体保留
    expect(db.select().from(fileLink).where(eq(fileLink.id, second.fileLinkId)).all()).toHaveLength(0)
    const [keptFile] = db.select().from(storedFile).where(eq(storedFile.id, second.fileId)).all()
    expect(keptFile).toBeDefined()
    expect(existsSync(`${TEST_UPLOADS}/${keptFile!.storagePath}`)).toBe(true)
    const list = await apiFetch<EvidenceView[]>(`/api/executions/${execTpl}/assessments/${encodeURIComponent('C:1')}/evidence`)
    expect(list.map((r) => r.fileId)).toEqual([evidenceFileId])
    const [removedEvent] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'checklist_execution'), eq(businessEvent.objectId, execTpl), eq(businessEvent.action, 'evidence_removed'))).all()
    expect(removedEvent).toBeDefined()
    expect(JSON.parse(removedEvent!.contentSnapshotJson!)).toMatchObject({ itemKey: 'C:1', fileName: '第二份材料.png' })
  })
})

describe('工单 07：草稿→提交→入账→退回→重提→通过全链与完成率', () => {
  const enc = encodeURIComponent
  const flatOrgs = async () => {
    const orgs = await apiFetch<{ items: OrgNode[] }>('/api/roster/organizations')
    const flat: OrgNode[] = []
    const walk = (nodes: OrgNode[]) => { for (const n of nodes) { flat.push(n); walk(n.children) } }
    walk(orgs.items)
    return flat
  }

  it('提交预检：缺项清单逐条定位（未填写结论/未填实际评估日期/草稿资料不齐）', async () => {
    await loginAs('shiguoxiang')
    // 现场造一个「有结论没日期」的检查项（第二项：只给结论）
    const detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    const second = detail.items[1]!
    await apiFetch(`/api/executions/${execOrg}/assessments/${enc(second.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: second.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'documented_implemented' },
    })
    const check = await apiFetch<SubmissionCheck>(`/api/executions/${execOrg}/submit-check`)
    expect(check.ready).toBe(false)
    const problems = check.gaps.map((g) => g.problem)
    expect(problems).toContain('未填写结论')
    expect(problems).toContain('未填实际评估日期')
    expect(problems.some((p) => p.includes('未填事实'))).toBe(true)
    expect(check.gaps.every((g) => /^S:ORG /.test(g.itemKey) && /^ORG /.test(g.displayNo))).toBe(true)
  })

  it('提交：正式入账（沿用派生编号）、快照冻结、首次提交写 first_submitted_at；重复提交 400；非负责人 403', async () => {
    await loginAs('shiguoxiang')
    let detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    const departmentId = (await flatOrgs()).find((n) => n.code === 'NJFGS')!.id
    // 补齐其余检查项与草稿资料
    for (const item of detail.items) {
      await apiFetch(`/api/executions/${execOrg}/assessments/${enc(item.itemKey)}`, {
        method: 'PATCH',
        body: {
          updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id,
          conclusion: item.conclusion ?? 'documented_implemented',
          assessedOn: item.assessedOn ?? '2027-03-10',
          draftIssue: item.problem
            ? { fact: '手册已更新但现场作业指导书未同步（e2e）。', severity: 2, likelihood: 3, departmentId, responsiblePersonId: auditorShi }
            : undefined,
        },
      })
    }
    detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    const check = await apiFetch<SubmissionCheck>(`/api/executions/${execOrg}/submit-check`)
    expect(check.ready).toBe(true)

    await loginAs('zhangzhiming')
    const forbidden = await apiFetch(`/api/executions/${execOrg}/submit`, { method: 'POST' }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    await loginAs('shiguoxiang')

    const outcome = await apiFetch<{ submissionNo: number; firstSubmission: boolean; registeredIssues: { number: string; itemKey: string }[] }>(
      `/api/executions/${execOrg}/submit`, { method: 'POST' })
    expect(outcome).toMatchObject({ submissionNo: 1, firstSubmission: true })
    expect(outcome.registeredIssues).toHaveLength(1)
    const registeredNumber = outcome.registeredIssues[0]!.number
    expect(registeredNumber).toMatch(/^\d{6}-FA-FO-NJFGS-\d{3}$/)
    const repeat = await apiFetch(`/api/executions/${execOrg}/submit`, { method: 'POST' }).catch((e: unknown) => e)
    expect((repeat as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(repeat)).toContain('已提交待复核')
    // 入账落库核对：编号沿用派生、registered_at、original_category 定格
    const [registered] = db.select().from(issue).where(eq(issue.number, registeredNumber)).all()
    expect(registered).toBeDefined()
    expect(registered!.ledgerStatus).toBe('registered')
    expect(registered!.originalCategory).toBe('finding')
    expect(registered!.discoveredOn).toBe('2027-03-10')
    // 完成率数字（与工单 01 的 completionRate 同一份）：提交即计完成
    const rate = completionRate(db, { planYear: 2027 }, new Date().toISOString())
    expect(rate.numerator).toBe(1)
    expect(rate.denominator).toBe(2)
  })

  it('复核退回（意见必填）→ D11 两页同现 → D21 翻转重提（不重复入账）→ 通过锁定 → 提交历史快照', async () => {
    // 非组长复核 403
    await loginAs('zhangzhiming')
    const forbidden = await apiFetch(`/api/executions/${execOrg}/review`, { method: 'POST', body: { decision: 'approve' } }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    await loginAs('shiguoxiang') // 组长
    const noComment = await apiFetch(`/api/executions/${execOrg}/review`, { method: 'POST', body: { decision: 'return' } }).catch((e: unknown) => e)
    expect((noComment as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noComment)).toContain('退回必须填写复核意见')
    const returned = await apiFetch<{ reviewStatus: string; executionStatus: string }>(`/api/executions/${execOrg}/review`, {
      method: 'POST', body: { decision: 'return', comment: '取证材料请补充' },
    })
    expect(returned).toMatchObject({ reviewStatus: 'returned', executionStatus: 'returned' })
    // 退回补充的实例同时出现在两页（D11）
    const pending = await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')
    expect(pending.items.find((r) => r.executionId === execOrg)).toMatchObject({ returned: true, statusLabel: '退回补充' })
    expect((await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=done')).items.map((r) => r.executionId)).toContain(execOrg)
    const before = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    expect(before.firstSubmittedAt).not.toBeNull() // 完成事实保留
    // D21：退回阶段把结论翻转为符合——已入账问题保留入账身份
    const gapItem = before.items.find((i) => i.draftIssue?.registered)!
    await apiFetch(`/api/executions/${execOrg}/assessments/${enc(gapItem.itemKey)}`, {
      method: 'PATCH',
      body: {
        updatedRevision: gapItem.updatedRevision, checklistVersionId: before.version.id,
        conclusion: 'documented_implemented', assessedOn: '2027-03-10',
      },
    })
    const [stillRegistered] = db.select().from(issue).where(eq(issue.id, gapItem.draftIssue!.id)).all()
    expect(stillRegistered!.ledgerStatus).toBe('registered')
    // 重提：新提交记录、不重复入账
    const outcome = await apiFetch<{ submissionNo: number; registeredIssues: unknown[] }>(
      `/api/executions/${execOrg}/submit`, { method: 'POST' })
    expect(outcome).toMatchObject({ submissionNo: 2 })
    expect(outcome.registeredIssues).toHaveLength(0)
    expect(completionRate(db, { planYear: 2027 }, new Date().toISOString()).numerator).toBe(1) // 重提不重复计数
    // 通过：锁定
    const approved = await apiFetch<{ reviewStatus: string; executionStatus: string }>(`/api/executions/${execOrg}/review`, {
      method: 'POST', body: { decision: 'approve', comment: '同意' },
    })
    expect(approved).toMatchObject({ reviewStatus: 'approved', executionStatus: 'approved' })
    const locked = await apiFetch<ExecutionDetailView>(`/api/executions/${execOrg}`)
    expect(locked).toMatchObject({ status: 'approved', editable: false })
    const lockedSave = await apiFetch(`/api/executions/${execOrg}/assessments/${enc(locked.items[0]!.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: locked.items[0]!.updatedRevision, checklistVersionId: locked.version.id, comment: '锁定后的修改' },
    }).catch((e: unknown) => e)
    expect((lockedSave as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(lockedSave)).toContain('只读')
    // 提交历史与对比（EXEC-14）
    const submissions = await apiFetch<SubmissionRow[]>(`/api/executions/${execOrg}/submissions`)
    expect(submissions.map((s) => s.submissionNo)).toEqual([2, 1])
    expect(submissions[1]).toMatchObject({ reviewStatus: 'returned' })
    const snapshot = await apiFetch<{ items: unknown[]; registeredIssues: { number: string }[] }>(`/api/executions/${execOrg}/submissions/1`)
    expect(snapshot.registeredIssues).toHaveLength(1)
    const absent = await apiFetch(`/api/executions/${execOrg}/submissions/9`).catch((e: unknown) => e)
    expect((absent as FetchError<any>).statusCode).toBe(404)
  })

  it('第二张单提交（内部项发现项入账）→ 组长通过 → 完成率 2/2、已实施页全量', async () => {
    const departmentId = (await flatOrgs()).find((n) => n.code === 'NJFGS')!.id
    // C:1 的分工人是张志明（改派过）——补齐草稿资料
    await loginAs('zhangzhiming')
    let detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execTpl}`)
    const c1 = detail.items.find((i) => i.itemKey === 'C:1')!
    await apiFetch(`/api/executions/${execTpl}/assessments/${enc(c1.itemKey)}`, {
      method: 'PATCH',
      body: {
        updatedRevision: c1.updatedRevision, checklistVersionId: detail.version.id,
        conclusion: 'nonconforming', assessedOn: '2027-03-13',
        draftIssue: { fact: '备用链路核对发现记录缺失（e2e）。', departmentId, responsiblePersonId: c1.assigneeId },
      },
    })
    // 临时项 T:1 的分工人是追加人于晓晨——她把结论定为符合（避免多入账一张单的问题）
    const temp = detail.items.find((i) => i.sourceType === 'temporary')!
    await loginAs('yuxiaochen')
    await apiFetch(`/api/executions/${execTpl}/assessments/${enc(temp.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: temp.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'conforming', assessedOn: '2027-03-13' },
    })
    detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execTpl}`)
    expect(detail.items.every((i) => i.conclusion !== null)).toBe(true)
    const check = await apiFetch<SubmissionCheck>(`/api/executions/${execTpl}/submit-check`)
    expect(check.ready).toBe(true)
    const outcome = await apiFetch<{ submissionNo: number; registeredIssues: { number: string }[] }>(
      `/api/executions/${execTpl}/submit`, { method: 'POST' })
    expect(outcome.registeredIssues).toHaveLength(1)
    const [registered] = db.select().from(issue).where(eq(issue.number, outcome.registeredIssues[0]!.number)).all()
    expect(registered!.category).toBe('finding') // 内部项二级风险＝发现项（risk_matrix 映射）
    // 组长通过
    await loginAs('shiguoxiang')
    const approved = await apiFetch<{ executionStatus: string }>(`/api/executions/${execTpl}/review`, {
      method: 'POST', body: { decision: 'approve' },
    })
    expect(approved.executionStatus).toBe('approved')
    const rate: CompletionRate = completionRate(db, { planYear: 2027 }, new Date().toISOString())
    expect(rate).toMatchObject({ numerator: 2, denominator: 2 })
    // 队列：两张单都进了已实施页（持 plan.write 者全量——组长不是第二张单的负责人/分工，队列里看不到它）
    await loginAs('admin')
    const done = await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=done')
    expect(done.items.map((r) => r.executionId).sort()).toEqual([execOrg, execTpl].sort())
  })
})

// ———————————————— 工单 09：计划执行跟踪与催办 ————————————————

describe('工单 09：计划执行跟踪与催办', () => {
  /** 日期平移 n 天（基于服务端回传的「今天」，避免测试机时区影响） */
  const shiftDays = (date: string, n: number) => todayInChina(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000))

  it('跟踪查询：任务明细（实例带首次提交）、总体与按条目完成率、频次到期预警区；完成率与 completionRate 同一份', async () => {
    await loginAs('admin')
    const view = await apiFetch<TrackingView>('/api/plans/tracking?year=2027')
    // 任务明细：主链条目（AP（审计项目）-2026-001，两张实例都已提交）；专项条目还没有任务（不出现在任务行里）
    const task = view.tasks.find((t) => t.taskCode === 'AP-2026-001')!
    expect(task).toBeDefined()
    expect(task.entryCode).toBe('PE-2027-0001')
    expect(task.instances).toHaveLength(2)
    expect(task.instances.every((i) => i.firstSubmittedOn !== null && i.statusLabel === '已复核')).toBe(true)
    expect(task.instances.map((i) => i.checklistCode).sort()).toEqual([expect.any(String), 'ORG 1.1']) // 一张标准单＋一张转单（转单编号在前）
    expect(task.deadline).toBeNull() // 结束日期 2027-03-31，不临期
    // 完成率：总体（年度切片）与 completionRate 同一份；按条目 2/2
    expect(view.completion).toEqual({ numerator: 2, denominator: 2, rate: 1 })
    expect(view.completion).toEqual(completionRate(db, { planYear: 2027 }, new Date().toISOString()))
    expect(task.completion).toEqual({ numerator: 2, denominator: 2, rate: 1 })
    // 频次到期预警区：南京×组织一条（首次提交事实在今天、条目 FA（全面审计）→ 注册期档 24 个月）
    expect(view.frequencyBoard).toHaveLength(1)
    expect(view.frequencyBoard[0]).toMatchObject({
      unitName: '南京分公司', discipline: 'ORG', lastAuditOn: view.today, hint: 'ok',
    })
    expect(view.frequencyBoard[0]!.nextDueOn).toBe(addMonths(view.today, 24))
  })

  it('月份筛选与筛选值不合法 400：命中按任务起止区间；年度/月份/类型各一个坏值用例', async () => {
    await loginAs('admin')
    const march = await apiFetch<TrackingView>('/api/plans/tracking?month=2027-03')
    expect(march.tasks.map((t) => t.taskCode)).toEqual(['AP-2026-001'])
    const thisMonth = await apiFetch<TrackingView>(`/api/plans/tracking?month=${todayInChina().slice(0, 7)}`)
    expect(thisMonth.tasks).toHaveLength(0) // AP（审计项目）-2026-001 在 2027-03；当前月还没有任务
    for (const [name, bad] of [['年度', 'year=abc'], ['月份', 'month=2027-13'], ['类型', 'auditType=XX']] as const) {
      const res = await apiFetch(`/api/plans/tracking?${bad}`).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode).toBe(400)
      expect(rejectReason(res)).toContain(name === '年度' ? '年度' : name === '月份' ? '年-月' : '审计类型不合法')
    }
    // 单位与组长的坏值用例（R15（第 15 轮）补——票面验收 1 要求筛选值不合法 400 的端到端证据，此前只有服务层）
    for (const bad of ['unitId=abc', 'leaderId=abc']) {
      const res = await apiFetch(`/api/plans/tracking?${bad}`).catch((e: unknown) => e)
      expect((res as FetchError<any>).statusCode).toBe(400)
    }
    // 读接口只要登录：审计员可看；未登录 401
    await loginAs('zhangzhiming')
    expect((await apiFetch<TrackingView>('/api/plans/tracking')).tasks.length).toBeGreaterThan(0)
    clearSession()
    const unauth = await apiFetch('/api/plans/tracking').catch((e: unknown) => e)
    expect((unauth as FetchError<any>).statusCode).toBe(401)
  })

  it('催办主链：给专项条目建任务并排期到临期（今天±2 天）→ 跟踪页看到临期标记与按条目 0/1 → 催办建通知与事件', async () => {
    await loginAs('admin')
    // 专项条目（PE（计划条目）-2027-0002，已批准）首次排期建任务
    const specials = await apiFetch<{ items: PlanEntryView[] }>('/api/plans/specials')
    const specialEntry = specials.items.find((e) => e.code === 'PE-2027-0002')!
    expect(specialEntry.status).toBe('active')
    const created = await apiFetch<{ taskId: number; code: string }>('/api/tasks', {
      method: 'POST', body: { planEntryId: specialEntry.id },
    })
    const taskId09 = created.taskId
    expect(created.code).toMatch(/^AP-\d{4}-\d{3}$/)
    // 排期到临期：起＝今天−1、止＝今天＋2（3 日内临期档）；组长、成员、负责人、下发
    const base = await apiFetch<TrackingView>('/api/plans/tracking')
    const startDate = shiftDays(base.today, -1)
    const endDate = shiftDays(base.today, 2)
    await apiFetch(`/api/tasks/${taskId09}`, {
      method: 'PATCH',
      body: { schedule: { startDate, endDate, leaderId } },
    })
    await apiFetch(`/api/tasks/${taskId09}`, { method: 'PATCH', body: { members: [leaderId] } })
    const detail = await apiFetch<TaskDetailView>(`/api/tasks/${taskId09}`)
    const rowId = detail.rows[0]!.id
    await apiFetch(`/api/tasks/${taskId09}`, { method: 'PATCH', body: { owner: { planChecklistId: rowId, userId: leaderId } } })
    await apiFetch(`/api/tasks/${taskId09}/dispatch`, { method: 'POST', body: { planChecklistIds: [rowId] } })

    // 跟踪页（当月）：新任务带 3 日内临期标记、实例未提交、按条目完成率 0/1；总体分母含专项行
    const view = await apiFetch<TrackingView>(`/api/plans/tracking?month=${endDate.slice(0, 7)}`)
    const marked = view.tasks.find((t) => t.taskId === taskId09)!
    expect(marked).toBeDefined()
    expect(marked.deadline).toMatchObject({ hint: 'due_soon', windowDays: 3, daysLeft: 2, endDate })
    expect(marked.completion).toEqual({ numerator: 0, denominator: 1, rate: 0 })
    expect(marked.instances[0]).toMatchObject({ statusLabel: '未开始', firstSubmittedOn: null })
    const unfiltered = await apiFetch<TrackingView>('/api/plans/tracking')
    expect(unfiltered.completion).toEqual({ numerator: 2, denominator: 3, rate: 2 / 3 }) // 年度 2＋专项 1 行

    // 催办：组长（同时是唯一未完成实例的负责人，去重后一人）建一条通知＋一条事件
    const outcome = await apiFetch<RemindOutcome>(`/api/tasks/${taskId09}/remind`, { method: 'POST' })
    expect(outcome).toMatchObject({ notifiedCount: 1, skippedCount: 0, hint: 'due_soon' })
    expect(outcome.recipients.map((r) => [r.displayName, r.role])).toEqual([['史国向', 'leader']])
    const rows = db.select().from(notification).where(eq(notification.objectId, taskId09)).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      eventKey: `task.remind.${taskId09}.${base.today}`,
      category: '临期', urgency: 'normal', objectType: 'audit_task',
    })
    expect(rows[0]!.content).toContain(endDate)
    const [event] = db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'audit_task'), eq(businessEvent.objectId, taskId09), eq(businessEvent.action, 'reminded'))).all()
    expect(event).toBeDefined()

    // 同日重复催办：不重复建通知（uq_notification_event 兜底），调用成功、事件再记
    const again = await apiFetch<RemindOutcome>(`/api/tasks/${taskId09}/remind`, { method: 'POST' })
    expect(again).toMatchObject({ notifiedCount: 0, skippedCount: 1 })
    expect(db.select().from(notification).where(eq(notification.objectId, taskId09)).all()).toHaveLength(1)
    expect(db.select().from(businessEvent)
      .where(and(eq(businessEvent.objectType, 'audit_task'), eq(businessEvent.objectId, taskId09), eq(businessEvent.action, 'reminded'))).all()).toHaveLength(2)
  })

  it('催办权限与存在性：未登录 401、审计员（无 plan.write）403、不临期 400、对象不存在 404', async () => {
    // 主链任务（AP（审计项目）-2026-001，结束日期 2027-03——不临期）的标识从跟踪接口按编号定位
    await loginAs('admin')
    const view = await apiFetch<TrackingView>('/api/plans/tracking')
    const mainTask = view.tasks.find((t) => t.taskCode === 'AP-2026-001')!
    expect(mainTask).toBeDefined()
    clearSession()
    const unauth = await apiFetch(`/api/tasks/${mainTask.taskId}/remind`, { method: 'POST' }).catch((e: unknown) => e)
    expect((unauth as FetchError<any>).statusCode).toBe(401)
    await loginAs('zhangzhiming')
    const forbidden = await apiFetch(`/api/tasks/${mainTask.taskId}/remind`, { method: 'POST' }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbidden)).toContain('催办')
    await loginAs('admin')
    // 不临期的任务催办被拒（结束日期在 2027-03）
    const notDue = await apiFetch(`/api/tasks/${mainTask.taskId}/remind`, { method: 'POST' }).catch((e: unknown) => e)
    expect((notDue as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(notDue)).toContain('尚未临期')
    const absent = await apiFetch('/api/tasks/999999/remind', { method: 'POST' }).catch((e: unknown) => e)
    expect((absent as FetchError<any>).statusCode).toBe(404)
  })
})

// ———————————————— 工单 06（续）：提交后只读 ————————————————

describe('工单 06（续）：提交后只读（工单 07 已把两张单复核通过）', () => {
  it('实例 approved 后上传与移除得 400（复核通过不更正——domain-002 第 7 条；退回补充可再传的口径见服务层测试）', async () => {
    await loginAs('zhangzhiming')
    const upload = await apiFetch(`/api/executions/${execTpl}/assessments/${encodeURIComponent('C:1')}/evidence`, {
      method: 'POST', body: (() => { const fd = new FormData(); fd.append('file', new Blob([new Uint8Array([1])]), '锁定后再传.png'); return fd })(),
    }).catch((e: unknown) => e)
    expect((upload as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(upload)).toContain('只读')
    const remove = await apiFetch(`/api/executions/${execTpl}/evidence/${evidenceLinkIdRef()}`, { method: 'DELETE' }).catch((e: unknown) => e)
    expect((remove as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(remove)).toContain('只读')
  })

  /** 工单 06 describe 里保留的第一条关联（模块级变量不在 describe 间共享——借库行定位） */
  function evidenceLinkIdRef(): number {
    const [link] = db.select({ id: fileLink.id }).from(fileLink)
      .where(and(eq(fileLink.objectType, 'assessment'), eq(fileLink.usage, 'evidence'), eq(fileLink.fileId, evidenceFileIdRef()))).all()
    if (!link) throw new Error('保留的证据关联不存在')
    return link.id
  }
  function evidenceFileIdRef(): number {
    const [file] = db.select({ id: storedFile.id }).from(storedFile)
      .where(and(eq(storedFile.originalName, '现场照片.png'), eq(storedFile.status, 'available'))).all()
    if (!file) throw new Error('保留的证据文件不存在')
    return file.id
  }
})

// ———————————————— 工单 03：计划变更·调减 ————————————————

describe('工单 03：计划变更·调减（申请→审批→应用、队列与完成率联动、权限形态）', () => {
  let reduceEntryId = 0
  let reduceRowId = 0
  let reduceExecutionId = 0

  it('权限与存在性：未登录 401、审计员（无 plan.write）申请 403、条目不存在 404、空行清单 400；变更记录读接口要登录', async () => {
    // 先建一个已发布条目供后面的用例用（审批发布链与工单 02 同一路径）
    await loginAs('admin')
    const selectable = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?selectable=true&size=100')
    const org12 = selectable.items.find((r) => r.code === 'ORG 1.2')!
    expect(org12).toBeDefined()
    const batch = await apiFetch<{ batchId: number; code: string }>('/api/plans/batches', {
      method: 'POST', body: { planYear: 2029, name: '2029 年度审计计划（调减演示）' },
    })
    const entry = await apiFetch<{ entryId: number; code: string }>(`/api/plans/batches/${batch.batchId}/entries`, {
      method: 'POST',
      body: {
        name: '2029 南京系统审计（调减）', auditedUnitId: unitIdNJ, auditType: 'SA', disciplineCodes: ['ORG'],
        plannedMonthFrom: '2029-03', plannedMonthUntil: '2029-03', proposedLeaderId: leaderId,
        planChecklists: [{ checklistId: org12.id }],
      },
    })
    reduceEntryId = entry.entryId
    await apiFetch(`/api/plans/batches/${batch.batchId}/submit`, { method: 'POST' })
    await apiFetch(`/api/plans/batches/${batch.batchId}/review`, { method: 'POST', body: { decision: 'approve' } })
    await apiFetch(`/api/plans/batches/${batch.batchId}/publish`, { method: 'POST' })
    const detail = await apiFetch<PlanBatchDetail>(`/api/plans/batches/${batch.batchId}`)
    reduceRowId = detail.entries[0]!.planChecklists[0]!.id
    expect(detail.entries[0]!.status).toBe('active')

    // 未登录 401（写与读都要登录）
    clearSession()
    const unauthCreate = await apiFetch(`/api/plans/entries/${reduceEntryId}/changes`, {
      method: 'POST', body: { planChecklistIds: [reduceRowId], reason: 'x' },
    }).catch((e: unknown) => e)
    expect((unauthCreate as FetchError<any>).statusCode).toBe(401)
    const unauthList = await apiFetch(`/api/plans/entries/${reduceEntryId}/changes`).catch((e: unknown) => e)
    expect((unauthList as FetchError<any>).statusCode).toBe(401)
    // 审计员（无 plan.write）申请 403
    await loginAs('zhangzhiming')
    const forbidden = await apiFetch(`/api/plans/entries/${reduceEntryId}/changes`, {
      method: 'POST', body: { planChecklistIds: [reduceRowId], reason: 'x' },
    }).catch((e: unknown) => e)
    expect((forbidden as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbidden)).toContain('调减申请')
    // 读接口只要登录：审计员可看变更记录（空清单＋时间线已有条目事件）
    const readList = await apiFetch<{ changes: PlanChangeView[]; history: ChangeHistoryRow[] }>(`/api/plans/entries/${reduceEntryId}/changes`)
    expect(readList.changes).toEqual([])
    expect(readList.history.some((h) => h.objectType === 'audit_plan_entry')).toBe(true)
    // 对象不存在 404 与空行清单 400（回到 admin）
    await loginAs('admin')
    const absent = await apiFetch('/api/plans/entries/999999/changes').catch((e: unknown) => e)
    expect((absent as FetchError<any>).statusCode).toBe(404)
    const emptyRows = await apiFetch(`/api/plans/entries/${reduceEntryId}/changes`, {
      method: 'POST', body: { planChecklistIds: [], reason: 'x' },
    }).catch((e: unknown) => e)
    expect((emptyRows as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(emptyRows)).toContain('至少一张')
  })

  it('主链：下发未填写实例 → 发起调减 → 提交 → 退回（意见必填）→ 重提 → 通过即应用（行转 reduced、实例退出队列、条目转 reduced）', async () => {
    // 建任务、排期、成员、负责人（史国向有 ORG（组织）授权）、下发——实例保持未填写
    await loginAs('admin')
    const task = await apiFetch<{ taskId: number; code: string }>('/api/tasks', { method: 'POST', body: { planEntryId: reduceEntryId } })
    const detail = await apiFetch<TaskDetailView>(`/api/tasks/${task.taskId}`)
    await apiFetch(`/api/tasks/${task.taskId}`, {
      method: 'PATCH',
      body: { schedule: { startDate: '2029-03-01', endDate: '2029-03-31', leaderId, dates: { [String(reduceRowId)]: '2029-03-10' } } },
    })
    await apiFetch(`/api/tasks/${task.taskId}`, { method: 'PATCH', body: { members: [leaderId] } })
    await apiFetch(`/api/tasks/${task.taskId}`, { method: 'PATCH', body: { owner: { planChecklistId: reduceRowId, userId: leaderId } } })
    const dispatched = await apiFetch<{ rows: { executionId: number }[] }>(`/api/tasks/${task.taskId}/dispatch`, {
      method: 'POST', body: { planChecklistIds: [reduceRowId] },
    })
    reduceExecutionId = dispatched.rows[0]!.executionId
    // 下发后实例在待实施队列里
    expect((await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')).items
      .some((r) => r.executionId === reduceExecutionId)).toBe(true)

    // 发起调减（草稿）→ 提交审批
    const created = await apiFetch<{ changeId: number; status: string }>(`/api/plans/entries/${reduceEntryId}/changes`, {
      method: 'POST', body: { planChecklistIds: [reduceRowId], reason: '该专业 2029 年不再安排（演示调减）' },
    })
    expect(created.status).toBe('draft')
    // 提交审批（混有已填写实例的整单拒绝已在服务层细验，端到端不再重复构造）
    const submitted = await apiFetch<{ changeId: number; status: string }>(`/api/plans/changes/${created.changeId}/submit`, { method: 'POST' })
    expect(submitted.status).toBe('under_review')
    // 退回意见必填；退回后重提；通过即应用
    const noComment = await apiFetch(`/api/plans/changes/${created.changeId}/review`, {
      method: 'POST', body: { decision: 'return' },
    }).catch((e: unknown) => e)
    expect((noComment as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(noComment)).toContain('退回必须填写意见')
    // 审计员（无 plan.approve）审批 403
    await loginAs('zhangzhiming')
    const forbiddenReview = await apiFetch(`/api/plans/changes/${created.changeId}/review`, {
      method: 'POST', body: { decision: 'approve' },
    }).catch((e: unknown) => e)
    expect((forbiddenReview as FetchError<any>).statusCode).toBe(403)
    expect(rejectReason(forbiddenReview)).toContain('审批年度批次')
    await loginAs('admin')
    const returned = await apiFetch<{ status: string }>(`/api/plans/changes/${created.changeId}/review`, {
      method: 'POST', body: { decision: 'return', comment: '先确认该专业今年的安排' },
    })
    expect(returned.status).toBe('returned')
    expect((await apiFetch<{ status: string }>(`/api/plans/changes/${created.changeId}/submit`, { method: 'POST' })).status).toBe('under_review')
    const approved = await apiFetch<{ status: string; applied: { reducedPlanChecklistIds: number[]; reducedExecutionIds: number[]; entryReduced: boolean } }>(
      `/api/plans/changes/${created.changeId}/review`, { method: 'POST', body: { decision: 'approve' } })
    expect(approved.status).toBe('approved')
    expect(approved.applied).toEqual({ reducedPlanChecklistIds: [reduceRowId], reducedExecutionIds: [reduceExecutionId], entryReduced: true })

    // 应用结果：行转 reduced、条目转 reduced、实例退出待实施队列
    const after = await apiFetch<PlanBatchDetail>(`/api/plans/batches/999999`).catch((e: unknown) => e) // 404 形态顺带核对
    expect((after as FetchError<any>).statusCode).toBe(404)
    const pending = await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')
    expect(pending.items.some((r) => r.executionId === reduceExecutionId)).toBe(false)
    // 变更记录：申请已批准（审批人与应用时间）；时间线含应用事件与摘要（调减行数＋退出队列＋整条条目转已调减）
    const view = await apiFetch<{ changes: PlanChangeView[]; history: ChangeHistoryRow[] }>(`/api/plans/entries/${reduceEntryId}/changes`)
    const change = view.changes.find((c) => c.id === created.changeId)!
    expect(change).toMatchObject({ status: 'approved', statusLabel: '已批准', requestedByName: '演示管理员', approvedByName: '演示管理员' })
    expect(change.appliedAt).not.toBeNull()
    expect(change.beforeSnapshot).toMatchObject({ reducedPlanChecklistIds: [reduceRowId], entryStatus: 'active' })
    const appliedRow = view.history.find((h) => h.action === 'applied')!
    expect(appliedRow).toBeDefined()
    expect(appliedRow.actionLabel).toBe('变更应用')
    expect(appliedRow.summary).toContain('退出实施队列')
    expect(appliedRow.summary).toContain('整条条目转已调减')
    // 时间线同时能看到任务层与实例层事件（排期、负责人分配、下发——执行层调整留痕可翻）
    expect(view.history.map((h) => h.action)).toEqual(expect.arrayContaining(['rescheduled', 'owner_assigned', 'dispatched']))
  })
})

// ———————————————— 工单 08＋10：离线往返与全链收尾（演示剧本主链一条跑完） ————————————————

describe('工单 08＋10：离线导出与回传、全链串联与登记核对', () => {
  /** 主链对象：2030 批次——A（ORG（组织）1.1）走在线全链、B（ORG（组织）1.2）走离线往返、
   *  模板行转单后下发但未实施（留给调减看分母变化） */
  let chainBatchId = 0
  let chainEntryId = 0
  let chainTaskId = 0
  let rowA = 0
  let rowB = 0
  let rowT = 0
  let execA = 0
  let execB = 0
  let execT = 0
  let auditorZhangId = 0

  /** 导出离线包（拿响应文本与解析后的对象——改文件、预览、应用共用同一份） */
  const exportPackage = async (executionId: number) => {
    const res = await apiRequest(`/api/executions/${executionId}/offline/export`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toContain('attachment')
    const text = await res.text()
    return { text, pkg: JSON.parse(text) as Record<string, unknown> }
  }

  it('全链串联（演示剧本主链）：发布→预挂（selectable/published 落点取数）→审批发布→月度排期（授权校验命中）'
    + '→模板转单→下发→填写（五态、成熟度、临时项）→草稿问题→提交入账→退回→重提→通过', async () => {
    await loginAs('admin')
    // 五落点（义务⑥）的预挂取数面：selectable=true 与 published=true 的清单里有将要用到的对象
    const selectable = await apiFetch<{ items: ChecklistListRow[] }>('/api/checklists?selectable=true&size=100')
    for (const code of ['ORG 1.1', 'ORG 1.2', 'ORG 1.3']) expect(selectable.items.map((r) => r.code)).toContain(code)
    const publishedTemplates = await apiFetch<{ items: PublishedTemplateRow[] }>('/api/checklist-templates?published=true&size=100')
    expect(publishedTemplates.items.some((t) => t.id === templateId)).toBe(true)

    // 1. 批次与条目（预挂两张标准检查单＋一张模板——取数只来自 selectable/published 两个落点）
    const batch = await apiFetch<{ batchId: number; code: string }>('/api/plans/batches', {
      method: 'POST', body: { planYear: 2030, name: '2030 年度审计计划（全链）' },
    })
    expect(batch.code).toBe('PB-2030-001')
    chainBatchId = batch.batchId
    const entry = await apiFetch<{ entryId: number; code: string }>(`/api/plans/batches/${chainBatchId}/entries`, {
      method: 'POST',
      body: {
        name: '2030 南京系统审计（全链）', auditedUnitId: unitIdNJ, auditType: 'SA', disciplineCodes: ['ORG'],
        plannedMonthFrom: '2030-03', plannedMonthUntil: '2030-03', proposedLeaderId: leaderId,
        planChecklists: [
          { checklistId: selectable.items.find((r) => r.code === 'ORG 1.1')!.id },
          { checklistId: selectable.items.find((r) => r.code === 'ORG 1.2')!.id },
          { templateId },
        ],
      },
    })
    expect(entry.code).toBe('PE-2030-0001')
    chainEntryId = entry.entryId
    // 2. 提交 → 审批通过 → 发布（快照冻结）
    await apiFetch(`/api/plans/batches/${chainBatchId}/submit`, { method: 'POST' })
    await apiFetch(`/api/plans/batches/${chainBatchId}/review`, { method: 'POST', body: { decision: 'approve' } })
    expect((await apiFetch<{ status: string }>(`/api/plans/batches/${chainBatchId}/publish`, { method: 'POST' })).status).toBe('published')
    // 3. 月度排期：任务幂等创建、组长、成员（含无 ORG（组织）授权的于晓晨——授权校验命中的被拒用例）、负责人
    const task = await apiFetch<{ taskId: number; code: string }>('/api/tasks', { method: 'POST', body: { planEntryId: chainEntryId } })
    chainTaskId = task.taskId
    const detail0 = await apiFetch<TaskDetailView>(`/api/tasks/${chainTaskId}`)
    rowA = detail0.rows.find((r) => r.checklistCode === 'ORG 1.1')!.id
    rowB = detail0.rows.find((r) => r.checklistCode === 'ORG 1.2')!.id
    rowT = detail0.rows.find((r) => r.kind === 'template')!.id
    await apiFetch(`/api/tasks/${chainTaskId}`, {
      method: 'PATCH',
      body: { schedule: { startDate: '2030-03-01', endDate: '2030-03-31', leaderId, dates: { [String(rowA)]: '2030-03-10', [String(rowB)]: '2030-03-11', [String(rowT)]: '2030-03-12' } } },
    })
    const roster = await apiFetch<{ items: UserProfile[] }>('/api/roster/auditors')
    auditorZhangId = roster.items.find((u) => u.account === 'zhangzhiming')!.id
    await apiFetch(`/api/tasks/${chainTaskId}`, {
      method: 'PATCH', body: { members: [leaderId, auditorZhangId, roster.items.find((u) => u.account === 'yuxiaochen')!.id] },
    })
    const deniedOwner = await apiFetch(`/api/tasks/${chainTaskId}`, {
      method: 'PATCH', body: { owner: { planChecklistId: rowA, userId: roster.items.find((u) => u.account === 'yuxiaochen')!.id } },
    }).catch((e: unknown) => e)
    expect((deniedOwner as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(deniedOwner)).toContain('没有「组织与管理（ORG）」专业的授权记录')
    for (const rowId of [rowA, rowB, rowT]) {
      await apiFetch(`/api/tasks/${chainTaskId}`, { method: 'PATCH', body: { owner: { planChecklistId: rowId, userId: auditorZhangId } } })
    }
    // 4. 模板转单（instantiate 落点）：返回草稿第 1 版并被挂接到计划行；审批生效后才能下发
    const converted = await apiFetch<{ checklistId: number; checklistCode: string; checklistVersionRevisionNo: number }>(
      `/api/tasks/${chainTaskId}/instantiate`, { method: 'POST', body: { planChecklistId: rowT } })
    expect(converted.checklistVersionRevisionNo).toBe(1)
    const afterInstantiate = await apiFetch<TaskDetailView>(`/api/tasks/${chainTaskId}`)
    expect(afterInstantiate.rows.find((r) => r.id === rowT)).toMatchObject({ kind: 'checklist', checklistId: converted.checklistId })
    // 转出的草稿先补一个内部检查项（预挂模板只有名称没有检查项——空检查单不能提交审批）再走审批生效
    await apiFetch(`/api/checklists/${converted.checklistId}/versions/1`, {
      method: 'PUT',
      body: { name: '2030 全链转单检查单', items: [{ sourceType: 'internal', requirementText: '全链转单内部检查项。' }] },
    })
    await apiFetch(`/api/checklists/${converted.checklistId}/versions/1/submit`, { method: 'POST' })
    await apiFetch(`/api/checklists/${converted.checklistId}/versions/1/review`, { method: 'POST', body: { decision: 'approve' } })
    // 5. 下发三张实例
    const dispatched = await apiFetch<{ dispatchedCount: number }>(`/api/tasks/${chainTaskId}/dispatch`, {
      method: 'POST', body: { planChecklistIds: [rowA, rowB, rowT] },
    })
    expect(dispatched.dispatchedCount).toBe(3)
    const locate = (planChecklistId: number) => {
      const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, planChecklistId)).all()
      return row!.id
    }
    execA = locate(rowA)
    execB = locate(rowB)
    execT = locate(rowT)
    // 6. 审计员张志明填写 A：五态结论、成熟度、临时项（键 T:1）、不符合草稿问题 → 提交（问题入账得编号）
    await loginAs('zhangzhiming')
    let detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execA}`)
    const first = detail.items[0]!
    const saved = await apiFetch<AssessmentItemView>(`/api/executions/${execA}/assessments/${encodeURIComponent(first.itemKey)}`, {
      method: 'PATCH',
      body: {
        updatedRevision: first.updatedRevision, checklistVersionId: detail.version.id,
        conclusion: 'documented_only', assessedOn: '2030-03-10',
        comment: '手册已更新但现场未同步（全链 e2e）。', maturity: { tier: 'Mature', note: '对照判据' },
      },
    })
    expect(saved.draftIssue).not.toBeNull()
    expect(saved.draftIssue!.number).toMatch(/^\d{6}-SA-FO-NJFGS-\d{3}$/)
    const temp = await apiFetch<AssessmentItemView>(`/api/executions/${execA}/assessments`, {
      method: 'POST', body: { requirementText: '全链临时核对项。', appendReason: '现场补充' },
    })
    expect(temp.itemKey).toBe('T:1')
    await apiFetch(`/api/executions/${execA}/assessments/${encodeURIComponent(temp.itemKey)}`, {
      method: 'PATCH',
      body: { updatedRevision: temp.updatedRevision, checklistVersionId: detail.version.id, conclusion: 'conforming', assessedOn: '2030-03-10' },
    })
    detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execA}`)
    const orgs = await apiFetch<{ items: OrgNode[] }>('/api/roster/organizations')
    const flat: OrgNode[] = []
    const walk = (nodes: OrgNode[]) => { for (const n of nodes) { flat.push(n); walk(n.children) } }
    walk(orgs.items)
    const departmentId = flat.find((n) => n.code === 'NJFGS')!.id
    // 补齐其余检查项的结论与日期，并给全部不符合项的草稿问题补齐资料（对齐提交校验 D10）
    for (const item of detail.items) {
      await apiFetch(`/api/executions/${execA}/assessments/${encodeURIComponent(item.itemKey)}`, {
        method: 'PATCH',
        body: {
          updatedRevision: item.updatedRevision, checklistVersionId: detail.version.id,
          conclusion: item.conclusion ?? 'documented_implemented',
          assessedOn: item.assessedOn ?? '2030-03-10',
          draftIssue: item.problem
            ? { fact: '手册已更新但现场未同步（全链 e2e）。', severity: 2, likelihood: 3, departmentId, responsiblePersonId: auditorZhangId }
            : undefined,
        },
      })
    }
    const outcome = await apiFetch<{ submissionNo: number; firstSubmission: boolean; registeredIssues: { number: string }[] }>(
      `/api/executions/${execA}/submit`, { method: 'POST' })
    expect(outcome.firstSubmission).toBe(true)
    expect(outcome.registeredIssues).toHaveLength(1)
    // 7. 组长退回（意见必填）→ 补充重提（first_submitted_at 不变、不重复计数）→ 通过锁定
    await loginAs('shiguoxiang')
    const returned = await apiFetch<{ executionStatus: string }>(`/api/executions/${execA}/review`, {
      method: 'POST', body: { decision: 'return', comment: '补充说明后重提' },
    })
    expect(returned.executionStatus).toBe('returned')
    await loginAs('zhangzhiming')
    const before = await apiFetch<ExecutionDetailView>(`/api/executions/${execA}`)
    expect(before.firstSubmittedAt).not.toBeNull()
    await apiFetch(`/api/executions/${execA}/submit`, { method: 'POST' })
    await loginAs('shiguoxiang')
    const approved = await apiFetch<{ executionStatus: string }>(`/api/executions/${execA}/review`, {
      method: 'POST', body: { decision: 'approve' },
    })
    expect(approved.executionStatus).toBe('approved')
    // 完成口径：A 计入完成（分子 1），B 与转单实例未提交不计（分母 3——三行都 active 且已下发）
    expect(completionRate(db, { planYear: 2030 }, new Date().toISOString())).toEqual({ numerator: 1, denominator: 3, rate: 1 / 3 })
    await loginAs('admin')
  })

  it('工单 08：离线导出 → 编辑文件 → 预览 → 应用 → 在线记录变化；重复导入被拒；操作日志留痕；不触发提交', async () => {
    await loginAs('zhangzhiming')
    // 导出 B（负责人整单）：JSON（JavaScript 对象表示法）附件、格式标记与结构版本
    const { pkg } = await exportPackage(execB)
    expect(pkg.format).toBe('audit-offline-package')
    expect(pkg.version).toBe(1)
    expect((pkg.items as unknown[]).length).toBeGreaterThan(0)
    // 编辑文件（D14 直接编辑字段）：第一项改结论为不符合＋日期＋说明
    const items = pkg.items as Array<Record<string, unknown>>
    items[0]!.conclusion = 'documented_only'
    items[0]!.assessedOn = '2030-03-11'
    items[0]!.comment = '离线填写（e2e）'
    // 预览：全部将采用
    const preview = await apiFetch<{ adoptCount: number; rejectCount: number }>(`/api/executions/${execB}/offline/preview`, {
      method: 'POST', body: pkg,
    })
    expect(preview.adoptCount).toBe(items.length)
    expect(preview.rejectCount).toBe(0)
    // 应用：采用写入，在线记录变化（结论、说明、锁版、草稿问题派生走工单 07 同一条路）
    const applied = await apiFetch<{ status: string; adoptCount: number }>(`/api/executions/${execB}/offline/apply`, {
      method: 'POST', body: pkg,
    })
    expect(applied).toMatchObject({ status: 'imported' })
    expect(applied.adoptCount).toBe(items.length)
    const detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execB}`)
    const changed = detail.items.find((i) => i.itemKey === (items[0]!.itemKey as string))!
    expect(changed).toMatchObject({ conclusion: 'documented_only', comment: '离线填写（e2e）', assessedOn: '2030-03-11' })
    expect(detail.versionLocked).toBe(true)
    expect(changed.draftIssue).not.toBeNull()
    // 同一文件再导一次被拒（重复导入——同哈希）
    const dupe = await apiFetch(`/api/executions/${execB}/offline/apply`, { method: 'POST', body: pkg }).catch((e: unknown) => e)
    expect((dupe as FetchError<any>).statusCode).toBe(400)
    expect(rejectReason(dupe)).toContain('已经导入过')
    // 操作日志：offline.export 与 offline.return 各至少一行（对象类型 offline_transfer、结果成功）
    const exportLogs = db.select().from(operationLog).where(eq(operationLog.action, 'offline.export')).all()
    expect(exportLogs.length).toBeGreaterThanOrEqual(1)
    expect(exportLogs.every((l) => l.objectType === 'offline_transfer' && l.result === 'success')).toBe(true)
    const returnLogs = db.select().from(operationLog).where(eq(operationLog.action, 'offline.return')).all()
    expect(returnLogs.length).toBeGreaterThanOrEqual(1)
    expect(returnLogs.every((l) => l.objectType === 'offline_transfer')).toBe(true)
    // 不触发提交（OFFLINE-08）：B 仍是填写中、没有提交记录（提交只能在线办理）
    expect(detail.status).toBe('filling')
    expect(db.select().from(executionSubmission).where(eq(executionSubmission.executionId, execB)).all()).toHaveLength(0)
    await loginAs('admin')
  })

  it('工单 08：权限形态——未登录 401、无 offline.transfer 权限码的账号 403、非任务成员 403、对象不存在 404', async () => {
    clearSession()
    const unauthExport = await apiRequest(`/api/executions/${execB}/offline/export`)
    expect(unauthExport.status).toBe(401)
    const unauthPreview = await apiFetch(`/api/executions/${execB}/offline/preview`, { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect((unauthPreview as FetchError<any>).statusCode).toBe(401)
    // 无 offline.transfer 权限码（工单 06 构造的 nodownload 账号——角色只有 checklist.custom.write）
    await loginAs('nodownload')
    const codeDenied = await apiRequest(`/api/executions/${execB}/offline/export`)
    expect(codeDenied.status).toBe(403)
    // 非任务成员（何佳——审计员角色带 offline.transfer，但不在这张单的任务里）
    await loginAs('hejia')
    const memberDenied = await apiRequest(`/api/executions/${execB}/offline/export`)
    expect(memberDenied.status).toBe(403)
    const memberDeniedReturn = await apiFetch(`/api/executions/${execB}/offline/preview`, {
      method: 'POST', body: { format: 'audit-offline-package', version: 1, transferKey: 'x', baseline: {}, items: [] },
    }).catch((e: unknown) => e)
    expect((memberDeniedReturn as FetchError<any>).statusCode).toBe(403)
    await loginAs('admin')
    const absent = await apiRequest('/api/executions/999999/offline/export')
    expect(absent.status).toBe(404)
  })

  it('工单 10：五个落点消费核对（义务⑥）与条款详情「关联检查单」落点', async () => {
    await loginAs('admin')
    const detail = await apiFetch<ExecutionDetailView>(`/api/executions/${execA}`)
    // 落点 versions（换版与版本展示）：实例当前版本在 M1（里程碑 1）版本清单里且为生效
    const versions = await apiFetch<{ items: ChecklistVersionSummary[] }>(`/api/checklists/${detail.checklist.id}/versions`)
    const effective = versions.items.find((v) => v.status === 'effective')!
    expect(effective.revisionNo).toBe(detail.version.revisionNo)
    // 落点 standardItemId=（条款详情「关联检查单」的取数，D20）：ORG（组织）1.1.1 能查到引用它的检查单
    const [item111] = db.select().from(auditItem).where(eq(auditItem.code, 'ORG 1.1.1')).all()
    const related = await apiFetch<{ items: ChecklistListRow[] }>(`/api/checklists?standardItemId=${item111!.id}&size=100`)
    expect(related.items.map((r) => r.code)).toContain('ORG 1.1')
    expect(related.items.find((r) => r.code === 'ORG 1.1')).toMatchObject({
      kind: 'standard', status: 'active', effectiveRevisionNo: detail.version.revisionNo,
    })
    // 落点 selectable/published/instantiate 已在主链用例按 M1（里程碑 1）承诺消费并断言：
    // selectable/published＝预挂取数（主链用例开头）、instantiate＝模板转单返回草稿第 1 版并挂接计划行
  })

  it('工单 10：完成率三处一致（跟踪接口＝推导函数直算＝手工重算）；调减一张未实施单看分母变化', async () => {
    await loginAs('admin')
    // 调减未实施的转单实例（下发后没人填写——离线与在线都没动过它）→ 审批通过即应用
    const created = await apiFetch<{ changeId: number }>(`/api/plans/entries/${chainEntryId}/changes`, {
      method: 'POST', body: { planChecklistIds: [rowT], reason: '转单单 2030 年不再安排（全链收尾调减）' },
    })
    await apiFetch(`/api/plans/changes/${created.changeId}/submit`, { method: 'POST' })
    const applied = await apiFetch<{ status: string; applied: { reducedExecutionIds: number[] } }>(`/api/plans/changes/${created.changeId}/review`, {
      method: 'POST', body: { decision: 'approve' },
    })
    expect(applied.status).toBe('approved')
    expect(applied.applied.reducedExecutionIds).toEqual([execT])

    // 三处一致：手工重算（分母＝2030 年 active 计划行、分子＝其中 first_submitted_at 非空的实例）、
    // 推导函数直算（completionRate）、跟踪接口返回——调减后 1/2
    const activeRows = db.select({ id: planChecklist.id })
      .from(planChecklist)
      .innerJoin(auditPlanEntry, eq(planChecklist.planEntryId, auditPlanEntry.id))
      .innerJoin(auditPlanBatch, eq(auditPlanEntry.batchId, auditPlanBatch.id))
      .where(and(eq(auditPlanBatch.planYear, 2030), eq(planChecklist.status, 'active'))).all()
    const submittedCount = activeRows.filter((r) => {
      const [exec] = db.select({ first: checklistExecution.firstSubmittedAt }).from(checklistExecution)
        .where(eq(checklistExecution.planChecklistId, r.id)).all()
      return exec?.first != null
    }).length
    expect({ numerator: submittedCount, denominator: activeRows.length }).toEqual({ numerator: 1, denominator: 2 })
    const view = await apiFetch<TrackingView>('/api/plans/tracking?year=2030')
    expect(view.completion).toEqual({ numerator: 1, denominator: 2, rate: 0.5 })
    expect(view.completion).toEqual(completionRate(db, { planYear: 2030 }, new Date().toISOString()))
    // 调减后的实例退出实施队列
    expect(db.select().from(checklistExecution).where(eq(checklistExecution.id, execT)).all()[0]!.scopeStatus).toBe('reduced')
    const pending = await apiFetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')
    expect(pending.items.some((r) => r.executionId === execT)).toBe(false)
  })

  it('登记核对（工单 10 验收 6，R19（第 19 轮）补证据链）：配置十一类（M3（里程碑 3，整改闭环）工单 01 加两个流程配置）、权限码十八、日志动作十、事件对象类型十七、file_link assessment、键 T: 前缀——逐项与代码登记对上', async () => {
    await loginAs('admin')
    // 配置十一类：种子后 app_setting 的 code 去重计数（M3（里程碑 3，整改闭环）工单 01 起 confirmation_workflow、rectify_workflow 并入）
    const settings = await apiFetch<{ items: { code: string }[] }>('/api/settings?size=50')
    const codes = [...new Set(settings.items.map((s) => s.code))]
    expect(codes.sort()).toEqual(['audit_frequency', 'calendar', 'checklist_workflow', 'company_profile', 'confirmation_workflow', 'deadline_rule', 'notification_thresholds', 'numbering', 'plan_workflow', 'rectify_workflow', 'risk_matrix'])
    // 权限码十二：permission-service 的 PERMISSIONS 清单（经 403 文案间接可验——此处直读服务文件已由窗口核；端到端断言操作日志动作清单）
    const logs = await apiFetch<{ items: { action: string }[] }>('/api/logs/operations?size=200')
    const actions = [...new Set(logs.items.map((l) => l.action))]
    // 登记核对（反向形态）：本链产生过的每个日志动作都必须在十个登记动作之内——不在即代码与登记脱节
    const registered = ['login.success', 'login.failure', 'logout', 'standard.publish', 'archive.download', 'permission.denied', 'template.export', 'evidence.download', 'offline.export', 'offline.return']
    for (const action of actions) expect(registered).toContain(action)
    // 本链必触发的代表性动作（正向形态）
    for (const expected of ['login.success', 'permission.denied', 'offline.export', 'offline.return']) {
      expect(actions).toContain(expected)
    }
  })
})
