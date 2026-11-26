<script setup lang="ts">
// 已实施检查单队列页（M2（里程碑 2，计划与执行）工单 05＋07，EXEC-02）：first_submitted_at 非空的实例
// （含待复核与退回补充——退回补充的行同时出现在待实施页并标红，D11）；列与待实施页一致，
// 行内动作：查看/继续填写（评估页）、提交历史（EXEC-14 的对比抽屉）、复核（组长视角——EXEC-20）。
import type { ExecutionQueueRow } from '~~/server/utils/execution-service'
import type { ExecutionDetailView } from '~~/server/utils/execution-service'
import { errorReason } from '~/utils/error-reason'
import { useAuthStore } from '~/stores/auth'

useHead({ title: '已实施检查单' })

const auth = useAuthStore()
const canWrite = computed(() => auth.can('plan.write'))

const items = ref<ExecutionQueueRow[]>([])
const loading = ref(false)
const errorMessage = ref<string | null>(null)

async function load() {
  loading.value = true
  try {
    const res = await $fetch<{ items: ExecutionQueueRow[] }>('/api/executions?view=done')
    items.value = res.items
    errorMessage.value = null
  } catch (err) {
    errorMessage.value = errorReason(err, '已实施队列加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}
onMounted(() => load())

const STATUS_TAG: Record<string, 'primary' | 'warning' | 'danger' | 'success' | 'info'> = {
  submitted: 'success',
  returned: 'danger',
  approved: 'success',
}
const statusText = (row: ExecutionQueueRow) => (row.status === 'returned' ? '退回补充' : row.statusLabel)

function open(row: ExecutionQueueRow) {
  navigateTo(`/execution/assessment?id=${row.executionId}`)
}

// ---------- 提交历史抽屉（EXEC-14） ----------
const historyOpen = ref(false)
const historyExecutionId = ref(0)
function openHistory(row: ExecutionQueueRow) {
  historyExecutionId.value = row.executionId
  historyOpen.value = true
}

// ---------- 组长复核（EXEC-20：通过＝锁定；退回＝意见必填可补充重提） ----------
const reviewOpen = ref(false)
const reviewExecutionId = ref(0)
const reviewDecision = ref<'approve' | 'return'>('approve')
const reviewComment = ref('')
const reviewing = ref(false)

/** 组长视角的复核入口：已提交待复核即可发起；服务端按任务组长校验（非组长 403） */
function openReview(row: ExecutionQueueRow) {
  reviewExecutionId.value = row.executionId
  reviewDecision.value = 'approve'
  reviewComment.value = ''
  reviewOpen.value = true
}

async function doReview() {
  reviewing.value = true
  try {
    await $fetch(`/api/executions/${reviewExecutionId.value}/review`, {
      method: 'POST',
      body: { decision: reviewDecision.value, comment: reviewComment.value || undefined },
    })
    ElMessage.success(reviewDecision.value === 'approve' ? '复核通过：评估与问题来源已锁定' : '已退回补充：负责人会收到待办')
    reviewOpen.value = false
    await load()
  } catch (err) {
    ElMessage.error(errorReason(err, '复核失败'))
  } finally {
    reviewing.value = false
  }
}
</script>

<template>
  <div class="queue-page">
    <h2>已实施检查单</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="已经提交过的检查单都在这里（含待复核与退回补充）：打开可查看填写内容与提交历史对比；退回补充的实例标红、需要补充后重新提交，完成数保留（退回不扣减、重提不重复计数）。"
      description="复核由任务组长办理：通过即锁定评估与问题来源；退回必须填写意见。" />
    <el-alert v-if="errorMessage" type="error" :closable="false" :title="errorMessage" />
    <el-table v-else v-loading="loading" :data="items" border size="small" empty-text="还没有提交过的检查单（首次提交后出现在这里）">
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
      <el-table-column label="操作" width="200" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="open(row as ExecutionQueueRow)">
            {{ (row as ExecutionQueueRow).status === 'returned' ? '继续填写' : '查看' }}
          </el-button>
          <el-button link type="info" @click="openHistory(row as ExecutionQueueRow)">提交历史</el-button>
          <el-button v-if="(row as ExecutionQueueRow).status === 'submitted'" link type="warning" @click="openReview(row as ExecutionQueueRow)">复核</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 提交历史与对比（EXEC-14，已实施页与评估页共用组件） -->
    <ExecutionSubmissions v-if="historyExecutionId" v-model="historyOpen" :execution-id="historyExecutionId" :detail="null" />

    <!-- 复核对话框（组长视角；服务端按任务组长校验） -->
    <el-dialog v-model="reviewOpen" title="复核提交" width="520px" :close-on-click-modal="false">
      <el-radio-group v-model="reviewDecision">
        <el-radio-button value="approve">通过（锁定）</el-radio-button>
        <el-radio-button value="return">退回补充</el-radio-button>
      </el-radio-group>
      <el-input v-model="reviewComment" type="textarea" :rows="3" class="review-comment"
        :placeholder="reviewDecision === 'return' ? '退回必须填写意见（负责人据此补充）' : '复核意见（可空）'" />
      <el-alert v-if="reviewDecision === 'approve'" type="info" :closable="false" class="review-tip"
        title="通过后该次提交与实例转「已复核」，评估与问题来源锁定，当前不允许更正。" />
      <template #footer>
        <el-button @click="reviewOpen = false">取消</el-button>
        <el-button type="primary" :loading="reviewing" @click="doReview">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.queue-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
.task-code { margin-right: 6px; }
.muted { color: #909399; font-size: 12px; }
.review-comment { margin-top: 12px; }
.review-tip { margin-top: 10px; }
</style>
