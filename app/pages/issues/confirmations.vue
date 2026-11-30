<script setup lang="ts">
// 整改闭环 › 现场问题确认单（原型 m5（整改闭环）页签；需求 10.2 节 CONFIRM-01—05）：确认单逐单列表。
// 一个问题一份确认单（已确认的业务裁定：不做跨问题组单），所以列表按单逐行列出；编制、核对、签认与附件
// 仍在不符合项台账的问题详情里办理——「查看 / 办理」跳过去并直接打开该问题。
// 流程：审计人员编制 → 被审计单位接口人核对 → 被审计单位领导签认生效（可退回补充后重提，不加组长审批）。
import type { ConfirmationListRow } from '~~/server/utils/confirmation-service'
import type { OrgNode } from '~~/server/utils/user-service'
import { CONFIRMATION_STATUS_LABELS, issueCategoryLabel, issueStatusLabel } from '~~/server/utils/issue-labels'
import { flattenOrgs } from '~/utils/org-tree'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

useHead({ title: '现场问题确认单' })

const STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  draft: 'info', checking: 'primary', signing: 'warning', returned: 'danger', effective: 'success',
}
const fmtTime = (value: string | null | undefined) => (value ? formatChinaTime(value) : '—')

const filter = reactive({ status: '' as string, departmentId: null as number | null, keyword: '' })
const list = ref<{ total: number; items: ConfirmationListRow[] }>({ total: 0, items: [] })
const loading = ref(false)
const loadError = ref<string | null>(null)
const unitOptions = ref<{ id: number; label: string }[]>([])

async function load() {
  loading.value = true
  loadError.value = null
  try {
    const query: Record<string, string> = {}
    if (filter.status) query.status = filter.status
    if (filter.departmentId !== null) query.departmentId = String(filter.departmentId)
    if (filter.keyword.trim()) query.keyword = filter.keyword.trim()
    list.value = await $fetch<{ total: number; items: ConfirmationListRow[] }>('/api/confirmations', { query })
  } catch (err) {
    loadError.value = errorReason(err, '确认单列表加载失败')
  } finally {
    loading.value = false
  }
}

function reset() {
  filter.status = ''
  filter.departmentId = null
  filter.keyword = ''
}

watch(() => ({ ...filter }), () => { void load() })
onMounted(async () => {
  void load()
  try {
    const orgs = await $fetch<{ items: OrgNode[] }>('/api/roster/organizations')
    unitOptions.value = flattenOrgs(orgs.items).map((n) => ({ id: n.id, label: n.name }))
  } catch { /* 单位候选取不到不阻塞列表 */ }
})

/** 各状态的单数（在当前筛选结果里统计，给页头一眼看清还有多少待核对、待签认） */
const counts = computed(() => {
  const c: Record<string, number> = {}
  for (const r of list.value.items) c[r.status] = (c[r.status] ?? 0) + 1
  return c
})
</script>

<template>
  <div class="confirm-page">
    <h2>现场问题确认单</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="一个问题对应一份确认单：审计人员编制 → 被审计单位接口人核对 → 被审计单位领导签认生效，可退回补充后重提。确认单保存生成时的内容快照，签认绑定所签内容版本；生效后从次一工作日起算整改期限。编制与办理在问题详情的「现场问题确认单」区块。" />

    <div class="stat-row">
      <span v-for="(label, code) in CONFIRMATION_STATUS_LABELS" :key="code" class="stat"
        :class="{ active: filter.status === code }" @click="filter.status = filter.status === code ? '' : String(code)">
        {{ label }} <b>{{ counts[code] ?? 0 }}</b>
      </span>
    </div>

    <div class="filter-bar">
      <el-select v-model="filter.departmentId" filterable clearable placeholder="被审计单位" style="width: 180px">
        <el-option v-for="u in unitOptions" :key="u.id" :value="u.id" :label="u.label" />
      </el-select>
      <el-select v-model="filter.status" clearable placeholder="状态" style="width: 130px">
        <el-option v-for="(label, code) in CONFIRMATION_STATUS_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <el-input v-model="filter.keyword" placeholder="确认单编号、问题编号或事实" clearable style="width: 240px" />
      <el-button link @click="reset">重置</el-button>
      <span class="muted push">{{ loading ? '正在加载…' : `共 ${list.total} 份` }}</span>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <el-table v-loading="loading" :data="list.items" border size="small"
      empty-text="还没有确认单（在不符合项台账打开待确认的问题，点「编制确认单」）">
      <el-table-column label="确认单编号" width="200">
        <template #default="{ row }">
          <div class="code">{{ (row as ConfirmationListRow).number }}</div>
          <div class="muted">内容版本 v{{ (row as ConfirmationListRow).contentRevision }}</div>
        </template>
      </el-table-column>
      <el-table-column label="问题 / 事实" min-width="260" show-overflow-tooltip>
        <template #default="{ row }">
          <div class="code">{{ (row as ConfirmationListRow).issueNumber }}
            <span class="muted">· {{ (row as ConfirmationListRow).category ? issueCategoryLabel((row as ConfirmationListRow).category!) : '—' }}</span>
          </div>
          <div class="muted ellipsis">{{ (row as ConfirmationListRow).fact ?? '—' }}</div>
        </template>
      </el-table-column>
      <el-table-column label="审计任务" width="120">
        <template #default="{ row }">{{ (row as ConfirmationListRow).taskCode ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="被审计单位" width="120" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as ConfirmationListRow).departmentName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="编制人 / 时间" width="170">
        <template #default="{ row }">
          <div>{{ (row as ConfirmationListRow).preparedByName ?? '—' }}</div>
          <div class="muted">{{ fmtTime((row as ConfirmationListRow).preparedAt) }}</div>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="STATUS_TYPE[(row as ConfirmationListRow).status] ?? 'info'">{{ (row as ConfirmationListRow).statusLabel }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="签认人 / 时间" width="190">
        <template #default="{ row }">
          <template v-if="(row as ConfirmationListRow).signedAt">
            <div>{{ (row as ConfirmationListRow).signedByName ?? '—' }}</div>
            <div class="muted">{{ fmtTime((row as ConfirmationListRow).signedAt) }}</div>
          </template>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="问题状态" width="90">
        <template #default="{ row }">{{ issueStatusLabel((row as ConfirmationListRow).issueStatus) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="100" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" size="small"
            @click="navigateTo(`/issues?issueId=${(row as ConfirmationListRow).issueId}`)">查看 / 办理</el-button>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<style scoped>
.head-note { margin-bottom: 10px; }
.stat-row { display: flex; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
.stat { border: 1px solid var(--el-border-color); border-radius: 14px; padding: 2px 12px; cursor: pointer; font-size: 13px; }
.stat.active { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.filter-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
.push { margin-left: auto; }
.muted { color: #909399; font-size: 12px; }
.code { font-family: ui-monospace, monospace; font-size: 12px; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
