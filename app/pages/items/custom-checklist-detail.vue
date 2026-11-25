<script setup lang="ts">
// 自制检查单详情页（M1（里程碑 1，检查单）工单 07 建、08 接检查项编辑器、09 补完整生命周期）：
// 头部（编号、名称、版本、状态、编制人）＋四个页签（检查项配置、版本历史、审批记录、变更记录）＋版本下拉。
// 动作入口按状态与权限显示（服务端校验不依赖它们）：
// - 提交审批：当前版本是最新且为草稿/退回、检查单在用、持编制权限；
// - 修订：当前看的是生效版本、无在办版本（草稿/退回/审批中）、检查单在用、持编制权限；
// - 通过 / 退回：持审批权限（以版本流程快照为准，接口按快照判）且当前版本审批中；退回要填意见。
// 页签名「变更记录」而不是需求原文的「操作日志」：它展示的是业务事件，与工单 05 按需求 SYS-08
// 记录的系统操作日志是两回事，同名会让人找错地方（规格「自制检查单」一节）。
// 另有「另存为模板」（原 M1（里程碑 1，检查单）工单 10，按 process-001 移入 M2（里程碑 2，计划与执行）首单元）：
// 持 checklist.template.manage 才显示，可另存任一版本为新模板草稿。
import type {
  ChecklistDetail, ChecklistVersionItemRow, ChecklistVersionItemsResult,
} from '~~/server/utils/checklist-query-service'
import type { ChecklistEditorItem } from '~~/app/components/checklist-item-editor.vue'
import type { ChecklistEventRow, VersionsDiff } from '~~/server/utils/custom-checklist-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'
import { revisionStatusLabel } from '~/utils/checklist-labels'

useHead({ title: '自制检查单详情' })

const route = useRoute()
const auth = useAuthStore()
const canWrite = computed(() => auth.can('checklist.custom.write'))
const canApprove = computed(() => auth.can('checklist.custom.approve'))
/** 模板维护权（原 M1（里程碑 1，检查单）工单 10，按 process-001 移入 M2（里程碑 2，计划与执行）首单元）：「另存为模板」只对持权者显示；服务端校验不依赖它 */
const canManageTemplate = computed(() => auth.can('checklist.template.manage'))

const detail = ref<ChecklistDetail | null>(null)
const detailLoading = ref(true)
const loadError = ref<string | null>(null)
const selectedRevision = ref<number | null>(null)
const versionItems = ref<ChecklistVersionItemsResult | null>(null)
const itemsLoading = ref(false)
const saving = ref(false)
const activeTab = ref('items')

/** 名称（检查单级；可编辑时改它，保存写回检查单） */
const nameInput = ref('')
/** 编辑器持有的那份检查项数组（从读接口的行映射而来；保存时映射回写入形状） */
const editorItems = ref<ChecklistEditorItem[]>([])

// 版本与检查单状态的中文标签（revisionStatusLabel、checklistStatusLabel）从 app/utils/checklist-labels.ts 引入——三页共用一份（R19 兜底评审建议 3）
const revisionStatusTag = (status: string): 'success' | 'info' | 'warning' | 'danger' =>
  status === 'effective' ? 'success' : status === 'under_review' ? 'warning' : 'info'

/** 业务事件的动作标签（审批记录、变更记录两个页签共用一份） */
const EVENT_LABELS: Record<string, string> = {
  created: '新建', saved: '保存草稿', submitted: '提交审批', approved: '审批通过', returned: '审批退回',
  revision_created: '新建修订版本', disabled: '停用', enabled: '启用', deleted: '删除',
}
/** 差异类别的标签与样式（五类） */
const DIFF_LABELS: Record<string, { label: string; type: 'success' | 'danger' | 'warning' | 'primary' | 'info' }> = {
  added: { label: '新增', type: 'success' },
  removed: { label: '移除', type: 'danger' },
  changed: { label: '内容变化', type: 'warning' },
  order: { label: '顺序变化', type: 'primary' },
  unchanged: { label: '未变', type: 'info' },
}

// ---------- 详情与检查项（编辑器） ----------

/** 当前看的版本可编辑吗：版本草稿或退回＋检查单在用＋持编制权限（服务端校验不依赖它） */
const editable = computed(() => {
  if (!detail.value || !versionItems.value) return false
  if (detail.value.status !== 'active') return false
  const status = versionItems.value.version.status
  return canWrite.value && (status === 'draft' || status === 'returned')
})

/** 已引用的标准版本（编辑器据此锁定条款选择器的版本；为空表示还没引用） */
const lockedStandardVersion = computed(() => versionItems.value?.version.scope.standardVersion ?? '')

async function loadDetail() {
  detailLoading.value = true
  try {
    const res = await $fetch<ChecklistDetail>(`/api/checklists/${route.query.id}`)
    detail.value = res
    loadError.value = null
    nameInput.value = res.name
    // 默认看最新版本（草稿期的编制现场）；没有版本时清空
    selectedRevision.value = res.versions[0]?.revisionNo ?? null
    if (selectedRevision.value !== null) await loadVersionItems()
    else {
      versionItems.value = null
      editorItems.value = []
    }
    loadEvents()
  } catch (err) {
    loadError.value = errorReason(err, '检查单详情加载失败，请稍后重试')
    detail.value = null
  } finally {
    detailLoading.value = false
  }
}

/** 某个版本的检查项 → 编辑器数组（只读与可编辑共用一个编辑器组件） */
async function loadVersionItems() {
  if (!detail.value || selectedRevision.value === null) return
  itemsLoading.value = true
  try {
    const res = await $fetch<ChecklistVersionItemsResult>(
      `/api/checklists/${detail.value.id}/versions/${selectedRevision.value}/items`)
    versionItems.value = res
    editorItems.value = res.items.map((row) => toEditorItem(row))
  } catch (err) {
    ElMessage.error(errorReason(err, '检查项加载失败，请稍后重试'))
    versionItems.value = null
    editorItems.value = []
  } finally {
    itemsLoading.value = false
  }
}

/** 读接口的行 → 编辑器模型（显示字段随行带入） */
function toEditorItem(row: ChecklistVersionItemRow): ChecklistEditorItem {
  return {
    itemKey: row.itemKey,
    sourceType: row.sourceType,
    standardItemId: row.standardItemId,
    displayNo: row.displayNo,
    content: row.content ? { textEn: row.content.textEn, nature: row.content.nature, markers: row.content.markers } : null,
    requirementText: row.requirementText,
    requirementTextEn: row.requirementTextEn,
    checkInstruction: row.checkInstruction ?? '',
  }
}

/** 保存草稿：整版替换（编辑器数组映射回写入形状；新自定义项不带键，服务端分配） */
async function saveDraft() {
  if (!detail.value || selectedRevision.value === null) return
  if (!nameInput.value.trim()) {
    ElMessage.warning('请填写检查单名称')
    return
  }
  saving.value = true
  try {
    await $fetch(`/api/checklists/${detail.value.id}/versions/${selectedRevision.value}`, {
      method: 'PUT',
      body: {
        name: nameInput.value,
        items: editorItems.value.map((row) => ({
          ...(row.itemKey ? { itemKey: row.itemKey } : {}),
          sourceType: row.sourceType,
          ...(row.standardItemId !== null ? { standardItemId: row.standardItemId } : {}),
          requirementText: row.requirementText ?? null,
          requirementTextEn: row.requirementTextEn || null,
          checkInstruction: row.checkInstruction || null,
        })),
      },
    })
    ElMessage.success('草稿已保存')
    // 成功后重新取数：检查项、顺序、检查说明与保存前一致；自定义项显示编号跨保存不变（工单 08 验收第 5 条）
    await loadDetail()
  } catch (err) {
    // 服务端校验不通过：显示接口返回的原因；编辑器数组不动，已填内容不丢（工单 08 验收第 6 条）
    ElMessage.error(errorReason(err, '保存草稿失败，请稍后重试'))
  } finally {
    saving.value = false
  }
}

// ---------- 生命周期动作（提交、审批、修订；停用与启用在列表页） ----------

const submitting = ref(false)
/** 可提交：可编辑（草稿/退回＋在用＋编制权）且当前版本是最新修订号 */
const submittable = computed(() => editable.value
  && detail.value !== null
  && selectedRevision.value === detail.value.latestRevisionNo)

/** 可修订：当前看的是生效版本、检查单在用、持编制权限、且没有在办版本（草稿/退回/审批中） */
const revisable = computed(() => {
  if (!detail.value || !versionItems.value) return false
  if (detail.value.status !== 'active' || !canWrite.value) return false
  if (versionItems.value.version.status !== 'effective') return false
  return !detail.value.versions.some((v) => v.status === 'draft' || v.status === 'returned' || v.status === 'under_review')
})

/** 可审批：持审批权限（页面只管显隐；服务端按版本流程快照判）且当前版本审批中 */
const reviewable = computed(() =>
  canApprove.value && versionItems.value?.version.status === 'under_review')

async function doSubmit() {
  if (!detail.value || selectedRevision.value === null) return
  try {
    await ElMessageBox.confirm(
      `确定把第 ${selectedRevision.value} 版提交审批吗？提交后进入审批中，不能再保存修改。`,
      '提交审批',
      { type: 'info', confirmButtonText: '提交审批', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  submitting.value = true
  try {
    await $fetch(`/api/checklists/${detail.value.id}/versions/${selectedRevision.value}/submit`, { method: 'POST' })
    ElMessage.success('已提交审批')
    await loadDetail()
  } catch (err) {
    ElMessage.error(errorReason(err, '提交审批失败，请稍后重试'))
  } finally {
    submitting.value = false
  }
}

async function doRevise() {
  if (!detail.value) return
  submitting.value = true
  try {
    const res = await $fetch<{ revisionNo: number }>(`/api/checklists/${detail.value.id}/revisions`, { method: 'POST' })
    ElMessage.success(`已新建第 ${res.revisionNo} 版草稿（检查项照搬生效版本）`)
    await loadDetail()
    selectedRevision.value = res.revisionNo
  } catch (err) {
    ElMessage.error(errorReason(err, '新建修订版本失败，请稍后重试'))
  } finally {
    submitting.value = false
  }
}

const reviewing = ref(false)
const returnDialogOpen = ref(false)
const returnComment = ref('')

async function doApprove() {
  if (!detail.value || selectedRevision.value === null) return
  try {
    await ElMessageBox.confirm(
      `确定通过第 ${selectedRevision.value} 版吗？通过后该版本生效，原生效版本转历史。`,
      '审批通过',
      { type: 'info', confirmButtonText: '通过', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  reviewing.value = true
  try {
    await $fetch(`/api/checklists/${detail.value.id}/versions/${selectedRevision.value}/review`, {
      method: 'POST', body: { decision: 'approve' },
    })
    ElMessage.success('审批通过，该版本已生效')
    await loadDetail()
  } catch (err) {
    ElMessage.error(errorReason(err, '审批失败，请稍后重试'))
  } finally {
    reviewing.value = false
  }
}

function openReturnDialog() {
  returnComment.value = ''
  returnDialogOpen.value = true
}

async function doReturn() {
  if (!returnComment.value.trim()) {
    ElMessage.warning('退回必须填写意见')
    return
  }
  if (!detail.value || selectedRevision.value === null) return
  reviewing.value = true
  try {
    await $fetch(`/api/checklists/${detail.value.id}/versions/${selectedRevision.value}/review`, {
      method: 'POST', body: { decision: 'return', comment: returnComment.value },
    })
    ElMessage.success('已退回，编制人可修改后重新提交')
    returnDialogOpen.value = false
    await loadDetail()
  } catch (err) {
    ElMessage.error(errorReason(err, '退回失败，请稍后重试'))
  } finally {
    reviewing.value = false
  }
}

// ---------- 另存为模板（原 M1（里程碑 1，检查单）工单 10，按 process-001 移入 M2（里程碑 2，计划与执行）首单元） ----------

const saveAsTemplateOpen = ref(false)
const templateName = ref('')
const templateRevision = ref<number | null>(null)
const savingTemplate = ref(false)

function openSaveAsTemplate() {
  // 默认另存当前正在看的版本，可改成任一版本（票面验收：可另存任一版本）
  templateName.value = detail.value?.name ?? ''
  templateRevision.value = selectedRevision.value
  saveAsTemplateOpen.value = true
}

async function doSaveAsTemplate() {
  if (!detail.value) return
  if (!templateName.value.trim()) {
    ElMessage.warning('请填写模板名称')
    return
  }
  if (templateRevision.value === null) {
    ElMessage.warning('请选择要另存的版本')
    return
  }
  savingTemplate.value = true
  try {
    const created = await $fetch<{ templateId: number; code: string }>('/api/checklist-templates', {
      method: 'POST',
      body: {
        name: templateName.value,
        source: { type: 'checklist', id: detail.value.id, revisionNo: templateRevision.value },
      },
    })
    ElMessage.success(`已另存为模板 ${created.code}（草稿第 1 修订），到「检查单模板」页发布后可用于生成检查单`)
    saveAsTemplateOpen.value = false
  } catch (err) {
    ElMessage.error(errorReason(err, '另存为模板失败，请稍后重试'))
  } finally {
    savingTemplate.value = false
  }
}

// ---------- 业务事件（审批记录、变更记录两个页签共用一次取数） ----------

const events = ref<ChecklistEventRow[]>([])
const eventsLoading = ref(false)
async function loadEvents() {
  if (!detail.value) return
  eventsLoading.value = true
  try {
    events.value = await $fetch<ChecklistEventRow[]>(`/api/checklists/${detail.value.id}/events`)
  } catch {
    events.value = [] // 事件清单拿得到就显示，拿不到不阻塞详情
  } finally {
    eventsLoading.value = false
  }
}

/** 审批记录：提交、退回、通过 */
const approvalEvents = computed(() => events.value.filter((e) => ['submitted', 'approved', 'returned'].includes(e.action)))
/** 变更记录：新建、保存、新建修订版本、停用、启用（与工单 05 的系统操作日志分开） */
const changeEvents = computed(() => events.value.filter((e) => ['created', 'saved', 'revision_created', 'disabled', 'enabled'].includes(e.action)))

// ---------- 版本历史与差异 ----------

function viewVersion(revisionNo: number) {
  selectedRevision.value = revisionNo
  activeTab.value = 'items'
}

const diffA = ref<number | null>(null)
const diffB = ref<number | null>(null)
const diff = ref<VersionsDiff | null>(null)
const diffLoading = ref(false)

async function loadDiff() {
  if (!detail.value || diffA.value === null || diffB.value === null || diffA.value === diffB.value) {
    ElMessage.warning('请选择两个不同的版本进行比较')
    return
  }
  diffLoading.value = true
  try {
    diff.value = await $fetch<VersionsDiff>(
      `/api/checklists/${detail.value.id}/versions/${diffA.value}/diff?against=${diffB.value}`)
  } catch (err) {
    ElMessage.error(errorReason(err, '版本差异加载失败，请稍后重试'))
    diff.value = null
  } finally {
    diffLoading.value = false
  }
}

watch(selectedRevision, () => { if (detail.value) loadVersionItems() })

onMounted(() => {
  if (route.query.id) loadDetail()
})
</script>

<template>
  <div class="custom-checklist-detail">
    <div class="page-head">
      <el-button link @click="navigateTo('/items/custom-checklists')">
        <span aria-hidden="true">←</span> 返回列表
      </el-button>
    </div>

    <template v-if="detailLoading && !detail">
      <p class="muted">正在加载检查单详情…</p>
    </template>
    <el-alert v-else-if="loadError" type="error" :closable="false" :title="loadError" />
    <template v-else-if="detail">
      <!-- 头部：编号、名称、版本、状态、编制人 -->
      <div class="head-line">
        <b class="code">{{ detail.code }}</b>
        <template v-if="editable">
          <el-input v-model="nameInput" maxlength="100" show-word-limit class="name-input" placeholder="检查单名称" />
        </template>
        <span v-else class="name">{{ detail.name }}</span>
        <el-tag size="small" :type="detail.status === 'active' ? 'success' : 'info'">
          {{ checklistStatusLabel[detail.status] ?? detail.status }}
        </el-tag>
        <el-button v-if="editable" type="primary" size="small" :loading="saving" @click="saveDraft">保存草稿</el-button>
        <!-- 生命周期入口按状态与权限显示（工单 09）；服务端校验不依赖它们 -->
        <el-button v-if="submittable" type="warning" size="small" :loading="submitting" @click="doSubmit">提交审批</el-button>
        <el-button v-if="reviewable" type="success" size="small" :loading="reviewing" @click="doApprove">通过</el-button>
        <el-button v-if="reviewable" type="danger" size="small" :loading="reviewing" @click="openReturnDialog">退回</el-button>
        <el-button v-if="revisable" size="small" :loading="submitting" @click="doRevise">修订</el-button>
        <!-- 另存为模板（有模板权限才显示；服务端校验不依赖它）——可另存任一版本 -->
        <el-button v-if="canManageTemplate" size="small" @click="openSaveAsTemplate">另存为模板</el-button>
      </div>
      <p class="muted meta">
        标准版本 {{ detail.standardVersion ?? '—' }} ·
        专业 {{ detail.disciplines.join('、') || '—' }} ·
        编制人 {{ detail.createdByName ?? '—' }} ·
        建单时间 {{ formatChinaTime(detail.createdAt) }} ·
        更新时间 {{ formatChinaTime(detail.updatedAt) }}
      </p>

      <el-tabs v-model="activeTab" class="detail-tabs">
        <!-- 页签一：检查项配置（工单 07 建、08 接编辑器） -->
        <el-tab-pane label="检查项配置" name="items">
          <div class="version-line">
            <span>版本</span>
            <el-select v-model="selectedRevision" style="width: 280px">
              <el-option v-for="v in detail.versions" :key="v.revisionNo" :value="v.revisionNo"
                :label="`第 ${v.revisionNo} 版（${revisionStatusLabel[v.status] ?? v.status}，${v.itemCount} 项）`" />
            </el-select>
            <span v-if="versionItems" class="muted">
              {{ revisionStatusLabel[versionItems.version.status] ?? versionItems.version.status }} ·
              建于 {{ formatChinaTime(versionItems.version.createdAt) }}
            </span>
            <span v-if="!editable" class="muted">
              当前版本不可编辑（只有草稿或已退回版本、且检查单在用并持编制权限时可编辑）
            </span>
          </div>

          <p v-if="itemsLoading && !versionItems" class="muted">正在加载检查项…</p>
          <ChecklistItemEditor v-else v-model="editorItems" :readonly="!editable"
            :locked-standard-version="lockedStandardVersion" />
          <p v-if="versionItems" class="muted foot">
            共 {{ editorItems.length }} 项；标准项引用已发布条款（编号为条款编号），自定义项编号 CUS（自定义）-序号在保存后由系统分配、跨保存不变。
          </p>
        </el-tab-pane>

        <!-- 页签二：版本历史（工单 09）——可切版本查看、可选两个版本比较 -->
        <el-tab-pane label="版本历史" name="versions">
          <el-table :data="detail.versions" border size="small" empty-text="还没有版本">
            <el-table-column label="版本号" width="90">
              <template #default="{ row }">第 {{ (row as { revisionNo: number }).revisionNo }} 版</template>
            </el-table-column>
            <el-table-column label="状态" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="revisionStatusTag((row as { status: string }).status)">
                  {{ revisionStatusLabel[(row as { status: string }).status] ?? (row as { status: string }).status }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="编制人" width="120">
              <template #default="{ row }">{{ (row as { createdByName: string | null }).createdByName ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="提交时间" width="170">
              <template #default="{ row }">{{ formatChinaTime((row as { submittedAt: string | null }).submittedAt ?? '') || '—' }}</template>
            </el-table-column>
            <el-table-column label="生效时间" width="170">
              <template #default="{ row }">{{ formatChinaTime((row as { effectiveAt: string | null }).effectiveAt ?? '') || '—' }}</template>
            </el-table-column>
            <el-table-column prop="itemCount" label="检查项数" width="90" />
            <el-table-column label="操作" width="90">
              <template #default="{ row }">
                <el-button link type="primary"
                  @click="viewVersion((row as { revisionNo: number }).revisionNo)">查看</el-button>
              </template>
            </el-table-column>
          </el-table>

          <h4 class="diff-title">版本比较</h4>
          <div class="version-line">
            <el-select v-model="diffA" placeholder="版本 A" clearable style="width: 200px">
              <el-option v-for="v in detail.versions" :key="`a${v.revisionNo}`" :value="v.revisionNo"
                :label="`A：第 ${v.revisionNo} 版（${revisionStatusLabel[v.status] ?? v.status}）`" />
            </el-select>
            <span>与</span>
            <el-select v-model="diffB" placeholder="版本 B" clearable style="width: 200px">
              <el-option v-for="v in detail.versions" :key="`b${v.revisionNo}`" :value="v.revisionNo"
                :label="`B：第 ${v.revisionNo} 版（${revisionStatusLabel[v.status] ?? v.status}）`" />
            </el-select>
            <el-button type="primary" :loading="diffLoading" @click="loadDiff">比较</el-button>
            <span v-if="diff" class="muted">
              新增 {{ diff.counts.added }} · 移除 {{ diff.counts.removed }} · 内容变化 {{ diff.counts.changed }} ·
              顺序变化 {{ diff.counts.order }} · 未变 {{ diff.counts.unchanged }}
            </span>
          </div>
          <el-table v-if="diff" :data="diff.rows" border size="small" empty-text="两个版本没有差异">
            <el-table-column label="A 版序号" width="80">
              <template #default="{ row }">{{ (row as { indexA: number | null }).indexA ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="B 版序号" width="80">
              <template #default="{ row }">{{ (row as { indexB: number | null }).indexB ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="检查项编号" width="140">
              <template #default="{ row }">{{ (row as { displayNo: string }).displayNo }}</template>
            </el-table-column>
            <el-table-column label="来源" width="90">
              <template #default="{ row }">
                {{ (row as { sourceType: string }).sourceType === 'internal' ? '自定义' : '标准条款' }}
              </template>
            </el-table-column>
            <el-table-column label="差异" width="110">
              <template #default="{ row }">
                <el-tag size="small" :type="DIFF_LABELS[(row as { kind: string }).kind]?.type ?? 'info'">
                  {{ DIFF_LABELS[(row as { kind: string }).kind]?.label ?? (row as { kind: string }).kind }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="变化字段" min-width="160">
              <template #default="{ row }">{{ (row as { fields: string[] }).fields.join('、') || '—' }}</template>
            </el-table-column>
          </el-table>
          <p v-if="diff" class="muted foot">
            顺序变化以两侧序号对照说明（A 版第几项移到了 B 版第几项）；内容变化列出变化的字段（指向条款 / 中文正文 / 英文正文 / 检查说明）。
          </p>
        </el-tab-pane>

        <!-- 页签三：审批记录（提交、退回、通过）——内容是业务事件，不是工单 05 的系统操作日志 -->
        <el-tab-pane label="审批记录" name="approvals">
          <el-table v-if="!eventsLoading" :data="approvalEvents" border size="small" empty-text="还没有审批记录">
            <el-table-column label="动作" width="110">
              <template #default="{ row }">{{ EVENT_LABELS[(row as ChecklistEventRow).action] ?? (row as ChecklistEventRow).action }}</template>
            </el-table-column>
            <el-table-column label="修订号" width="90">
              <template #default="{ row }">{{ (row as ChecklistEventRow).revisionNo ? `第 ${(row as ChecklistEventRow).revisionNo} 版` : '—' }}</template>
            </el-table-column>
            <el-table-column label="操作人" width="120">
              <template #default="{ row }">{{ (row as ChecklistEventRow).actorName || '—' }}</template>
            </el-table-column>
            <el-table-column label="时间" width="170">
              <template #default="{ row }">{{ formatChinaTime((row as ChecklistEventRow).occurredAt) }}</template>
            </el-table-column>
            <el-table-column label="意见" min-width="220">
              <template #default="{ row }">{{ (row as ChecklistEventRow).comment || '—' }}</template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="(row as ChecklistEventRow).state === 'pending' ? 'warning' : 'info'">
                  {{ (row as ChecklistEventRow).state === 'pending' ? '待办' : '完成' }}
                </el-tag>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <!-- 页签四：变更记录（新建、保存、新建修订版本、停用、启用）——业务事件，与系统操作日志（SYS-08，工单 05）区分 -->
        <el-tab-pane label="变更记录" name="changes">
          <el-table v-if="!eventsLoading" :data="changeEvents" border size="small" empty-text="还没有变更记录">
            <el-table-column label="动作" width="130">
              <template #default="{ row }">{{ EVENT_LABELS[(row as ChecklistEventRow).action] ?? (row as ChecklistEventRow).action }}</template>
            </el-table-column>
            <el-table-column label="修订号" width="90">
              <template #default="{ row }">{{ (row as ChecklistEventRow).revisionNo ? `第 ${(row as ChecklistEventRow).revisionNo} 版` : '—' }}</template>
            </el-table-column>
            <el-table-column label="操作人" width="120">
              <template #default="{ row }">{{ (row as ChecklistEventRow).actorName || '—' }}</template>
            </el-table-column>
            <el-table-column label="时间" width="170">
              <template #default="{ row }">{{ formatChinaTime((row as ChecklistEventRow).occurredAt) }}</template>
            </el-table-column>
            <el-table-column label="说明" min-width="220">
              <template #default="{ row }">{{ (row as ChecklistEventRow).comment || '—' }}</template>
            </el-table-column>
          </el-table>
        </el-tab-pane>
      </el-tabs>

      <!-- 退回意见对话框（意见必填） -->
      <el-dialog v-model="returnDialogOpen" width="520px" title="退回" :close-on-click-modal="false">
        <el-input v-model="returnComment" type="textarea" :rows="4" maxlength="1000" show-word-limit
          placeholder="退回意见（必填）：说明需要修改的内容" />
        <template #footer>
          <el-button @click="returnDialogOpen = false">取消</el-button>
          <el-button type="danger" :loading="reviewing" @click="doReturn">退回</el-button>
        </template>
      </el-dialog>

      <!-- 另存为模板：名称＋版本（可另存任一版本，默认当前查看的版本） -->
      <el-dialog v-model="saveAsTemplateOpen" width="560px" title="另存为检查单模板" :close-on-click-modal="false">
        <el-form label-width="130px">
          <el-form-item label="模板名称" required>
            <el-input v-model="templateName" maxlength="100" show-word-limit placeholder="模板名称" />
          </el-form-item>
          <el-form-item label="另存的版本" required>
            <el-select v-model="templateRevision" style="width: 100%">
              <el-option v-for="v in detail.versions" :key="v.revisionNo" :value="v.revisionNo"
                :label="`第 ${v.revisionNo} 版（${revisionStatusLabel[v.status] ?? v.status}，${v.itemCount} 项）`" />
            </el-select>
          </el-form-item>
        </el-form>
        <p class="muted">
          所选版本的检查项（键、顺序、检查说明）照搬进新模板（编号 TP（模板）-三位序号，草稿第 1 修订）；
          模板须在「检查单模板」页发布后才能生成检查单或被计划预挂。
        </p>
        <template #footer>
          <el-button @click="saveAsTemplateOpen = false">取消</el-button>
          <el-button type="primary" :loading="savingTemplate" @click="doSaveAsTemplate">另存</el-button>
        </template>
      </el-dialog>
    </template>
  </div>
</template>

<style scoped>
.custom-checklist-detail { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.page-head { margin-bottom: 6px; }
.head-line { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.head-line .code { font-size: 16px; }
.head-line .name { color: #303133; }
.head-line .name-input { width: 320px; }
.meta { margin: 4px 0 8px; }
.muted { color: #909399; font-size: 12px; }
.detail-tabs { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.detail-tabs :deep(.el-tabs__content) { flex: 1; min-height: 0; overflow: auto; }
.version-line { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; flex-wrap: wrap; }
.diff-title { margin: 16px 0 8px; font-size: 13px; color: #303133; }
.foot { margin-top: 8px; }
</style>
