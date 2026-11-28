<script setup lang="ts">
// 报告模板页（M4（里程碑 4，报告）工单 01，REPORT-01—03）：筛选条（关键词）＋表格（编号、名称、种类、
// 最新修订号与状态、已发布修订、适用标准版本、创建人、创建时间、发布时间）＋行内动作（查看、编辑、发布、
// 修订、停用、复制、导出）＋顶部「新建模板」「导入模板」。
// 编辑在抽屉里做：名称、适用标准版本（可空＝不限）、章节配置（八项必选章节——可调排序与显示）、
// 校核说明（界面文案明确「内部校核，非 IATA（国际航协）格式认证」——REPORT-03）。
// 受控操作按权限显示（新建、编辑、发布、停用、复制、修订、导入导出需 report.template.manage）；
// 服务端校验不依赖按钮显隐。
import type {
  ReportTemplateListRow, ReportTemplateRevisionDetail, ReportSectionKey,
} from '~~/server/utils/report-template-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

useHead({ title: '报告模板' })

const auth = useAuthStore()
/** 模板维护权（新建、编辑、发布、停用、复制、修订、导入导出）；服务端校验不依赖按钮显隐 */
const canManage = computed(() => auth.can('report.template.manage'))

const rows = ref<ReportTemplateListRow[]>([])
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
const typeLabel = (type: string) => (type === 'conformance' ? '符合性报告（CR）' : type === 'task' ? '任务报告（AR，审计报告）' : type)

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
    const res = await $fetch<{ total: number; items: ReportTemplateListRow[] }>(`/api/reports/templates?${buildQuery()}`)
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

/** 行的可动作性（与服务端校验同口径的页面判断） */
const isCodeDisabled = (row: ReportTemplateListRow) => row.latestRevisionStatus === 'inactive'
/** 可编辑：最新修订是草稿且编码未停用 */
const isEditable = (row: ReportTemplateListRow) => row.latestRevisionStatus === 'draft' && !isCodeDisabled(row)
/** 可发布：最新修订是草稿 */
const isPublishable = (row: ReportTemplateListRow) => row.latestRevisionStatus === 'draft'
/** 可修订（对已发布模板编辑生成新修订号草稿）：有已发布修订、没有草稿修订、编码未停用 */
const canStartRevision = (row: ReportTemplateListRow) =>
  row.publishedRevisionId !== null && row.latestRevisionStatus !== 'draft' && !isCodeDisabled(row)
/** 可停用：有已发布修订或草稿修订 */
const isDisableable = (row: ReportTemplateListRow) =>
  row.publishedRevisionId !== null || row.latestRevisionStatus === 'draft'

// ---------- 适用标准版本选项（已发布版本；空＝不限——REPORT-01「记录来源和适用版本」） ----------

const versionOptions = ref<{ id: number; code: string; name: string }[]>([])
onMounted(async () => {
  try {
    const res = await $fetch<{ items: { id: number; code: string; name: string }[] }>('/api/standard/versions')
    versionOptions.value = res.items
  } catch {
    versionOptions.value = [] // 版本清单加载失败不阻塞页面：抽屉里仍可保持「不限」
  }
})

// ---------- 抽屉（查看 / 编辑草稿） ----------

const drawerOpen = ref(false)
const detail = ref<ReportTemplateRevisionDetail | null>(null)
const detailLoading = ref(false)
/** 抽屉是否可编辑：打开的修订是草稿且持模板维护权 */
const drawerEditable = computed(() => detail.value?.status === 'draft' && canManage.value)
const nameInput = ref('')
const noteInput = ref('')
const versionInput = ref<number | null>(null)
/** 章节编辑模型：八项必选章节，每项带排序与显示 */
const sectionRows = ref<{ key: ReportSectionKey; label: string; sortOrder: number; visible: boolean }[]>([])
const saving = ref(false)
const publishing = ref(false)

async function openDrawerById(target: number) {
  drawerOpen.value = true
  detailLoading.value = true
  detail.value = null
  try {
    const res = await $fetch<ReportTemplateRevisionDetail>(`/api/reports/templates/${target}`)
    detail.value = res
    nameInput.value = res.name
    noteInput.value = res.validationNote ?? ''
    versionInput.value = res.applicableStandardVersionId
    sectionRows.value = res.sections.map((s) => ({ ...s }))
  } catch (err) {
    ElMessage.error(errorReason(err, '模板详情加载失败，请稍后重试'))
    drawerOpen.value = false
  } finally {
    detailLoading.value = false
  }
}

function openDrawer(row: ReportTemplateListRow, revisionId?: number) {
  openDrawerById(revisionId ?? row.id)
}

/** 章节上移/下移（交换相邻两项后排序号归一——1 起连续） */
function moveSection(index: number, delta: -1 | 1) {
  const target = index + delta
  if (target < 0 || target >= sectionRows.value.length) return
  const list = [...sectionRows.value]
  const moved = list[index]
  const swapped = list[target]
  if (!moved || !swapped) return
  list[index] = swapped
  list[target] = moved
  sectionRows.value = list.map((row, i) => ({ ...row, sortOrder: i + 1 }))
}

/** 保存草稿：名称＋适用版本＋章节配置＋校核说明 */
async function saveDraft() {
  if (!detail.value) return
  if (!nameInput.value.trim()) {
    ElMessage.warning('请填写模板名称')
    return
  }
  saving.value = true
  try {
    await $fetch(`/api/reports/templates/${detail.value.id}`, {
      method: 'PUT',
      body: {
        name: nameInput.value,
        applicableStandardVersionId: versionInput.value,
        validationNote: noteInput.value || null,
        sections: Object.fromEntries(sectionRows.value.map((row) => [row.key, { sortOrder: row.sortOrder, visible: row.visible }])),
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

async function publishCurrent() {
  if (!detail.value) return
  try {
    await ElMessageBox.confirm(
      `确定发布 ${detail.value.code} 第 ${detail.value.revisionNo} 修订吗？同编码原发布修订将转为历史。`,
      '发布报告模板',
      { type: 'info', confirmButtonText: '发布', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  publishing.value = true
  try {
    await $fetch(`/api/reports/templates/${detail.value.id}/publish`, { method: 'POST' })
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

async function publishRow(row: ReportTemplateListRow) {
  try {
    await ElMessageBox.confirm(
      `确定发布 ${row.code} 第 ${row.latestRevisionNo} 修订吗？同编码原发布修订将转为历史。`,
      '发布报告模板',
      { type: 'info', confirmButtonText: '发布', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await $fetch(`/api/reports/templates/${row.id}/publish`, { method: 'POST' })
    ElMessage.success(`模板 ${row.code} 第 ${row.latestRevisionNo} 修订已发布`)
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '发布失败，请稍后重试'))
  }
}

/** 「修订」＝对已发布模板编辑生成新修订号草稿（同编码、修订号加一） */
async function startRevision(row: ReportTemplateListRow) {
  try {
    const created = await $fetch<{ templateId: number; code: string; revisionNo: number }>('/api/reports/templates', {
      method: 'POST',
      body: {
        name: row.name,
        source: { type: 'report_template', id: row.id },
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

async function disableRow(row: ReportTemplateListRow) {
  let reason = ''
  try {
    const result = await ElMessageBox.prompt(
      `停用模板 ${row.code}（${row.name}）：该编码下已发布与草稿修订一并转为停用，停用后不能再编辑、发布或被汇编选用。`,
      '停用报告模板',
      { type: 'warning', confirmButtonText: '停用', cancelButtonText: '取消',
        inputPlaceholder: '原因（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '原因必填') },
    )
    reason = result.value ?? ''
  } catch {
    return
  }
  try {
    await $fetch(`/api/reports/templates/${row.id}/disable`, { method: 'POST', body: { reason } })
    ElMessage.success(`模板 ${row.code} 已停用`)
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '停用失败，请稍后重试'))
  }
}

/** 复制模板：新编码、修订号 1 */
async function doCreateCopy(row: ReportTemplateListRow) {
  try {
    const created = await $fetch<{ templateId: number; code: string }>('/api/reports/templates', {
      method: 'POST',
      body: { name: `${row.name}（复制）`, reportType: row.reportType, source: { type: 'report_template', id: row.id } },
    })
    ElMessage.success(`已复制为模板 ${created.code}（草稿第 1 修订）`)
    await loadRows()
    openDrawerById(created.templateId)
  } catch (err) {
    ElMessage.error(errorReason(err, '复制模板失败，请稍后重试'))
  }
}

// ---------- 新建模板对话框（空白 / 复制模板） ----------

const createOpen = ref(false)
const creating = ref(false)
const createForm = reactive({
  name: '',
  reportType: 'conformance' as 'conformance' | 'task',
  applicableStandardVersionId: null as number | null,
  sourceType: 'blank' as 'blank' | 'template',
  templateId: null as number | null,
})
const templateOptions = ref<ReportTemplateListRow[]>([])
const sourceLoading = ref(false)

function openCreate() {
  createForm.name = ''
  createForm.reportType = 'conformance'
  createForm.applicableStandardVersionId = null
  createForm.sourceType = 'blank'
  createForm.templateId = null
  createOpen.value = true
}

async function loadTemplateOptions() {
  sourceLoading.value = true
  try {
    const res = await $fetch<{ items: ReportTemplateListRow[] }>('/api/reports/templates?size=100')
    templateOptions.value = res.items
  } catch (err) {
    ElMessage.error(errorReason(err, '模板清单加载失败，请稍后重试'))
  } finally {
    sourceLoading.value = false
  }
}

watch(() => createForm.sourceType, (type, before) => {
  if (type === before) return
  if (type === 'template') loadTemplateOptions()
})

async function doCreate() {
  if (!createForm.name.trim()) {
    ElMessage.warning('请填写模板名称')
    return
  }
  if (createForm.sourceType === 'template' && createForm.templateId === null) {
    ElMessage.warning('请选择要复制的模板')
    return
  }
  creating.value = true
  try {
    const created = await $fetch<{ templateId: number; code: string }>('/api/reports/templates', {
      method: 'POST',
      body: {
        name: createForm.name,
        ...(createForm.sourceType === 'blank'
          ? { reportType: createForm.reportType, applicableStandardVersionId: createForm.applicableStandardVersionId }
          : { source: { type: 'report_template', id: createForm.templateId } }),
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

// ---------- 导入模板（页面读取文件后提交，文件不入存档——照检查单模板 D20 先例） ----------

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
    const created = await $fetch<{ code: string; revisionNo: number }>('/api/reports/templates/import', {
      method: 'POST',
      body: parsed as Record<string, unknown>,
    })
    ElMessage.success(`模板 ${created.code} 已导入（草稿第 ${created.revisionNo} 修订）`)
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
  <div class="report-templates">
    <h2>报告模板</h2>
    <!-- 页头说明：两类模板与校核说明的边界（REPORT-01—03） -->
    <el-alert type="info" :closable="false" class="head-note"
      title="报告模板分两类：符合性报告（CR）模板与任务报告（AR，审计报告）模板。"
      description="模板经发布后供汇编选用；对已发布模板的修改走「修订」＝生成新修订号草稿，发布后旧版自动转历史。校核说明是内部校核记录，非 IATA（国际航协）格式认证。" />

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
      <span v-else class="muted">维护模板（新建、修订、发布、停用、复制、导入导出）需质量审计管理人员权限。</span>
    </div>

    <div class="table-pane">
      <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
      <el-table v-else :data="rows" border size="small" height="100%" empty-text="当前条件下没有报告模板">
        <el-table-column label="序号" width="60" type="index" />
        <el-table-column label="模板编号" width="110">
          <template #default="{ row }">{{ (row as ReportTemplateListRow).code }}</template>
        </el-table-column>
        <el-table-column label="模板名称" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as ReportTemplateListRow).name }}</template>
        </el-table-column>
        <el-table-column label="种类" width="190">
          <template #default="{ row }">{{ typeLabel((row as ReportTemplateListRow).reportType) }}</template>
        </el-table-column>
        <el-table-column label="最新修订及状态" width="150">
          <template #default="{ row }">
            第 {{ (row as ReportTemplateListRow).latestRevisionNo }} 修订
            <el-tag size="small" :type="statusTag((row as ReportTemplateListRow).latestRevisionStatus)">
              {{ statusLabel((row as ReportTemplateListRow).latestRevisionStatus) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="已发布修订" width="100">
          <template #default="{ row }">
            {{ (row as ReportTemplateListRow).publishedRevisionNo ? `第 ${(row as ReportTemplateListRow).publishedRevisionNo} 修订` : '—' }}
          </template>
        </el-table-column>
        <el-table-column label="适用标准版本" width="120">
          <template #default="{ row }">{{ (row as ReportTemplateListRow).applicableStandardVersionCode ?? '不限' }}</template>
        </el-table-column>
        <el-table-column label="创建人" width="110">
          <template #default="{ row }">{{ (row as ReportTemplateListRow).createdByName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="创建时间" width="160">
          <template #default="{ row }">{{ formatChinaTime((row as ReportTemplateListRow).createdAt) }}</template>
        </el-table-column>
        <el-table-column label="发布时间" width="160">
          <template #default="{ row }">{{ formatChinaTime((row as ReportTemplateListRow).publishedAt ?? '') || '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="270" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDrawer(row as ReportTemplateListRow)">查看</el-button>
            <el-button v-if="canManage && isEditable(row as ReportTemplateListRow)" link type="primary"
              @click="openDrawer(row as ReportTemplateListRow)">编辑</el-button>
            <el-button v-if="canManage && isPublishable(row as ReportTemplateListRow)" link type="success"
              @click="publishRow(row as ReportTemplateListRow)">发布</el-button>
            <el-button v-if="canManage && canStartRevision(row as ReportTemplateListRow)" link type="primary"
              @click="startRevision(row as ReportTemplateListRow)">修订</el-button>
            <el-button v-if="canManage && isDisableable(row as ReportTemplateListRow) && !isCodeDisabled(row as ReportTemplateListRow)"
              link type="warning" @click="disableRow(row as ReportTemplateListRow)">停用</el-button>
            <el-button v-if="canManage" link type="primary"
              @click="doCreateCopy(row as ReportTemplateListRow)">复制</el-button>
            <a v-if="canManage" class="export-link"
              :href="`/api/reports/templates/${(row as ReportTemplateListRow).publishedRevisionId ?? (row as ReportTemplateListRow).id}/export`"
              download>导出</a>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 查看 / 编辑抽屉：名称、适用标准版本、章节配置（排序与显示）、校核说明 -->
    <el-drawer v-model="drawerOpen" size="56%" :close-on-click-modal="false"
      :title="detail ? `${detail.code} · ${drawerEditable ? '编辑模板草稿' : '查看模板'}` : '报告模板'">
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
            种类 {{ typeLabel(detail.reportType) }} ·
            创建人 {{ detail.createdByName ?? '—' }} ·
            创建时间 {{ formatChinaTime(detail.createdAt) }}
            <template v-if="detail.publishedAt"> · 发布时间 {{ formatChinaTime(detail.publishedAt) }}</template>
          </p>

          <el-form label-width="130px" class="form">
            <el-form-item label="适用标准版本">
              <template v-if="drawerEditable">
                <el-select v-model="versionInput" clearable placeholder="不限（空＝不限版本）" style="width: 100%">
                  <el-option v-for="v in versionOptions" :key="v.id" :value="v.id" :label="`${v.code} ${v.name}`" />
                </el-select>
                <p class="muted form-hint">空＝不限版本；与注册期目标版本不一致时汇编向导只提示、不拦截。</p>
              </template>
              <span v-else>{{ detail.applicableStandardVersionCode ?? '不限' }}</span>
            </el-form-item>

            <el-form-item label="章节配置">
              <div class="sections">
                <div v-for="(section, index) in sectionRows" :key="section.key" class="section-row">
                  <span class="section-order">{{ index + 1 }}</span>
                  <span class="section-label">{{ section.label }}</span>
                  <el-switch v-if="drawerEditable" v-model="section.visible" active-text="显示" inactive-text="隐藏" />
                  <el-tag v-else size="small" :type="section.visible ? 'success' : 'info'">{{ section.visible ? '显示' : '隐藏' }}</el-tag>
                  <span v-if="drawerEditable" class="section-moves">
                    <el-button link size="small" :disabled="index === 0" @click="moveSection(index, -1)">上移</el-button>
                    <el-button link size="small" :disabled="index === sectionRows.length - 1" @click="moveSection(index, 1)">下移</el-button>
                  </span>
                </div>
                <p class="muted form-hint">八项必选章节不可删，只能调排序与显示（CR-09）。</p>
              </div>
            </el-form-item>

            <el-form-item label="校核说明">
              <template v-if="drawerEditable">
                <el-input v-model="noteInput" type="textarea" :rows="3" maxlength="500" show-word-limit
                  placeholder="内部校核说明（模板结构与内容的内部校核记录）" />
                <p class="muted form-hint">内部校核，非 IATA（国际航协）格式认证（REPORT-03：不冒充外部格式认证）。</p>
              </template>
              <span v-else class="note-text">{{ detail.validationNote ?? '（未填写）' }}</span>
            </el-form-item>
          </el-form>

          <p v-if="!drawerEditable" class="muted">
            当前修订不可编辑（只有草稿修订可以编辑；已发布模板的修改走列表行的「修订」＝生成新修订号草稿）。
          </p>
        </template>
      </div>
    </el-drawer>

    <!-- 新建模板：名称＋种类＋适用版本（空白）或复制来源 -->
    <el-dialog v-model="createOpen" title="新建报告模板" width="600px" :close-on-click-modal="false">
      <el-form label-width="130px">
        <el-form-item label="模板名称" required>
          <el-input v-model="createForm.name" maxlength="100" show-word-limit placeholder="如：2026 年度符合性报告模板" />
        </el-form-item>
        <el-form-item label="来源">
          <el-radio-group v-model="createForm.sourceType">
            <el-radio value="blank">空白新建</el-radio>
            <el-radio value="template">复制模板</el-radio>
          </el-radio-group>
        </el-form-item>
        <template v-if="createForm.sourceType === 'blank'">
          <el-form-item label="模板种类" required>
            <el-radio-group v-model="createForm.reportType">
              <el-radio value="conformance">符合性报告（CR）</el-radio>
              <el-radio value="task">任务报告（AR，审计报告）</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="适用标准版本">
            <el-select v-model="createForm.applicableStandardVersionId" clearable placeholder="不限（空＝不限版本）" style="width: 100%">
              <el-option v-for="v in versionOptions" :key="v.id" :value="v.id" :label="`${v.code} ${v.name}`" />
            </el-select>
          </el-form-item>
        </template>
        <el-form-item v-else label="要复制的模板" required>
          <el-select v-model="createForm.templateId" filterable :loading="sourceLoading"
            placeholder="选择来源模板（不给修订取已发布修订）" style="width: 100%">
            <el-option v-for="r in templateOptions" :key="r.id" :value="r.id"
              :label="`${r.code} ${r.name}（${typeLabel(r.reportType)}，最新第 ${r.latestRevisionNo} 修订）`" />
          </el-select>
        </el-form-item>
      </el-form>
      <p class="muted">新建的模板是草稿修订；发布后方可被汇编选用。对已发布模板的修改走列表行的「修订」。</p>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="doCreate">创建</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.report-templates { height: 100%; display: flex; flex-direction: column; min-height: 0; }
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
.form { max-width: 640px; }
.form-hint { margin: 2px 0 0; }
.sections { width: 100%; border: 1px solid #e4edf3; border-radius: 4px; padding: 6px 10px; }
.section-row { display: flex; align-items: center; gap: 10px; padding: 4px 0; }
.section-order { width: 20px; text-align: center; color: #909399; font-size: 12px; }
.section-label { flex: 1; font-size: 13px; }
.section-moves { display: inline-flex; }
.note-text { white-space: pre-wrap; font-size: 13px; }
.export-link { color: var(--el-color-primary); font-size: 13px; text-decoration: none; margin-left: 12px; }
.export-link:hover { opacity: 0.8; }
</style>
