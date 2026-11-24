<script setup lang="ts">
// 标准检查单页（T5，基线 = 原型 m3「标准IOSA（国际航协运行安全审计）检查单」）：按子部分自动组装的只读检查单列表与内容。
// 组单口径与 T4 发布摘要一致：已发布条款按（版本, 专业, 子部分）聚合的派生视图，不建检查单表（设计文档 §6 / D1）。
// 只读引用（ITEM-10/11）：本页不提供编辑入口，检查单内容随标准版本发布维护。
import type { ChecklistContent, ChecklistGroup } from '~~/server/utils/item-library-service'
import type { DisciplineOption } from '~~/server/utils/user-service'
import { errorReason } from '~/utils/error-reason'
import { markerLabel, natureTag } from '~/utils/standard-labels'

useHead({ title: '标准检查单' })

const groups = ref<ChecklistGroup[]>([])
const total = ref(0)
const loading = ref(true)
const loadError = ref<string | null>(null)
const disciplines = ref<DisciplineOption[]>([])
const versions = ref<{ code: string; name: string }[]>([])

const disciplineFilter = ref('')
const versionFilter = ref('')
const searchInput = ref('')
const appliedQuery = ref('')

const drawerOpen = ref(false)
const drawerLoading = ref(false)
const content = ref<ChecklistContent | null>(null)

function buildQuery(): string {
  const qp = new URLSearchParams()
  if (versionFilter.value) qp.set('version', versionFilter.value)
  if (disciplineFilter.value) qp.set('discipline', disciplineFilter.value)
  if (appliedQuery.value) qp.set('q', appliedQuery.value)
  return qp.toString()
}

/** 请求序号：连续切换筛选时，先发出、后返回的响应不能盖掉后一次筛选的结果 */
let loadSeq = 0
async function loadGroups() {
  const seq = ++loadSeq
  loading.value = true
  try {
    const res = await $fetch<{ total: number; groups: ChecklistGroup[] }>(`/api/standard/checklists?${buildQuery()}`)
    if (seq !== loadSeq) return
    groups.value = res.groups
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

function applySearch() {
  appliedQuery.value = searchInput.value.trim()
  loadGroups()
}

function resetFilters() {
  disciplineFilter.value = ''
  versionFilter.value = ''
  searchInput.value = ''
  appliedQuery.value = ''
  loadGroups()
}

watch([disciplineFilter, versionFilter], loadGroups)

/** 查看一张检查单的内容（只读）：条款按编号自然序排列 */
async function openGroup(g: ChecklistGroup) {
  drawerOpen.value = true
  drawerLoading.value = true
  try {
    const qp = new URLSearchParams({ version: g.versionCode, discipline: g.disciplineCode, subsection: g.subsectionCode })
    content.value = await $fetch<ChecklistContent>(`/api/standard/checklists/content?${qp.toString()}`)
  } catch (err) {
    ElMessage.error(errorReason(err, '检查单内容加载失败，请稍后重试'))
    content.value = null
  } finally {
    drawerLoading.value = false
  }
}

onMounted(() => {
  loadMeta()
  loadGroups()
})
</script>

<template>
  <div class="checklists">
    <h2>标准检查单</h2>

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
      <span class="push muted">{{ loading ? '正在加载…' : `共 ${total} 组检查单` }}</span>
    </div>

    <div class="table-pane">
      <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
      <el-table v-else :data="groups" border size="small" height="100%" empty-text="当前条件下没有检查单">
        <el-table-column label="序号" width="60" type="index" />
      <el-table-column label="检查单编号" width="130">
        <template #default="{ row }">
          <el-button link type="primary" class="code-link" @click="openGroup(row as ChecklistGroup)">{{ row.disciplineCode }} {{ row.subsectionCode }}</el-button>
        </template>
      </el-table-column>
        <el-table-column label="检查单名称" min-width="300" show-overflow-tooltip>
          <template #default="{ row }">{{ row.subsectionTitle ?? '（子部分标题未登记）' }}</template>
        </el-table-column>
        <el-table-column label="所属专业" width="130">
          <template #default="{ row }">{{ row.disciplineCode }}（{{ row.disciplineName }}）</template>
        </el-table-column>
        <el-table-column prop="itemCount" label="检查项数" width="90" />
        <el-table-column prop="versionCode" label="标准版本" width="100" />
        <el-table-column label="操作" width="70" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openGroup(row as ChecklistGroup)">查看</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <p class="footnote">
      按子部分自动组装的只读视图，与发布入库的组单口径一致；检查单内容引用标准条款原文，不提供编辑入口，
      变更随标准版本维护（受控导入 → 人工校核 → 发布入库）进行。
    </p>

    <!-- 一张检查单的内容（只读引用）：条款编号 + 标准要求原文 -->
    <el-drawer v-model="drawerOpen" size="62%">
      <template v-if="drawerLoading && !content">
        <p class="muted">正在加载检查单内容…</p>
      </template>
      <template v-if="content">
        <div class="head-line">
          <b class="code">{{ content.disciplineCode }} {{ content.subsectionCode }}</b>
          <span class="name">{{ content.subsectionTitle ?? '' }}</span>
        </div>
        <p class="muted">
          {{ content.versionCode }} · {{ content.disciplineCode }}（{{ content.disciplineName }}） · 检查项 {{ content.itemCount }} 条
        </p>
        <el-table :data="content.items" border size="small">
          <el-table-column prop="code" label="条款编号" width="130" />
          <el-table-column prop="textEn" label="检查事项（标准要求英文原文）" min-width="380" show-overflow-tooltip />
          <el-table-column label="性质" width="80">
            <template #default="{ row }">
              <el-tag size="small" :type="natureTag(row.nature).type">{{ natureTag(row.nature).label }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="条款标记" min-width="170" show-overflow-tooltip>
            <template #default="{ row }">{{ row.markers.map(markerLabel).join('　') || '—' }}</template>
          </el-table-column>
        </el-table>
        <p class="muted foot">
          此检查单由已发布标准条款引用组成，标准原文不可修改（只读引用来源，ITEM-10/11）；审计执行时的评估勾选在检查实施模块进行。
        </p>
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
/* 页面占满内容区：标题/筛选条/脚注固定，表格占剩余高度（表头吸顶） */
.checklists { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.checklists .filterbar { flex: none; }
.table-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.footnote { flex: none; margin: 8px 0 0; color: #909399; font-size: 12px; }
.muted { color: #909399; font-size: 12px; }
.code-link { padding: 0; font-weight: 600; }
.head-line { display: flex; align-items: baseline; gap: 10px; margin-bottom: 4px; }
.head-line .code { font-size: 16px; }
.head-line .name { color: #606266; }
.foot { margin-top: 12px; }
</style>
