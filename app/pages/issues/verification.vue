<script setup lang="ts">
// 整改验证页（M3（里程碑 3，整改闭环）工单 06，VERIFY-01、VERIFY-04、D5）：
// 待验证列表（默认筛「待验证」，可清空看历次——关闭与退回的问题也在这里回溯）＋办理抽屉：
// 默认验证人（原发现审计员——issue.discovered_by，D5）带出展示、办理动作（方式/结论/意见——持
// rectify.verify 办理，持码者可办理、记录记实际办理人，不提供系统内改派）、历次记录与材料展示
//（失败冻结只读——VERIFY-03 不能清空失败历史；重新整改后在整改办理页再提，追加记录同一验证单下保留）。
// 只读对全体登录用户开放（4.1 节管理层/查询人员行）；验证办理按 rectify.verify、材料下载与预览按
// evidence.download 显示（服务端校验不依赖按钮显隐——双闸口径）。验证口径的唯一全列处是规格
// 「整改验证与关闭（工单 06）」节：结论针对问题整体（不逐措施）、通过＝同一事务关闭归档、失败＝退回整改。
import type { IssueLedgerRow } from '~~/server/utils/issue-ledger-service'
import type { VerificationIssueView } from '~~/server/utils/verification-service'
import {
  issueStatusLabel, issueStatusType, ISSUE_STATUS_LABELS,
  VERIFICATION_CONCLUSION_LABELS, VERIFICATION_METHOD_LABELS,
} from '~~/server/utils/issue-labels'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'
import { formatBytes } from '~/utils/format'
import { useAuthStore } from '~/stores/auth'

/** 库里的时间是零时区串，界面一律按中国时区显示（china-time.ts 同一口径）；空值显示「—」 */
const fmtTime = (value: string | null | undefined) => (value ? formatChinaTime(value) : '—')

useHead({ title: '整改验证' })

const auth = useAuthStore()
/** 验证办理（rectify.verify——审计员与验证人员，D5） */
const canVerify = computed(() => auth.can('rectify.verify'))
/** 材料下载与预览（evidence.download——记操作日志） */
const canDownload = computed(() => auth.can('evidence.download'))

const statusLabel = (s: string) => issueStatusLabel(s)

// ---------- 待验证列表（默认筛待验证；清空可回溯已办理的验证单） ----------

const filterStatus = ref<string | null>('awaiting_verification')
const list = ref<{ total: number; items: IssueLedgerRow[] }>({ total: 0, items: [] })
const loading = ref(false)
const loadError = ref<string | null>(null)

async function loadIssues() {
  loading.value = true
  try {
    const params: Record<string, string> = {}
    if (filterStatus.value) params.status = filterStatus.value
    list.value = await $fetch<typeof list.value>('/api/issues', { query: params })
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '问题清单加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

watch(filterStatus, () => { void loadIssues() })
onMounted(() => {
  void loadIssues()
  // 从其他页签（根因分析台账/审批、预警等）带 issueId 跳来时直接打开该问题的办理面板
  const q = useRoute().query.issueId
  if (typeof q === 'string' && /^\d+$/.test(q)) void openPanel({ issueId: Number(q) } as IssueLedgerRow)
})

// ---------- 办理抽屉：验证单事实、默认验证人、办理动作、历次记录与材料 ----------

const detailOpen = ref(false)
const view = ref<VerificationIssueView | null>(null)
const panelError = ref<string | null>(null)
const panelLoading = ref(false)
const busy = ref<string | null>(null)

/** 办理表单（方式两态、结论两态；不通过时意见必填——服务端与约束双重把关） */
const form = reactive({
  method: 'document' as string,
  conclusion: 'pass' as string,
  comment: '',
})

async function openPanel(row: IssueLedgerRow) {
  detailOpen.value = true
  view.value = null
  panelError.value = null
  form.method = 'document'
  form.conclusion = 'pass'
  form.comment = ''
  panelLoading.value = true
  try {
    view.value = await $fetch<VerificationIssueView>(`/api/issues/${row.issueId}/verification`)
  } catch (err) {
    panelError.value = errorReason(err, '验证信息加载失败')
  } finally {
    panelLoading.value = false
  }
}

async function reloadPanel() {
  const issueId = view.value?.issueId
  if (issueId === undefined) return
  try {
    view.value = await $fetch<VerificationIssueView>(`/api/issues/${issueId}/verification`)
    panelError.value = null
  } catch (err) {
    panelError.value = errorReason(err, '验证信息加载失败')
  }
}

/** 提交验证结论（rectify.verify——D5；通过＝同一事务关闭归档，不通过＝退回整改且当次记录冻结） */
async function submitConclusion() {
  const issueId = view.value?.issueId
  if (issueId === undefined || view.value?.verification === null) return
  const attempt = view.value?.records.find((r) => r.conclusion === null)
  if (!attempt) {
    ElMessage.warning('没有待办结的验证记录（历次记录已冻结只读）')
    return
  }
  if (form.conclusion === 'fail' && !form.comment.trim()) {
    ElMessage.warning('结论不通过时意见必填（写明退回整改的原因）')
    return
  }
  busy.value = 'conclude'
  try {
    await $fetch(`/api/verifications/${view.value!.verification!.id}/records/${attempt.attemptNo}/conclude`, {
      method: 'POST',
      body: { method: form.method, conclusion: form.conclusion, comment: form.comment.trim() || undefined },
    })
    ElMessage.success(form.conclusion === 'pass'
      ? '验证通过：问题已在同一事务关闭并归档（关闭只改问题状态，不改原评估、不影响检查完成数）'
      : '验证不通过：已退回整改（当次记录与材料冻结只读；重新整改后在整改办理页再提验证材料）')
    form.comment = ''
    await reloadPanel()
    await loadIssues() // 列表随办理状态变化（通过关闭/失败回整改都离开待验证筛）
  } catch (err) {
    ElMessage.error(errorReason(err, '操作失败，请稍后重试'))
  } finally {
    busy.value = null
  }
}

/** 材料下载/预览的地址（预览用 inline——浏览器原生预览；下载与预览记操作日志） */
function materialUrl(fileId: number, disposition: 'attachment' | 'inline' = 'attachment'): string {
  return `/api/verifications/${view.value?.verification?.id ?? 0}/materials/${fileId}?disposition=${disposition}`
}
</script>

<template>
  <div class="verification-page">
    <h2>整改验证</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="验证按问题整体办理（不逐措施）：方式分现场验证与文件审核；通过＝问题在同一事务关闭并归档（不加独立验证审批；关闭只改问题状态，不改原评估、不影响检查完成数）；不通过＝退回整改，当次记录与材料冻结只读，重新整改后在整改办理页再提验证材料（历次结论在同一验证单下保留）。默认验证人为原发现问题的审计员；持验证办理权限者可办理，记录记实际办理人。" />

    <!-- 紧凑筛选条（默认待验证；清空回溯历次） -->
    <div class="filter-bar">
      <el-select v-model="filterStatus" clearable placeholder="办理状态（默认待验证）" style="width: 200px">
        <el-option v-for="(label, code) in ISSUE_STATUS_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <span class="muted push">{{ loading ? '正在加载…' : `共 ${list.total} 条` }}</span>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <el-table :data="list.items" border size="small" empty-text="没有命中的问题（提交验证材料的问题会出现在这里）">
      <el-table-column label="编号" width="175">
        <template #default="{ row }">
          <span class="issue-code">{{ (row as IssueLedgerRow).number }}</span>
        </template>
      </el-table-column>
      <el-table-column label="事实摘要" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).fact ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="责任部门" width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).departmentName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="当前期限" width="105">
        <template #default="{ row }">{{ (row as IssueLedgerRow).dueOn ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="办理状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="issueStatusType((row as IssueLedgerRow).status)">{{ statusLabel((row as IssueLedgerRow).status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="90" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openPanel(row as IssueLedgerRow)">办理</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 办理抽屉：默认验证人＋办理动作＋历次记录与材料 -->
    <el-drawer v-model="detailOpen" size="640px" :title="view ? `问题 ${view.issueNumber}` : '整改验证'">
      <el-alert v-if="panelError" type="error" :closable="false" :title="panelError" />
      <div v-if="view" class="detail">
        <div class="detail-head">
          <el-tag :type="issueStatusType(view.issueStatus)">{{ statusLabel(view.issueStatus) }}</el-tag>
          <span class="issue-code">{{ view.issueNumber }}</span>
          <el-tag v-if="view.verification" size="small" type="info">验证单 {{ view.verification.number }}</el-tag>
        </div>

        <!-- 默认验证人（原发现审计员——D5；持码者可办理、记录记实际办理人） -->
        <p class="verifier-line">
          默认验证人（原发现审计员）：<b>{{ view.defaultVerifier?.name ?? '—' }}</b>
          <span class="muted">持验证办理权限者可代为办理，验证记录记实际办理人（不提供系统内改派）。</span>
        </p>

        <template v-if="view.verification">
          <!-- 办理动作（rectify.verify——方式/结论/意见；结论针对问题整体） -->
          <div class="block">
            <h4>办理验证</h4>
            <div v-if="canVerify && view.can.verify" class="subform">
              <p class="form-title">第 {{ view.records.find((r) => r.conclusion === null)?.attemptNo ?? '—' }} 次验证（结论针对问题整体，不逐措施）</p>
              <div class="form-row">
                <span class="muted">验证方式</span>
                <el-radio-group v-model="form.method">
                  <el-radio v-for="(label, code) in VERIFICATION_METHOD_LABELS" :key="code" :value="code">{{ label }}</el-radio>
                </el-radio-group>
              </div>
              <div class="form-row">
                <span class="muted">验证结论</span>
                <el-radio-group v-model="form.conclusion">
                  <el-radio v-for="(label, code) in VERIFICATION_CONCLUSION_LABELS" :key="code" :value="code">{{ label }}</el-radio>
                </el-radio-group>
              </div>
              <el-input v-model="form.comment" type="textarea" :rows="3" class="reason-input"
                placeholder="验证意见（不通过时必填——写明退回整改的原因；通过时可写验证说明）" />
              <div class="form-row">
                <el-button size="small" type="primary" :loading="busy === 'conclude'" @click="submitConclusion">提交结论</el-button>
                <span class="muted">通过＝同一事务关闭归档；不通过＝退回整改（当次记录与材料冻结只读）。</span>
              </div>
            </div>
            <p v-else-if="view.can.verify" class="muted">等待持验证办理权限者办理（审计员或验证人员）。</p>
            <p v-else-if="view.verification.status === 'returned'" class="muted">
              上一次验证已退回——整改责任人重新整改后，在整改办理页再提验证材料，追加下一条验证记录。
            </p>
            <p v-else-if="view.verification.status === 'passed'" class="muted">验证已通过，问题关闭归档。</p>
            <p v-else class="muted">当前没有待办结的验证记录。</p>
          </div>

          <!-- 历次记录（失败冻结只读——同一验证单保留各次结论、材料与人员） -->
          <div class="block">
            <h4>历次验证记录</h4>
            <el-table v-if="view.records.length" :data="view.records" border size="small" class="history-table">
              <el-table-column label="次" width="46">
                <template #default="{ row }">{{ (row as VerificationIssueView['records'][number]).attemptNo }}</template>
              </el-table-column>
              <el-table-column label="提交材料" width="165">
                <template #default="{ row }">
                  {{ fmtTime((row as VerificationIssueView['records'][number]).submittedAt) }}
                  （{{ (row as VerificationIssueView['records'][number]).submittedBy.name ?? '—' }}）
                </template>
              </el-table-column>
              <el-table-column label="方式" width="90">
                <template #default="{ row }">{{ (row as VerificationIssueView['records'][number]).methodLabel }}</template>
              </el-table-column>
              <el-table-column label="结论" width="80">
                <template #default="{ row }">{{ (row as VerificationIssueView['records'][number]).conclusionLabel }}</template>
              </el-table-column>
              <el-table-column label="办理" width="165">
                <template #default="{ row }">
                  {{ fmtTime((row as VerificationIssueView['records'][number]).verifiedAt) }}
                  {{ (row as VerificationIssueView['records'][number]).verifiedBy ? `（${(row as VerificationIssueView['records'][number]).verifiedBy!.name ?? '—'}）` : '' }}
                </template>
              </el-table-column>
              <el-table-column label="意见" min-width="150" show-overflow-tooltip>
                <template #default="{ row }">{{ (row as VerificationIssueView['records'][number]).comment ?? '—' }}</template>
              </el-table-column>
            </el-table>
            <p v-else class="muted">还没有验证记录。</p>
            <p class="muted">历次结论、意见与人员只读保留（不能清空失败历史——失败历史是整改追溯的一部分）。</p>
          </div>

          <!-- 验证材料（提交时的快照逐次定格在记录里；另附材料随验证单——下载与预览记操作日志） -->
          <div class="block">
            <h4>验证材料</h4>
            <div v-if="view.materials.length" class="evidence-list">
              <span v-for="file in view.materials" :key="file.fileId" class="evidence-item">
                {{ file.fileName }}（{{ file.mediaTypeLabel }} · {{ formatBytes(file.byteSize) }} · {{ file.uploadedByName ?? '—' }} 于 {{ fmtTime(file.uploadedAt) }}）
                <template v-if="canDownload">
                  <a class="link" :href="materialUrl(file.fileId)" download>下载</a>
                  <a class="link" :href="materialUrl(file.fileId, 'inline')" target="_blank" rel="noopener">预览</a>
                </template>
                <span v-else class="muted">（需下载权限）</span>
              </span>
            </div>
            <p v-else class="muted">没有另附材料（每次提交采用的根因/措施/证据/期限快照已随当次验证记录定格）。</p>
            <p class="muted">另附材料在整改办理页的「提交验证材料」区块上传；材料下载与预览记操作日志。</p>
          </div>
        </template>
        <p v-else class="muted">
          这个问题还没有验证单——确认单生效、措施全部完成后，由整改责任人在整改办理页「提交验证材料」区块提交（提交后生成验证单与第 1 条验证记录，问题转待验证）。
        </p>
      </div>
      <div v-else-if="panelLoading" class="muted">正在加载…</div>
    </el-drawer>
  </div>
</template>

<style scoped>
.verification-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; flex: none; }
.push { margin-left: auto; }
.muted { color: #909399; font-size: 12px; }
.issue-code { font-family: Consolas, Menlo, monospace; }
.detail { display: flex; flex-direction: column; gap: 4px; }
.detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.verifier-line { margin: 0 0 6px; font-size: 13px; }
.block { margin-top: 10px; }
.block h4 { margin: 0 0 6px; font-size: 14px; }
.block p { margin: 0 0 4px; font-size: 13px; line-height: 1.7; }
.subform { margin-top: 8px; padding: 8px; border: 1px solid #e4e7ed; border-radius: 4px; }
.subform p { margin: 0 0 6px; font-size: 13px; line-height: 1.7; }
.form-title { font-weight: 600; }
.form-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
.reason-input { margin-top: 6px; }
.history-table { margin-top: 8px; }
.evidence-list { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; }
.evidence-item { font-size: 12px; color: #606266; }
.link { color: var(--el-color-primary); text-decoration: none; margin-left: 4px; }
</style>
