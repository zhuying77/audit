<script setup lang="ts">
// 检查单模板页（原 M1（里程碑 1，检查单）工单 10、11，按 process-001 移入 M2（里程碑 2，计划与执行）首单元）：
// 筛选条（关键词）＋表格（编号、名称、最新修订号与状态、已发布修订、检查项数、创建人、创建时间、发布时间）
// ＋行内动作（查看、编辑、发布、编辑新修订、停用、复制、生成检查单、导出）＋顶部「新建模板」「导入模板」。
// 编辑在抽屉里做，复用工单 08 的检查项编辑器组件（ChecklistItemEditor）。
// 页头写明模板与有效检查单的区别（票面验收）：模板不能直接下发执行，须先生成检查单并审批生效。
// 受控操作按权限显示（新建、编辑、发布、停用、复制、导入导出需 checklist.template.manage；
// 生成检查单需 checklist.custom.write——从模板生成是在新建检查单）；服务端校验不依赖按钮显隐。
import type { TemplateListRow, TemplateRevisionDetail } from '~~/server/utils/checklist-template-service'
import type { ChecklistEditorItem } from '~~/app/components/checklist-item-editor.vue'
import type { ChecklistDetail, ChecklistListRow } from '~~/server/utils/checklist-query-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'
import { revisionStatusLabel } from '~/utils/checklist-labels'

useHead({ title: '检查单模板' })

const auth = useAuthStore()
/** 模板维护权（新建、编辑、发布、停用、复制、导入导出）；服务端校验不依赖按钮显隐 */
const canManage = computed(() => auth.can('checklist.template.manage'))
/** 生成检查单的编制权（规格「按人授权」：从模板生成检查单要的是 checklist.custom.write，不是模板权限） */
const canInstantiate = computed(() => auth.can('checklist.custom.write'))

const rows = ref<TemplateListRow[]>([])
const total = ref(0)
const loading = ref(true)
const loadError = ref<string | null>(null)
const searchInput = ref('')
const appliedQuery = ref('')

/** 模板修订状态的中文标签（schema 的状态词表：draft/published/historical/inactive） */
const TEMPLATE_STATUS: Record<string, { label: string; type: 'success' | 'info' | 'warning' | 'danger' }> = {
  draft: { label: '草稿', type: 'warning' },
  published: { label: '已发布', type: 'success' },
  historical: { label: '历史', type: 'info' },
  inactive: { label: '已停用', type: 'danger' },
}
const statusLabel = (status: string) => TEMPLATE_STATUS[status]?.label ?? status
const statusTag = (status: string) => TEMPLATE_STATUS[status]?.type ?? 'info'

function buildQuery(): string {
  const qp = new URLSearchParams()
  if (appliedQuery.value) qp.set('q', appliedQuery.value)
  return qp.toString()
}

/** 请求序号：连续切换筛选时，先发出、后返回的响应不能盖掉后一次筛选的结果 */
let loadSeq = 0
async function loadRows() {
  const seq = ++loadSeq
  loading.value = true
  try {
    const res = await $fetch<{ total: number; items: TemplateListRow[] }>(`/api/checklist-templates?${buildQuery()}`)
    if (seq !== loadSeq) return
    rows.value = res.items
    total.value = res.total
    loadError.value = null
  } catch (err) {
    if (seq === loadSeq) loadError.value = errorReason(err, '模板列表加载失败，请稍后重试')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function applySearch() {
  appliedQuery.value = searchInput.value.trim()
  loadRows()
}

onMounted(loadRows)

/** 行的可动作性（与服务端校验同口径的页面判断）：编码是否已停用（最新修订是 inactive 即整编码停用） */
const isCodeDisabled = (row: TemplateListRow) => row.latestRevisionStatus === 'inactive'
/** 可编辑：最新修订是草稿且编码未停用 */
const isEditable = (row: TemplateListRow) => row.latestRevisionStatus === 'draft'
/** 可发布：最新修订是草稿 */
const isPublishable = (row: TemplateListRow) => row.latestRevisionStatus === 'draft'
/** 可编辑新修订：有已发布修订、没有草稿修订、编码未停用（「编辑已发布模板」＝以它为底新建草稿修订） */
const canStartNewRevision = (row: TemplateListRow) =>
  row.publishedRevisionId !== null && row.latestRevisionStatus !== 'draft' && !isCodeDisabled(row)
/** 可停用：有已发布修订或草稿修订 */
const isDisableable = (row: TemplateListRow) =>
  row.publishedRevisionId !== null || row.latestRevisionStatus === 'draft'

// ---------- 抽屉（查看 / 编辑草稿） ----------

const drawerOpen = ref(false)
const detail = ref<TemplateRevisionDetail | null>(null)
const detailLoading = ref(false)
/** 抽屉是否可编辑：打开的修订是草稿且持模板维护权 */
const drawerEditable = computed(() => detail.value?.status === 'draft' && canManage.value)
const nameInput = ref('')
const editorItems = ref<ChecklistEditorItem[]>([])
const saving = ref(false)
const publishing = ref(false)

/** 按修订标识打开抽屉（加载详情并映射进编辑器） */
async function openDrawerById(target: number) {
  drawerOpen.value = true
  detailLoading.value = true
  detail.value = null
  try {
    const res = await $fetch<TemplateRevisionDetail>(`/api/checklist-templates/${target}`)
    detail.value = res
    nameInput.value = res.name
    editorItems.value = res.items.map(toEditorItem)
  } catch (err) {
    ElMessage.error(errorReason(err, '模板详情加载失败，请稍后重试'))
    drawerOpen.value = false
  } finally {
    detailLoading.value = false
  }
}

/** 行内入口：默认打开最新修订，可指定打开别的修订（如已发布修订——只读查看） */
function openDrawer(row: TemplateListRow, revisionId?: number) {
  openDrawerById(revisionId ?? row.id)
}

/** 读接口的行 → 编辑器模型（显示字段随行带入，与自制检查单详情页同一映射） */
function toEditorItem(row: TemplateRevisionDetail['items'][number]): ChecklistEditorItem {
  return {
    itemKey: row.itemKey,
    sourceType: row.sourceType,
    standardItemId: row.standardItemId,
    displayNo: row.displayNo,
    content: row.textEn !== null ? { textEn: row.textEn, nature: row.nature ?? '', markers: row.markers } : null,
    requirementText: row.requirementText,
    requirementTextEn: row.requirementTextEn,
    checkInstruction: row.checkInstruction ?? '',
  }
}

/** 保存草稿：名称＋整版检查项（编辑器数组映射回写入形状；新自定义项不带键，服务端分配） */
async function saveDraft() {
  if (!detail.value) return
  if (!nameInput.value.trim()) {
    ElMessage.warning('请填写模板名称')
    return
  }
  saving.value = true
  try {
    await $fetch(`/api/checklist-templates/${detail.value.id}`, {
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
    ElMessage.success('模板草稿已保存')
    await openDrawerById(detail.value.id)
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存模板草稿失败，请稍后重试'))
  } finally {
    saving.value = false
  }
}

/** 发布当前抽屉里的草稿修订（同编码原发布修订转历史） */
async function publishCurrent() {
  if (!detail.value) return
  try {
    await ElMessageBox.confirm(
      `确定发布 ${detail.value.code} 第 ${detail.value.revisionNo} 修订吗？同编码原发布修订将转为历史。`,
      '发布模板',
      { type: 'info', confirmButtonText: '发布', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  publishing.value = true
  try {
    await $fetch(`/api/checklist-templates/${detail.value.id}/publish`, { method: 'POST' })
    ElMessage.success(`模板 ${detail.value.code} 第 ${detail.value.revisionNo} 修订已发布`)
    drawerOpen.value = false
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '发布失败，请稍后重试'))
  } finally {
    publishing.value = false
  }
}

// ---------- 行内动作 ----------

async function publishRow(row: TemplateListRow) {
  try {
    await ElMessageBox.confirm(
      `确定发布 ${row.code} 第 ${row.latestRevisionNo} 修订吗？同编码原发布修订将转为历史。`,
      '发布模板',
      { type: 'info', confirmButtonText: '发布', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await $fetch(`/api/checklist-templates/${row.id}/publish`, { method: 'POST' })
    ElMessage.success(`模板 ${row.code} 第 ${row.latestRevisionNo} 修订已发布`)
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '发布失败，请稍后重试'))
  }
}

/** 「编辑已发布模板」＝以已发布修订为底、同一编码下新建草稿修订（修订号加一） */
async function startNewRevision(row: TemplateListRow) {
  try {
    const created = await $fetch<{ templateId: number; code: string; revisionNo: number }>(
      '/api/checklist-templates', {
        method: 'POST',
        body: {
          name: row.name,
          source: { type: 'template', id: row.id },
          asNewRevision: true,
        },
      })
    ElMessage.success(`已基于第 ${row.publishedRevisionNo} 修订新建第 ${created.revisionNo} 修订草稿`)
    await loadRows()
    openDrawerById(created.templateId)
  } catch (err) {
    ElMessage.error(errorReason(err, '新建修订失败，请稍后重试'))
  }
}

async function disableRow(row: TemplateListRow) {
  let reason = ''
  try {
    const result = await ElMessageBox.prompt(
      `停用模板 ${row.code}（${row.name}）：该编码下已发布与草稿修订一并转为停用，停用后不能再编辑、发布、生成检查单。`,
      '停用模板',
      { type: 'warning', confirmButtonText: '停用', cancelButtonText: '取消',
        inputPlaceholder: '原因（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '原因必填') },
    )
    reason = result.value ?? ''
  } catch {
    return
  }
  try {
    await $fetch(`/api/checklist-templates/${row.id}/disable`, { method: 'POST', body: { reason } })
    ElMessage.success(`模板 ${row.code} 已停用`)
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '停用失败，请稍后重试'))
  }
}

/** 复制模板：新编码、修订号 1（不给修订号取已发布修订，没有取最新修订） */
async function doCreateCopy(row: TemplateListRow) {
  try {
    const created = await $fetch<{ templateId: number; code: string }>('/api/checklist-templates', {
      method: 'POST',
      body: { name: `${row.name}（复制）`, source: { type: 'template', id: row.id } },
    })
    ElMessage.success(`已复制为模板 ${created.code}（草稿第 1 修订）`)
    await loadRows()
    openDrawerById(created.templateId)
  } catch (err) {
    ElMessage.error(errorReason(err, '复制模板失败，请稍后重试'))
  }
}

// ---------- 新建模板对话框（空白 / 从自制检查单另存 / 复制模板） ----------

const createOpen = ref(false)
const creating = ref(false)
const createForm = reactive({
  name: '',
  sourceType: 'blank' as 'blank' | 'checklist' | 'template',
  checklistId: null as number | null,
  revisionNo: null as number | null,
  templateId: null as number | null,
})
/** 从自制检查单另存的来源候选与所选检查单的版本清单 */
const checklistOptions = ref<ChecklistListRow[]>([])
const sourceVersions = ref<ChecklistDetail['versions']>([])
const templateOptions = ref<TemplateListRow[]>([])
const sourceLoading = ref(false)

function openCreate() {
  createForm.name = ''
  createForm.sourceType = 'blank'
  createForm.checklistId = null
  createForm.revisionNo = null
  createForm.templateId = null
  createOpen.value = true
}

async function loadChecklistOptions() {
  sourceLoading.value = true
  try {
    const res = await $fetch<{ items: ChecklistListRow[] }>('/api/checklists?kind=custom_standard&size=100')
    checklistOptions.value = res.items
  } catch (err) {
    ElMessage.error(errorReason(err, '自制检查单清单加载失败，请稍后重试'))
  } finally {
    sourceLoading.value = false
  }
}

async function loadTemplateOptions() {
  sourceLoading.value = true
  try {
    const res = await $fetch<{ items: TemplateListRow[] }>('/api/checklist-templates?size=100')
    templateOptions.value = res.items
  } catch (err) {
    ElMessage.error(errorReason(err, '模板清单加载失败，请稍后重试'))
  } finally {
    sourceLoading.value = false
  }
}

watch(() => createForm.sourceType, (type, before) => {
  if (type === before) return
  createForm.revisionNo = null
  if (type === 'checklist') loadChecklistOptions()
  if (type === 'template') loadTemplateOptions()
})

/** 选中来源检查单后取它的版本清单（可另存任一版本） */
watch(() => createForm.checklistId, async (id, before) => {
  createForm.revisionNo = null
  if (id === before || id === null) {
    sourceVersions.value = []
    return
  }
  try {
    const detail = await $fetch<ChecklistDetail>(`/api/checklists/${id}`)
    sourceVersions.value = detail.versions
  } catch (err) {
    ElMessage.error(errorReason(err, '来源检查单的版本清单加载失败'))
    sourceVersions.value = []

  }
})

async function doCreate() {
  if (!createForm.name.trim()) {
    ElMessage.warning('请填写模板名称')
    return
  }
  if (createForm.sourceType === 'checklist' && createForm.checklistId === null) {
    ElMessage.warning('请选择要另存为模板的自制检查单')
    return
  }
  if (createForm.sourceType === 'template' && createForm.templateId === null) {
    ElMessage.warning('请选择要复制的模板')
    return
  }
  creating.value = true
  try {
    const created = await $fetch<{ templateId: number; code: string }>('/api/checklist-templates', {
      method: 'POST',
      body: {
        name: createForm.name,
        source: createForm.sourceType === 'blank'
          ? null
          : createForm.sourceType === 'checklist'
            ? { type: 'checklist', id: createForm.checklistId, ...(createForm.revisionNo !== null ? { revisionNo: createForm.revisionNo } : {}) }
            : { type: 'template', id: createForm.templateId },
      },
    })
    ElMessage.success(`模板 ${created.code} 已创建（草稿第 1 修订）`)
    createOpen.value = false
    await loadRows()
    openDrawerById(created.templateId)
  } catch (err) {
    ElMessage.error(errorReason(err, '新建模板失败，请稍后重试'))
  } finally {
    creating.value = false
  }
}

// ---------- 生成检查单（只有已发布修订可用；成功后跳到该自制检查单的详情页） ----------

const instantiateOpen = ref(false)
const instantiateRow = ref<TemplateListRow | null>(null)
const instantiateName = ref('')
const instantiating = ref(false)

function openInstantiate(row: TemplateListRow) {
  instantiateRow.value = row
  instantiateName.value = `${row.name}（生成）`
  instantiateOpen.value = true
}

async function doInstantiate() {
  if (!instantiateRow.value?.publishedRevisionId) return
  if (!instantiateName.value.trim()) {
    ElMessage.warning('请填写生成的检查单名称')
    return
  }
  instantiating.value = true
  try {
    const created = await $fetch<{ checklistId: number; code: string }>(
      `/api/checklist-templates/${instantiateRow.value.publishedRevisionId}/instantiate`, {
        method: 'POST',
        body: { name: instantiateName.value },
      })
    ElMessage.success(`已从模板生成检查单 ${created.code}（草稿第 1 版），提交审批生效后方可用于审计`)
    instantiateOpen.value = false
    navigateTo(`/items/custom-checklist-detail?id=${created.checklistId}`)
  } catch (err) {
    ElMessage.error(errorReason(err, '生成检查单失败，请稍后重试'))
  } finally {
    instantiating.value = false
  }
}

// ---------- 导入模板（页面读取文件后提交，文件不入存档，D20） ----------

const importInput = ref<HTMLInputElement | null>(null)
const importing = ref(false)

function triggerImport() {
  importInput.value?.click()
}

async function onImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 允许连续导入同一个文件
  if (!file) return
  if (!file.name.toLowerCase().endsWith('.json')) {
    ElMessage.warning('只接收 .json（JavaScript 对象表示法）文件')
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(await file.text())
  } catch {
    ElMessage.error('文件不是合法的 JSON（JavaScript 对象表示法），无法导入')
    return
  }
  importing.value = true
  try {
    const created = await $fetch<{ code: string; itemCount: number }>('/api/checklist-templates/import', {
      method: 'POST',
      body: parsed as Record<string, unknown>,
    })
    ElMessage.success(`模板 ${created.code} 已导入（草稿第 1 修订，${created.itemCount} 项）`)
    await loadRows()
  } catch (err) {
    // 服务端校验不通过：显示汇总原因与逐条清单（请求错误的 data 是整个响应体，清单在其中的 data.errors）
    const reason = errorReason(err, '导入失败，请稍后重试')
    const errors = (err as { data?: { data?: { errors?: string[] } } })?.data?.data?.errors
    ElMessage.error({ message: errors?.length ? `${reason}：\n${errors.join('\n')}` : reason, duration: 8000 })
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <div class="checklist-templates">
    <h2>检查单模板</h2>
    <!-- 页头说明：模板与有效检查单的区别（票面验收：写明模板不能直接下发执行） -->
    <el-alert type="info" :closable="false" class="head-note"
      title="模板是可复用的检查项集合，不能直接下发执行。"
      description="要用于审计，须先从已发布模板生成检查单，生成的检查单再经编制、提交审批生效后才成为有效检查单；生成之后修改模板不影响已生成的检查单。计划预挂可直接挂已发布模板（M2（里程碑 2，计划与执行）），下发前转为检查单。" />

    <div class="filterbar">
      <div class="field">
        <label>关键词</label>
        <el-input v-model="searchInput" placeholder="编号 / 名称关键词" style="width: 220px" clearable
          @keyup.enter="applySearch" @clear="applySearch" />
      </div>
      <el-button type="primary" @click="applySearch">查询</el-button>
      <span class="push muted">{{ loading ? '正在加载…' : `共 ${total} 个模板` }}</span>
      <template v-if="canManage">
        <el-button type="primary" class="create-btn" @click="openCreate">新建模板</el-button>
        <el-button :loading="importing" @click="triggerImport">导入模板</el-button>
        <input ref="importInput" type="file" accept=".json,application/json" class="hidden-file" @change="onImportFile">
      </template>
      <span v-else class="muted">维护模板（新建、编辑、发布、停用、复制、导入导出）需质量审计管理人员权限；生成检查单需审计员或质量审计管理人员权限。</span>
    </div>

    <div class="table-pane">
      <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
      <el-table v-else :data="rows" border size="small" height="100%" empty-text="当前条件下没有检查单模板">
        <el-table-column label="序号" width="60" type="index" />
        <el-table-column label="模板编号" width="110">
          <template #default="{ row }">{{ (row as TemplateListRow).code }}</template>
        </el-table-column>
        <el-table-column label="模板名称" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as TemplateListRow).name }}</template>
        </el-table-column>
        <el-table-column label="最新修订及状态" width="150">
          <template #default="{ row }">
            第 {{ (row as TemplateListRow).latestRevisionNo }} 修订
            <el-tag size="small" :type="statusTag((row as TemplateListRow).latestRevisionStatus)">
              {{ statusLabel((row as TemplateListRow).latestRevisionStatus) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="已发布修订" width="100">
          <template #default="{ row }">
            {{ (row as TemplateListRow).publishedRevisionNo ? `第 ${(row as TemplateListRow).publishedRevisionNo} 修订` : '—' }}
          </template>
        </el-table-column>
        <el-table-column prop="itemCount" label="检查项数" width="90" />
        <el-table-column label="创建人" width="110">
          <template #default="{ row }">{{ (row as TemplateListRow).createdByName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="创建时间" width="160">
          <template #default="{ row }">{{ formatChinaTime((row as TemplateListRow).createdAt) }}</template>
        </el-table-column>
        <el-table-column label="发布时间" width="160">
          <template #default="{ row }">{{ formatChinaTime((row as TemplateListRow).publishedAt ?? '') || '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="300" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDrawer(row as TemplateListRow)">查看</el-button>
            <el-button v-if="canManage && isEditable(row as TemplateListRow)" link type="primary"
              @click="openDrawer(row as TemplateListRow)">编辑</el-button>
            <el-button v-if="canManage && isPublishable(row as TemplateListRow)" link type="success"
              @click="publishRow(row as TemplateListRow)">发布</el-button>
            <el-button v-if="canManage && canStartNewRevision(row as TemplateListRow)" link type="primary"
              @click="startNewRevision(row as TemplateListRow)">编辑新修订</el-button>
            <el-button v-if="canManage && isDisableable(row as TemplateListRow) && !isCodeDisabled(row as TemplateListRow)"
              link type="warning" @click="disableRow(row as TemplateListRow)">停用</el-button>
            <el-button v-if="canManage" link type="primary"
              @click="doCreateCopy(row as TemplateListRow)">复制</el-button>
            <el-button v-if="canInstantiate && (row as TemplateListRow).publishedRevisionId" link type="primary"
              @click="openInstantiate(row as TemplateListRow)">生成检查单</el-button>
            <a v-if="canManage" class="export-link"
              :href="`/api/checklist-templates/${(row as TemplateListRow).publishedRevisionId ?? (row as TemplateListRow).id}/export`"
              download>导出</a>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 查看 / 编辑抽屉：名称、只读的适用范围、检查项编辑器（复用工单 08 的组件）、保存草稿与发布。
         带标题栏（右上角有关闭按钮）——不设 with-header=false：那样会连关闭叉一起拿掉，抽屉就没法用鼠标关了 -->
    <el-drawer v-model="drawerOpen" size="72%" :close-on-click-modal="false"
      :title="detail ? `${detail.code} · ${drawerEditable ? '编辑模板草稿' : '查看模板'}` : '检查单模板'">
      <div class="drawer-body">
        <p v-if="detailLoading" class="muted">正在加载模板详情…</p>
        <template v-else-if="detail">
          <div class="drawer-head">
            <b class="code">{{ detail.code }}</b>
            <template v-if="drawerEditable">
              <el-input v-model="nameInput" maxlength="100" show-word-limit class="name-input" placeholder="模板名称" />
            </template>
            <span v-else class="name">{{ detail.name }}</span>
            <el-tag size="small" :type="statusTag(detail.status)">{{ statusLabel(detail.status) }}</el-tag>
            <span class="muted">第 {{ detail.revisionNo }} 修订</span>
            <el-button v-if="drawerEditable" type="primary" size="small" :loading="saving" @click="saveDraft">保存草稿</el-button>
            <el-button v-if="drawerEditable" type="success" size="small" :loading="publishing" @click="publishCurrent">发布</el-button>
          </div>
          <p class="muted meta">
            适用范围（由检查项推出，只读）：标准版本 {{ detail.scope.standardVersionCode ?? '—' }} ·
            专业 {{ detail.scope.disciplineCodes?.join('、') || '—' }} ·
            创建人 {{ detail.createdByName ?? '—' }} ·
            创建时间 {{ formatChinaTime(detail.createdAt) }}
            <template v-if="detail.publishedAt"> · 发布时间 {{ formatChinaTime(detail.publishedAt) }}</template>
          </p>
          <p v-if="!drawerEditable" class="muted">
            当前修订不可编辑（只有草稿修订可以编辑；已发布模板的修改走列表行的「编辑新修订」）。
          </p>
          <ChecklistItemEditor v-model="editorItems" :readonly="!drawerEditable"
            :locked-standard-version="detail.scope.standardVersionCode ?? ''" />
          <p class="muted foot">共 {{ editorItems.length }} 项；模板不能直接下发执行，须先生成检查单并审批生效。</p>
        </template>
      </div>
    </el-drawer>

    <!-- 新建模板：名称＋来源（空白 / 从自制检查单另存 / 复制模板） -->
    <el-dialog v-model="createOpen" title="新建检查单模板" width="600px" :close-on-click-modal="false">
      <el-form label-width="150px">
        <el-form-item label="模板名称" required>
          <el-input v-model="createForm.name" maxlength="100" show-word-limit placeholder="如：组织管理专项检查模板" />
        </el-form-item>
        <el-form-item label="来源">
          <el-radio-group v-model="createForm.sourceType">
            <el-radio value="blank">空白新建</el-radio>
            <el-radio value="checklist">从自制检查单另存</el-radio>
            <el-radio value="template">复制模板</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="createForm.sourceType === 'checklist'" label="自制检查单" required>
          <el-select v-model="createForm.checklistId" filterable :loading="sourceLoading"
            placeholder="选择来源检查单（不给版本取生效版本）" style="width: 100%">
            <el-option v-for="r in checklistOptions" :key="r.id" :value="r.id"
              :label="`${r.code} ${r.name}`" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="createForm.sourceType === 'checklist' && createForm.checklistId !== null" label="另存的版本">
          <el-select v-model="createForm.revisionNo" clearable placeholder="默认取生效版本" style="width: 100%">
            <el-option v-for="v in sourceVersions" :key="v.revisionNo" :value="v.revisionNo"
              :label="`第 ${v.revisionNo} 版（${revisionStatusLabel[v.status] ?? v.status}，${v.itemCount} 项）`" />
          </el-select>
          <p class="muted">可另存任一版本；来源版本的检查项（键、顺序、检查说明）将照搬进模板草稿。</p>
        </el-form-item>
        <el-form-item v-if="createForm.sourceType === 'template'" label="要复制的模板" required>
          <el-select v-model="createForm.templateId" filterable :loading="sourceLoading"
            placeholder="选择来源模板（不给修订取已发布修订）" style="width: 100%">
            <el-option v-for="r in templateOptions" :key="r.id" :value="r.id"
              :label="`${r.code} ${r.name}（最新第 ${r.latestRevisionNo} 修订）`" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="doCreate">创建</el-button>
      </template>
    </el-dialog>

    <!-- 生成检查单：名称输入，成功后跳到该自制检查单的详情页 -->
    <el-dialog v-model="instantiateOpen" width="560px" title="从模板生成检查单" :close-on-click-modal="false">
      <el-form label-width="150px">
        <el-form-item label="来源模板">
          <span>{{ instantiateRow?.code }} {{ instantiateRow?.name }}（第 {{ instantiateRow?.publishedRevisionNo }} 修订，已发布）</span>
        </el-form-item>
        <el-form-item label="生成的检查单名称" required>
          <el-input v-model="instantiateName" maxlength="100" show-word-limit placeholder="如：2026 年组织管理专项检查单" />
        </el-form-item>
      </el-form>
      <p class="muted">
        生成的是一张新的自制检查单（草稿第 1 版、检查项照搬），与模板互不影响；须提交审批生效后才能用于审计或计划下发。
      </p>
      <template #footer>
        <el-button @click="instantiateOpen = false">取消</el-button>
        <el-button type="primary" :loading="instantiating" @click="doInstantiate">生成</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.checklist-templates { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.head-note { margin-bottom: 10px; flex: none; }
.filterbar { display: flex; align-items: center; gap: 14px; margin-bottom: 10px; flex-wrap: wrap; flex: none; }
.filterbar .field { display: flex; align-items: center; gap: 6px; }
.filterbar .field > label { font-size: 13px; color: #606266; white-space: nowrap; }
.filterbar .push { margin-left: auto; }
.create-btn { margin-left: 12px; }
.hidden-file { display: none; }
.table-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.drawer-body { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.drawer-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 4px; }
.drawer-head .code { font-size: 16px; }
.drawer-head .name-input { width: 320px; }
.meta { margin: 4px 0 8px; }
.muted { color: #909399; font-size: 12px; }
.foot { margin-top: 8px; }
.export-link { color: var(--el-color-primary); font-size: 13px; text-decoration: none; margin-left: 12px; }
.export-link:hover { opacity: 0.8; }
</style>
