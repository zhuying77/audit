<script setup lang="ts">
// 标准检查单页（M1（里程碑 1）工单 06 改版）：数据源从 T5 的派生视图换成受控检查单（/api/checklists?kind=standard），
// 带身份、版本与状态（规格待用户裁定 D14）；有 standard.checklist.sync 权限的人可以点「生成/更新标准检查单」（D12）。
// 内容冻结（D23）：版本的检查项读该版本的生成事件快照——历史版本显示生成时的内容，不跳去读现行条款；
// 页面上的「条款详情」也读这份内容（需求 ITEM-10 的「关联要求」）。本页只读，不提供编辑入口。
import type {
  ChecklistDetail, ChecklistListRow, ChecklistVersionItemsResult, ChecklistVersionItemRow,
} from '~~/server/utils/checklist-query-service'
import type { DisciplineOption } from '~~/server/utils/user-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'
import { markerLabel, natureTag } from '~/utils/standard-labels'

useHead({ title: '标准检查单' })

const auth = useAuthStore()
/** 生成标准检查单的权限（规格「按人授权」矩阵：质量审计管理人员持有）；无权限的人看到一句说明，服务端校验不依赖按钮显隐 */
const canSync = computed(() => auth.can('standard.checklist.sync'))
const SYNC_PERMISSION_HINT = '生成标准检查单需质量审计管理人员权限。'

const rows = ref<ChecklistListRow[]>([])
const total = ref(0)
const loading = ref(true)
const loadError = ref<string | null>(null)
const disciplines = ref<DisciplineOption[]>([])
const versions = ref<{ code: string; name: string }[]>([])

const disciplineFilter = ref('')
const versionFilter = ref('')
const searchInput = ref('')
const appliedQuery = ref('')

// 顶部汇总条与生成动作（M1（里程碑 1）工单 06）
const status = ref<{ publishedGroups: number; generated: number; pending: number } | null>(null)
const syncing = ref(false)

const drawerOpen = ref(false)
const drawerLoading = ref(false)
const detail = ref<ChecklistDetail | null>(null)
const selectedRevision = ref<number | null>(null)
const versionItems = ref<ChecklistVersionItemsResult | null>(null)
const itemsLoading = ref(false)

/** 版本状态的中文标签（schema 的状态词表） */
const revisionStatusLabel: Record<string, string> = {
  effective: '生效', historical: '历史', draft: '草稿',
  under_review: '审批中', returned: '已退回', inactive: '已停用',
}
/** 检查单状态的中文标签 */
const checklistStatusLabel: Record<string, string> = { active: '在用', inactive: '已停用', archived: '已归档' }

function buildQuery(): string {
  const qp = new URLSearchParams({ kind: 'standard' })
  if (versionFilter.value) qp.set('standardVersion', versionFilter.value)
  if (disciplineFilter.value) qp.set('discipline', disciplineFilter.value)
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

async function loadStatus() {
  try {
    status.value = await $fetch<{ publishedGroups: number; generated: number; pending: number }>('/api/checklists/standard/status')
  } catch {
    status.value = null // 汇总条拿不到就显示占位，不阻塞列表
  }
}

async function loadMeta() {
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

/** 生成 / 更新标准检查单（幂等）：服务端一个事务完成，完成后刷新汇总与列表 */
async function doSync() {
  syncing.value = true
  try {
    const res = await $fetch<{ created: number; updated: number; unchanged: number }>('/api/checklists/standard/sync', { method: 'POST' })
    ElMessage.success(`生成完成：新建 ${res.created} 张、换版 ${res.updated} 张、未变 ${res.unchanged} 张`)
    await Promise.all([loadStatus(), loadRows()])
    if (drawerOpen.value && detail.value && selectedRevision.value !== null) await loadVersionItems()
  } catch (err) {
    ElMessage.error(errorReason(err, '生成标准检查单失败，请稍后重试'))
  } finally {
    syncing.value = false
  }
}

function applySearch() {
  appliedQuery.value = searchInput.value.trim()
  loadRows()
}

function resetFilters() {
  disciplineFilter.value = ''
  versionFilter.value = ''
  searchInput.value = ''
  appliedQuery.value = ''
  loadRows()
}

watch([disciplineFilter, versionFilter], loadRows)

/** 查看一张检查单：详情（版本清单）＋生效版本的检查项 */
async function openDetail(row: ChecklistListRow) {
  drawerOpen.value = true
  drawerLoading.value = true
  detail.value = null
  versionItems.value = null
  try {
    const res = await $fetch<ChecklistDetail>(`/api/checklists/${row.id}`)
    detail.value = res
    selectedRevision.value = res.effectiveRevisionNo ?? res.versions[0]?.revisionNo ?? null
    if (selectedRevision.value !== null) await loadVersionItems()
  } catch (err) {
    ElMessage.error(errorReason(err, '检查单详情加载失败，请稍后重试'))
  } finally {
    drawerLoading.value = false
  }
}

/** 某个版本的检查项（历史版本读到的也是生成时的内容——内容取自该版本的生成事件快照） */
async function loadVersionItems() {
  if (!detail.value || selectedRevision.value === null) return
  itemsLoading.value = true
  try {
    versionItems.value = await $fetch<ChecklistVersionItemsResult>(
      `/api/checklists/${detail.value.id}/versions/${selectedRevision.value}/items`)
  } catch (err) {
    ElMessage.error(errorReason(err, '检查项加载失败，请稍后重试'))
    versionItems.value = null
  } finally {
    itemsLoading.value = false
  }
}

watch(selectedRevision, () => { if (drawerOpen.value) loadVersionItems() })

/** 专业码转显示名（字典没配到时退回编码本身） */
const disciplineName = (code: string) => disciplines.value.find((d) => d.code === code)?.name ?? code

/** 一条检查项的判据总数 */
const criterionCount = (row: ChecklistVersionItemRow) => row.content?.criteria.length ?? 0

/** 引用创建自制检查单（工单 07）：持编制权限的人可以从这张标准检查单引用建单——
 *  跳到自制检查单列表页并带 createFrom 参数，那边自动打开新建对话框并预选本单为来源 */
const canCreateCustom = computed(() => auth.can('checklist.custom.write'))
function createFromThis() {
  if (!detail.value) return
  navigateTo(`/items/custom-checklists?createFrom=${detail.value.id}`)
}

/** 一条检查项的判据按档分组（档内按接口返回顺序） */
function criteriaTiers(row: ChecklistVersionItemRow): { level: string; items: { seq: string; text: string }[] }[] {
  const tiers: { level: string; items: { seq: string; text: string }[] }[] = []
  for (const c of row.content?.criteria ?? []) {
    let tier = tiers.at(-1)
    if (!tier || tier.level !== c.tierLevel) {
      tier = { level: c.tierLevel, items: [] }
      tiers.push(tier)
    }
    tier.items.push({ seq: c.seq, text: c.text })
  }
  return tiers
}

/** 空库（还没有任何受控检查单）才提示「尚未生成」；筛选无结果时走表格自带的「当前条件下没有检查单」 */
const nothingGenerated = computed(() =>
  status.value !== null && status.value.generated + status.value.pending === 0)

/** 空表时的提示文案：已发布标准尚未生成 / 还没有已发布标准 */
const emptyTitle = computed(() => {
  if (status.value && status.value.publishedGroups > 0) {
    const hint = canSync.value ? '点击上方「生成/更新标准检查单」生成。' : '由持有权限的质量审计管理人员登录后生成。'
    return `已发布标准 ${status.value.publishedGroups} 组尚未生成标准检查单。${hint}`
  }
  return '还没有已发布的标准；标准发布入库后，到这里生成受控的标准检查单。'
})

onMounted(() => {
  loadMeta()
  loadStatus()
  loadRows()
})
</script>

<template>
  <div class="checklists">
    <h2>标准检查单</h2>

    <!-- 顶部汇总条与生成动作（M1（里程碑 1）工单 06）：无权限的人看到一句说明，服务端校验不依赖按钮显隐 -->
    <div class="syncbar">
      <span class="summary">
        已发布标准 {{ status ? status.publishedGroups : '—' }} 组 /
        已生成 {{ status ? status.generated : '—' }} 张 /
        待生成或需更新 {{ status ? status.pending : '—' }} 张
      </span>
      <el-button v-if="canSync" type="primary" :loading="syncing" @click="doSync">生成/更新标准检查单</el-button>
      <span v-else class="muted">{{ SYNC_PERMISSION_HINT }}</span>
    </div>

    <div class="filterbar">
      <div class="field">
        <label>所属专业</label>
        <el-select v-model="disciplineFilter" clearable placeholder="全部专业" style="width: 190px">
          <el-option v-for="d in disciplines" :key="d.code" :value="d.code"
            :label="d.notApplicable ? `${d.code} ${d.name}（不适用）` : `${d.code} ${d.name}`" />
        </el-select>
      </div>
      <div class="field">
        <label>标准版本</label>
        <el-select v-model="versionFilter" clearable placeholder="全部版本" style="width: 190px">
          <el-option v-for="v in versions" :key="v.code" :value="v.code" :label="v.name" :title="v.name" />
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
    </div>

    <div class="table-pane">
      <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
      <!-- 空库提示：已发布标准还没生成过受控检查单（或还没有已发布标准）；筛选无结果不在这里报 -->
      <el-alert v-else-if="!loading && rows.length === 0 && nothingGenerated" type="info" :closable="false" :title="emptyTitle" />
      <el-table v-else :data="rows" border size="small" height="100%" empty-text="当前条件下没有检查单">
        <el-table-column label="序号" width="60" type="index" />
        <el-table-column label="检查单编号" width="130">
          <template #default="{ row }">
            <el-button link type="primary" class="code-link" @click="openDetail(row as ChecklistListRow)">{{ row.code }}</el-button>
          </template>
        </el-table-column>
        <el-table-column label="检查单名称" min-width="280" show-overflow-tooltip>
          <template #default="{ row }">{{ row.name }}</template>
        </el-table-column>
        <el-table-column label="所属专业" width="130">
          <template #default="{ row }">{{ row.disciplines[0] ?? '—' }}（{{ disciplineName(row.disciplines[0] ?? '') }}）</template>
        </el-table-column>
        <el-table-column prop="itemCount" label="检查项数" width="90" />
        <el-table-column label="标准版本" width="100">
          <template #default="{ row }">{{ row.standardVersion ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="版本" width="140">
          <template #default="{ row }">
            第 {{ row.effectiveRevisionNo ?? '—' }} 版
            <el-tag size="small" :type="row.latestRevisionStatus === 'effective' ? 'success' : 'info'">
              {{ revisionStatusLabel[row.latestRevisionStatus ?? ''] ?? row.latestRevisionStatus }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">{{ checklistStatusLabel[row.status] ?? row.status }}</template>
        </el-table-column>
        <el-table-column label="操作" width="70" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row as ChecklistListRow)">查看</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <p class="footnote">
      标准检查单由已发布标准受控生成：条款的组成或内容变化会触发换版，历史版本显示生成时的内容；
      检查单不经审批、不可编辑，变更随标准发布维护（受控导入 → 人工校核 → 发布入库 → 本页生成）进行。
    </p>

    <!-- 一张检查单的详情：头部信息＋版本切换＋检查项（历史版本显示生成时的冻结内容） -->
    <el-drawer v-model="drawerOpen" size="64%">
      <template v-if="drawerLoading && !detail">
        <p class="muted">正在加载检查单详情…</p>
      </template>
      <template v-if="detail">
        <div class="head-line">
          <b class="code">{{ detail.code }}</b>
          <span class="name">{{ detail.name }}</span>
          <!-- 引用创建自制检查单（M1（里程碑 1，检查单）工单 07）：跳到自制检查单页并预选本单为来源；
               有编制权限才显示，服务端校验不依赖按钮显隐 -->
          <el-button v-if="canCreateCustom" link type="primary" class="create-custom"
            @click="createFromThis">引用创建自制检查单</el-button>
        </div>
        <p class="muted">
          {{ detail.standardVersion ?? '—' }} ·
          {{ detail.disciplines[0] ?? '—' }}（{{ disciplineName(detail.disciplines[0] ?? '') }}） ·
          子部分 {{ versionItems?.version.scope.subsection ?? '—' }} ·
          检查项 {{ detail.itemCount }} 条
        </p>
        <div class="version-line">
          <span>版本</span>
          <el-select v-model="selectedRevision" style="width: 220px">
            <el-option v-for="v in detail.versions" :key="v.revisionNo" :value="v.revisionNo"
              :label="`第 ${v.revisionNo} 版（${revisionStatusLabel[v.status] ?? v.status}，${v.itemCount} 项）`" />
          </el-select>
          <span v-if="versionItems" class="muted">
            {{ revisionStatusLabel[versionItems.version.status] ?? versionItems.version.status }}于
            {{ formatChinaTime(versionItems.version.effectiveAt ?? '') || '—' }}
          </span>
        </div>
        <!-- 历史版本的内容冻结标注（D23）：显示生成时的内容，不读现行条款 -->
        <el-alert v-if="versionItems && versionItems.version.status === 'historical'" type="info" :closable="false" class="frozen-note"
          title="历史版本：显示生成时的内容（条款后续被覆盖发布也不影响本版本）" />

        <p v-if="itemsLoading && !versionItems" class="muted">正在加载检查项…</p>
        <el-table v-if="versionItems" :data="versionItems.items" border size="small">
          <el-table-column type="expand" label="条款详情" width="80">
            <template #default="{ row }">
              <div class="provision">
                <h4>标准要求（英文原文）</h4>
                <p class="en pre">{{ row.content?.textEn ?? '—' }}</p>
                <h4>中文正文</h4>
                <p>{{ row.content?.textZh || '待翻译（演示期发布只入库英文原文）' }}</p>
                <h4>指导材料</h4>
                <p class="en pre">{{ row.content?.guidance || '—' }}</p>
                <h4>审计行动（{{ criterionCount(row as ChecklistVersionItemRow) }} 项）</h4>
                <ul v-if="criterionCount(row as ChecklistVersionItemRow)">
                  <li v-for="(a, i) in (row as ChecklistVersionItemRow).content?.actions" :key="i" class="en">{{ a }}</li>
                </ul>
                <p v-else class="muted">无</p>
                <h4>成熟度期望结果</h4>
                <p class="en pre">{{ row.content?.maturityDesired || '—' }}</p>
                <h4>成熟度适用性考虑</h4>
                <p class="en pre">{{ row.content?.maturitySuitability || '—' }}</p>
                <h4>成熟度判据（{{ criterionCount(row as ChecklistVersionItemRow) }} 条）</h4>
                <div v-for="t in criteriaTiers(row as ChecklistVersionItemRow)" :key="t.level" class="tier">
                  <b>{{ t.level }}</b>
                  <p v-for="i in t.items" :key="i.seq" class="en"><code>{{ i.seq }}</code> {{ i.text }}</p>
                </div>
                <p v-if="!criterionCount(row as ChecklistVersionItemRow)" class="muted">无（本条款不适用成熟度评估）。</p>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="条款编号" width="130">
            <template #default="{ row }">{{ row.code ?? row.itemKey }}</template>
          </el-table-column>
          <el-table-column label="检查事项（标准要求英文原文）" min-width="360" show-overflow-tooltip>
            <template #default="{ row }">{{ row.content?.textEn ?? row.requirementText ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="性质" width="80">
            <template #default="{ row }">
              <el-tag size="small" :type="natureTag(row.content?.nature ?? '').type">{{ natureTag(row.content?.nature ?? '').label }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="条款标记" min-width="160" show-overflow-tooltip>
            <template #default="{ row }">{{ (row.content?.markers ?? []).map(markerLabel).join('　') || '—' }}</template>
          </el-table-column>
        </el-table>
        <p class="muted foot">
          本版本内容{{ versionItems?.version.frozen ? '取自生成时的受控快照' : '按现行条款回退显示' }}（ITEM-10/11）；
          审计执行时的评估勾选在检查实施模块进行。
        </p>
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
/* 页面占满内容区：标题/汇总条/筛选条/脚注固定，表格占剩余高度（表头吸顶） */
.checklists { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.checklists .syncbar, .checklists .filterbar { flex: none; }
.syncbar { display: flex; align-items: center; gap: 14px; margin-bottom: 10px; }
.syncbar .summary { font-size: 13px; color: #303133; }
.table-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.footnote { flex: none; margin: 8px 0 0; color: #909399; font-size: 12px; }
.muted { color: #909399; font-size: 12px; }
.code-link { padding: 0; font-weight: 600; }
.head-line { display: flex; align-items: baseline; gap: 10px; margin-bottom: 4px; }
.head-line .code { font-size: 16px; }
.head-line .name { color: #606266; }
.head-line .create-custom { padding: 0; }
.version-line { display: flex; align-items: center; gap: 10px; margin: 8px 0; }
.frozen-note { margin-bottom: 8px; }
.foot { margin-top: 12px; }
.provision h4 { margin: 10px 0 4px; font-size: 13px; color: #303133; }
.provision .en { font-size: 13px; line-height: 1.6; margin: 0; }
.provision .pre { white-space: pre-line; }
.provision ul { margin: 4px 0 0 18px; padding: 0; }
.provision .tier { margin-bottom: 10px; }
.provision code { background: #f4f4f5; padding: 0 4px; border-radius: 3px; }
</style>
