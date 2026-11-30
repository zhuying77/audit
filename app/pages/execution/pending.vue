<script setup lang="ts">
// 待实施检查单队列页（M2（里程碑 2，计划与执行）工单 05，EXEC-01）：已下发且状态未开始/填写中/退回补充的实例
// （调减转 reduced 的退出队列）；筛选栏与列对齐原型 m4（审计检查实施）——见共用组件 execution-queue-table。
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
    <ExecutionQueueTable v-else :items="items" :loading="loading" :status-tag="STATUS_TAG" :actions-width="250"
      empty-text="暂无待实施的检查单（下发后出现在这里）">
      <template #actions="{ row }">
        <el-button link type="primary" @click="open(row)">{{ row.status === 'returned' ? '继续填写' : '打开填写' }}</el-button>
        <template v-if="canOffline">
          <el-button link type="primary" @click="exportOffline(row)">导出离线</el-button>
          <el-button link type="primary" @click="openReturn(row)">回传离线</el-button>
        </template>
      </template>
    </ExecutionQueueTable>

    <!-- 回传离线文件向导（工单 08：选文件 → 预览清单 → 确认应用） -->
    <ExecutionOfflineReturn v-if="offlineExecutionId" v-model="offlineReturnOpen" :execution-id="offlineExecutionId" @applied="onOfflineApplied" />
  </div>
</template>

<style scoped>
.queue-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
</style>
