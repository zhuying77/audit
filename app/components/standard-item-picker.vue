<script lang="ts">
/** 条款选择器确认时交给父组件的一条条款：条款库行标识、条款编号与显示信息（编辑器组装成标准检查项用） */
export interface StandardClausePick {
  standardItemId: number
  code: string
  versionCode: string
  disciplineCode: string
  subsectionCode: string
  textEn: string
  nature: string
  markers: string[]
}
</script>

<script setup lang="ts">
// 从事项库引用条款的选择器（M1（里程碑 1，检查单）工单 08）：对话框；筛选条件调 GET /api/standard/items
// （标准版本、专业、子部分、关键词、页码、页大小）；传了 lockedStandardVersion 就锁定该版本（工单 07 的 D16：
// 一个自制检查单版本只引用同一个标准版本的条款）；已在检查项里的条款置灰不可再选；
// 确定时把选中的条款交给父组件（编辑器追加到数组末尾）——本组件不碰检查单接口，不带保存逻辑。
import type { LibraryItemRow } from '~~/server/utils/item-library-service'
import type { DisciplineOption } from '~~/server/utils/user-service'
import { markerLabel, natureTag } from '~/utils/standard-labels'
import { errorReason } from '~/utils/error-reason'

const props = defineProps<{
  /** 对话框开关（v-model:visible） */
  visible: boolean
  /** 已引用的标准版本；为空表示还没引用（版本可选） */
  lockedStandardVersion?: string
  /** 已在检查项里的条款库行标识：这些条款置灰不可再选（验收第 2 条） */
  existingIds?: number[]
}>()

const emit = defineEmits<{
  'update:visible': [open: boolean]
  confirm: [rows: StandardClausePick[]]
}>()

const disciplines = ref<DisciplineOption[]>([])
const versions = ref<{ code: string; name: string }[]>([])
/** 子部分候选（按版本与专业从派生视图取，写法同事项清单页的专业树来源） */
const subsections = ref<{ code: string; title: string }[]>([])

const versionFilter = ref('')
const disciplineFilter = ref('')
const subsectionFilter = ref('')
const keywordInput = ref('')
const appliedKeyword = ref('')
const rows = ref<LibraryItemRow[]>([])
const total = ref(0)
const page = ref(1)
const size = 10
const loading = ref(false)
const loadError = ref<string | null>(null)
/** 本轮勾选（确认时一次性交给父组件） */
const selected = ref<LibraryItemRow[]>([])
const tableRef = ref<{ clearSelection: () => void; toggleRowSelection: (row: LibraryItemRow, selected?: boolean) => void } | null>(null)

const isLocked = computed(() => !!props.lockedStandardVersion)
const existing = computed(() => new Set(props.existingIds ?? []))
/** 已在检查项里的条款：置灰不可选 */
const isTaken = (row: LibraryItemRow) => existing.value.has(row.id)

async function loadMeta() {
  if (disciplines.value.length) return // 只取一次
  try {
    const [discRes, verRes] = await Promise.all([
      $fetch<{ items: DisciplineOption[] }>('/api/disciplines'),
      $fetch<{ items: { code: string; name: string }[] }>('/api/standard/versions'),
    ])
    disciplines.value = discRes.items
    versions.value = verRes.items
  } catch (err) {
    ElMessage.error(errorReason(err, '专业与版本字典加载失败，请稍后重试'))
  }
}

/** 子部分候选：从派生分组视图按（版本、专业）取（与事项清单页同一来源） */
async function loadSubsections() {
  if (!versionFilter.value || !disciplineFilter.value) {
    subsections.value = []
    return
  }
  try {
    const qp = new URLSearchParams({ version: versionFilter.value, discipline: disciplineFilter.value })
    const res = await $fetch<{ groups: { subsectionCode: string; subsectionTitle: string | null }[] }>(`/api/standard/checklists?${qp.toString()}`)
    subsections.value = res.groups.map((g) => ({ code: g.subsectionCode, title: g.subsectionTitle ?? '' }))
  } catch {
    subsections.value = [] // 子部分候选拿不到不阻塞：还能按专业与关键词筛
  }
}

async function loadRows() {
  loading.value = true
  try {
    const qp = new URLSearchParams({ page: String(page.value), size: String(size) })
    if (versionFilter.value) qp.set('version', versionFilter.value)
    if (disciplineFilter.value) qp.set('discipline', disciplineFilter.value)
    if (subsectionFilter.value) qp.set('subsection', subsectionFilter.value)
    if (appliedKeyword.value) qp.set('q', appliedKeyword.value)
    const res = await $fetch<{ total: number; items: LibraryItemRow[] }>(`/api/standard/items?${qp.toString()}`)
    rows.value = res.items
    total.value = res.total
    loadError.value = null
    // 重进对话框或翻页后清掉上一轮的勾选（每轮选择一次提交）
    selected.value = []
    tableRef.value?.clearSelection()
  } catch (err) {
    loadError.value = errorReason(err, '条款清单加载失败，请稍后重试')
    rows.value = []
  } finally {
    loading.value = false
  }
}

watch([versionFilter, disciplineFilter, subsectionFilter], () => {
  page.value = 1
  subsectionFilter.value = disciplineFilter.value ? subsectionFilter.value : ''
  loadSubsections()
  loadRows()
})

function applyKeyword() {
  appliedKeyword.value = keywordInput.value.trim()
  page.value = 1
  loadRows()
}

/** 打开时初始化：锁定版本就先用它；首次打开取字典并查第一页 */
watch(() => props.visible, (open) => {
  if (!open) return
  if (isLocked.value) versionFilter.value = props.lockedStandardVersion!
  loadMeta().then(() => {
    if (!isLocked.value && !versionFilter.value && versions.value.length === 1) versionFilter.value = versions.value[0]!.code
    loadSubsections()
    loadRows()
  })
})

/** 换页 */
function changePage(next: number) {
  page.value = next
  loadRows()
}

function onSelectionChange(selection: LibraryItemRow[]) {
  selected.value = selection
}

/** 确认：把选中的条款交给父组件（追加到检查项末尾）；已在检查项里的行不会被选中（置灰） */
function confirmPick() {
  if (!selected.value.length) {
    ElMessage.warning('请先勾选要引用的条款')
    return
  }
  emit('confirm', selected.value.map((row) => ({
    standardItemId: row.id,
    code: row.code,
    versionCode: row.versionCode,
    disciplineCode: row.disciplineCode,
    subsectionCode: row.subsectionCode,
    textEn: row.textEn,
    nature: row.nature,
    markers: row.markers,
  })))
  emit('update:visible', false)
}

function close() {
  emit('update:visible', false)
}
</script>

<template>
  <el-dialog :model-value="visible" width="880px" title="从事项库引用标准条款" :close-on-click-modal="false"
    @update:model-value="(open: boolean) => emit('update:visible', open)">
    <div class="filterbar">
      <div class="field">
        <label>标准版本</label>
        <el-select v-model="versionFilter" :disabled="isLocked" clearable placeholder="全部版本" style="width: 170px">
          <el-option v-for="v in versions" :key="v.code" :value="v.code" :label="v.name" />
        </el-select>
        <span v-if="isLocked" class="muted">已锁定为 {{ lockedStandardVersion }}</span>
      </div>
      <div class="field">
        <label>专业</label>
        <el-select v-model="disciplineFilter" clearable placeholder="全部专业" style="width: 160px">
          <el-option v-for="d in disciplines" :key="d.code" :value="d.code"
            :label="d.notApplicable ? `${d.code} ${d.name}（不适用）` : `${d.code} ${d.name}`" />
        </el-select>
      </div>
      <div class="field">
        <label>子部分</label>
        <el-select v-model="subsectionFilter" clearable placeholder="全部子部分" style="width: 150px">
          <el-option v-for="s in subsections" :key="s.code" :value="s.code" :label="`${s.code} ${s.title}`" />
        </el-select>
      </div>
      <div class="field">
        <label>关键词</label>
        <el-input v-model="keywordInput" placeholder="条款编号 / 英文正文" style="width: 200px" clearable
          @keyup.enter="applyKeyword" @clear="applyKeyword" />
      </div>
      <el-button type="primary" @click="applyKeyword">查询</el-button>
      <span class="push muted">{{ loading ? '正在加载…' : `共 ${total} 条条款` }}</span>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
    <el-table ref="tableRef" v-else :data="rows" border size="small" height="380px"
      empty-text="当前条件下没有条款" @selection-change="onSelectionChange">
      <el-table-column type="selection" width="44" :selectable="(row: LibraryItemRow) => !isTaken(row)" />
      <el-table-column label="条款编号" width="120">
        <template #default="{ row }">{{ (row as LibraryItemRow).code }}</template>
      </el-table-column>
      <el-table-column label="子部分" width="150" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as LibraryItemRow).subsectionCode }} {{ (row as LibraryItemRow).subsectionTitle ?? '' }}</template>
      </el-table-column>
      <el-table-column label="标准要求（英文原文）" min-width="320" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as LibraryItemRow).textEn }}</template>
      </el-table-column>
      <el-table-column label="性质" width="70">
        <template #default="{ row }">
          <el-tag size="small" :type="natureTag((row as LibraryItemRow).nature).type">{{ natureTag((row as LibraryItemRow).nature).label }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="标记" min-width="140" show-overflow-tooltip>
        <template #default="{ row }">
          {{ (row as LibraryItemRow).markers.map(markerLabel).join('　') || '—' }}
        </template>
      </el-table-column>
    </el-table>

    <div class="picker-foot">
      <el-pagination layout="prev, pager, next" :total="total" :page-size="size" :current-page="page"
        @current-change="changePage" />
      <span class="muted">已勾选 {{ selected.length }} 条；已在检查项里的条款置灰不可再选。</span>
    </div>

    <template #footer>
      <el-button @click="close">取消</el-button>
      <el-button type="primary" @click="confirmPick">引用所选条款</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.filterbar { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; flex-wrap: wrap; }
.filterbar .field { display: flex; align-items: center; gap: 6px; }
.filterbar .field > label { font-size: 13px; color: #606266; white-space: nowrap; }
.filterbar .push { margin-left: auto; }
.muted { color: #909399; font-size: 12px; }
.picker-foot { display: flex; align-items: center; gap: 14px; margin-top: 10px; }
</style>
