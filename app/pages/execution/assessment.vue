<script setup lang="ts">
// 评估填写页（M2（里程碑 2，计划与执行）工单 05＋07＋06＋08）：左侧检查项队列（状态点：未评估/已评估/不适用/临时项标记）、
// 右侧填写区——结论（标准来源五态、内部与临时项三态）、不适用理由、实际评估日期、评估说明、参考文件及章节、
// 审计行动、成熟度（判据展示＋人工档位＋支撑说明，判据调 M1（里程碑 1，检查单）版本检查项接口）、
// 证据附件区（工单 06：上传〔仅当前分工人、实例未锁定；图片与文档白名单、20MB（兆字节）上限；上传即锁版〕、
// 清单、预览与下载〔需 evidence.download 权限——无权限的人看到说明而非链接〕、移除〔未锁定时可移〕）、
// 问题草稿（工单 07：事实、严重度×可能性自动算等级与类别、责任部门、责任人）。
// 自动保存（防抖 2 秒，保存状态可见——EXEC-11）；保存带 updated_revision 与 checklist_version_id 做并发与
// 版本校验（EXEC-12），冲突/换版给红色提示并可一键重新载入；「填写中途关闭标签页重开内容还在」依赖服务端
// 已保存的内容（不依赖本地缓存）。顶部实例头部与版本信息（未锁版显示「当前执行版本」并可查看版本清单）。
// 工单 07 激活：提交入口（缺项清单可定位跳转）、提交历史对比抽屉、组长复核（通过/退回）。
// 工单 08 激活：头部「导出离线文件」（JSON（JavaScript 对象表示法）附件下载）与「回传离线文件」向导
// （选文件 → 预览清单 → 确认应用；需 offline.transfer 权限且实例可编辑——无权限/只读时不显示入口）。
import type { AssessmentItemView, ExecutionDetailView, MaturityRecord } from '~~/server/utils/execution-service'
import { natureLabel } from '~/utils/standard-labels'
import type { EvidenceView } from '~~/server/utils/evidence-service'
import type { ChecklistVersionItemRow, ChecklistVersionItemsResult, ChecklistVersionSummary } from '~~/server/utils/checklist-query-service'
import type { OrgNode, UserProfile } from '~~/server/utils/user-service'
import type { SubmissionCheck } from '~~/server/utils/submission-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime, todayInChina } from '~/utils/china-time'

const auth = useAuthStore()
/** 下载与预览权（evidence.download——D16；无权的人看到说明而非链接，服务端仍会校验） */
const canDownload = computed(() => auth.can('evidence.download'))

useHead({ title: '检查单评估填写' })

const route = useRoute()
const executionId = computed(() => Number(route.query.id))
const CONCLUSION_OPTIONS_STANDARD = [
  { value: 'documented_implemented', label: '已文件化且已实施' },
  { value: 'documented_only', label: '仅文件化未实施' },
  { value: 'implemented_only', label: '已实施未文件化' },
  { value: 'neither', label: '均未落实' },
  { value: 'not_applicable', label: '不适用' },
]
const CONCLUSION_OPTIONS_INTERNAL = [
  { value: 'conforming', label: '符合' },
  { value: 'nonconforming', label: '不符合' },
  { value: 'not_applicable', label: '不适用' },
]
const MATURITY_TIERS = ['Established', 'Mature', 'Leading']
// 条款性质标签复用 standard-labels 先例（R21（第 21 轮）兜底收拢——原先自抄的第五份词表与条款库页叫法不一致）

const detail = ref<ExecutionDetailView | null>(null)
const loading = ref(true)
const loadError = ref<string | null>(null)
const reloadHint = ref<string | null>(null) // 并发冲突/换版的红色提示（带「重新载入」按钮）

// ---------- 加载与再加载 ----------
async function load() {
  if (!Number.isInteger(executionId.value) || executionId.value <= 0) {
    loadError.value = '缺少执行实例标识（id 参数）'
    loading.value = false
    return
  }
  try {
    detail.value = await $fetch<ExecutionDetailView>(`/api/executions/${executionId.value}`)
    loadError.value = null
    await loadVersionItems()
    if (selectedKey.value) hydrateForm()
    else selectFirst()
  } catch (err) {
    loadError.value = errorReason(err, '实例详情加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}
onMounted(() => load())

// 版本清单（版本清单对话框用）与该版本的检查项（成熟度判据展示用）
const versionsOpen = ref(false)
const versions = ref<ChecklistVersionSummary[]>([])
async function openVersions() {
  try {
    const res = await $fetch<{ items: ChecklistVersionSummary[] }>(`/api/checklists/${detail.value?.checklist.id}/versions`)
    versions.value = res.items
    versionsOpen.value = true
  } catch (err) {
    ElMessage.error(errorReason(err, '版本清单加载失败，请稍后重试'))
  }
}
const versionItems = ref<Map<string, ChecklistVersionItemRow>>(new Map())
/** 当前检查项在检查单版本里的标准内容（指导材料、ISM（IOSA 标准手册）审计员行动、成熟度判据）；自定义/临时项为空 */
const selectedContent = computed(() => (selected.value ? versionItems.value.get(selected.value.itemKey)?.content ?? null : null))
/** 带成熟度判据的条款（[MA]）才显示判据与档位（EXEC-17） */
const hasMaturity = computed(() => !!selectedContent.value && (selectedContent.value.criteria.length > 0 || !!selectedContent.value.maturityDesired))
/** 标准审计行动清单（勾选写入本条审计行动） */
const standardActions = computed(() => selectedContent.value?.actions ?? [])
function toggleStandardAction(action: string, checked: boolean) {
  const list = form.value.actions
  const at = list.indexOf(action)
  if (checked && at < 0) list.push(action)
  else if (!checked && at >= 0) list.splice(at, 1)
  onEdit()
}
async function loadVersionItems() {
  const d = detail.value
  if (!d) return
  try {
    const res = await $fetch<ChecklistVersionItemsResult>(`/api/checklists/${d.checklist.id}/versions/${d.version.revisionNo}/items`)
    versionItems.value = new Map(res.items.map((i) => [i.itemKey, i]))
  } catch {
    versionItems.value = new Map() // 判据取不到时成熟度面板只显示人工档位与支撑说明（不伪造判据）
  }
}

// ---------- 左侧检查项队列 ----------
const selectedKey = ref<string | null>(null)
const selected = computed(() => detail.value?.items.find((i) => i.itemKey === selectedKey.value) ?? null)
function selectFirst() {
  selectedKey.value = detail.value?.items[0]?.itemKey ?? null
  hydrateForm()
}
async function selectItem(key: string) {
  if (key === selectedKey.value) return
  await flushSave() // 切换前把未保存的改动先落库（自动保存防抖的兜底）
  selectedKey.value = key
  hydrateForm()
}
const dotOf = (item: AssessmentItemView): { text: string; type: 'info' | 'success' | 'warning' | 'primary' } => {
  if (item.sourceType === 'temporary') return { text: '临时项', type: 'primary' }
  if (item.conclusion === null) return { text: '未评估', type: 'info' }
  if (item.conclusion === 'not_applicable') return { text: '不适用', type: 'warning' }
  return { text: '已评估', type: 'success' }
}

// ---------- 右侧填写表单（本地编辑状态；保存时整体提交） ----------
interface ItemForm {
  conclusion: string | null
  notApplicableReason: string
  assessedOn: string
  comment: string
  referenceDocuments: string[]
  actions: string[]
  maturity: { tier: string | null; note: string | null }
  draftIssue: { fact: string; severity: number | null; likelihood: number | null; departmentId: number | null; responsiblePersonId: number | null }
}
const form = ref<ItemForm>(emptyForm())
function emptyForm(): ItemForm {
  return {
    conclusion: null,
    notApplicableReason: '',
    assessedOn: todayInChina(),
    comment: '',
    referenceDocuments: [],
    actions: [],
    maturity: { tier: null, note: '' },
    draftIssue: { fact: '', severity: null, likelihood: null, departmentId: null, responsiblePersonId: null },
  }
}
function hydrateForm() {
  const item = selected.value
  if (!item) {
    form.value = emptyForm()
    return
  }
  form.value = {
    conclusion: item.conclusion,
    notApplicableReason: item.notApplicableReason ?? '',
    // 未填过日期的项默认给「今天」（可改——实际评估日期不以提交日冒充，填写的当天即评估日；只读项不代填）
    assessedOn: item.assessedOn ?? (item.canEdit ? todayInChina() : ''),
    comment: item.comment ?? '',
    referenceDocuments: [...item.referenceDocuments],
    actions: [...item.actions],
    maturity: { tier: item.maturity?.tier ?? null, note: item.maturity?.note ?? '' },
    draftIssue: {
      fact: item.draftIssue?.fact ?? '',
      severity: item.draftIssue?.severity ?? null,
      likelihood: item.draftIssue?.likelihood ?? null,
      departmentId: item.draftIssue?.departmentId ?? null,
      responsiblePersonId: item.draftIssue?.responsiblePersonId ?? null,
    },
  }
  dirty.value = false
}

const dirty = ref(false)
function onEdit() {
  dirty.value = true
  scheduleSave()
}

/** 与服务端同口径的「不符合」判定（标准项三态非全落实、内部与临时项 nonconforming）——表单即时联动的本地版 */
function isProblemConclusionForm(sourceType: string, conclusion: string | null): boolean {
  if (!conclusion) return false
  return sourceType === 'standard'
    ? conclusion === 'documented_only' || conclusion === 'implemented_only' || conclusion === 'neither'
    : conclusion === 'nonconforming'
}

// ---------- 自动保存（EXEC-11：防抖 2 秒，保存状态可见） ----------
const saveState = ref<'idle' | 'dirty' | 'saving' | 'saved' | 'failed'>('idle')
const saveMessage = ref<string | null>(null)
let saveTimer: ReturnType<typeof setTimeout> | null = null

function scheduleSave() {
  saveState.value = 'dirty'
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => flushSave(), 2000)
}

async function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  const item = selected.value
  if (!item || !item.canEdit || !dirty.value) return
  saveState.value = 'saving'
  saveMessage.value = null
  try {
    const saved = await $fetch<AssessmentItemView>(`/api/executions/${executionId.value}/assessments/${encodeURIComponent(item.itemKey)}`, {
      method: 'PATCH',
      body: {
        updatedRevision: item.updatedRevision,
        checklistVersionId: detail.value?.version.id,
        conclusion: form.value.conclusion,
        notApplicableReason: form.value.notApplicableReason || null,
        assessedOn: form.value.assessedOn || null,
        comment: form.value.comment || null,
        referenceDocuments: form.value.referenceDocuments,
        actions: form.value.actions,
        maturity: { tier: form.value.maturity.tier, note: form.value.maturity.note || null },
        draftIssue: {
          fact: form.value.draftIssue.fact || null,
          severity: form.value.draftIssue.severity,
          likelihood: form.value.draftIssue.likelihood,
          departmentId: form.value.draftIssue.departmentId,
          responsiblePersonId: form.value.draftIssue.responsiblePersonId,
        },
      },
    })
    applySavedItem(saved)
    dirty.value = false
    saveState.value = 'saved'
    saveMessage.value = `已自动保存 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`
  } catch (err) {
    saveState.value = 'failed'
    saveMessage.value = errorReason(err, '自动保存失败，请重试')
  }
}

/** 把保存响应（读回的检查项视图）并回详情列表（含草稿问题的最新状态） */
function applySavedItem(saved: AssessmentItemView) {
  const d = detail.value
  if (!d) return
  const index = d.items.findIndex((i) => i.itemKey === saved.itemKey)
  if (index >= 0) d.items[index] = { ...saved, canEdit: saved.assigneeId === d.viewer.userId }
}

async function reloadAfterConflict() {
  reloadHint.value = null
  await load()
}

// ---------- 参考文件与审计行动（清单编辑） ----------
function addListRow(list: string[]) {
  list.push('')
  onEdit()
}
function removeListRow(list: string[], index: number) {
  list.splice(index, 1)
  onEdit()
}

// ---------- 问题草稿候选（责任部门＝组织；责任人＝名册审计员） ----------
const orgOptions = ref<{ id: number; name: string }[]>([])
const auditorOptions = ref<UserProfile[]>([])
onMounted(async () => {
  try {
    const res = await $fetch<{ items: OrgNode[] }>('/api/roster/organizations')
    const flat: { id: number; name: string }[] = []
    const walk = (nodes: OrgNode[]) => { for (const n of nodes) { flat.push({ id: n.id, name: n.name }); walk(n.children) } }
    walk(res.items)
    orgOptions.value = flat
  } catch { /* 候选取不到时不拦填写（保存草稿时服务端仍校验） */ }
  try {
    const res = await $fetch<{ items: UserProfile[] }>('/api/roster/auditors')
    auditorOptions.value = res.items
  } catch { /* 同上 */ }
})
const auditorName = (id: number | null) => auditorOptions.value.find((u) => u.id === id)?.displayName ?? (id !== null ? `用户 ${id}` : '')
const orgName = (id: number | null) => orgOptions.value.find((o) => o.id === id)?.name ?? (id !== null ? `组织 ${id}` : '')
const RISK_LEVEL_NAMES: Record<number, string> = { 1: '一级', 2: '二级', 3: '三级', 4: '四级' }
const riskLevelText = (item: AssessmentItemView) =>
  item.draftIssue?.automaticRiskLevel ? RISK_LEVEL_NAMES[item.draftIssue.automaticRiskLevel] ?? `${item.draftIssue.automaticRiskLevel} 级` : '—'
const CATEGORY_TEXT: Record<string, string> = { finding: '发现项', observation: '观察项' }

// ---------- 改派分工（负责人/组长） ----------
const reassigning = ref(false)
async function reassign(item: AssessmentItemView, userId: number) {
  if (!userId || userId === item.assigneeId) return
  reassigning.value = true
  try {
    await $fetch(`/api/executions/${executionId.value}/assignments`, { method: 'POST', body: { itemKey: item.itemKey, userId } })
    ElMessage.success(`已把「${item.displayNo}」的分工改派给 ${detail.value?.members.find((m) => m.userId === userId)?.displayName ?? userId}`)
    await load()
  } catch (err) {
    ElMessage.error(errorReason(err, '改派失败'))
  } finally {
    reassigning.value = false
  }
}

// ---------- 证据附件（工单 06：上传、清单、预览与下载、移除） ----------
const evidenceList = ref<EvidenceView[]>([])
const evidenceLoading = ref(false)
const evidenceUploading = ref(false)
const evidenceInput = ref<HTMLInputElement | null>(null)

/** 切换检查项时载入该项的证据清单（读接口只要登录） */
async function loadEvidence() {
  const key = selectedKey.value
  if (!key || !Number.isInteger(executionId.value)) {
    evidenceList.value = []
    return
  }
  evidenceLoading.value = true
  try {
    evidenceList.value = await $fetch<EvidenceView[]>(
      `/api/executions/${executionId.value}/assessments/${encodeURIComponent(key)}/evidence`)
  } catch {
    evidenceList.value = [] // 清单读不到不拦填写（如实例不存在）；文件本体的受控在下载接口
  } finally {
    evidenceLoading.value = false
  }
}
watch(selectedKey, () => { void loadEvidence() })

function onEvidenceFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  void uploadEvidenceFile(file)
  input.value = '' // 允许再次选择同一文件
}

async function uploadEvidenceFile(file: File) {
  const item = selected.value
  if (!item) return
  const fd = new FormData()
  fd.append('file', file, file.name)
  evidenceUploading.value = true
  try {
    const saved = await $fetch<EvidenceView>(
      `/api/executions/${executionId.value}/assessments/${encodeURIComponent(item.itemKey)}/evidence`,
      { method: 'POST', body: fd })
    ElMessage.success(`证据「${saved.fileName}」已上传（上传成功即视为实质填写并锁版）`)
    await loadEvidence()
    // 上传可能触发锁版（首次实质填写）与状态变化（not_started → filling）：静默刷新头部，不重置填写表单
    try {
      const fresh = await $fetch<ExecutionDetailView>(`/api/executions/${executionId.value}`)
      const d = detail.value
      if (d) {
        d.status = fresh.status
        d.statusLabel = fresh.statusLabel
        d.versionLocked = fresh.versionLocked
        d.firstFilledAt = fresh.firstFilledAt
        d.events = fresh.events
      }
    } catch { /* 头部刷新失败不拦（下次载入会取到） */ }
  } catch (err) {
    ElMessage.error(errorReason(err, '证据上传失败，请稍后重试'))
  } finally {
    evidenceUploading.value = false
  }
}

async function removeEvidenceRow(row: EvidenceView) {
  try {
    await ElMessageBox.confirm(`确定移除证据「${row.fileName}」的关联吗？文件本体与元数据会保留（不物理删除）。`, '移除证据关联',
      { type: 'warning', confirmButtonText: '移除', cancelButtonText: '取消' })
  } catch {
    return
  }
  try {
    await $fetch(`/api/executions/${executionId.value}/evidence/${row.fileLinkId}`, { method: 'DELETE' })
    ElMessage.success('证据关联已移除')
    await loadEvidence()
  } catch (err) {
    ElMessage.error(errorReason(err, '移除失败，请稍后重试'))
  }
}

/** 预览（图片内联——浏览器原生预览）与下载（附件）；走同一接口，disposition（内容处置）查询参数区分。
 *  需要 evidence.download 权限（无权的人看到说明而非链接；服务端仍会校验） */
const evidenceUrlOf = (row: EvidenceView, disposition: 'inline' | 'attachment') =>
  `/api/evidence/${row.fileId}?disposition=${disposition}`
function openEvidencePreview(row: EvidenceView) {
  window.open(evidenceUrlOf(row, 'inline'), '_blank')
}
function downloadEvidence(row: EvidenceView) {
  const a = document.createElement('a')
  a.href = evidenceUrlOf(row, 'attachment')
  a.rel = 'noopener'
  a.click()
}
/** 大小的可读显示（字节 → KB（千字节）/MB（兆字节）） */
function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B（字节）`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB（千字节）`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB（兆字节）`
}

// ---------- 追加临时检查项（EXEC-18） ----------
const appendOpen = ref(false)
const appendForm = reactive({ requirementText: '', requirementTextEn: '', checkInstruction: '', appendReason: '' })
const appending = ref(false)
function openAppend() {
  appendForm.requirementText = ''
  appendForm.requirementTextEn = ''
  appendForm.checkInstruction = ''
  appendForm.appendReason = ''
  appendOpen.value = true
}
async function doAppend() {
  appending.value = true
  try {
    const created = await $fetch<AssessmentItemView>(`/api/executions/${executionId.value}/assessments`, { method: 'POST', body: { ...appendForm } })
    ElMessage.success(`已追加临时检查项 ${created.displayNo}（键 ${created.itemKey}）`)
    appendOpen.value = false
    await load()
    selectedKey.value = created.itemKey
    hydrateForm()
  } catch (err) {
    ElMessage.error(errorReason(err, '追加临时检查项失败'))
  } finally {
    appending.value = false
  }
}

// ---------- 提交（工单 07：预检缺项可定位跳转） ----------
const submitCheck = ref<SubmissionCheck | null>(null)
const submitDialogOpen = ref(false)
const submitting = ref(false)
const submitResult = ref<{ submissionNo: number; registeredIssues: { number: string; displayNo: string }[] } | null>(null)

async function startSubmit() {
  try {
    const check = await $fetch<SubmissionCheck>(`/api/executions/${executionId.value}/submit-check`)
    submitCheck.value = check
    if (check.instanceProblem) {
      ElMessage.warning(check.instanceProblem)
      return
    }
    submitDialogOpen.value = true
  } catch (err) {
    ElMessage.error(errorReason(err, '提交预检失败'))
  }
}
function jumpToGap(itemKey: string) {
  submitDialogOpen.value = false
  selectedKey.value = itemKey
  hydrateForm()
}
async function doSubmit() {
  submitting.value = true
  try {
    const res = await $fetch<{ submissionNo: number; registeredIssues: { number: string; itemKey: string; displayNo: string }[] }>(
      `/api/executions/${executionId.value}/submit`, { method: 'POST' })
    submitResult.value = res // 提交成功后保持对话框打开：展示入账编号（提交时正式入账、编号沿用派生）
  } catch (err) {
    ElMessage.error(errorReason(err, '提交失败'))
    try {
      submitCheck.value = await $fetch<SubmissionCheck>(`/api/executions/${executionId.value}/submit-check`)
    } catch { /* 保持原清单 */ }
  } finally {
    submitting.value = false
  }
}

// ---------- 复核（组长视角——EXEC-20） ----------
const reviewOpen = ref(false)
const reviewDecision = ref<'approve' | 'return'>('approve')
const reviewComment = ref('')
const reviewing = ref(false)
function openReview() {
  reviewDecision.value = 'approve'
  reviewComment.value = ''
  reviewOpen.value = true
}
async function doReview() {
  reviewing.value = true
  try {
    await $fetch(`/api/executions/${executionId.value}/review`, {
      method: 'POST',
      body: { decision: reviewDecision.value, comment: reviewComment.value || undefined },
    })
    ElMessage.success(reviewDecision.value === 'approve' ? '复核通过：评估与问题来源已锁定' : '已退回补充：负责人会收到待办')
    reviewOpen.value = false
    await load()
  } catch (err) {
    ElMessage.error(errorReason(err, '复核失败'))
  } finally {
    reviewing.value = false
  }
}

// ---------- 提交历史抽屉（EXEC-14） ----------
const historyOpen = ref(false)

// ---------- 离线导出与回传（工单 08，D14/D15） ----------
/** 离线往返权限（offline.transfer——无权限的人不显示入口，服务端仍会校验） */
const canOffline = computed(() => auth.can('offline.transfer'))
const offlineReturnOpen = ref(false)

/** 导出离线文件：GET 返回 JSON（JavaScript 对象表示法）附件（每次导出一行新导出记录） */
function exportOffline() {
  const a = document.createElement('a')
  a.href = `/api/executions/${executionId.value}/offline/export`
  a.rel = 'noopener'
  a.click()
  ElMessage.success('离线文件已开始下载（导出不锁版；导出记录已留痕）')
}

/** 回传成功后刷新详情（在线记录已变化） */
async function onOfflineApplied() {
  ElMessage.success('离线回传已应用：在线记录已更新')
  await load()
}

const statusTag = computed(() => {
  const map: Record<string, 'primary' | 'warning' | 'danger' | 'success' | 'info'> = {
    not_started: 'primary', filling: 'warning', submitted: 'success', returned: 'danger', approved: 'success', withdrawn: 'info',
  }
  return map[detail.value?.status ?? ''] ?? 'info'
})
const statusText = computed(() => detail.value?.statusLabel ?? '')
const assessedCount = computed(() => (detail.value?.items ?? []).filter((i) => i.conclusion !== null).length)
</script>

<template>
  <div class="assessment-page">
    <!-- 工作台/通知中心直达进入时的回程条（无 returnUrl 参数时不渲染——M4（里程碑 4，报告）工单 07，PORTAL-04） -->
    <PortalReturnBar />
    <p v-if="loading" class="muted">正在加载实例…</p>
    <el-alert v-else-if="loadError" type="error" :closable="false" :title="loadError" />
    <template v-else-if="detail">
      <!-- 实例头部 -->
      <div class="head card">
        <div class="head-main">
          <h2>{{ detail.checklist.code }} {{ detail.checklist.name }}</h2>
          <el-tag size="small" :type="statusTag">{{ statusText }}</el-tag>
          <el-tag size="small" type="info">第 {{ detail.version.revisionNo }} 版</el-tag>
          <el-tag v-if="detail.versionLocked" size="small" type="success">已锁版</el-tag>
          <el-tag v-else-if="detail.newerVersionAvailable" size="small" type="warning">有更新生效版本（已自动换到最新）</el-tag>
          <el-tag v-else size="small" type="success">当前执行版本</el-tag>
        </div>
        <div class="head-meta">
          <span>任务 {{ detail.taskCode }} · {{ detail.unitName }} · {{ detail.auditType }}</span>
          <span>负责人 {{ detail.ownerName ?? '—' }} · 计划执行日 {{ detail.scheduledDate ?? '—' }}</span>
          <span>进度：已评估 {{ assessedCount }} / {{ detail.items.length }} 项</span>
          <el-button link type="primary" @click="openVersions">查看版本清单</el-button>
        </div>
        <div class="head-actions">
          <el-button v-if="detail.viewer.canSubmit" type="primary" size="small" @click="startSubmit">提交检查单</el-button>
          <el-button v-if="detail.viewer.canReview" type="warning" size="small" @click="openReview">复核（通过/退回）</el-button>
          <el-button v-if="detail.viewer.canAppendTemporary" size="small" @click="openAppend">追加临时检查项</el-button>
          <el-button size="small" @click="historyOpen = true">提交历史（{{ detail.submissionCount }}）</el-button>
          <template v-if="canOffline && detail.editable">
            <el-button size="small" @click="exportOffline">导出离线文件</el-button>
            <el-button size="small" @click="offlineReturnOpen = true">回传离线文件</el-button>
          </template>
        </div>
        <el-alert v-if="detail.status === 'returned'" type="warning" :closable="false" class="returned-tip"
          title="这张检查单被退回补充：完成数保留，请补齐后重新提交（first_submitted_at 不变，重提不重复计数）。" />
        <el-alert v-if="detail.versionLocked && detail.newerVersionAvailable" type="info" :closable="false" class="locked-tip"
          title="检查单已有更新的生效版本，但本实例已锁版（首次实质填写后沿用旧版），不自动换版。" />
        <el-alert v-if="reloadHint" type="error" :closable="false" class="conflict-tip">
          <template #title>
            {{ reloadHint }}
            <el-button link type="primary" @click="reloadAfterConflict">重新载入</el-button>
          </template>
        </el-alert>
      </div>

      <div class="body">
        <!-- 左侧检查项队列 -->
        <div class="items card">
          <h3>检查项（{{ detail.items.length }}）</h3>
          <ul class="item-list">
            <li v-for="item in detail.items" :key="item.itemKey" class="item-row"
              :class="{ selected: item.itemKey === selectedKey, temporary: item.sourceType === 'temporary' }"
              @click="selectItem(item.itemKey)">
              <span class="dot" :class="dotOf(item).type" />
              <span class="no">{{ item.displayNo }}</span>
              <span class="assignee">{{ item.assigneeName ?? '—' }}</span>
            </li>
          </ul>
        </div>

        <!-- 右侧填写区 -->
        <div v-if="selected" class="editor card">
          <div class="editor-head">
            <h3>{{ selected.displayNo }}
              <el-tag v-if="selected.sourceType === 'temporary'" size="small" type="primary">临时项</el-tag>
              <el-tag v-else-if="selected.sourceType === 'standard'" size="small" :type="selected.source.nature === 'S' ? 'danger' : 'info'">
                {{ natureLabel(selected.source.nature ?? null) }}
              </el-tag>
              <el-tag v-else size="small" type="info">内部项</el-tag>
            </h3>
            <span class="muted">分工人 {{ selected.assigneeName ?? '—' }}（{{ selected.canEdit ? '可编辑' : '只读：不是这一项的分工人或实例已只读' }}）</span>
            <el-select v-if="detail.viewer.canReassign" :model-value="selected.assigneeId" size="small" style="width: 150px"
              :disabled="reassigning" @change="(value: number) => reassign(selected!, value)">
              <el-option v-for="m in detail.members" :key="m.userId" :value="m.userId" :label="`改派给 ${m.displayName}`" />
            </el-select>
          </div>

          <!-- 来源内容（读实例快照） -->
          <div class="source">
            <template v-if="selected.sourceType === 'standard'">
              <StandardText class="source-text" :text="selected.source.textEn" />
              <p v-if="selected.source.textZh" class="source-text zh">{{ selected.source.textZh }}</p>
              <p v-if="selected.source.checkInstruction" class="muted">检查说明：{{ selected.source.checkInstruction }}</p>
            </template>
            <template v-else>
              <p class="source-text">{{ selected.source.requirementText }}</p>
              <p v-if="selected.source.requirementTextEn" class="source-text en">{{ selected.source.requirementTextEn }}</p>
              <p v-if="selected.source.checkInstruction" class="muted">检查说明：{{ selected.source.checkInstruction }}</p>
              <p v-if="selected.sourceType === 'temporary'" class="muted">追加理由：{{ selected.appendReason }}（追加人 {{ selected.appendedByName ?? '—' }}）</p>
            </template>
            <!-- 指导材料（原型「查看英文原文与指导材料」）：标准原文的一部分，内嵌表按行列还原（StandardText） -->
            <el-collapse v-if="selectedContent?.guidance" class="guidance">
              <el-collapse-item title="指导材料（Guidance）" name="g">
                <StandardText :text="selectedContent.guidance" />
              </el-collapse-item>
            </el-collapse>
            <!-- 成熟度判据只在带判据的条款上显示（EXEC-17）；没有判据的条款不显示空的「期望结果：—」 -->
            <div v-if="hasMaturity" class="maturity-criteria">
              <p class="muted">期望结果：{{ versionItems.get(selected.itemKey)!.content!.maturityDesired ?? '—' }}</p>
              <p class="muted">适用性考虑：{{ versionItems.get(selected.itemKey)!.content!.maturitySuitability ?? '—' }}</p>
              <div v-for="tier in (versionItems.get(selected.itemKey)!.content!.criteria ?? [])" :key="`${tier.tierLevel}-${tier.seq}`" class="criterion">
                <el-tag size="small" type="info">{{ tier.tierLevel }} · {{ tier.seq }}</el-tag>
                <span class="criterion-text">{{ tier.text }}</span>
              </div>
            </div>
          </div>

          <!-- 填写表单 -->
          <el-form label-width="110px" class="fill-form" :disabled="!selected.canEdit">
            <el-form-item label="结论">
              <el-select v-model="form.conclusion" :placeholder="selected.sourceType === 'standard' ? '标准来源五态' : '内部/临时项三态'"
                style="width: 220px" @change="onEdit">
                <el-option v-for="opt in (selected.sourceType === 'standard' ? CONCLUSION_OPTIONS_STANDARD : CONCLUSION_OPTIONS_INTERNAL)"
                  :key="opt.value" :value="opt.value" :label="opt.label" />
              </el-select>
            </el-form-item>
            <el-form-item v-if="form.conclusion === 'not_applicable'" label="不适用理由" required>
              <el-input v-model="form.notApplicableReason" type="textarea" :rows="2" placeholder="结论为「不适用」时必填（EXEC-06）" @input="onEdit" />
            </el-form-item>
            <el-form-item label="实际评估日期" required>
              <el-date-picker v-model="form.assessedOn" type="date" value-format="YYYY-MM-DD" placeholder="填写当天评估的日期（不以提交日冒充）"
                style="width: 180px" @change="onEdit" />
            </el-form-item>
            <el-form-item label="评估说明">
              <el-input v-model="form.comment" type="textarea" :rows="3" placeholder="现场情况的说明（自动保存）" @input="onEdit" />
            </el-form-item>
            <el-form-item label="参考文件及章节">
              <div class="list-editor">
                <div v-for="(row, index) in form.referenceDocuments" :key="index" class="list-row">
                  <el-input v-model="form.referenceDocuments[index]" placeholder="文件名与章节（如 ORG（组织）手册 1.2.3）" @input="onEdit" />
                  <el-button link type="danger" @click="removeListRow(form.referenceDocuments, index)">删除</el-button>
                </div>
                <el-button size="small" link type="primary" @click="addListRow(form.referenceDocuments)">添加参考文件</el-button>
              </div>
            </el-form-item>
            <el-form-item label="审计行动">
              <div class="list-editor">
                <!-- 标准条款的 ISM（IOSA 标准手册）审计员行动清单（EXEC-10：逐项记录实际执行的行动，不因结论符合自动认定）：
                     勾选即把该行动原文记入本条的审计行动，取消勾选即移除；清单外的行动仍可在下方自由添加 -->
                <div v-if="standardActions.length" class="std-actions">
                  <p class="muted">标准审计行动（勾选本次实际执行的）：</p>
                  <el-checkbox v-for="(act, i) in standardActions" :key="i" :model-value="form.actions.includes(act)"
                    class="std-action" @change="(v: boolean | string | number) => toggleStandardAction(act, !!v)">{{ act }}</el-checkbox>
                </div>
                <div v-for="(row, index) in form.actions" v-show="!standardActions.includes(row)" :key="index" class="list-row">
                  <el-input v-model="form.actions[index]" placeholder="现场采取或建议的行动" @input="onEdit" />
                  <el-button link type="danger" @click="removeListRow(form.actions, index)">删除</el-button>
                </div>
                <el-button size="small" link type="primary" @click="addListRow(form.actions)">添加行动</el-button>
              </div>
            </el-form-item>
            <el-form-item v-if="selected.sourceType === 'standard' && (hasMaturity || form.maturity.tier)" label="成熟度">
              <div class="maturity-panel">
                <el-select v-model="form.maturity.tier" clearable placeholder="人工确认档位（判据仅辅助判断，不自动定档）"
                  style="width: 220px" @change="onEdit">
                  <el-option v-for="tier in MATURITY_TIERS" :key="tier" :value="tier" :label="tier" />
                </el-select>
                <el-input v-model="form.maturity.note" type="textarea" :rows="2" placeholder="支撑说明（对照判据的人工判断依据）" @input="onEdit" />
              </div>
            </el-form-item>
          </el-form>

          <!-- 证据附件（工单 06：上传即锁版；清单；预览与下载按 evidence.download 权限显示；未锁定可移除） -->
          <div class="evidence">
            <h4>证据附件（EXEC-13）</h4>
            <p v-if="evidenceLoading" class="muted">正在加载证据清单…</p>
            <el-table v-else-if="evidenceList.length" :data="evidenceList" border size="small" class="evidence-table">
              <el-table-column label="文件名" min-width="200" show-overflow-tooltip>
                <template #default="{ row }">{{ (row as EvidenceView).fileName }}</template>
              </el-table-column>
              <el-table-column label="类型" min-width="130" show-overflow-tooltip>
                <template #default="{ row }">{{ (row as EvidenceView).mediaTypeLabel }}</template>
              </el-table-column>
              <el-table-column label="大小" width="90">
                <template #default="{ row }">{{ sizeText((row as EvidenceView).byteSize) }}</template>
              </el-table-column>
              <el-table-column label="上传人" width="100">
                <template #default="{ row }">{{ (row as EvidenceView).uploadedByName ?? '—' }}</template>
              </el-table-column>
              <el-table-column label="上传时间" width="150">
                <template #default="{ row }">{{ formatChinaTime((row as EvidenceView).uploadedAt) }}</template>
              </el-table-column>
              <el-table-column label="操作" width="190" fixed="right">
                <template #default="{ row }">
                  <template v-if="canDownload">
                    <el-button link type="primary" @click="openEvidencePreview(row as EvidenceView)">预览</el-button>
                    <el-button link type="primary" @click="downloadEvidence(row as EvidenceView)">下载</el-button>
                  </template>
                  <el-button v-if="selected!.canEdit" link type="danger" @click="removeEvidenceRow(row as EvidenceView)">移除</el-button>
                </template>
              </el-table-column>
            </el-table>
            <p v-else class="muted">还没有证据附件。</p>
            <p v-if="!canDownload" class="muted evidence-note">
              你没有「下载与预览证据附件」权限（evidence.download）：能看到清单，预览与下载入口不显示（服务端同样校验）。
            </p>
            <div v-if="selected.canEdit" class="evidence-actions">
              <input ref="evidenceInput" type="file" class="evidence-input" @change="onEvidenceFile">
              <el-button size="small" type="primary" :loading="evidenceUploading" @click="evidenceInput?.click()">上传证据</el-button>
              <span class="muted">图片（PNG（便携式网络图形）、JPG（联合图像专家组格式）等）与文档（PDF（便携文档格式）、Office（办公软件格式）文档等），单文件不超过 20MB（兆字节）；上传成功即视为实质填写并锁版（D8）。</span>
            </div>
            <p v-else class="muted evidence-note">
              {{ detail.editable ? '证据上传仅限该检查项的当前分工人。' : '实例已只读（已提交/已复核），不能再上传或移除证据（退回补充后可再传）。' }}
            </p>
          </div>

          <!-- 问题草稿（工单 07：结论为「不符合」时——标准项的仅文件化/仅实施/均未落实、内部与临时项的不符合） -->
          <div v-if="selected.problem || isProblemConclusionForm(selected.sourceType, form.conclusion)" class="draft-issue">
            <h4>问题草稿（保存不符合结论时自动派生——编号在派生时分配、提交时正式入账沿用）</h4>
            <p v-if="selected.draftIssue" class="muted">
              草稿编号 {{ selected.draftIssue.number }}
              <el-tag size="small" :type="selected.draftIssue.registered ? 'success' : 'warning'">
                {{ selected.draftIssue.registered ? '已正式入账' : '草稿' }}
              </el-tag>
              <template v-if="selected.draftIssue.category"> · 自动类别 {{ CATEGORY_TEXT[selected.draftIssue.category] ?? selected.draftIssue.category }}</template>
              <template v-if="selected.draftIssue.riskValue !== null"> · 风险 {{ selected.draftIssue.riskValue }}（{{ riskLevelText(selected) }}）</template>
              <template v-if="selected.draftIssue.registered">（已入账的资料提交后不再随评估修改）</template>
            </p>
            <p v-else class="muted">还没有派生：填上实际评估日期后下一次自动保存即派生（编号随之分配）。</p>
            <el-form label-width="110px" class="fill-form" :disabled="!selected.canEdit || selected.draftIssue?.registered">
              <el-form-item label="事实">
                <el-input v-model="form.draftIssue.fact" type="textarea" :rows="2" placeholder="不符合的事实描述（入账必填）" @input="onEdit" />
              </el-form-item>
              <el-form-item label="严重度×可能性">
                <div class="risk-row">
                  <el-select v-model="form.draftIssue.severity" clearable placeholder="严重度 1—5" style="width: 140px" @change="onEdit">
                    <el-option v-for="n in [1, 2, 3, 4, 5]" :key="n" :value="n" :label="`严重度 ${n}`" />
                  </el-select>
                  <span class="muted">×</span>
                  <el-select v-model="form.draftIssue.likelihood" clearable placeholder="可能性 1—5" style="width: 140px" @change="onEdit">
                    <el-option v-for="n in [1, 2, 3, 4, 5]" :key="n" :value="n" :label="`可能性 ${n}`" />
                  </el-select>
                  <span class="muted">＝ {{ form.draftIssue.severity && form.draftIssue.likelihood ? form.draftIssue.severity * form.draftIssue.likelihood : '—' }}（等级与类别保存后自动计算）</span>
                </div>
              </el-form-item>
              <el-form-item label="责任部门">
                <el-select v-model="form.draftIssue.departmentId" filterable clearable placeholder="唯一责任部门（domain-002）" style="width: 240px" @change="onEdit">
                  <el-option v-for="o in orgOptions" :key="o.id" :value="o.id" :label="o.name" />
                </el-select>
                <span v-if="form.draftIssue.departmentId && !orgOptions.some((o) => o.id === form.draftIssue.departmentId)" class="muted">{{ orgName(form.draftIssue.departmentId) }}</span>
              </el-form-item>
              <el-form-item label="责任人">
                <el-select v-model="form.draftIssue.responsiblePersonId" filterable clearable placeholder="责任人" style="width: 240px" @change="onEdit">
                  <el-option v-for="u in auditorOptions" :key="u.id" :value="u.id" :label="u.displayName" />
                </el-select>
                <span v-if="form.draftIssue.responsiblePersonId && !auditorOptions.some((u) => u.id === form.draftIssue.responsiblePersonId)" class="muted">{{ auditorName(form.draftIssue.responsiblePersonId) }}</span>
              </el-form-item>
            </el-form>
          </div>
        </div>
        <div v-else class="editor card muted">还没有检查项。</div>
      </div>

      <!-- 自动保存状态条（EXEC-11：保存成功/失败可见） -->
      <div class="save-bar" :class="saveState">
        <template v-if="saveState === 'saving'">正在保存…</template>
        <template v-else-if="saveState === 'dirty'">有未保存的修改（2 秒后自动保存）</template>
        <template v-else-if="saveState === 'saved'">{{ saveMessage }}</template>
        <template v-else-if="saveState === 'failed'">
          {{ saveMessage }}
          <el-button link type="primary" @click="flushSave">重试</el-button>
        </template>
        <template v-else>自动保存已开启（改动 2 秒后自动提交；关闭标签页前内容已在服务端）</template>
      </div>
    </template>

    <!-- 版本清单对话框 -->
    <el-dialog v-model="versionsOpen" title="检查单版本清单" width="640px">
      <el-table :data="versions" border size="small">
        <el-table-column label="修订" width="70">
          <template #default="{ row }">第 {{ (row as ChecklistVersionSummary).revisionNo }} 版</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="(row as ChecklistVersionSummary).status === 'effective' ? 'success' : 'info'">
              {{ (row as ChecklistVersionSummary).status === 'effective' ? '生效' : (row as ChecklistVersionSummary).status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="检查项数" width="90">
          <template #default="{ row }">{{ (row as ChecklistVersionSummary).itemCount }}</template>
        </el-table-column>
        <el-table-column label="生效时间" min-width="160">
          <template #default="{ row }">{{ (row as ChecklistVersionSummary).effectiveAt ?? '—' }}</template>
        </el-table-column>
      </el-table>
      <p class="muted">当前执行版本：第 {{ detail?.version.revisionNo }} 版{{ detail?.versionLocked ? '（已锁版沿用）' : '（未锁版——下次加载自动换到最新生效版本）' }}</p>
    </el-dialog>

    <!-- 追加临时检查项对话框 -->
    <el-dialog v-model="appendOpen" title="追加临时检查项（EXEC-18）" width="560px" :close-on-click-modal="false">
      <el-form label-width="110px">
        <el-form-item label="检查要求" required>
          <el-input v-model="appendForm.requirementText" type="textarea" :rows="2" placeholder="现场临时追加的检查要求（中文）" />
        </el-form-item>
        <el-form-item label="英文要求">
          <el-input v-model="appendForm.requirementTextEn" type="textarea" :rows="2" placeholder="可空" />
        </el-form-item>
        <el-form-item label="检查说明">
          <el-input v-model="appendForm.checkInstruction" placeholder="可空" />
        </el-form-item>
        <el-form-item label="追加理由" required>
          <el-input v-model="appendForm.appendReason" type="textarea" :rows="2" placeholder="为什么临时追加（必填，追加人自动记录）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="appendOpen = false">取消</el-button>
        <el-button type="primary" :loading="appending" @click="doAppend">追加</el-button>
      </template>
    </el-dialog>

    <!-- 提交对话框：缺项清单可定位跳转 / 确认提交（工单 07） -->
    <el-dialog v-model="submitDialogOpen" title="提交检查单" width="640px" :close-on-click-modal="false">
      <template v-if="submitResult">
        <el-result icon="success" title="提交成功" :sub-title="`第 ${submitResult.submissionNo} 次提交已冻结快照并转「待复核」`">
          <template #extra>
            <div v-if="submitResult.registeredIssues.length" class="registered">
              <p>本次不符合项的问题已正式入账（编号沿用派生时的分配，M3（里程碑 3，整改闭环）起办理确认单）：</p>
              <p v-for="issue in submitResult.registeredIssues" :key="issue.number" class="issue-line">
                <el-tag size="small" type="success">{{ issue.number }}</el-tag> {{ issue.displayNo }}
              </p>
            </div>
            <div v-else class="muted">本次没有不符合项，未入账问题。</div>
          </template>
        </el-result>
      </template>
      <template v-else>
        <el-alert v-if="(submitCheck?.gaps ?? []).length" type="warning" :closable="false"
          :title="`还有 ${submitCheck!.gaps.length} 处缺项，暂不能提交（点击条目可跳到对应检查项补齐）`" />
        <el-table v-if="(submitCheck?.gaps ?? []).length" :data="submitCheck!.gaps" border size="small" class="gap-table">
          <el-table-column label="检查项" width="110">
            <template #default="{ row }">{{ (row as { displayNo: string }).displayNo }}</template>
          </el-table-column>
          <el-table-column label="缺什么" min-width="220">
            <template #default="{ row }">{{ (row as { problem: string }).problem }}</template>
          </el-table-column>
          <el-table-column label="操作" width="90" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="jumpToGap((row as { itemKey: string }).itemKey)">去补齐</el-button>
            </template>
          </el-table-column>
        </el-table>
        <template v-else>
          <p>全部检查项都有结论、实际评估日期与齐全的问题资料，可以提交。</p>
          <p class="muted">提交后：实例转「已提交待复核」、任务组长收到复核待办；不符合项的问题正式入账（沿用派生时的编号）；首次提交计入完成数（退回不扣减、重提不重复）。</p>
        </template>
      </template>
      <template #footer>
        <el-button @click="submitDialogOpen = false">{{ submitResult ? '关闭' : '取消' }}</el-button>
        <el-button v-if="!submitResult && !(submitCheck?.gaps ?? []).length" type="primary" :loading="submitting" @click="doSubmit">确定提交</el-button>
      </template>
    </el-dialog>

    <!-- 复核对话框（组长视角） -->
    <el-dialog v-model="reviewOpen" title="复核提交" width="520px" :close-on-click-modal="false">
      <el-radio-group v-model="reviewDecision">
        <el-radio-button value="approve">通过（锁定）</el-radio-button>
        <el-radio-button value="return">退回补充</el-radio-button>
      </el-radio-group>
      <el-input v-model="reviewComment" type="textarea" :rows="3" class="review-comment"
        :placeholder="reviewDecision === 'return' ? '退回必须填写意见（负责人据此补充）' : '复核意见（可空）'" />
      <template #footer>
        <el-button @click="reviewOpen = false">取消</el-button>
        <el-button type="primary" :loading="reviewing" @click="doReview">确定</el-button>
      </template>
    </el-dialog>

    <!-- 提交历史与对比（EXEC-14） -->
    <ExecutionSubmissions v-model="historyOpen" :execution-id="executionId" :detail="detail" />

    <!-- 回传离线文件向导（工单 08：选文件 → 预览清单 → 确认应用） -->
    <ExecutionOfflineReturn v-model="offlineReturnOpen" :execution-id="executionId" @applied="onOfflineApplied" />
  </div>
</template>

<style scoped>
.assessment-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; gap: 10px; }
.card { border: 1px solid var(--el-border-color-lighter); border-radius: 6px; padding: 12px; background: #fff; }
.head-main { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.head-main h2 { margin: 0; font-size: 16px; }
.head-meta { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 6px; color: #909399; font-size: 12px; }
.head-actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.returned-tip, .locked-tip, .conflict-tip { margin-top: 10px; }
.body { display: flex; gap: 10px; align-items: flex-start; }
.items { width: 300px; flex: none; max-height: 640px; overflow: auto; }
.items h3, .editor h3 { margin: 0 0 8px; font-size: 14px; }
.item-list { list-style: none; margin: 0; padding: 0; }
.item-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 4px; cursor: pointer; }
.item-row:hover { background: var(--audit-nav-hover); }
.item-row.selected { background: #e6f1f8; }
.item-row.temporary .no { color: #006da6; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.dot.info { background: #c0c4cc; }
.dot.success { background: #67c23a; }
.dot.warning { background: #e6a23c; }
.dot.primary { background: #006da6; }
.no { font-weight: 600; font-size: 13px; }
.assignee { margin-left: auto; color: #909399; font-size: 12px; }
.editor { flex: 1; min-width: 0; }
.editor-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.editor-head h3 { margin: 0; display: flex; align-items: center; gap: 8px; }
.source { border-left: 3px solid #dce6f0; padding: 6px 10px; margin: 10px 0; background: #f7fafc; }
.source-text { margin: 4px 0; font-size: 13px; line-height: 1.6; }
.source-text.en, .source-text.zh { color: #606266; }
.maturity-criteria { margin-top: 8px; display: flex; flex-direction: column; gap: 4px; }
.criterion { display: flex; align-items: flex-start; gap: 6px; }
.criterion-text { font-size: 12px; color: #606266; }
.fill-form { margin-top: 10px; }
.list-editor { width: 100%; display: flex; flex-direction: column; gap: 6px; }
.list-editor { width: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.list-row { display: flex; gap: 8px; width: 100%; }
.maturity-panel { width: 100%; display: flex; flex-direction: column; gap: 8px; }
.draft-issue { border-top: 1px dashed var(--el-border-color); margin-top: 12px; padding-top: 10px; }
.draft-issue h4 { margin: 0 0 6px; font-size: 13px; }
.evidence { border-top: 1px dashed var(--el-border-color); margin-top: 12px; padding-top: 10px; }
.evidence h4 { margin: 0 0 6px; font-size: 13px; }
.evidence-table { margin-bottom: 8px; }
.evidence-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 6px; }
.evidence-input { display: none; }
.evidence-note { margin: 6px 0 0; }
.risk-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.save-bar { position: sticky; bottom: 0; padding: 8px 12px; border-radius: 6px; font-size: 12px; background: #f4f8fb; color: #606266; border: 1px solid var(--el-border-color-lighter); }
.save-bar.failed { background: #fef0f0; color: #c45656; border-color: #f3c3c3; }
.save-bar.saved { background: #f0f9eb; color: #67c23a; border-color: #cfe8b8; }
.muted { color: #909399; font-size: 12px; }
.gap-table { margin-top: 10px; }
.registered { text-align: left; }
.issue-line { margin: 4px 0; }
.review-comment { margin-top: 12px; }
.guidance { margin: 6px 0 4px; }
.std-actions { margin-bottom: 6px; }
.std-actions .std-action { display: flex; height: auto; margin: 2px 0; white-space: normal; align-items: flex-start; line-height: 1.5; }
.std-actions :deep(.el-checkbox__label) { white-space: normal; font-size: 12px; }
</style>
