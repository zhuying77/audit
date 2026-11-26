<script setup lang="ts">
// 提交历史与对比抽屉（M2（里程碑 2，计划与执行）工单 07，EXEC-14）：历次提交快照与当前记录对比，
// 标明来源与日期；同一实例仅一份待复核、一份已复核提交（库约束）。已实施页与评估页共用这一个组件。
import type { ExecutionDetailView } from '~~/server/utils/execution-service'
import type { SubmissionRow } from '~~/server/utils/submission-service'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

const props = defineProps<{ executionId: number; detail: ExecutionDetailView | null }>()
const visible = defineModel<boolean>({ required: true })

const REVIEW_TAG: Record<string, 'success' | 'danger' | 'warning'> = {
  pending: 'warning',
  approved: 'success',
  returned: 'danger',
}
const REVIEW_TEXT: Record<string, string> = { pending: '待复核', approved: '复核通过', returned: '已退回' }
const CONCLUSION_TEXT: Record<string, string> = {
  documented_implemented: '已文件化且已实施',
  documented_only: '仅文件化未实施',
  implemented_only: '已实施未文件化',
  neither: '均未落实',
  conforming: '符合',
  nonconforming: '不符合',
  not_applicable: '不适用',
}

const rows = ref<SubmissionRow[]>([])
const loading = ref(false)
const errorMessage = ref<string | null>(null)
/** 打开的那次快照（对比视图的数据来源） */
const openedNo = ref<number | null>(null)
const openedSnapshot = ref<{ submittedAt?: string; submittedBy?: { name?: string }; items?: { itemKey: string; displayNo: string; conclusion: string | null; assessedOn: string | null; comment: string | null; updatedRevision?: number }[] } | null>(null)

async function load() {
  loading.value = true
  errorMessage.value = null
  openedNo.value = null
  openedSnapshot.value = null
  try {
    const res = await $fetch<SubmissionRow[]>(`/api/executions/${props.executionId}/submissions`)
    rows.value = res
    if (!res.length) errorMessage.value = '尚未提交：这张检查单还没有提交记录（首次提交后这里出现可对比的快照）'
  } catch (err) {
    errorMessage.value = errorReason(err, '提交历史加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}
watch(() => [visible.value, props.executionId], () => { if (visible.value) load() })

async function openSnapshot(no: number) {
  try {
    const snap = await $fetch<{ submittedAt?: string; submittedBy?: { name?: string }; items?: { itemKey: string; displayNo: string; conclusion: string | null; assessedOn: string | null; comment: string | null; updatedRevision?: number }[] }>(
      `/api/executions/${props.executionId}/submissions/${no}`)
    openedNo.value = no
    openedSnapshot.value = snap
  } catch (err) {
    ElMessage.error(errorReason(err, '提交快照读取失败，请稍后重试'))
  }
}

/** 当前记录里同一检查项（对比用） */
const currentByKey = computed(() => new Map((props.detail?.items ?? []).map((i) => [i.itemKey, i])))

/** 一次快照行与当前记录的差异（结论、实际评估日期、说明任一不同即标「与当前有差异」） */
function diffOf(item: { itemKey: string; conclusion: string | null; assessedOn: string | null; comment: string | null }): 'same' | 'diff' | 'gone' {
  const current = currentByKey.value.get(item.itemKey)
  if (!current) return 'gone'
  const same = current.conclusion === item.conclusion
    && (current.assessedOn ?? null) === (item.assessedOn ?? null)
    && (current.comment ?? null) === (item.comment ?? null)
  return same ? 'same' : 'diff'
}

const conclusionText = (value: string | null) => (value ? CONCLUSION_TEXT[value] ?? value : '未填写')
</script>

<template>
  <el-drawer v-model="visible" size="72%" title="提交历史与对比（EXEC-14）">
    <p v-if="loading" class="muted">正在加载提交历史…</p>
    <template v-else>
      <el-alert v-if="errorMessage" type="info" :closable="false" :title="errorMessage" />
      <el-table v-else :data="rows" border size="small">
        <el-table-column label="第几次提交" width="100">
          <template #default="{ row }">第 {{ (row as SubmissionRow).submissionNo }} 次</template>
        </el-table-column>
        <el-table-column label="提交时间" width="160">
          <template #default="{ row }">{{ formatChinaTime((row as SubmissionRow).submittedAt) }}</template>
        </el-table-column>
        <el-table-column label="提交人" width="100">
          <template #default="{ row }">{{ (row as SubmissionRow).submittedByName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="复核状态" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="REVIEW_TAG[(row as SubmissionRow).reviewStatus] ?? 'info'">{{ REVIEW_TEXT[(row as SubmissionRow).reviewStatus] ?? (row as SubmissionRow).reviewStatus }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="复核人 / 意见" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">
            <template v-if="(row as SubmissionRow).reviewedByName">{{ (row as SubmissionRow).reviewedByName }}{{ (row as SubmissionRow).reviewComment ? `：${(row as SubmissionRow).reviewComment}` : '' }}</template>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="150" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openSnapshot((row as SubmissionRow).submissionNo)">
              {{ openedNo === (row as SubmissionRow).submissionNo ? '收起快照' : '查看快照与当前对比' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <template v-if="openedSnapshot">
        <h4 class="section-head">
          第 {{ openedNo }} 次提交的冻结快照（来源：{{ openedSnapshot.submittedBy?.name ?? '—' }} · {{ openedSnapshot.submittedAt ? formatChinaTime(openedSnapshot.submittedAt) : '—' }}）
        </h4>
        <el-table :data="openedSnapshot.items ?? []" border size="small">
          <el-table-column label="检查项" width="110">
            <template #default="{ row }">{{ (row as { displayNo: string }).displayNo }}</template>
          </el-table-column>
          <el-table-column label="快照结论" width="150">
            <template #default="{ row }">{{ conclusionText((row as { conclusion: string | null }).conclusion) }}</template>
          </el-table-column>
          <el-table-column label="快照评估日期" width="120">
            <template #default="{ row }">{{ (row as { assessedOn: string | null }).assessedOn ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="快照说明" min-width="180" show-overflow-tooltip>
            <template #default="{ row }">{{ (row as { comment: string | null }).comment ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="与当前记录对比" width="130">
            <template #default="{ row }">
              <el-tag v-if="diffOf(row as { itemKey: string; conclusion: string | null; assessedOn: string | null; comment: string | null }) === 'same'" size="small" type="success">与当前一致</el-tag>
              <el-tag v-else-if="diffOf(row as { itemKey: string; conclusion: string | null; assessedOn: string | null; comment: string | null }) === 'diff'" size="small" type="warning">与当前有差异</el-tag>
              <el-tag v-else size="small" type="info">已不在当前范围</el-tag>
            </template>
          </el-table-column>
        </el-table>
        <p class="muted meta">对比口径：结论、实际评估日期与评估说明三项与当前记录逐条比对；快照是提交时刻的冻结内容，后续变化只在当前记录里。</p>
      </template>
    </template>
  </el-drawer>
</template>

<style scoped>
.muted { color: #909399; font-size: 12px; }
.section-head { margin: 16px 0 8px; font-size: 14px; }
.meta { margin-top: 6px; }
</style>
