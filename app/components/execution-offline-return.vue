<script setup lang="ts">
// 回传离线文件向导（M2（里程碑 2，计划与执行）工单 08，OFFLINE-04—OFFLINE-08）：读取 .json 离线包 →
// 预览清单（将采用/将拒绝逐项与原因——冲突拒绝不自动合并）→ 确认应用（写入后在线记录更新）。
// 三步状态机：选文件 → 预览 → 结果；文件不是合法 JSON（JavaScript 对象表示法）时在本页提示（票面验收）。
// 评估页与待实施队列页共用这一个组件；应用成功后向上发 applied 事件让页面刷新。
import type { OfflineReturnPreview, OfflineReturnApplyResult, OfflineReturnItemOutcome } from '~~/server/utils/offline-service'
import { errorReason } from '~/utils/error-reason'

const props = defineProps<{ executionId: number }>()
const visible = defineModel<boolean>({ required: true })
const emit = defineEmits<{ applied: [] }>()

type Step = 'pick' | 'preview' | 'result'
const step = ref<Step>('pick')
const busy = ref(false)
const errorMessage = ref<string | null>(null)
/** 读取并解析后的离线包（预览与应用用同一份——同一文件同哈希） */
const parsedPayload = ref<Record<string, unknown> | null>(null)
const fileName = ref('')
const preview = ref<OfflineReturnPreview | null>(null)
const result = ref<OfflineReturnApplyResult | null>(null)

const CATEGORY_TEXT: Record<string, string> = {
  ok: '将采用',
  conflict: '冲突',
  forbidden: '越权',
  unknown: '未知检查项',
  invalid: '不合法',
}
const CATEGORY_TAG: Record<string, 'success' | 'danger' | 'warning' | 'info'> = {
  ok: 'success', conflict: 'danger', forbidden: 'warning', unknown: 'info', invalid: 'warning',
}
const STATUS_TEXT: Record<string, string> = {
  imported: '已导入：采用的项已写入在线记录',
  conflict: '全部为冲突项：没有写入任何内容（请核对在线记录后重新导出）',
  rejected: '全部被拒绝：没有写入任何内容',
}

function reset() {
  step.value = 'pick'
  busy.value = false
  errorMessage.value = null
  parsedPayload.value = null
  fileName.value = ''
  preview.value = null
  result.value = null
}
watch(visible, (open) => { if (open) reset() })

function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 允许重选同一文件
  if (!file) return
  errorMessage.value = null
  preview.value = null
  result.value = null
  file.text()
    .then((text) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        errorMessage.value = `「${file.name}」不是合法的 JSON（JavaScript 对象表示法）文件：请检查文件内容（离线填写直接编辑字段值，不要改动结构）`
        return
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errorMessage.value = `「${file.name}」的内容不是离线包对象（根节点应是对象）`
        return
      }
      parsedPayload.value = parsed as Record<string, unknown>
      fileName.value = file.name
      return doPreview()
    })
    .catch(() => { errorMessage.value = errorMessage.value ?? '文件读取失败，请重试' })
}

async function doPreview() {
  if (!parsedPayload.value) return
  busy.value = true
  try {
    preview.value = await $fetch<OfflineReturnPreview>(`/api/executions/${props.executionId}/offline/preview`, {
      method: 'POST', body: parsedPayload.value,
    })
    step.value = 'preview'
  } catch (err) {
    errorMessage.value = errorReason(err, '预览失败，请核对文件后重试')
  } finally {
    busy.value = false
  }
}

async function doApply() {
  if (!parsedPayload.value) return
  busy.value = true
  try {
    result.value = await $fetch<OfflineReturnApplyResult>(`/api/executions/${props.executionId}/offline/apply`, {
      method: 'POST', body: parsedPayload.value,
    })
    step.value = 'result'
    emit('applied')
  } catch (err) {
    errorMessage.value = errorReason(err, '应用失败，请核对预览清单后重试')
  } finally {
    busy.value = false
  }
}

const outcomeRows = (outcome: OfflineReturnItemOutcome['outcome']) =>
  (preview.value?.items ?? []).filter((i) => i.outcome === outcome)
const resultRows = (outcome: OfflineReturnItemOutcome['outcome']) =>
  (result.value?.items ?? []).filter((i) => i.outcome === outcome)

/** OFFLINE-08：回传后返回在线填写页补齐附件、风险与责任信息 */
function goOnline() {
  visible.value = false
  navigateTo(`/execution/assessment?id=${props.executionId}`)
}
</script>

<template>
  <el-dialog v-model="visible" title="回传离线文件（OFFLINE-04—08）" width="720px" :close-on-click-modal="false">
    <!-- 第一步：选文件 -->
    <template v-if="step === 'pick'">
      <p class="muted">
        选择本系统导出的离线包（.json）文件：先预览「将采用/将拒绝」清单，确认后再写入。导出后线上已变化的项会按冲突拒绝，
        系统不做自动合并；离线填写＝直接编辑文件里的字段值（conclusion、comment、referenceDocuments、actions、
        maturity、assessedOn、notApplicableReason），不要改动结构与 itemKey。
      </p>
      <!-- OFFLINE-08：离线包的完整性限制要明说，资料缺失时不能自动认定检查完成 -->
      <el-alert type="warning" :closable="false" class="limit-tip" title="离线文件的完整性限制"
        description="离线文件不携带证据附件，也不携带问题草稿的风险、责任部门与责任人；这些须回传后在线补齐。回传只写入评估内容，不会自动提交检查单，提交与缺项校验仍在线办理。" />
      <input type="file" accept=".json,application/json" class="file-input" @change="onFile">
      <p class="muted">文件较大时预览需要一点时间。</p>
    </template>

    <!-- 第二步：预览清单 -->
    <template v-else-if="step === 'preview' && preview">
      <el-alert :closable="false" type="info"
        :title="`文件 ${fileName}：共 ${preview.fileItemCount} 项——将采用 ${preview.adoptCount} 项，将拒绝 ${preview.rejectCount} 项`"
        :description="`导出基线第 ${preview.baselineVersionRevisionNo} 版 · 实例当前第 ${preview.currentVersionRevisionNo} 版 · 实例状态 ${preview.instanceStatus}`" />
      <template v-if="outcomeRows('adopt').length">
        <h4>将采用（{{ outcomeRows('adopt').length }}）</h4>
        <el-table :data="outcomeRows('adopt')" border size="small" max-height="220">
          <el-table-column label="检查项" min-width="120">
            <template #default="{ row }">{{ (row as OfflineReturnItemOutcome).displayNo }}</template>
          </el-table-column>
          <el-table-column label="键" min-width="140" show-overflow-tooltip>
            <template #default="{ row }">{{ (row as OfflineReturnItemOutcome).itemKey }}</template>
          </el-table-column>
          <el-table-column label="处理" width="90">
            <template #default="{ row }">
              <el-tag size="small" type="success">将采用</el-tag>
            </template>
          </el-table-column>
        </el-table>
      </template>
      <template v-if="outcomeRows('reject').length">
        <h4>将拒绝（{{ outcomeRows('reject').length }}）</h4>
        <el-table :data="outcomeRows('reject')" border size="small" max-height="240">
          <el-table-column label="检查项" min-width="120">
            <template #default="{ row }">{{ (row as OfflineReturnItemOutcome).displayNo }}</template>
          </el-table-column>
          <el-table-column label="类别" width="110">
            <template #default="{ row }">
              <el-tag size="small" :type="CATEGORY_TAG[(row as OfflineReturnItemOutcome).category] ?? 'info'">
                {{ CATEGORY_TEXT[(row as OfflineReturnItemOutcome).category] ?? (row as OfflineReturnItemOutcome).category }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="原因" min-width="260" show-overflow-tooltip>
            <template #default="{ row }">{{ (row as OfflineReturnItemOutcome).reason }}</template>
          </el-table-column>
        </el-table>
      </template>
      <p v-if="!preview.fileItemCount" class="muted">文件里没有检查项。</p>
    </template>

    <!-- 第三步：应用结果 -->
    <template v-else-if="step === 'result' && result">
      <el-result :icon="result.status === 'imported' ? 'success' : 'warning'"
        :title="STATUS_TEXT[result.status] ?? result.status"
        :sub-title="`采用 ${result.adoptCount} 项 · 拒绝 ${result.failedCount} 项（导出记录 ${result.transferId}，明细已留痕）`">
        <template #extra>
          <p class="muted">证据附件与问题的风险、责任信息请在线补齐后再提交。</p>
          <el-button type="primary" size="small" class="go-online" @click="goOnline">去在线补齐</el-button>
          <el-table v-if="resultRows('reject').length" :data="resultRows('reject')" border size="small" max-height="240" class="result-table">
            <el-table-column label="检查项" min-width="110">
              <template #default="{ row }">{{ (row as OfflineReturnItemOutcome).displayNo }}</template>
            </el-table-column>
            <el-table-column label="类别" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="CATEGORY_TAG[(row as OfflineReturnItemOutcome).category] ?? 'info'">
                  {{ CATEGORY_TEXT[(row as OfflineReturnItemOutcome).category] ?? (row as OfflineReturnItemOutcome).category }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="原因" min-width="260" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as OfflineReturnItemOutcome).reason }}</template>
            </el-table-column>
          </el-table>
        </template>
      </el-result>
    </template>

    <el-alert v-if="errorMessage" type="error" :closable="false" class="error-tip" :title="errorMessage" />

    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button v-if="step === 'preview'" @click="reset">重选文件</el-button>
      <el-button v-if="step === 'preview' && (preview?.adoptCount ?? 0) > 0" type="primary" :loading="busy" @click="doApply">
        确认应用（{{ preview?.adoptCount }} 项）
      </el-button>
      <el-button v-if="step === 'result'" type="primary" @click="reset">再回传一份</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.muted { color: #909399; font-size: 12px; margin: 6px 0; }
h4 { margin: 12px 0 6px; font-size: 13px; color: #23516f; }
.file-input { margin: 8px 0; }
.error-tip { margin-top: 10px; }
.result-table { text-align: left; }
.limit-tip { margin: 8px 0; }
.go-online { margin-bottom: 10px; }
</style>
