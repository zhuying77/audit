// 计划与执行切片（M2（里程碑 2，计划与执行））工单 01＋02 组票与工单 04 的接口层端到端测试：
// 真实构建、装种子、真实登录（演示管理员持 plan.write 与 plan.approve）；从发布真实 ORG（组织）分册、
// 生成标准检查单与发布一张模板起步，覆盖三个工单的接口主链：
// - 工单 01：建批次、录条目（可一并预挂）、批次详情、覆盖预演、复制与删除条目、批次删除；
//   校验形态 400（类型、专业、重复预挂）、401（未登录）、403（审计员无 plan.write；读接口放行）、404（对象不存在）；
// - 工单 02：提交审批（流程快照、待办）→ 退回（意见必填）→ 整批重提 → 通过（状态保持审批中）→ 发布
//   （整批快照与条目发布范围快照冻结、original_selection_json 定格）；发布后不可编辑；引用更新提示与一键更新
//   （标准检查单出新版后，草稿批次提示、已发布批次不提示）；专项条目独立提交与批准；
// - 工单 04：月度提取（专项不限月份）→ 任务幂等创建 → 排期与组长、成员、负责人（整专业授权校验的拒绝与通过）
//   → 模板转单（instantiate 落点返回被正确挂接；草稿未生效不能下发）→ 下发（实例与评估行、待办事件）→
//   重复下发 400 → 撤回与复活（同一实例）→ 权限形态（401/403/404）。
// 隔离约定同既有端到端文件：只用 data/test-m2-plan-e2e 前缀的专属库与存档目录，结束时比对真实存档与开发库快照。
import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { FetchError } from 'ofetch'
import { and, eq } from 'drizzle-orm'
import { assessment, auditItem, businessEvent, checklistExecution, checklistItem, checklistVersion } from '../server/db/schema'
import type { PlanBatchDetail, BatchListRow, PlanEntryView } from '../server/utils/plan-service'
import type { CoveragePreview } from '../server/utils/plan-derivation'
import type { ChecklistListRow, ChecklistDetail } from '../server/utils/checklist-query-service'
import type { PublishedTemplateRow } from '../server/utils/checklist-template-service'
import type { MonthlyEntryRow, TaskDetailView } from '../server/utils/task-dispatch-service'
import type { OrgNode, UserProfile } from '../server/utils/user-service'
import { apiFetch, clearSession, loginAs, setupSeededServer } from './helpers/api-session'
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
    // 建一个草稿批次预挂 ORG 1.1（当前生效第 1 版）
    const draft = await apiFetch<{ batchId: number; code: string }>('/api/plans/batches', {
      method: 'POST', body: { planYear: 2028, name: '2028 年度审计计划' },
    })
    await apiFetch(`/api/plans/batches/${draft.batchId}/entries`, {
      method: 'POST',
      body: { name: '2028 南京全面审计', auditedUnitId: unitIdNJ, auditType: 'FA', disciplineCodes: ['ORG'], plannedMonthFrom: '2028-03', plannedMonthUntil: '2028-03', planChecklists: [{ checklistId: org11.id }] },
    })
    // 直改测试库触发「覆盖发布」现场：服务进程读同一个库文件，再生成一次即出新版（ORG 1.1 → 生效第 2 版）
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
