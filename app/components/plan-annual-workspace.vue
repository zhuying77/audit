<script setup lang="ts">
// 年度审计计划工作区组件（2026-11-30 起由页面改为组件——UI（用户界面）对齐：按原型「年度审计计划」拆成
// 计划编制 / 年度计划 / 计划审批 / 计划变更四个页签，加「审计专项计划」独立菜单，五个路由共用本组件、按 view 显示各自区块，
// 业务逻辑与接口不变。各 view：
//   draft     计划编制：草稿与退回的批次（新建批次、条目编辑、预挂、覆盖预演、提交审批）
//   published 年度计划：已发布的批次（只读条目、发起调减、变更记录）
//   approval  计划审批：审批中的批次（通过/退回、审批通过后发布、批次事件）
//   changes   计划变更：全部调减申请（审批、查看条目的变更记录与历史时间线）
//   special   审计专项计划：专项立项区
// 以下为原页面说明——
// 年度审计计划页（M2（里程碑 2，计划与执行）工单 01 编制＋工单 02 审批与发布＋工单 03 计划变更·调减）：
// 批次列表（年度、编号、名称、状态、条目数）＋编制工作区（条目表格、预挂抽屉、覆盖预演面板）
// ＋批次动作（提交审批、发布、通过、退回——按状态与权限显示，服务端校验不依赖按钮显隐）
// ＋「引用有新版本」提示条与一键更新（ITEM-16 后半句）＋专项立项区（独立立项、独立提交、独立审批）
// ＋工单 03：生效条目的「发起调减」向导（选计划行、填原因，草稿可改可删、可提交审批）与
// 「变更记录」对话框（调减申请清单＋变更历史时间线——条目、变更单、任务、实例的全部变更业务事件，
// 模块①「变更历史追溯」得分点；审批动作按 plan.approve 显示）。
// 编制入口按 plan.write 显示；审批动作按 plan.approve 显示；页面只读对全体登录用户开放。
// 预挂抽屉的数据来自两个落点接口：GET /api/checklists?selectable=true（在用且有生效版本的检查单）、
// GET /api/checklist-templates?published=true（已发布模板）——页面原样展示来源、版本、状态与范围；
// 模板行标注「预挂模板不等于可直接下发，下发前须转为有效检查单」（ITEM-19）。
import type { BatchListRow, PlanBatchDetail, PlanEntryView, PlanChangeView, PlanChangeListRow, ChangeHistoryRow, StaleReferenceRow } from '~~/server/utils/plan-service'
import type { CoveragePreview } from '~~/server/utils/plan-derivation'
import type { TrackingView } from '~~/server/utils/tracking-service'
import type { ChecklistListRow } from '~~/server/utils/checklist-query-service'
import type { PublishedTemplateRow } from '~~/server/utils/checklist-template-service'
import type { OrgNode, UserProfile } from '~~/server/utils/user-service'
import { DISCIPLINE_NAMES } from '~~/server/utils/disciplines'
import { flattenOrgs } from '~/utils/org-tree'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

export type PlanWorkspaceView = 'draft' | 'published' | 'approval' | 'changes' | 'special'
const props = defineProps<{ view: PlanWorkspaceView }>()

const VIEW_META: Record<PlanWorkspaceView, { title: string; statuses: string[]; listTitle: string; empty: string }> = {
  draft: { title: '计划编制', statuses: ['draft', 'returned'], listTitle: '编制中的计划批次', empty: '没有编制中的批次（草稿或已退回）——可新建年度批次' },
  published: { title: '年度计划', statuses: ['published'], listTitle: '已发布的年度计划', empty: '还没有已发布的年度计划' },
  approval: { title: '计划审批', statuses: ['under_review'], listTitle: '待审批的计划批次', empty: '没有审批中的批次' },
  changes: { title: '计划变更', statuses: [], listTitle: '', empty: '' },
  special: { title: '审计专项计划', statuses: [], listTitle: '', empty: '' },
}
const meta = computed(() => VIEW_META[props.view])
/** 本视图显示批次列表与批次工作区（编制、年度计划、审批三个页签） */
const showsBatches = computed(() => meta.value.statuses.length > 0)

useHead({ title: computed(() => meta.value.title) })

const auth = useAuthStore()
/** 编制权（新建批次、条目、预挂、提交、发布、删除）；服务端校验不依赖按钮显隐 */
const canWrite = computed(() => auth.can('plan.write'))
/** 审批权（通过、退回） */
const canApprove = computed(() => auth.can('plan.approve'))

/** 适用七专业（CAB（客舱）对本航司不适用；与服务端 plan-service 的 APPLICABLE_DISCIPLINES 同一份词表） */
const APPLICABLE = (Object.keys(DISCIPLINE_NAMES) as (keyof typeof DISCIPLINE_NAMES)[]).filter((c) => c !== 'CAB')
const disciplineText = (codes: string[]) => codes.map((c) => DISCIPLINE_NAMES[c as keyof typeof DISCIPLINE_NAMES] ?? c).join('、')

/** 批次与条目状态的中文标签（schema 的状态词表） */
const BATCH_STATUS: Record<string, { label: string; type: 'success' | 'info' | 'warning' | 'danger' | 'primary' }> = {
  draft: { label: '草稿', type: 'warning' },
  under_review: { label: '审批中', type: 'primary' },
  returned: { label: '已退回', type: 'danger' },
  published: { label: '已发布', type: 'success' },
}
const ENTRY_STATUS: Record<string, { label: string; type: 'success' | 'info' | 'warning' | 'danger' }> = {
  draft: { label: '草稿', type: 'warning' },
  under_review: { label: '审批中', type: 'info' },
  returned: { label: '已退回', type: 'danger' },
  active: { label: '生效', type: 'success' },
  reduced: { label: '已调减', type: 'info' },
}
const batchTag = (status: string) => BATCH_STATUS[status]?.type ?? 'info'
const batchLabel = (status: string) => BATCH_STATUS[status]?.label ?? status
const entryTag = (status: string) => ENTRY_STATUS[status]?.type ?? 'info'
const entryLabel = (status: string) => ENTRY_STATUS[status]?.label ?? status
/** 审计类型与中文名（与种子 numbering 配置的五枚举同一份词表） */
const AUDIT_TYPE_OPTIONS = [
  { value: 'FA', label: '全面审计（FA）' },
  { value: 'SA', label: '系统审计（SA）' },
  { value: 'SP', label: '专项审计（SP）' },
  { value: 'AO', label: '航站外委审计（AO）' },
  { value: 'AI', label: '驻站机构审计（AI）' },
]
const auditTypeText = (type: string) => AUDIT_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type
/** 业务事件动作的中文标签（批次与条目事件共用） */
const EVENT_ACTION_LABELS: Record<string, string> = {
  created: '创建',
  saved: '保存',
  deleted: '删除',
  submitted: '提交审批',
  approved: '审批通过',
  returned: '审批退回',
  published: '发布',
  references_refreshed: '更新引用',
}
const eventActionText = (action: string) => EVENT_ACTION_LABELS[action] ?? action
/** 预演提示档位的中文标签 */
const HINT_LABELS: Record<string, { label: string; type: 'success' | 'info' | 'warning' | 'danger' }> = {
  overdue: { label: '已逾期', type: 'danger' },
  dueSoon: { label: '临期', type: 'warning' },
  ok: { label: '正常', type: 'success' },
  no_record: { label: '无实施记录', type: 'info' },
}

// ---------- 批次列表 ----------

const batches = ref<BatchListRow[]>([])
const batchLoading = ref(false)
const batchError = ref<string | null>(null)

/** 本视图的批次（按状态分到各页签） */
const visibleBatches = computed(() => batches.value.filter((b) => meta.value.statuses.includes(b.status)))

async function loadBatches() {
  batchLoading.value = true
  try {
    const res = await $fetch<{ items: BatchListRow[] }>('/api/plans/batches?size=100')
    batches.value = res.items
    batchError.value = null
    // 年度计划与计划审批页签：没选中批次时默认打开条目最多的那个（通常是年度主计划），免得进来一片空白
    if (selectedId.value === null && props.view !== 'draft' && visibleBatches.value.length) {
      const main = [...visibleBatches.value].sort((a, z) => z.planYear - a.planYear || z.entryCount - a.entryCount)[0]!
      await openBatch(main.id)
    }
  } catch (err) {
    batchError.value = errorReason(err, '批次列表加载失败，请稍后重试')
  } finally {
    batchLoading.value = false
  }
}

// ---------- 编制工作区（选中批次） ----------

const selectedId = ref<number | null>(null)
const detail = ref<PlanBatchDetail | null>(null)
const detailLoading = ref(false)
/** 该批次是否已有「审批通过」的审批事件（发布按钮的依据；服务端仍会以审批事件判定） */
const batchApproved = computed(() => detail.value?.events.some((e) => e.action === 'approved' && e.state === 'completed') ?? false)
const canEditEntries = computed(() => detail.value !== null && (detail.value.status === 'draft' || detail.value.status === 'returned') && canWrite.value)

/** 已发布批次各条目的实施进度与执行状态（取自计划执行跟踪接口，与跟踪页同一口径——不另算；原型「年度计划」页签的实施进度列） */
const entryProgress = ref<Map<number, { numerator: number; denominator: number; state: string; stateKey: string }>>(new Map())

async function loadEntryProgress(planYear: number) {
  try {
    const view = await $fetch<TrackingView>('/api/plans/tracking', { query: { year: planYear } })
    entryProgress.value = new Map(view.tasks.map((t) => [t.entryId, {
      numerator: t.completion.numerator, denominator: t.completion.denominator, state: t.executionStateLabel, stateKey: t.executionState,
    }]))
  } catch {
    entryProgress.value = new Map() // 进度只是展示补充：取不到时列里显示「—」，不打断计划查看
  }
}

async function openBatch(id: number) {
  selectedId.value = id
  detailLoading.value = true
  detail.value = null
  preview.value = null
  staleRows.value = []
  try {
    detail.value = await $fetch<PlanBatchDetail>(`/api/plans/batches/${id}`)
    if (props.view === 'published') await loadEntryProgress(detail.value.planYear)
    await loadStale(id)
  } catch (err) {
    ElMessage.error(errorReason(err, '批次详情加载失败，请稍后重试'))
    selectedId.value = null
  } finally {
    detailLoading.value = false
  }
}

async function reloadCurrent() {
  if (selectedId.value !== null) await openBatch(selectedId.value)
  await loadBatches()
}

// ---------- 新建批次 ----------

const createBatchOpen = ref(false)
const creatingBatch = ref(false)
const batchForm = reactive({ planYear: new Date().getFullYear() + 1, name: '' })

function openCreateBatch() {
  batchForm.planYear = new Date().getFullYear() + 1
  batchForm.name = ''
  createBatchOpen.value = true
}

async function doCreateBatch() {
  if (!batchForm.name.trim()) {
    ElMessage.warning('请填写批次名称')
    return
  }
  creatingBatch.value = true
  try {
    const created = await $fetch<{ batchId: number; code: string }>('/api/plans/batches', {
      method: 'POST',
      body: { planYear: batchForm.planYear, name: batchForm.name },
    })
    ElMessage.success(`批次 ${created.code} 已创建（草稿）`)
    createBatchOpen.value = false
    await loadBatches()
    await openBatch(created.batchId)
  } catch (err) {
    ElMessage.error(errorReason(err, '创建批次失败，请稍后重试'))
  } finally {
    creatingBatch.value = false
  }
}

async function deleteBatchRow(row: BatchListRow) {
  try {
    await ElMessageBox.confirm(
      `确定删除批次 ${row.code}（${row.name}）吗？将连同条目与预挂行一起删除。`,
      '删除批次',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await $fetch(`/api/plans/batches/${row.id}`, { method: 'DELETE' })
    ElMessage.success(`批次 ${row.code} 已删除`)
    if (selectedId.value === row.id) {
      selectedId.value = null
      detail.value = null
    }
    await loadBatches()
  } catch (err) {
    ElMessage.error(errorReason(err, '删除失败，请稍后重试'))
  }
}

// ---------- 批次动作：提交 / 发布 / 审批 ----------

const reviewOpen = ref(false)
const reviewing = ref(false)
const reviewTarget = ref<{ kind: 'batch' | 'special' | 'change'; id: number; label: string } | null>(null)
const reviewForm = reactive({ decision: 'approve' as 'approve' | 'return', comment: '' })

function openReview(kind: 'batch' | 'special' | 'change', id: number, label: string) {
  reviewTarget.value = { kind, id, label }
  reviewForm.decision = 'approve'
  reviewForm.comment = ''
  reviewOpen.value = true
}

const reviewPathOf = (target: { kind: 'batch' | 'special' | 'change'; id: number }) =>
  target.kind === 'batch' ? `/api/plans/batches/${target.id}/review`
    : target.kind === 'special' ? `/api/plans/specials/${target.id}/review`
      : `/api/plans/changes/${target.id}/review`

async function doReview() {
  const target = reviewTarget.value
  if (!target) return
  if (reviewForm.decision === 'return' && !reviewForm.comment.trim()) {
    ElMessage.warning('退回必须填写意见')
    return
  }
  reviewing.value = true
  try {
    await $fetch(reviewPathOf(target), {
      method: 'POST',
      body: { decision: reviewForm.decision, comment: reviewForm.comment },
    })
    ElMessage.success(reviewForm.decision === 'approve' ? `${target.label}：审批已通过` : `${target.label}：已退回`)
    reviewOpen.value = false
    await reloadCurrent()
    await loadSpecials()
    if (props.view === 'changes') await loadAllChanges()
    // 调减审批后刷新变更记录对话框（通过即应用：行转已调减、时间线追加审批与应用事件）
    if (target.kind === 'change') {
      if (changeDialogOpen.value && changeEntry.value) await loadChanges(changeEntry.value.id)
      if (reduceOpen.value) reduceOpen.value = false
    }
  } catch (err) {
    ElMessage.error(errorReason(err, '审批失败，请稍后重试'))
  } finally {
    reviewing.value = false
  }
}

async function submitBatchDirect(id: number, code: string) {
  try {
    await $fetch(`/api/plans/batches/${id}/submit`, { method: 'POST' })
    ElMessage.success(`批次 ${code} 已提交审批`)
    await reloadCurrent()
  } catch (err) {
    ElMessage.error(errorReason(err, '提交审批失败，请稍后重试'))
  }
}

async function publishBatchDirect(id: number, code: string) {
  try {
    await ElMessageBox.confirm(
      `确定发布批次 ${code} 吗？发布将冻结整批快照与各条目发布范围快照，预挂检查单的版本选择就此定格。`,
      '发布计划',
      { type: 'info', confirmButtonText: '发布', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await $fetch(`/api/plans/batches/${id}/publish`, { method: 'POST' })
    ElMessage.success(`批次 ${code} 已发布（快照已冻结）`)
    await reloadCurrent()
  } catch (err) {
    ElMessage.error(errorReason(err, '发布失败，请稍后重试'))
  }
}

const submitBatchRow = (row: BatchListRow) => submitBatchDirect(row.id, row.code)
const publishBatchRow = (row: BatchListRow) => publishBatchDirect(row.id, row.code)

// ---------- 条目（编辑抽屉） ----------

const entryDrawerOpen = ref(false)
const entrySaving = ref(false)
/** 编辑的条目标识（null＝新建）；specialEditing 为真时保存到专项 */
const editingEntryId = ref<number | null>(null)
const editingSpecial = ref(false)
const entryForm = reactive({
  name: '',
  auditedUnitId: null as number | null,
  auditType: 'FA',
  disciplineCodes: [] as string[],
  plannedMonthFrom: '',
  plannedMonthUntil: '',
  proposedLeaderId: null as number | null,
  background: '',
})
const auditTypeLabel = computed(() => auditTypeText(entryForm.auditType))

function openEntryDrawer(entry?: PlanEntryView, special = false) {
  editingEntryId.value = entry?.id ?? null
  editingSpecial.value = special
  entryForm.name = entry?.name ?? ''
  entryForm.auditedUnitId = entry?.auditedUnitId ?? null
  entryForm.auditType = entry?.auditType ?? 'FA'
  entryForm.disciplineCodes = entry ? [...entry.disciplineCodes] : []
  entryForm.plannedMonthFrom = entry?.plannedMonthFrom ?? ''
  entryForm.plannedMonthUntil = entry?.plannedMonthUntil ?? ''
  entryForm.proposedLeaderId = entry?.proposedLeaderId ?? null
  entryForm.background = entry?.background ?? ''
  entryDrawerOpen.value = true
  loadOrgOptions()
  loadLeaderOptions()
}

/** FA（全面审计）联动为适用七专业（PLAN-03）；SA（系统审计）限单专业——页面先拦，服务端仍会校验 */
watch(() => entryForm.auditType, (type) => {
  if (type === 'FA') entryForm.disciplineCodes = [...APPLICABLE]
  if (type === 'SA' && entryForm.disciplineCodes.length > 1) entryForm.disciplineCodes = entryForm.disciplineCodes.slice(0, 1)
})
function onDisciplineChange(codes: Array<string | number | boolean>) {
  if (entryForm.auditType === 'FA') entryForm.disciplineCodes = [...APPLICABLE]
  if (entryForm.auditType === 'SA' && codes.length > 1) entryForm.disciplineCodes = [String(codes[codes.length - 1])]
}

async function saveEntry() {
  if (!entryForm.name.trim()) {
    ElMessage.warning('请填写条目名称')
    return
  }
  if (entryForm.auditedUnitId === null) {
    ElMessage.warning('请选择被审计单位')
    return
  }
  if (!entryForm.plannedMonthFrom || !entryForm.plannedMonthUntil) {
    ElMessage.warning('请选择计划月份区间')
    return
  }
  if (entryForm.plannedMonthUntil < entryForm.plannedMonthFrom) {
    ElMessage.warning('计划结束月份不能早于开始月份')
    return
  }
  entrySaving.value = true
  const fields = {
    name: entryForm.name,
    auditedUnitId: entryForm.auditedUnitId,
    auditType: entryForm.auditType,
    disciplineCodes: entryForm.disciplineCodes,
    plannedMonthFrom: entryForm.plannedMonthFrom,
    plannedMonthUntil: entryForm.plannedMonthUntil,
    proposedLeaderId: entryForm.proposedLeaderId,
    background: entryForm.background,
  }
  try {
    if (editingEntryId.value !== null) {
      await $fetch(`/api/plans/entries/${editingEntryId.value}`, { method: 'PUT', body: fields })
      ElMessage.success('条目已保存')
    } else if (editingSpecial.value) {
      await $fetch('/api/plans/specials', { method: 'POST', body: fields })
      ElMessage.success('专项条目已立项（草稿）')
    } else {
      await $fetch(`/api/plans/batches/${selectedId.value}/entries`, { method: 'POST', body: fields })
      ElMessage.success('条目已录入（草稿）')
    }
    entryDrawerOpen.value = false
    await reloadCurrent()
    await loadSpecials()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存条目失败，请稍后重试'))
  } finally {
    entrySaving.value = false
  }
}

async function deleteEntryRow(entry: PlanEntryView) {
  try {
    await ElMessageBox.confirm(
      `确定删除条目 ${entry.code}（${entry.name}）吗？将连同预挂行一起删除。`,
      '删除条目',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await $fetch(`/api/plans/entries/${entry.id}`, { method: 'DELETE' })
    ElMessage.success(`条目 ${entry.code} 已删除`)
    await reloadCurrent()
    await loadSpecials()
  } catch (err) {
    ElMessage.error(errorReason(err, '删除条目失败，请稍后重试'))
  }
}

async function copyEntryRow(entry: PlanEntryView) {
  try {
    const created = await $fetch<{ code: string }>(`/api/plans/entries/${entry.id}/copy`, { method: 'POST' })
    ElMessage.success(`已复制为条目 ${created.code}（预挂照搬）`)
    await reloadCurrent()
    await loadSpecials()
  } catch (err) {
    ElMessage.error(errorReason(err, '复制条目失败，请稍后重试'))
  }
}

// ---------- 条目选项：单位与拟派组长 ----------

interface OrgOption { id: number; code: string; name: string }
const orgOptions = ref<OrgOption[]>([])
const leaderOptions = ref<UserProfile[]>([])

async function loadOrgOptions() {
  if (orgOptions.value.length) return
  try {
    const res = await $fetch<{ items: OrgNode[] }>('/api/roster/organizations')
    // 扁平化共用 app/utils/org-tree.ts（R15（第 15 轮）判断题，里程碑末专项清理——原先与跟踪页各有一份）；在用过滤保留在本页
    orgOptions.value = flattenOrgs(res.items)
      .filter((n) => n.status === 'active')
      .map((n) => ({ id: n.id, code: n.code, name: n.name }))
  } catch (err) {
    ElMessage.error(errorReason(err, '单位清单加载失败，请稍后重试'))
  }
}

/** 拟派组长候选：审计员名册（在用账号的子集；服务端接受任何在用账号，这里取名册最贴近演示） */
async function loadLeaderOptions() {
  if (leaderOptions.value.length) return
  try {
    const res = await $fetch<{ items: UserProfile[] }>('/api/roster/auditors')
    leaderOptions.value = res.items.filter((u) => u.status === 'active')
  } catch (err) {
    ElMessage.error(errorReason(err, '拟派组长候选加载失败，请稍后重试'))
  }
}

// ---------- 预挂抽屉（两个落点接口） ----------

const attachDrawerOpen = ref(false)
const attachEntry = ref<PlanEntryView | null>(null)
const attachSaving = ref(false)
const selectableChecklists = ref<ChecklistListRow[]>([])
const publishedTemplates = ref<PublishedTemplateRow[]>([])
const attachLoading = ref(false)
/** 选中的预挂：检查单标识清单与模板修订标识清单 */
const attachChecklistIds = ref<number[]>([])
const attachTemplateIds = ref<number[]>([])

async function openAttachDrawer(entry: PlanEntryView) {
  attachEntry.value = entry
  attachChecklistIds.value = entry.planChecklists.filter((r) => r.kind === 'checklist').map((r) => r.checklistId as number)
  attachTemplateIds.value = entry.planChecklists.filter((r) => r.kind === 'template').map((r) => r.templateId as number)
  attachDrawerOpen.value = true
  attachLoading.value = true
  try {
    const [checklists, templates] = await Promise.all([
      $fetch<{ items: ChecklistListRow[] }>('/api/checklists?selectable=true&size=100'),
      $fetch<{ items: PublishedTemplateRow[] }>('/api/checklist-templates?published=true&size=100'),
    ])
    selectableChecklists.value = checklists.items
    publishedTemplates.value = templates.items
  } catch (err) {
    ElMessage.error(errorReason(err, '预挂候选清单加载失败，请稍后重试'))
  } finally {
    attachLoading.value = false
  }
}

async function saveAttach() {
  const entry = attachEntry.value
  if (!entry) return
  attachSaving.value = true
  try {
    await $fetch(`/api/plans/entries/${entry.id}/checklists`, {
      method: 'PUT',
      body: {
        planChecklists: [
          ...attachChecklistIds.value.map((id) => ({ checklistId: id })),
          ...attachTemplateIds.value.map((id) => ({ templateId: id })),
        ],
      },
    })
    ElMessage.success(`条目 ${entry.code} 的预挂已保存`)
    attachDrawerOpen.value = false
    await reloadCurrent()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存预挂失败，请稍后重试'))
  } finally {
    attachSaving.value = false
  }
}

// ---------- 覆盖预演面板（推导只读、不回写库） ----------

const preview = ref<CoveragePreview | null>(null)
const previewLoading = ref(false)

async function loadPreview() {
  if (selectedId.value === null) return
  previewLoading.value = true
  try {
    preview.value = await $fetch<CoveragePreview>(`/api/plans/batches/${selectedId.value}/preview`)
  } catch (err) {
    ElMessage.error(errorReason(err, '覆盖预演加载失败，请稍后重试'))
  } finally {
    previewLoading.value = false
  }
}

// ---------- 引用有新版本（ITEM-16 后半句） ----------

const staleRows = ref<StaleReferenceRow[]>([])

async function loadStale(id: number) {
  try {
    staleRows.value = await $fetch<StaleReferenceRow[]>(`/api/plans/batches/${id}/stale-references`)
  } catch {
    staleRows.value = []
  }
}

async function refreshReferences() {
  if (selectedId.value === null) return
  try {
    const res = await $fetch<{ updatedCount: number }>(`/api/plans/batches/${selectedId.value}/refresh-references`, { method: 'POST' })
    ElMessage.success(`已把 ${res.updatedCount} 张引用更新到最新生效版本`)
    await reloadCurrent()
  } catch (err) {
    ElMessage.error(errorReason(err, '更新引用失败，请稍后重试'))
  }
}

// ---------- 计划变更·调减（工单 03）：变更记录对话框＋发起调减向导 ----------

const CHANGE_STATUS: Record<string, 'warning' | 'primary' | 'danger' | 'success' | 'info'> = {
  draft: 'warning', under_review: 'primary', returned: 'danger', approved: 'success', rejected: 'info',
}
/** 时间线的对象类型标签（条目 / 变更单 / 任务 / 检查单实例） */
const HISTORY_OBJECT_LABELS: Record<string, string> = {
  audit_plan_entry: '条目', plan_change: '变更单', audit_task: '任务', checklist_execution: '检查单实例',
}

// 变更记录对话框（调减申请清单＋变更历史时间线）
const changeDialogOpen = ref(false)
const changeEntry = ref<PlanEntryView | null>(null)
const changeList = ref<PlanChangeView[]>([])
const historyRows = ref<ChangeHistoryRow[]>([])
const changeLoading = ref(false)

async function openChanges(entry: PlanEntryView) {
  changeEntry.value = entry
  changeDialogOpen.value = true
  await loadChanges(entry.id)
}

async function loadChanges(entryId: number) {
  changeLoading.value = true
  try {
    const res = await $fetch<{ changes: PlanChangeView[]; history: ChangeHistoryRow[] }>(`/api/plans/entries/${entryId}/changes`)
    changeList.value = res.changes
    historyRows.value = res.history
  } catch (err) {
    ElMessage.error(errorReason(err, '变更记录加载失败，请稍后重试'))
  } finally {
    changeLoading.value = false
  }
}

/** 调减申请清单里一行的范围摘要（如「调减 2 张：ORG（组织）1.1、ORG（组织）1.3」） */
function changeScopeText(change: PlanChangeView): string {
  const before = change.beforeSnapshot as { reducedPlanChecklistIds?: number[]; planChecklists?: { id: number; code: string | null }[] } | null
  const ids = before?.reducedPlanChecklistIds ?? []
  const rows = (before?.planChecklists ?? []).filter((r) => ids.includes(r.id))
  return `${ids.length} 张${rows.length ? `：${rows.map((r) => r.code ?? r.id).join('、')}` : ''}`
}

// 发起调减向导（草稿／退回的编辑共用：editingChangeId 非空时走 PATCH）
const reduceOpen = ref(false)
const reduceSaving = ref(false)
const editingChangeId = ref<number | null>(null)
const reduceForm = reactive({ planChecklistIds: [] as number[], reason: '' })

function openReduceWizard(entry: PlanEntryView, change?: PlanChangeView) {
  changeEntry.value = entry
  editingChangeId.value = change?.id ?? null
  const before = change?.beforeSnapshot as { reducedPlanChecklistIds?: number[] } | null
  reduceForm.planChecklistIds = change ? [...(before?.reducedPlanChecklistIds ?? [])] : []
  reduceForm.reason = change?.reason ?? ''
  reduceOpen.value = true
}

/** 可选的调减行＝条目当前 active 的预挂行（已调减的不在向导里出现） */
const reducibleRows = computed(() => (changeEntry.value?.planChecklists ?? []).filter((r) => r.status === 'active'))

async function saveReduce(submit: boolean) {
  const entry = changeEntry.value
  if (!entry) return
  if (!reduceForm.planChecklistIds.length) {
    ElMessage.warning('请选择要调减的计划行（至少一张；全选即整条调减）')
    return
  }
  if (!reduceForm.reason.trim()) {
    ElMessage.warning('请填写调减原因')
    return
  }
  reduceSaving.value = true
  try {
    let changeId: number
    if (editingChangeId.value !== null) {
      const saved = await $fetch<{ changeId: number }>(`/api/plans/changes/${editingChangeId.value}`, {
        method: 'PATCH', body: { planChecklistIds: reduceForm.planChecklistIds, reason: reduceForm.reason },
      })
      changeId = saved.changeId
    } else {
      const created = await $fetch<{ changeId: number }>(`/api/plans/entries/${entry.id}/changes`, {
        method: 'POST', body: { planChecklistIds: reduceForm.planChecklistIds, reason: reduceForm.reason },
      })
      changeId = created.changeId
    }
    if (submit) {
      await $fetch(`/api/plans/changes/${changeId}/submit`, { method: 'POST' })
      ElMessage.success('调减申请已提交审批（审批通过即在同事务应用：未实施范围退出完成率分母）')
    } else {
      ElMessage.success('调减申请已保存（草稿，可继续修改或提交）')
    }
    reduceOpen.value = false
    await loadChanges(entry.id)
    await reloadCurrent()
    await loadSpecials()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存调减申请失败，请稍后重试'))
  } finally {
    reduceSaving.value = false
  }
}

async function submitChangeRow(change: PlanChangeView) {
  try {
    await $fetch(`/api/plans/changes/${change.id}/submit`, { method: 'POST' })
    ElMessage.success('调减申请已提交审批')
    await loadChanges(change.planEntryId)
    await reloadCurrent()
    await loadSpecials()
  } catch (err) {
    ElMessage.error(errorReason(err, '提交审批失败，请稍后重试'))
  }
}

async function deleteChangeRow(change: PlanChangeView) {
  try {
    await ElMessageBox.confirm('确定删除这条调减申请（草稿）吗？', '删除调减申请',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch {
    return
  }
  try {
    await $fetch(`/api/plans/changes/${change.id}`, { method: 'DELETE' })
    ElMessage.success('调减申请已删除')
    if (changeEntry.value) await loadChanges(changeEntry.value.id)
    await reloadCurrent()
    await loadSpecials()
  } catch (err) {
    ElMessage.error(errorReason(err, '删除失败，请稍后重试'))
  }
}

// ---------- 专项立项区 ----------

const specials = ref<PlanEntryView[]>([])
const specialLoading = ref(false)

async function loadSpecials() {
  specialLoading.value = true
  try {
    const res = await $fetch<{ items: PlanEntryView[] }>('/api/plans/specials?size=100')
    specials.value = res.items
  } catch (err) {
    ElMessage.error(errorReason(err, '专项清单加载失败，请稍后重试'))
  } finally {
    specialLoading.value = false
  }
}

async function submitSpecialRow(entry: PlanEntryView) {
  try {
    await $fetch(`/api/plans/specials/${entry.id}/submit`, { method: 'POST' })
    ElMessage.success(`专项 ${entry.code} 已提交审批`)
    await loadSpecials()
  } catch (err) {
    ElMessage.error(errorReason(err, '提交审批失败，请稍后重试'))
  }
}

// ---------- 计划变更页签：全部调减申请 ----------

const allChanges = ref<PlanChangeListRow[]>([])
const allChangesLoading = ref(false)

async function loadAllChanges() {
  allChangesLoading.value = true
  try {
    allChanges.value = (await $fetch<{ changes: PlanChangeListRow[] }>('/api/plans/changes')).changes
  } catch (err) {
    ElMessage.error(errorReason(err, '变更清单加载失败，请稍后重试'))
  } finally {
    allChangesLoading.value = false
  }
}

/** 从变更清单打开条目的变更记录（对话框要条目全量：年度条目从所属批次取，专项从专项清单取） */
async function openChangesOf(row: PlanChangeListRow) {
  try {
    let entry: PlanEntryView | undefined
    if (row.batch) entry = (await $fetch<PlanBatchDetail>(`/api/plans/batches/${row.batch.id}`)).entries.find((e) => e.id === row.entry.id)
    else entry = specials.value.find((e) => e.id === row.entry.id)
    if (!entry) throw new Error(`条目 ${row.entry.code} 读不到`)
    await openChanges(entry)
  } catch (err) {
    ElMessage.error(errorReason(err, '变更记录加载失败，请稍后重试'))
  }
}

onMounted(() => {
  if (showsBatches.value) loadBatches()
  loadSpecials() // 专项页签直接用；计划变更页签打开专项条目的变更记录也要用
  if (props.view === 'changes') loadAllChanges()
})

/** 计划月份：起止同月只写一个月，否则「起 ~ 止」 */
const monthText = (entry: PlanEntryView) =>
  entry.plannedMonthFrom === entry.plannedMonthUntil ? entry.plannedMonthFrom : `${entry.plannedMonthFrom} ~ ${entry.plannedMonthUntil}`

/** 条目表的预挂列文案：检查单张数与模板张数（模板行在预挂抽屉里带「不等于可直接下发」说明） */
const attachSummary = (entry: PlanEntryView) => {
  const checklists = entry.planChecklists.filter((r) => r.kind === 'checklist').length
  const templates = entry.planChecklists.filter((r) => r.kind === 'template').length
  if (!checklists && !templates) return '未预挂'
  return [checklists ? `检查单 ${checklists}` : '', templates ? `模板 ${templates}` : ''].filter(Boolean).join('＋')
}
</script>

<template>
  <div class="annual-plans">
    <!-- 工作台/通知中心直达进入时的回程条（无 returnUrl 参数时不渲染——M4（里程碑 4，报告）工单 07，PORTAL-04） -->
    <PortalReturnBar />
    <h2>{{ meta.title }}</h2>
    <!-- 各页签一句话说明（流程全貌：编制 → 提交审批 → 审批通过 → 发布 → 执行中调减走计划变更） -->
    <p class="muted head-note">
      <template v-if="view === 'draft'">年度计划按批编制：建批次 → 录入条目 → 预挂检查单或模板 → 提交审批。预挂模板不等于可直接下发，下发前须转为有效检查单。</template>
      <template v-else-if="view === 'published'">已发布的年度计划：整批快照已冻结，条目不可再编辑；纠错与范围调整走「计划变更」（调减）。</template>
      <template v-else-if="view === 'approval'">审批中的批次：审批通过后由持编制权限的人执行发布；退回须填意见，批次回到「计划编制」修改后重新提交。</template>
      <template v-else-if="view === 'changes'">已发布计划的变更（调减）：在「年度计划」或「审计专项计划」对生效条目发起，经审批后生效；原计划与历史保留，已实施范围受保护。</template>
      <template v-else>专项审计独立于年度编制窗口立项：录入名称、背景、对象、专业与时间 → 预挂检查单 → 提交审批 → 批准即生效，纳入同一执行、下发与跟踪体系。</template>
    </p>

    <!-- 批次列表（编制 / 年度计划 / 审批三个页签，按状态分到各页签） -->
    <div v-if="showsBatches" class="block">
      <div class="block-head">
        <h3>{{ meta.listTitle }}</h3>
        <span class="muted">{{ batchLoading ? '正在加载…' : `共 ${visibleBatches.length} 个批次` }}</span>
        <el-button v-if="canWrite && view === 'draft'" type="primary" size="small" class="push" @click="openCreateBatch">新建年度批次</el-button>
        <span v-else-if="!canWrite && view === 'draft'" class="muted push">编制（新建批次、条目、预挂、提交、发布）需编制权限；查看对全体登录用户开放。</span>
      </div>
      <el-alert v-if="batchError" type="error" :closable="false" :title="batchError" />
      <el-table v-else :data="visibleBatches" border size="small" :empty-text="meta.empty"
        highlight-current-row :row-class-name="({ row }) => (row as BatchListRow).id === selectedId ? 'current-batch' : ''">
        <el-table-column label="年度" width="70">
          <template #default="{ row }">{{ (row as BatchListRow).planYear }}</template>
        </el-table-column>
        <el-table-column label="批次编号" width="120">
          <template #default="{ row }">{{ (row as BatchListRow).code }}</template>
        </el-table-column>
        <el-table-column label="名称" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as BatchListRow).name }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="batchTag((row as BatchListRow).status)">{{ batchLabel((row as BatchListRow).status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="条目数" width="70" prop="entryCount" />
        <el-table-column label="创建人" width="110">
          <template #default="{ row }">{{ (row as BatchListRow).createdByName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="创建时间" width="150">
          <template #default="{ row }">{{ formatChinaTime((row as BatchListRow).createdAt) }}</template>
        </el-table-column>
        <el-table-column label="发布时间" width="150">
          <template #default="{ row }">{{ formatChinaTime((row as BatchListRow).publishedAt ?? '') || '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="330" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openBatch((row as BatchListRow).id)">{{ view === 'draft' ? '编制' : '查看' }}</el-button>
            <el-button v-if="canWrite && ['draft', 'returned'].includes((row as BatchListRow).status)" link type="primary"
              @click="submitBatchRow(row as BatchListRow)">提交审批</el-button>
            <el-button v-if="canApprove && (row as BatchListRow).status === 'under_review'" link type="success"
              @click="openReview('batch', (row as BatchListRow).id, `批次 ${(row as BatchListRow).code}`)">通过 / 退回</el-button>
            <el-button v-if="canWrite && (row as BatchListRow).status === 'under_review' && (row as BatchListRow).approved"
              link type="success" @click="publishBatchRow(row as BatchListRow)">发布</el-button>
            <el-button v-if="canWrite && (row as BatchListRow).status === 'draft'" link type="danger"
              @click="deleteBatchRow(row as BatchListRow)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 批次工作区（选中批次；只在本页签的批次上显示——提交、审批、发布后批次换到别的页签，工作区随之收起） -->
    <div v-if="detail && showsBatches && meta.statuses.includes(detail.status)" class="block">
      <div class="block-head">
        <h3>{{ view === 'draft' ? '编制工作区' : view === 'approval' ? '审批' : '计划条目' }}：{{ detail.code }}（{{ detail.planYear }} 年 · {{ detail.name }}）</h3>
        <el-tag size="small" :type="batchTag(detail.status)">{{ detail.statusLabel }}</el-tag>
        <span class="muted">创建人 {{ detail.createdByName ?? '—' }} · 创建时间 {{ formatChinaTime(detail.createdAt) }}</span>
        <div class="push action-row">
          <template v-if="canWrite && ['draft', 'returned'].includes(detail.status)">
            <el-button type="primary" size="small" @click="openEntryDrawer(undefined, false)">新增条目</el-button>
            <el-button size="small" @click="submitBatchDirect(detail.id, detail.code)">提交审批</el-button>
          </template>
          <template v-if="canApprove && detail.status === 'under_review'">
            <el-button type="success" size="small" @click="openReview('batch', detail.id, `批次 ${detail.code}`)">通过 / 退回</el-button>
          </template>
          <template v-if="canWrite && detail.status === 'under_review' && batchApproved">
            <el-button type="success" size="small" @click="publishBatchDirect(detail.id, detail.code)">发布</el-button>
          </template>
        </div>
      </div>
      <p class="muted meta">
        流程快照：<template v-if="detail.workflowSnapshot">plan_workflow（修订 {{ (detail.workflowSnapshot as { revisionNo?: number }).revisionNo }}，节点 {{ ((detail.workflowSnapshot as { nodes?: { name?: string }[] }).nodes ?? []).map((n) => n.name).join('、') }}）</template><template v-else>未提交过审批</template>
        ·
        发布：<template v-if="detail.publishedAt">{{ formatChinaTime(detail.publishedAt) }}（整批快照已冻结）</template><template v-else>未发布</template>
      </p>

      <!-- 引用有新版本提示条（只有草稿批次提示与更新——服务端 refreshReferences 只认草稿，R10（第 10 轮） 收紧对齐） -->
      <el-alert v-if="detail !== null && detail.status === 'draft' && canWrite && staleRows.length" type="warning" :closable="false" class="stale-banner">
        <template #title>
          有 {{ staleRows.length }} 张引用的检查单发布了更新的生效版本（编制中提示，ITEM-16）：
          {{ staleRows.map((r) => `${r.checklistCode}（预挂第 ${r.pinnedRevisionNo} 版 → 现生效第 ${r.currentRevisionNo} 版）`).join('；') }}
        </template>
        <el-button size="small" type="warning" @click="refreshReferences">更新引用到最新生效版本</el-button>
      </el-alert>

      <el-table :data="detail.entries" border size="small" empty-text="这个批次还没有条目">
        <el-table-column label="条目编号" width="118">
          <template #default="{ row }">{{ (row as PlanEntryView).code }}</template>
        </el-table-column>
        <el-table-column label="名称" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as PlanEntryView).name }}</template>
        </el-table-column>
        <el-table-column label="被审计单位" width="105" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as PlanEntryView).unitName }}</template>
        </el-table-column>
        <el-table-column label="审计类型" width="118">
          <template #default="{ row }">{{ auditTypeText((row as PlanEntryView).auditType) }}</template>
        </el-table-column>
        <el-table-column label="专业范围" min-width="100" show-overflow-tooltip>
          <template #default="{ row }">{{ disciplineText((row as PlanEntryView).disciplineCodes) }}</template>
        </el-table-column>
        <el-table-column label="计划月份" width="105">
          <template #default="{ row }">{{ monthText(row as PlanEntryView) }}</template>
        </el-table-column>
        <el-table-column label="拟派组长" width="78">
          <template #default="{ row }">{{ (row as PlanEntryView).proposedLeaderName ?? '—' }}</template>
        </el-table-column>
        <el-table-column v-if="view !== 'published'" label="预挂" width="110">
          <template #default="{ row }">{{ attachSummary(row as PlanEntryView) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="entryTag((row as PlanEntryView).status)">{{ entryLabel((row as PlanEntryView).status) }}</el-tag>
          </template>
        </el-table-column>
        <!-- 年度计划页签：实施进度（已首次提交 / 有效计划行）与执行状态，同计划执行跟踪口径 -->
        <el-table-column v-if="view === 'published'" label="实施进度" width="125">
          <template #default="{ row }">
            <template v-if="entryProgress.get((row as PlanEntryView).id)">
              <el-progress :percentage="Math.round(100 * entryProgress.get((row as PlanEntryView).id)!.numerator / Math.max(1, entryProgress.get((row as PlanEntryView).id)!.denominator))"
                :format="() => `${entryProgress.get((row as PlanEntryView).id)!.numerator}/${entryProgress.get((row as PlanEntryView).id)!.denominator}`"
                :stroke-width="8" />
            </template>
            <span v-else class="muted">未分解</span>
          </template>
        </el-table-column>
        <el-table-column v-if="view === 'published'" label="执行状态" width="80">
          <template #default="{ row }">
            <el-tag v-if="entryProgress.get((row as PlanEntryView).id)" size="small"
              :type="({ completed: 'success', in_progress: 'primary', pending: 'warning', not_dispatched: 'info' } as Record<string, 'success' | 'primary' | 'warning' | 'info'>)[entryProgress.get((row as PlanEntryView).id)!.stateKey] ?? 'info'">
              {{ entryProgress.get((row as PlanEntryView).id)!.state }}
            </el-tag>
            <span v-else class="muted">待分解</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" :width="view === 'published' ? 170 : 360" fixed="right">
          <template #default="{ row }">
            <el-button v-if="canEditEntries && (row as PlanEntryView).status === 'draft'" link type="primary"
              @click="openEntryDrawer(row as PlanEntryView, (row as PlanEntryView).sourceType === 'special')">编辑</el-button>
            <el-button v-if="canEditEntries && (row as PlanEntryView).status === 'draft'" link type="primary"
              @click="openAttachDrawer(row as PlanEntryView)">预挂</el-button>
            <el-button v-if="canEditEntries && (row as PlanEntryView).status === 'draft'" link type="primary"
              @click="copyEntryRow(row as PlanEntryView)">复制</el-button>
            <el-button v-if="canEditEntries && (row as PlanEntryView).status === 'draft'" link type="danger"
              @click="deleteEntryRow(row as PlanEntryView)">删除</el-button>
            <el-button v-if="canWrite && (row as PlanEntryView).status === 'active'" link type="warning"
              @click="openReduceWizard(row as PlanEntryView)">发起调减</el-button>
            <el-button v-if="['active', 'reduced'].includes((row as PlanEntryView).status)" link type="info"
              @click="openChanges(row as PlanEntryView)">变更记录</el-button>
          </template>
        </el-table-column>
      </el-table>

      <!-- 覆盖预演面板（推导只读） -->
      <div class="preview-head">
        <el-button size="small" :loading="previewLoading" @click="loadPreview">覆盖预演</el-button>
        <span class="muted">按单位×专业推导上次审计日期与下次到期日（事实推导，不回写库）；缺项、重复安排与拟派组长月份冲突一并提示。</span>
      </div>
      <template v-if="preview">
        <el-alert v-for="(w, i) in preview.entryWarnings" :key="`w${i}`" type="warning" :closable="false" class="preview-alert"
          :title="`条目 ${w.entryCode}：${w.message}`" />
        <el-alert v-for="(d, i) in preview.duplicateArrangements" :key="`d${i}`" type="warning" :closable="false" class="preview-alert"
          :title="`本批重复安排：${d.unitName} × ${disciplineText([d.discipline])}（${d.entryCodes.join('、')}）`" />
        <el-alert v-for="(g, i) in preview.gaps" :key="`g${i}`" type="info" :closable="false" class="preview-alert"
          :title="`覆盖缺项：${g.unitName} 有实施记录但本批未安排的专业——${disciplineText(g.disciplines)}`" />
        <el-alert v-for="(c, i) in preview.leaderConflicts" :key="`c${i}`" type="warning" :closable="false" class="preview-alert"
          :title="`拟派组长月份冲突：${c.leaderName} 同时拟派在 ${c.entryCodes.join('、')}（计划月份区间重叠）`" />
        <el-table :data="preview.rows" border size="small" class="preview-table" empty-text="没有可推导的行">
          <el-table-column label="条目" width="120">
            <template #default="{ row }">{{ row.entryCode ?? '—（本批未安排）' }}</template>
          </el-table-column>
          <el-table-column label="单位" width="130" show-overflow-tooltip prop="unitName" />
          <el-table-column label="专业" width="90">
            <template #default="{ row }">{{ disciplineText([row.discipline]) }}</template>
          </el-table-column>
          <el-table-column label="审计类型" width="130">
            <template #default="{ row }">{{ row.auditType ? auditTypeText(row.auditType) : '—' }}</template>
          </el-table-column>
          <el-table-column label="计划月份" width="130">
            <template #default="{ row }">{{ row.plannedMonthFrom ? `${row.plannedMonthFrom} ~ ${row.plannedMonthUntil}` : '—' }}</template>
          </el-table-column>
          <el-table-column label="上次审计" width="110">
            <template #default="{ row }">{{ row.lastAuditOn ?? '无实施记录' }}</template>
          </el-table-column>
          <el-table-column label="下次到期" width="110">
            <template #default="{ row }">{{ row.nextDueOn ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="提示" width="100">
            <template #default="{ row }">
              <el-tag v-if="row.hint" size="small" :type="HINT_LABELS[row.hint]?.type ?? 'info'">{{ HINT_LABELS[row.hint]?.label ?? row.hint }}</el-tag>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="本批安排" width="80">
            <template #default="{ row }">{{ row.arrangementsInBatch > 0 ? `已安排（${row.arrangementsInBatch}）` : '未安排' }}</template>
          </el-table-column>
        </el-table>
      </template>

      <!-- 批次事件（提交、审批、发布——审批意见与流程快照随事件展示） -->
      <div class="events-head">
        <h4>批次事件</h4>
      </div>
      <el-table :data="detail.events" border size="small" empty-text="还没有事件">
        <el-table-column label="动作" width="150">
          <template #default="{ row }">{{ eventActionText(row.action) }}</template>
        </el-table-column>
        <el-table-column label="操作人" width="110" prop="actorName" />
        <el-table-column label="时间" width="150">
          <template #default="{ row }">{{ formatChinaTime(row.occurredAt) }}</template>
        </el-table-column>
        <el-table-column label="意见" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.comment ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="待办状态" width="90">
          <template #default="{ row }">{{ row.state === 'pending' ? '待办' : row.state === 'completed' ? '已办结' : '已取消' }}</template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 计划变更页签：全部调减申请 -->
    <div v-if="view === 'changes'" class="block">
      <div class="block-head">
        <h3>计划变更记录</h3>
        <span class="muted">{{ allChangesLoading ? '正在加载…' : `共 ${allChanges.length} 条` }}</span>
      </div>
      <el-table :data="allChanges" border size="small" empty-text="还没有计划变更（在「年度计划」或「审计专项计划」对生效条目点「发起调减」）">
        <el-table-column label="序号" width="60" type="index" />
        <el-table-column label="关联计划" width="140">
          <template #default="{ row }">{{ (row as PlanChangeListRow).entry.code }}</template>
        </el-table-column>
        <el-table-column label="计划名称" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as PlanChangeListRow).entry.name }}</template>
        </el-table-column>
        <el-table-column label="被审计单位" width="130" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as PlanChangeListRow).entry.unitName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="变更类型" width="80">
          <template #default>调减</template>
        </el-table-column>
        <el-table-column label="变更原因" min-width="200" show-overflow-tooltip prop="reason" />
        <el-table-column label="发起人" width="90">
          <template #default="{ row }">{{ (row as PlanChangeListRow).requestedByName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="发起时间" width="150">
          <template #default="{ row }">{{ formatChinaTime((row as PlanChangeListRow).requestedAt) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <el-tag size="small" :type="CHANGE_STATUS[(row as PlanChangeListRow).status] ?? 'info'">{{ (row as PlanChangeListRow).statusLabel }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openChangesOf(row as PlanChangeListRow)">查看记录</el-button>
            <el-button v-if="canApprove && (row as PlanChangeListRow).status === 'under_review'" link type="success"
              @click="openReview('change', (row as PlanChangeListRow).id, `调减申请（${(row as PlanChangeListRow).entry.code}）`)">通过 / 退回</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 专项立项区（审计专项计划菜单） -->
    <div v-if="view === 'special'" class="block">
      <div class="block-head">
        <h3>专项立项</h3>
        <span class="muted">{{ specialLoading ? '正在加载…' : `共 ${specials.length} 项` }}</span>
        <el-button v-if="canWrite" type="primary" size="small" class="push" @click="openEntryDrawer(undefined, true)">新增专项条目</el-button>
      </div>
      <el-table :data="specials" border size="small" empty-text="还没有专项条目">
        <el-table-column label="条目编号" width="130" prop="code" />
        <el-table-column label="名称" min-width="160" show-overflow-tooltip prop="name" />
        <el-table-column label="被审计单位" width="130" show-overflow-tooltip prop="unitName" />
        <el-table-column label="审计类型" width="140">
          <template #default="{ row }">{{ auditTypeText((row as PlanEntryView).auditType) }}</template>
        </el-table-column>
        <el-table-column label="专业范围" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">{{ disciplineText((row as PlanEntryView).disciplineCodes) }}</template>
        </el-table-column>
        <el-table-column label="计划月份" width="130">
          <template #default="{ row }">{{ (row as PlanEntryView).plannedMonthFrom }} ~ {{ (row as PlanEntryView).plannedMonthUntil }}</template>
        </el-table-column>
        <el-table-column label="预挂" width="110">
          <template #default="{ row }">{{ attachSummary(row as PlanEntryView) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="entryTag((row as PlanEntryView).status)">{{ entryLabel((row as PlanEntryView).status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="批准时间" width="150">
          <template #default="{ row }">{{ formatChinaTime((row as PlanEntryView).approvedAt ?? '') || '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="400" fixed="right">
          <template #default="{ row }">
            <el-button v-if="canWrite && ['draft', 'returned'].includes((row as PlanEntryView).status)" link type="primary"
              @click="openEntryDrawer(row as PlanEntryView, true)">编辑</el-button>
            <el-button v-if="canWrite && (row as PlanEntryView).status === 'draft'" link type="primary"
              @click="openAttachDrawer(row as PlanEntryView)">预挂</el-button>
            <el-button v-if="canWrite && ['draft', 'returned'].includes((row as PlanEntryView).status)" link type="primary"
              @click="submitSpecialRow(row as PlanEntryView)">提交审批</el-button>
            <el-button v-if="canApprove && (row as PlanEntryView).status === 'under_review'" link type="success"
              @click="openReview('special', (row as PlanEntryView).id, `专项 ${(row as PlanEntryView).code}`)">通过 / 退回</el-button>
            <el-button v-if="canWrite && (row as PlanEntryView).status === 'draft'" link type="danger"
              @click="deleteEntryRow(row as PlanEntryView)">删除</el-button>
            <el-button v-if="canWrite && (row as PlanEntryView).status === 'active'" link type="warning"
              @click="openReduceWizard(row as PlanEntryView)">发起调减</el-button>
            <el-button v-if="['active', 'reduced'].includes((row as PlanEntryView).status)" link type="info"
              @click="openChanges(row as PlanEntryView)">变更记录</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 新建批次对话框 -->
    <el-dialog v-model="createBatchOpen" title="新建年度计划批次" width="480px" :close-on-click-modal="false">
      <el-form label-width="110px">
        <el-form-item label="计划年度" required>
          <el-input-number v-model="batchForm.planYear" :min="2000" :max="2100" />
        </el-form-item>
        <el-form-item label="批次名称" required>
          <el-input v-model="batchForm.name" maxlength="100" show-word-limit placeholder="如：2027 年度审计计划" />
        </el-form-item>
      </el-form>
      <p class="muted">批次编号按「PB（计划批次）-年-三位序号」系统生成、不可修改。</p>
      <template #footer>
        <el-button @click="createBatchOpen = false">取消</el-button>
        <el-button type="primary" :loading="creatingBatch" @click="doCreateBatch">创建</el-button>
      </template>
    </el-dialog>

    <!-- 条目编辑抽屉（年度条目与专项条目共用；专项模式下不显示批次） -->
    <el-drawer v-model="entryDrawerOpen" size="640px" :close-on-click-modal="false"
      :title="editingEntryId !== null ? '编辑条目' : (editingSpecial ? '专项立项' : '新增条目')">
      <el-form label-width="120px">
        <el-form-item label="条目名称" required>
          <el-input v-model="entryForm.name" maxlength="100" show-word-limit placeholder="如：2027 年南京分公司全面审计" />
        </el-form-item>
        <el-form-item label="被审计单位" required>
          <el-select v-model="entryForm.auditedUnitId" filterable placeholder="选择在用的组织" style="width: 100%">
            <el-option v-for="o in orgOptions" :key="o.id" :value="o.id" :label="`${o.name}（${o.code}）`" />
          </el-select>
        </el-form-item>
        <el-form-item label="审计类型" required>
          <el-radio-group v-model="entryForm.auditType">
            <el-radio v-for="t in AUDIT_TYPE_OPTIONS" :key="t.value" :value="t.value">{{ t.label }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="专业范围" required>
          <el-checkbox-group v-model="entryForm.disciplineCodes" :disabled="entryForm.auditType === 'FA'" @change="onDisciplineChange">
            <el-checkbox v-for="c in APPLICABLE" :key="c" :value="c">{{ DISCIPLINE_NAMES[c] }}</el-checkbox>
          </el-checkbox-group>
          <p class="muted field-note">
            {{ entryForm.auditType === 'FA' ? `全面审计（FA）联动为适用七专业（${auditTypeLabel}）。` : '' }}
            {{ entryForm.auditType === 'SA' ? '系统审计（SA）限单专业。' : '' }}
            客舱（CAB）对本航司不适用，不在可选项里。
          </p>
        </el-form-item>
        <el-form-item label="计划月份区间" required>
          <el-date-picker v-model="entryForm.plannedMonthFrom" type="month" value-format="YYYY-MM" placeholder="开始月" style="width: 47%" />
          <span class="month-sep">至</span>
          <el-date-picker v-model="entryForm.plannedMonthUntil" type="month" value-format="YYYY-MM" placeholder="结束月" style="width: 47%" />
        </el-form-item>
        <el-form-item label="拟派组长">
          <el-select v-model="entryForm.proposedLeaderId" filterable clearable placeholder="从审计员名册选择（可空）" style="width: 100%">
            <el-option v-for="u in leaderOptions" :key="u.id" :value="u.id" :label="`${u.displayName}（${u.account}）`" />
          </el-select>
        </el-form-item>
        <el-form-item label="背景（说明／目的／对象）">
          <el-input v-model="entryForm.background" type="textarea" :rows="4" maxlength="2000" show-word-limit
            placeholder="计划说明、立项目的与审计对象并入本栏（演示归并）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="entryDrawerOpen = false">取消</el-button>
        <el-button type="primary" :loading="entrySaving" @click="saveEntry">保存</el-button>
      </template>
    </el-drawer>

    <!-- 预挂抽屉（数据来自两个落点接口；整组替换保存） -->
    <el-drawer v-model="attachDrawerOpen" size="720px" :close-on-click-modal="false" title="预挂检查单与模板">
      <p v-if="attachEntry" class="muted meta">条目 {{ attachEntry.code }}（{{ attachEntry.name }}）· 当前预挂 {{ attachEntry.planChecklists.length }} 行；保存按整组替换。</p>
      <p v-if="attachLoading" class="muted">正在加载预挂候选…</p>
      <template v-else>
        <h4>检查单（在用且有生效版本——落点 selectable=true）</h4>
        <el-checkbox-group v-model="attachChecklistIds" class="attach-group">
          <div v-for="c in selectableChecklists" :key="c.id" class="attach-row">
            <el-checkbox :value="c.id">
              <b>{{ c.code }}</b> {{ c.name }}
              <el-tag size="small" type="info" class="attach-tag">{{ c.kind === 'standard' ? '标准检查单' : '自制检查单' }}</el-tag>
              <span class="muted">生效第 {{ c.effectiveRevisionNo }} 版 · {{ c.itemCount }} 项 · 专业 {{ c.disciplines.join('、') || '—' }}</span>
            </el-checkbox>
          </div>
          <p v-if="!selectableChecklists.length" class="muted">没有可预挂的检查单（没有「在用且有生效版本」的检查单）——请先到检查单模块准备。</p>
        </el-checkbox-group>
        <h4>已发布模板（落点 published=true）</h4>
        <el-alert type="info" :closable="false" class="template-note"
          title="预挂模板不等于可直接下发：下发前须在月度工作区把模板行「转为检查单」，转出的检查单经审批生效后才能下发。" />
        <el-checkbox-group v-model="attachTemplateIds" class="attach-group">
          <div v-for="t in publishedTemplates" :key="t.id" class="attach-row">
            <el-checkbox :value="t.id">
              <b>{{ t.code }}</b> {{ t.name }}
              <el-tag size="small" type="warning" class="attach-tag">模板 第 {{ t.revisionNo }} 修订</el-tag>
              <span class="muted">{{ t.itemCount }} 项 · 标准版本 {{ t.standardVersion ?? '—' }} · 专业 {{ t.disciplines.join('、') || '—' }}</span>
            </el-checkbox>
          </div>
          <p v-if="!publishedTemplates.length" class="muted">没有已发布模板——如需预挂模板，先到检查单模板页发布。</p>
        </el-checkbox-group>
      </template>
      <template #footer>
        <el-button @click="attachDrawerOpen = false">取消</el-button>
        <el-button type="primary" :loading="attachSaving" @click="saveAttach">保存预挂（整组替换）</el-button>
      </template>
    </el-drawer>

    <!-- 审批对话框（批次、专项与调减申请共用；意见在退回时必填） -->
    <el-dialog v-model="reviewOpen" :title="reviewTarget?.label ? `审批：${reviewTarget.label}` : '审批'" width="520px" :close-on-click-modal="false">
      <el-form label-width="90px">
        <el-form-item label="决定">
          <el-radio-group v-model="reviewForm.decision">
            <el-radio value="approve">通过</el-radio>
            <el-radio value="return">退回</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="reviewForm.decision === 'return' ? '退回意见（必填）' : '意见'">
          <el-input v-model="reviewForm.comment" type="textarea" :rows="3" maxlength="500"
            :placeholder="reviewForm.decision === 'return' ? '请填写退回意见（必填）' : '可填审批意见'" />
        </el-form-item>
      </el-form>
      <p class="muted">批次通过后状态保持「审批中」，由编制侧执行发布；专项条目批准即生效；调减申请通过即在同事务应用（未实施范围退出完成率分母）。</p>
      <template #footer>
        <el-button @click="reviewOpen = false">取消</el-button>
        <el-button type="primary" :loading="reviewing" @click="doReview">提交审批决定</el-button>
      </template>
    </el-dialog>

    <!-- 发起调减向导（工单 03：选计划行、填原因；草稿可保存后继续改，也可直接提交审批） -->
    <el-dialog v-model="reduceOpen" :title="editingChangeId !== null ? '修改调减申请' : '发起调减'" width="640px" :close-on-click-modal="false">
      <p v-if="changeEntry" class="muted meta">
        条目 {{ changeEntry.code }}（{{ changeEntry.name }}）· 已调减的行不再出现；全选即整条调减（条目随之转「已调减」）。
      </p>
      <el-alert type="info" :closable="false" class="reduce-note"
        title="已填写过内容的检查单不能调减（服务端会拒绝整单受理）；审批通过后：未实施的检查单退出实施队列与完成率分母，已提交的完成数保留。" />
      <el-checkbox-group v-model="reduceForm.planChecklistIds" class="reduce-group">
        <div v-for="r in reducibleRows" :key="r.id" class="attach-row">
          <el-checkbox :value="r.id">
            <b>{{ r.kind === 'checklist' ? r.checklistCode : `模板 ${r.templateCode}` }}</b>
            {{ r.kind === 'checklist' ? r.checklistName : r.templateName }}
            <span class="muted">
              {{ r.kind === 'checklist' ? `生效第 ${r.checklistVersionRevisionNo} 版` : `第 ${r.templateRevisionNo} 修订` }}
            </span>
          </el-checkbox>
        </div>
        <p v-if="!reducibleRows.length" class="muted">这条条目没有可调减的计划行（全部已调减或未预挂）。</p>
      </el-checkbox-group>
      <el-form label-width="90px" class="reduce-form">
        <el-form-item label="调减原因" required>
          <el-input v-model="reduceForm.reason" type="textarea" :rows="3" maxlength="1000" show-word-limit
            placeholder="为什么调减（必填，随申请与审批留痕）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="reduceOpen = false">取消</el-button>
        <el-button :loading="reduceSaving" @click="saveReduce(false)">保存草稿</el-button>
        <el-button type="primary" :loading="reduceSaving" @click="saveReduce(true)">提交审批</el-button>
      </template>
    </el-dialog>

    <!-- 变更记录对话框（工单 03：调减申请清单＋变更历史时间线——模块①「变更历史追溯」） -->
    <el-dialog v-model="changeDialogOpen" :title="changeEntry ? `变更记录：${changeEntry.code}（${changeEntry.name}）` : '变更记录'"
      width="860px">
      <h4 class="section-title">调减申请</h4>
      <el-table v-loading="changeLoading" :data="changeList" border size="small" empty-text="还没有调减申请（对生效条目点「发起调减」）">
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="CHANGE_STATUS[(row as PlanChangeView).status] ?? 'info'">{{ (row as PlanChangeView).statusLabel }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="调减范围" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ changeScopeText(row as PlanChangeView) }}</template>
        </el-table-column>
        <el-table-column label="原因" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as PlanChangeView).reason }}</template>
        </el-table-column>
        <el-table-column label="申请人" width="100">
          <template #default="{ row }">{{ (row as PlanChangeView).requestedByName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="申请时间" width="150">
          <template #default="{ row }">{{ formatChinaTime((row as PlanChangeView).requestedAt) }}</template>
        </el-table-column>
        <el-table-column label="审批人" width="100">
          <template #default="{ row }">{{ (row as PlanChangeView).approvedByName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="应用时间" width="150">
          <template #default="{ row }">{{ formatChinaTime((row as PlanChangeView).appliedAt ?? '') || '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="210" fixed="right">
          <template #default="{ row }">
            <template v-if="canWrite && ['draft', 'returned'].includes((row as PlanChangeView).status)">
              <el-button link type="primary" @click="openReduceWizard(changeEntry!, row as PlanChangeView)">修改</el-button>
              <el-button link type="primary" @click="submitChangeRow(row as PlanChangeView)">提交审批</el-button>
            </template>
            <el-button v-if="canWrite && (row as PlanChangeView).status === 'draft'" link type="danger"
              @click="deleteChangeRow(row as PlanChangeView)">删除</el-button>
            <el-button v-if="canApprove && (row as PlanChangeView).status === 'under_review'" link type="success"
              @click="openReview('change', (row as PlanChangeView).id, `调减申请（${changeScopeText(row as PlanChangeView)}）`)">通过 / 退回</el-button>
          </template>
        </el-table-column>
      </el-table>

      <h4 class="section-title">变更历史时间线（条目、变更单、任务与检查单实例的全部变更事件——执行层调整不走审批但留痕可翻）</h4>
      <el-timeline v-if="historyRows.length" class="history-timeline">
        <el-timeline-item v-for="event in historyRows" :key="event.id" :timestamp="`${formatChinaTime(event.occurredAt)} · ${event.actorName || '—'}`"
          :type="event.state === 'pending' ? 'primary' : undefined">
          <b>{{ event.actionLabel }}</b>
          <el-tag size="small" type="info" class="history-tag">{{ HISTORY_OBJECT_LABELS[event.objectType] ?? event.objectType }}</el-tag>
          <span v-if="event.summary" class="history-summary">{{ event.summary }}</span>
          <span v-if="event.comment" class="muted">（意见：{{ event.comment }}）</span>
        </el-timeline-item>
      </el-timeline>
      <p v-else class="muted">还没有变更事件。</p>
    </el-dialog>
  </div>
</template>

<style scoped>
.annual-plans { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin: 0 0 10px; flex: none; font-size: 12px; }
:deep(.current-batch) td { background: #edf6fb !important; }
.block { margin-bottom: 18px; flex: none; }
.block-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.block-head h3 { margin: 0; font-size: 15px; }
.push { margin-left: auto; }
.action-row { display: flex; gap: 0; }
.muted { color: #909399; font-size: 12px; }
.meta { margin: 4px 0 10px; }
.stale-banner { margin-bottom: 10px; }
.preview-head { display: flex; align-items: center; gap: 10px; margin: 14px 0 8px; }
.preview-alert { margin-bottom: 6px; }
.preview-table { margin-bottom: 8px; }
.events-head { margin: 14px 0 8px; }
.events-head h4 { margin: 0; font-size: 14px; }
.attach-group { display: flex; flex-direction: column; gap: 2px; margin-bottom: 12px; }
.attach-row { line-height: 1.9; }
.attach-tag { margin: 0 6px; }
.template-note { margin-bottom: 8px; }
.field-note { margin: 2px 0 0; }
.month-sep { margin: 0 8px; color: #606266; }
.reduce-note { margin-bottom: 10px; }
.reduce-group { margin-bottom: 10px; }
.reduce-form { margin-top: 6px; }
.section-title { margin: 14px 0 8px; font-size: 13px; }
.history-timeline { padding-left: 4px; }
.history-tag { margin: 0 6px; }
.history-summary { color: #606266; font-size: 12px; }
</style>
