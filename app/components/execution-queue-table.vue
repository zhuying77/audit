<script setup lang="ts">
// 待实施／已实施检查单两页共用的筛选栏与列表（对齐原型 m4（审计检查实施）：筛选＝被审计单位、状态、关键词；
// 列＝检查单/版本、所属审计任务、被审计单位、执行人、评估进度、发现/观察、完成期限/实施日期、状态）。
// 筛选在前端对已取回的行做（队列行数按本人范围过滤后很少）；行内动作由页面通过 actions 插槽给出。
import type { ExecutionQueueRow } from '~~/server/utils/execution-service'

const props = defineProps<{
  items: ExecutionQueueRow[]
  loading: boolean
  emptyText: string
  /** 状态 → 标签颜色 */
  statusTag: Record<string, 'primary' | 'warning' | 'danger' | 'success' | 'info'>
  actionsWidth?: number
}>()

const unit = ref('')
const status = ref('')
const keyword = ref('')

const unitOptions = computed(() => [...new Set(props.items.map((r) => r.unitName).filter(Boolean))].sort())
const statusOptions = computed(() => {
  const seen = new Map<string, string>()
  for (const r of props.items) seen.set(r.status, r.statusLabel)
  return [...seen.entries()].map(([value, label]) => ({ value, label }))
})

const rows = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  return props.items.filter((r) => {
    if (unit.value && r.unitName !== unit.value) return false
    if (status.value && r.status !== status.value) return false
    if (!q) return true
    return [r.checklistCode, r.checklistName, r.taskCode, r.taskName, r.ownerName ?? '']
      .some((t) => t.toLowerCase().includes(q))
  })
})

function percent(r: ExecutionQueueRow) {
  return r.totalCount ? Math.round((r.assessedCount / r.totalCount) * 100) : 0
}
function reset() {
  unit.value = ''
  status.value = ''
  keyword.value = ''
}
</script>

<template>
  <div class="queue-table">
    <div class="filter-bar">
      <el-select v-model="unit" placeholder="被审计单位" clearable size="small" class="f-unit">
        <el-option v-for="u in unitOptions" :key="u" :label="u" :value="u" />
      </el-select>
      <el-select v-model="status" placeholder="状态" clearable size="small" class="f-status">
        <el-option v-for="s in statusOptions" :key="s.value" :label="s.label" :value="s.value" />
      </el-select>
      <el-input v-model="keyword" placeholder="检查单编号／名称、任务、执行人" clearable size="small" class="f-keyword" />
      <el-button size="small" @click="reset">重置</el-button>
      <span class="muted count">共 {{ rows.length }} 份<template v-if="rows.length !== items.length">（全部 {{ items.length }} 份）</template></span>
    </div>
    <el-table v-loading="loading" :data="rows" border size="small" :empty-text="emptyText"
      :row-class-name="({ row }: { row: ExecutionQueueRow }) => (row.returned ? 'row-returned' : '')">
      <el-table-column label="检查单 / 版本" min-width="200" show-overflow-tooltip>
        <template #default="{ row }">
          <span class="code">{{ (row as ExecutionQueueRow).checklistCode }}</span>
          <span>{{ (row as ExecutionQueueRow).checklistName }}</span>
          <span class="muted"> · 第 {{ (row as ExecutionQueueRow).versionRevisionNo }} 版</span>
        </template>
      </el-table-column>
      <el-table-column label="所属审计任务" min-width="170" show-overflow-tooltip>
        <template #default="{ row }">
          <span class="code">{{ (row as ExecutionQueueRow).taskCode }}</span>
          <span class="muted">{{ (row as ExecutionQueueRow).taskName }}</span>
        </template>
      </el-table-column>
      <el-table-column label="被审计单位" width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as ExecutionQueueRow).unitName || '—' }}</template>
      </el-table-column>
      <el-table-column label="执行人" width="80">
        <template #default="{ row }">{{ (row as ExecutionQueueRow).ownerName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="评估进度" width="130">
        <template #default="{ row }">
          <el-progress :percentage="percent(row as ExecutionQueueRow)" :stroke-width="6" :show-text="false" />
          <span class="muted">{{ (row as ExecutionQueueRow).assessedCount }} / {{ (row as ExecutionQueueRow).totalCount }} 项</span>
        </template>
      </el-table-column>
      <el-table-column label="发现 / 观察" width="96">
        <template #default="{ row }">
          <span :class="{ hot: (row as ExecutionQueueRow).findingCount > 0 }">{{ (row as ExecutionQueueRow).findingCount }}</span>
          <span class="muted"> / </span>
          <span>{{ (row as ExecutionQueueRow).observationCount }}</span>
          <el-tooltip v-if="(row as ExecutionQueueRow).pendingCategoryCount" placement="top"
            :content="`另有 ${(row as ExecutionQueueRow).pendingCategoryCount} 条问题草稿，提交时按条款性质或风险等级判定类别`">
            <span class="muted"> +{{ (row as ExecutionQueueRow).pendingCategoryCount }}</span>
          </el-tooltip>
        </template>
      </el-table-column>
      <el-table-column label="完成期限 / 实施日期" width="150">
        <template #default="{ row }">
          <div>{{ (row as ExecutionQueueRow).taskEndDate ?? (row as ExecutionQueueRow).scheduledDate ?? '—' }}</div>
          <div class="muted">{{ (row as ExecutionQueueRow).lastAssessedOn ? `实施 ${(row as ExecutionQueueRow).lastAssessedOn}` : '尚未实施' }}</div>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="96">
        <template #default="{ row }">
          <el-tag size="small" :type="statusTag[(row as ExecutionQueueRow).status] ?? 'info'">{{ (row as ExecutionQueueRow).statusLabel }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" :width="actionsWidth ?? 200" fixed="right">
        <template #default="{ row }">
          <slot name="actions" :row="(row as ExecutionQueueRow)" />
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<style scoped>
.filter-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
.f-unit { width: 150px; }
.f-status { width: 120px; }
.f-keyword { width: 240px; }
.count { margin-left: auto; }
.code { margin-right: 6px; font-weight: 500; }
.muted { color: #909399; font-size: 12px; }
.hot { color: #f56c6c; font-weight: 600; }
:deep(.row-returned) td { background: #fef0f0 !important; }
</style>
