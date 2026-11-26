<script setup lang="ts">
// 待实施检查单队列页（M2（里程碑 2，计划与执行）工单 05，EXEC-01）：已下发且状态未开始/填写中/退回补充的实例
// （调减转 reduced 的退出队列）；列：任务、单位、检查单、版本、负责人、计划执行日、进度（已评估/总项数）、状态。
// 可见范围＝本人为负责人或分工成员，持 plan.write 者全量（服务端过滤）；退回补充的行同时出现在已实施页（D11）。
// 工单 08 增补：每行「导出离线文件」（JSON（JavaScript 对象表示法）附件）与「回传离线文件」向导入口
// （需 offline.transfer 权限；服务端仍会校验任务成员与范围——D15）。
import type { ExecutionQueueRow } from '~~/server/utils/execution-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'

useHead({ title: '待实施检查单' })

const auth = useAuthStore()
/** 离线往返权限（offline.transfer）：无权限的人不显示入口，服务端仍会校验 */
const canOffline = computed(() => auth.can('offline.transfer'))

const items = ref<ExecutionQueueRow[]>([])
const loading = ref(false)
const errorMessage = ref<string | null>(null)

async function load() {
  loading.value = true
  try {
    const res = await $fetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=pending')
    items.value = res.items
    errorMessage.value = null
  } catch (err) {
    errorMessage.value = errorReason(err, '待实施队列加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}
onMounted(() => load())

const STATUS_TAG: Record<string, 'primary' | 'warning' | 'danger' | 'success' | 'info'> = {
  not_started: 'primary',
  filling: 'warning',
  returned: 'danger',
}
const statusText = (row: ExecutionQueueRow) => (row.status === 'returned' ? '退回补充' : row.statusLabel)

function open(row: ExecutionQueueRow) {
  navigateTo(`/execution/assessment?id=${row.executionId}`)
}

// ---------- 离线导出与回传（工单 08） ----------
const offlineReturnOpen = ref(false)
const offlineExecutionId = ref(0)

function exportOffline(row: ExecutionQueueRow) {
  const a = document.createElement('a')
  a.href = `/api/executions/${row.executionId}/offline/export`
  a.rel = 'noopener'
  a.click()
  ElMessage.success(`「${row.checklistCode}」的离线文件已开始下载（导出不锁版；导出记录已留痕）`)
}

function openReturn(row: ExecutionQueueRow) {
  offlineExecutionId.value = row.executionId
  offlineReturnOpen.value = true
}

async function onOfflineApplied() {
  ElMessage.success('离线回传已应用：在线记录已更新')
  await load()
}
</script>

<template>
  <div class="queue-page">
    <h2>待实施检查单</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="已下发、还没复核完成的检查单都在这里：打开后逐项填写结论、实际评估日期、说明、参考文件、审计行动与成熟度，页面自动保存；退回补充的实例标红并同时出现在「已实施检查单」。"
      description="可见范围：分配给本人或本人有分工的检查单；持编制权限的人看全部。" />
    <el-alert v-if="errorMessage" type="error" :closable="false" :title="errorMessage" />
    <el-table v-else v-loading="loading" :data="items" border size="small" empty-text="暂无待实施的检查单（下发后出现在这里）">
      <el-table-column label="任务" min-width="150" show-overflow-tooltip>
        <template #default="{ row }">
          <span class="task-code">{{ (row as ExecutionQueueRow).taskCode }}</span>
          <span class="muted">{{ (row as ExecutionQueueRow).taskName }}</span>
        </template>
      </el-table-column>
      <el-table-column label="单位" width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as ExecutionQueueRow).unitName }}</template>
      </el-table-column>
      <el-table-column label="检查单" min-width="170" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as ExecutionQueueRow).checklistCode }} {{ (row as ExecutionQueueRow).checklistName }}</template>
      </el-table-column>
      <el-table-column label="版本" width="70">
        <template #default="{ row }">第 {{ (row as ExecutionQueueRow).versionRevisionNo }} 版</template>
      </el-table-column>
      <el-table-column label="负责人" width="90">
        <template #default="{ row }">{{ (row as ExecutionQueueRow).ownerName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="计划执行日" width="110">
        <template #default="{ row }">{{ (row as ExecutionQueueRow).scheduledDate ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="进度（已评估/总项数）" width="150">
        <template #default="{ row }">{{ (row as ExecutionQueueRow).assessedCount }} / {{ (row as ExecutionQueueRow).totalCount }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="STATUS_TAG[(row as ExecutionQueueRow).status] ?? 'info'">{{ statusText(row as ExecutionQueueRow) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="216" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="open(row as ExecutionQueueRow)">
            {{ (row as ExecutionQueueRow).status === 'returned' ? '继续填写' : '打开填写' }}
          </el-button>
          <template v-if="canOffline">
            <el-button link type="primary" @click="exportOffline(row as ExecutionQueueRow)">导出离线</el-button>
            <el-button link type="primary" @click="openReturn(row as ExecutionQueueRow)">回传离线</el-button>
          </template>
        </template>
      </el-table-column>
    </el-table>

    <!-- 回传离线文件向导（工单 08：选文件 → 预览清单 → 确认应用） -->
    <ExecutionOfflineReturn v-if="offlineExecutionId" v-model="offlineReturnOpen" :execution-id="offlineExecutionId" @applied="onOfflineApplied" />
  </div>
</template>

<style scoped>
.queue-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
.task-code { margin-right: 6px; }
.muted { color: #909399; font-size: 12px; }
</style>
