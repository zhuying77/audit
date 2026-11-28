<script setup lang="ts">
// 自制检查单列表页（M1（里程碑 1，检查单）工单 07）：筛选条（关键词、专业、状态）＋表格
// （编号、名称、标准版本、专业、当前生效版本、最新版本及状态、检查项数、更新时间）＋「新建检查单」对话框。
// 三种来源（规格「自制检查单」）：空白新建、从标准检查单引用、复制另一张自制检查单——都得到一张草稿第 1 版。
// 行内「查看」进详情页；「删除」只有可删的行显示（仅一个草稿版本且从未提交过——列表上即最新修订号为 1 且状态草稿），
// 服务端校验不依赖按钮显隐。地址带 createFrom=<检查单标识> 时自动打开对话框并预选来源（标准检查单页「引用创建」入口跳来）。
import type { ChecklistListRow } from '~~/server/utils/checklist-query-service'
import type { DisciplineOption } from '~~/server/utils/user-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'
import { revisionStatusLabel } from '~/utils/checklist-labels'

useHead({ title: '自制检查单' })

const auth = useAuthStore()
const route = useRoute()
/** 编制权（新建、保存、删除共用，规格「按人授权」矩阵：审计员与质量审计管理人员持有）；服务端校验不依赖按钮显隐 */
const canWrite = computed(() => auth.can('checklist.custom.write'))
/** 停用与启用权（质量审计管理人员持有，工单 09）；服务端校验不依赖按钮显隐 */
const canDisable = computed(() => auth.can('checklist.custom.disable'))

const rows = ref<ChecklistListRow[]>([])
const total = ref(0)
const loading = ref(true)
const loadError = ref<string | null>(null)
const disciplines = ref<DisciplineOption[]>([])

const disciplineFilter = ref('')
const statusFilter = ref('')
const searchInput = ref('')
const appliedQuery = ref('')

// 版本状态的中文标签（revisionStatusLabel）从 app/utils/checklist-labels.ts 引入——与详情页共用一份
const STATUS_OPTIONS = Object.entries(revisionStatusLabel).map(([value, label]) => ({ value, label }))

function buildQuery(): string {
  const qp = new URLSearchParams({ kind: 'custom_standard' })
  if (disciplineFilter.value) qp.set('discipline', disciplineFilter.value)
  if (statusFilter.value) qp.set('status', statusFilter.value)
  if (appliedQuery.value) qp.set('q', appliedQuery.value)
  return qp.toString()
}

/** 请求序号：连续切换筛选时，先发出、后返回的响应不能盖掉后一次筛选的结果 */
let loadSeq = 0
async function loadRows() {
  const seq = ++loadSeq
  loading.value = true
  try {
    const res = await $fetch<{ total: number; items: ChecklistListRow[] }>(`/api/checklists?${buildQuery()}`)
    if (seq !== loadSeq) return
    rows.value = res.items
    total.value = res.total
    loadError.value = null
  } catch (err) {
    if (seq === loadSeq) loadError.value = errorReason(err, '检查单列表加载失败，请稍后重试')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function loadMeta() {
  try {
    const res = await $fetch<{ items: DisciplineOption[] }>('/api/disciplines')
    disciplines.value = res.items
  } catch (err) {
    ElMessage.error(errorReason(err, '专业字典加载失败，请稍后重试'))
  }
}

function applySearch() {
  appliedQuery.value = searchInput.value.trim()
  loadRows()
}

function resetFilters() {
  disciplineFilter.value = ''
  statusFilter.value = ''
  searchInput.value = ''
  appliedQuery.value = ''
  loadRows()
}

watch([disciplineFilter, statusFilter], loadRows)

/** 专业码转显示名（字典没配到时退回编码本身） */
const disciplineName = (code: string) => disciplines.value.find((d) => d.code === code)?.name ?? code

// ---------- 查看 / 删除 ----------

function openDetail(row: ChecklistListRow) {
  navigateTo(`/items/custom-checklist-detail?id=${row.id}`)
}

/** 可删 = 仅一个草稿版本且从未提交过：列表行上即「最新修订号为 1 且状态草稿」（提交过就不再是草稿） */
const isDeletable = (row: ChecklistListRow) => row.latestRevisionNo === 1 && row.latestRevisionStatus === 'draft'

/** 可编辑 = 检查单在用＋最新版本是草稿或退回＋持编制权限（工单 08；服务端校验不依赖按钮显隐） */
const isEditable = (row: ChecklistListRow) =>
  row.status === 'active' && (row.latestRevisionStatus === 'draft' || row.latestRevisionStatus === 'returned')

// ---------- 停用与启用（工单 09；需 checklist.custom.disable，原因必填——D18） ----------

/** 可停用 = 在用＋有生效版本＋最新版本不在审批中（审批中的不能停用）；服务端还有一层校验 */
const isDisableable = (row: ChecklistListRow) =>
  row.status === 'active' && row.effectiveRevisionNo !== null && row.latestRevisionStatus !== 'under_review'
/** 可启用 = 已停用 */
const isEnableable = (row: ChecklistListRow) => row.status === 'inactive'

async function setStatus(row: ChecklistListRow, action: 'disable' | 'enable') {
  const disabling = action === 'disable'
  let reason = ''
  try {
    const result = await ElMessageBox.prompt(
      disabling
        ? `停用检查单 ${row.code}（${row.name}）：生效版本原样保留，停用后不可编制、提交、修订。`
        : `启用检查单 ${row.code}（${row.name}）：恢复编制、提交与修订。`,
      disabling ? '停用自制检查单' : '启用自制检查单',
      { type: 'warning', confirmButtonText: disabling ? '停用' : '启用', cancelButtonText: '取消',
        inputPlaceholder: '原因（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '原因必填') },
    )
    reason = result.value ?? ''
  } catch {
    return // 用户取消
  }
  try {
    await $fetch(`/api/checklists/${row.id}/status`, { method: 'POST', body: { action, reason } })
    ElMessage.success(`检查单 ${row.code} 已${disabling ? '停用' : '启用'}`)
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, `${disabling ? '停用' : '启用'}失败，请稍后重试`))
  }
}

async function removeRow(row: ChecklistListRow) {
  try {
    await ElMessageBox.confirm(
      `确定删除检查单 ${row.code}（${row.name}）吗？将连同检查项、版本一起删除，删除后不可恢复。`,
      '删除自制检查单',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    )
  } catch {
    return // 用户取消
  }
  try {
    await $fetch(`/api/checklists/${row.id}`, { method: 'DELETE' })
    ElMessage.success(`检查单 ${row.code} 已删除`)
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '删除检查单失败，请稍后重试'))
  }
}

// ---------- 新建检查单对话框 ----------

const createOpen = ref(false)
const creating = ref(false)
const createForm = reactive({
  name: '',
  sourceType: 'blank' as 'blank' | 'standard' | 'custom',
  sourceChecklistId: null as number | null,
})
/** 来源候选：从标准检查单引用 / 复制自制检查单（对话框打开时按来源类型现取） */
const sourceOptions = ref<ChecklistListRow[]>([])
const sourceLoading = ref(false)

async function openCreate(sourceType: 'blank' | 'standard' | 'custom' = 'blank', preselectId?: number) {
  createForm.name = ''
  createForm.sourceType = sourceType
  createForm.sourceChecklistId = preselectId ?? null
  createOpen.value = true
  await loadSourceOptions(sourceType, preselectId)
}

/** 来源候选清单：引用标准检查单选 kind=standard，复制自制检查单选 kind=custom_standard */
async function loadSourceOptions(sourceType: 'blank' | 'standard' | 'custom', preselectId?: number) {
  if (sourceType === 'blank') {
    sourceOptions.value = []
    return
  }
  sourceLoading.value = true
  try {
    const kind = sourceType === 'standard' ? 'standard' : 'custom_standard'
    const res = await $fetch<{ items: ChecklistListRow[] }>(`/api/checklists?kind=${kind}&size=100`)
    sourceOptions.value = res.items
    // 预选的来源不在候选里（例如被删了）时清掉，不让表单带着无效来源提交
    if (preselectId && !res.items.some((r) => r.id === preselectId)) createForm.sourceChecklistId = null
  } catch (err) {
    ElMessage.error(errorReason(err, '来源检查单清单加载失败，请稍后重试'))
  } finally {
    sourceLoading.value = false
  }
}

watch(() => createForm.sourceType, (type, before) => {
  if (type !== before) loadSourceOptions(type)
})

/** 地址带 createFrom=<检查单标识>（标准检查单页「引用创建自制检查单」跳来）：打开对话框并预选来源 */
onMounted(() => {
  loadMeta()
  loadRows()
  const from = route.query.createFrom
  const id = typeof from === 'string' && /^\d+$/.test(from) ? Number(from) : null
  if (id) openCreate('standard', id)
})

const sourceLabel = (row: ChecklistListRow) => `${row.code} ${row.name}`

async function doCreate() {
  if (!createForm.name.trim()) {
    ElMessage.warning('请填写检查单名称')
    return
  }
  if (createForm.sourceType !== 'blank' && !createForm.sourceChecklistId) {
    ElMessage.warning(createForm.sourceType === 'standard' ? '请选择要引用的标准检查单' : '请选择要复制的自制检查单')
    return
  }
  creating.value = true
  try {
    const created = await $fetch<{ checklistId: number; code: string }>('/api/checklists', {
      method: 'POST',
      body: {
        name: createForm.name,
        source: createForm.sourceType === 'blank'
          ? null
          : { checklistId: createForm.sourceChecklistId },
      },
    })
    ElMessage.success(`检查单 ${created.code} 已创建（草稿第 1 版），可开始编制检查项`)
    createOpen.value = false
    await loadRows()
    navigateTo(`/items/custom-checklist-detail?id=${created.checklistId}`)
  } catch (err) {
    ElMessage.error(errorReason(err, '新建检查单失败，请稍后重试'))
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <div class="custom-checklists">
    <!-- 工作台/通知中心直达进入时的回程条（无 returnUrl 参数时不渲染——M4（里程碑 4，报告）工单 07，PORTAL-04） -->
    <PortalReturnBar />
    <h2>自制检查单</h2>

    <div class="filterbar">
      <div class="field">
        <label>所属专业</label>
        <el-select v-model="disciplineFilter" clearable placeholder="全部专业" style="width: 190px">
          <el-option v-for="d in disciplines" :key="d.code" :value="d.code"
            :label="d.notApplicable ? `${d.code} ${d.name}（不适用）` : `${d.code} ${d.name}`" />
        </el-select>
      </div>
      <div class="field">
        <label>状态</label>
        <el-select v-model="statusFilter" clearable placeholder="全部状态" style="width: 160px">
          <el-option v-for="s in STATUS_OPTIONS" :key="s.value" :value="s.value" :label="s.label" />
        </el-select>
      </div>
      <div class="field">
        <label>关键词</label>
        <el-input v-model="searchInput" placeholder="编号 / 名称关键词" style="width: 220px" clearable
          @keyup.enter="applySearch" @clear="applySearch" />
      </div>
      <el-button type="primary" @click="applySearch">查询</el-button>
      <el-button @click="resetFilters">重置</el-button>
      <span class="push muted">{{ loading ? '正在加载…' : `共 ${total} 张检查单` }}</span>
      <el-button v-if="canWrite" type="primary" class="create-btn" @click="openCreate('blank')">新建检查单</el-button>
      <span v-else class="muted">新建自制检查单需审计员或质量审计管理人员权限。</span>
    </div>

    <div class="table-pane">
      <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
      <el-table v-else :data="rows" border size="small" height="100%" empty-text="当前条件下没有自制检查单">
        <el-table-column label="序号" width="60" type="index" />
        <el-table-column label="检查单编号" width="130">
          <template #default="{ row }">
            <el-button link type="primary" class="code-link" @click="openDetail(row as ChecklistListRow)">
              {{ (row as ChecklistListRow).code }}
            </el-button>
          </template>
        </el-table-column>
        <el-table-column label="检查单名称" min-width="240" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as ChecklistListRow).name }}</template>
        </el-table-column>
        <el-table-column label="标准版本" width="100">
          <template #default="{ row }">{{ (row as ChecklistListRow).standardVersion ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="所属专业" width="130">
          <template #default="{ row }">
            {{ (row as ChecklistListRow).disciplines[0] ?? '—' }}{{ (row as ChecklistListRow).disciplines[0] ? `（${disciplineName((row as ChecklistListRow).disciplines[0]!)}）` : '' }}
          </template>
        </el-table-column>
        <el-table-column label="当前生效版本" width="110">
          <template #default="{ row }">{{ (row as ChecklistListRow).effectiveRevisionNo ? `第 ${(row as ChecklistListRow).effectiveRevisionNo} 版` : '—' }}</template>
        </el-table-column>
        <el-table-column label="最新版本及状态" width="150">
          <template #default="{ row }">
            <template v-if="(row as ChecklistListRow).latestRevisionNo">
              第 {{ (row as ChecklistListRow).latestRevisionNo }} 版
              <el-tag size="small" :type="(row as ChecklistListRow).latestRevisionStatus === 'effective' ? 'success' : 'info'">
                {{ revisionStatusLabel[(row as ChecklistListRow).latestRevisionStatus ?? ''] ?? (row as ChecklistListRow).latestRevisionStatus }}
              </el-tag>
            </template>
            <template v-else>—</template>
          </template>
        </el-table-column>
        <el-table-column prop="itemCount" label="检查项数" width="90" />
        <el-table-column label="更新时间" width="170">
          <template #default="{ row }">{{ formatChinaTime((row as ChecklistListRow).updatedAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="210" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row as ChecklistListRow)">查看</el-button>
            <!-- 编辑入口（工单 08）：可编辑的检查单才显示，跳详情页的检查项编辑器 -->
            <el-button v-if="canWrite && isEditable(row as ChecklistListRow)" link type="primary"
              @click="openDetail(row as ChecklistListRow)">编辑</el-button>
            <!-- 停用与启用（工单 09）：按状态与权限显示，要填原因 -->
            <el-button v-if="canDisable && isDisableable(row as ChecklistListRow)" link type="warning"
              @click="setStatus(row as ChecklistListRow, 'disable')">停用</el-button>
            <el-button v-if="canDisable && isEnableable(row as ChecklistListRow)" link type="success"
              @click="setStatus(row as ChecklistListRow, 'enable')">启用</el-button>
            <el-button v-if="canWrite && isDeletable(row as ChecklistListRow)" link type="danger"
              @click="removeRow(row as ChecklistListRow)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <p class="footnote">
      自制检查单可空白新建、从标准检查单引用或复制另一张自制检查单；编号 CK（检查单）-年份-三位序号由系统生成，不可改。
      草稿编制、提交审批、生效与修订在详情页进行；删除只允许从未提交过的单版本草稿。
    </p>

    <!-- 新建检查单：名称＋来源（空白 / 从标准检查单引用 / 复制自制检查单） -->
    <el-dialog v-model="createOpen" title="新建自制检查单" width="560px" :close-on-click-modal="false">
      <el-form label-width="130px">
        <el-form-item label="检查单名称" required>
          <el-input v-model="createForm.name" maxlength="100" show-word-limit placeholder="如：飞行运行手册符合性自查单" />
        </el-form-item>
        <el-form-item label="来源">
          <el-radio-group v-model="createForm.sourceType">
            <el-radio value="blank">空白新建</el-radio>
            <el-radio value="standard">从标准检查单引用</el-radio>
            <el-radio value="custom">复制自制检查单</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="createForm.sourceType !== 'blank'" :label="createForm.sourceType === 'standard' ? '标准检查单' : '自制检查单'" required>
          <el-select v-model="createForm.sourceChecklistId" filterable :loading="sourceLoading"
            placeholder="选择来源检查单（取其生效版本，没有生效版本取最新版本）" style="width: 100%">
            <el-option v-for="r in sourceOptions" :key="r.id" :value="r.id" :label="sourceLabel(r)" />
          </el-select>
          <p class="muted">来源版本的检查项（键、顺序、检查说明）将照搬进新检查单的草稿第 1 版。</p>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="doCreate">创建</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.custom-checklists { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.custom-checklists .filterbar { flex: none; }
.filterbar { display: flex; align-items: center; gap: 14px; margin-bottom: 10px; flex-wrap: wrap; }
.filterbar .field { display: flex; align-items: center; gap: 6px; }
.filterbar .field > label { font-size: 13px; color: #606266; white-space: nowrap; }
.filterbar .push { margin-left: auto; }
.create-btn { margin-left: 12px; }
.table-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.footnote { flex: none; margin: 8px 0 0; color: #909399; font-size: 12px; }
.muted { color: #909399; font-size: 12px; }
.code-link { padding: 0; font-weight: 600; }
</style>
