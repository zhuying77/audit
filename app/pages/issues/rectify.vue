<script setup lang="ts">
// 整改办理页（M3（里程碑 3，整改闭环）工单 03）：问题列表＋期限区块（当前期限、初始期限、计算依据快照——
// 对照快照里的工作日清单核对届满日）＋延期申请/审批动作与延期历史；根因/措施区块占位（随工单 04、05 点亮）。
// 只读对全体登录用户开放（4.1 节管理层/查询人员行）；延期申请按钮按 rectify.execute、审批按钮按
// rectify.approve 显示（服务端校验不依赖按钮显隐）。期限与延期口径的唯一全列处是规格「期限计算与延期
// （工单 03）」节：确认单生效的同一事务落期限三列与快照、配置变化不静默重算历史、批准前不改当前期限、
// 批准时核对旧值、延期单不编号。
import type { IssueLedgerRow } from '~~/server/utils/issue-ledger-service'
import type { DeadlineBasisSnapshot, DeadlineView } from '~~/server/utils/deadline-service'
import type { ExtensionIssueView, ExtensionView } from '~~/server/utils/extension-service'
import { issueCategoryLabel, issueStatusLabel, ISSUE_STATUS_LABELS } from '~~/server/utils/issue-labels'
import { errorReason } from '~/utils/error-reason'
import { useAuthStore } from '~/stores/auth'

useHead({ title: '整改办理' })

const auth = useAuthStore()
/** 延期申请（rectify.execute——整改责任人） */
const canExecute = computed(() => auth.can('rectify.execute'))
/** 延期审批（rectify.approve——单位领导，D1：被审计单位授权签认人员） */
const canApprove = computed(() => auth.can('rectify.approve'))

/** 办理状态标签的配色（文字词表见服务端 issue-labels.ts） */
const STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  awaiting_confirmation: 'primary', root_analysis: 'warning', action_planning: 'warning',
  rectifying: 'warning', awaiting_verification: 'warning', closed: 'success', withdrawn: 'info',
}
const statusLabel = (s: string) => issueStatusLabel(s)
const statusTag = (s: string) => STATUS_TYPE[s] ?? 'info'
const categoryLabel = (c: string | null) => (c === null ? '—' : issueCategoryLabel(c))

// ---------- 列表与筛选（沿台账页的紧凑筛选条；这里收窄到办理相关的几项） ----------

const filterForm = reactive({
  status: null as string | null,
  category: null as string | null,
})
const list = ref<{ total: number; items: IssueLedgerRow[] }>({ total: 0, items: [] })
const loading = ref(false)
const loadError = ref<string | null>(null)

async function loadIssues() {
  loading.value = true
  try {
    const params: Record<string, string> = {}
    if (filterForm.status) params.status = filterForm.status
    if (filterForm.category) params.category = filterForm.category
    list.value = await $fetch<typeof list.value>('/api/issues', { query: params })
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '问题清单加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

watch(() => ({ ...filterForm }), () => { void loadIssues() })
onMounted(() => { void loadIssues() })

// ---------- 办理抽屉：期限区块＋延期区块（工单 03 的两块；根因/措施占位随工单 04、05 点亮） ----------

const detailOpen = ref(false)
const deadline = ref<DeadlineView | null>(null)
const extensions = ref<ExtensionIssueView | null>(null)
const panelError = ref<string | null>(null)
const panelLoading = ref(false)

/** 延期申请表单（只能后延——服务端与 ck_extension_forward 双重把关） */
const extensionForm = reactive({
  requestedDueOn: null as string | null,
  reason: '' as string,
})
/** 延期动作的忙碌态 */
const extensionBusy = ref<string | null>(null)

const issueIdOfPanel = () => extensions.value?.issueId

async function openPanel(row: IssueLedgerRow) {
  detailOpen.value = true
  deadline.value = null
  extensions.value = null
  panelError.value = null
  extensionForm.requestedDueOn = null
  extensionForm.reason = ''
  panelLoading.value = true
  try {
    const [deadlineView, extensionView] = await Promise.all([
      $fetch<DeadlineView>(`/api/issues/${row.issueId}/deadline`),
      $fetch<ExtensionIssueView>(`/api/issues/${row.issueId}/extensions`),
    ])
    deadline.value = deadlineView
    extensions.value = extensionView
  } catch (err) {
    panelError.value = errorReason(err, '办理信息加载失败')
  } finally {
    panelLoading.value = false
  }
}

/** 重载抽屉数据（各延期动作成功后刷新整块） */
async function reloadPanel() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  const [deadlineView, extensionView] = await Promise.all([
    $fetch<DeadlineView>(`/api/issues/${issueId}/deadline`),
    $fetch<ExtensionIssueView>(`/api/issues/${issueId}/extensions`),
  ])
  deadline.value = deadlineView
  extensions.value = extensionView
}

/** 延期动作的共用骨架：跑一个动作、成功提示＋重载、失败提示 */
async function runExtensionAction(key: string, run: () => Promise<unknown>, successText: string) {
  extensionBusy.value = key
  try {
    await run()
    ElMessage.success(successText)
    extensionForm.requestedDueOn = null
    extensionForm.reason = ''
    await reloadPanel()
    await loadIssues() // 列表的「当前期限」列随批准变化
  } catch (err) {
    ElMessage.error(errorReason(err, '操作失败，请稍后重试'))
  } finally {
    extensionBusy.value = null
  }
}

/** 申请延期（整改责任人；旧值取当前期限、只能后延、理由必填、同一时刻仅一项待审批） */
function submitExtensionRequest() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  if (!extensionForm.requestedDueOn || !extensionForm.reason.trim()) {
    ElMessage.warning('先填申请延至的日期与延期理由（日期须晚于当前期限）')
    return
  }
  void runExtensionAction(
    'request',
    () => $fetch<unknown>(`/api/issues/${issueId}/extensions`, {
      method: 'POST',
      body: { requestedDueOn: extensionForm.requestedDueOn, reason: extensionForm.reason.trim() },
    }),
    '延期申请已提交（待单位领导审批；批准前当前期限不变）',
  )
}

/** 批准延期（单位领导；核对旧值未漂移——漂移会被拒并提示重新申请） */
async function approveExtension(pending: ExtensionView) {
  let comment = ''
  try {
    const boxed = await ElMessageBox.prompt(
      `批准后当前期限将从 ${pending.oldDueOn} 改为 ${pending.requestedDueOn}（旧值与新值都留在延期历史里）。
批准意见可空。`, '批准延期确认',
      { type: 'warning', confirmButtonText: '批准', cancelButtonText: '取消', inputPlaceholder: '批准意见（可空）' },
    )
    comment = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runExtensionAction(
    'approve',
    () => $fetch<unknown>(`/api/extensions/${pending.extensionId}/approve`, { method: 'POST', body: comment ? { comment } : {} }),
    '已批准延期（当前期限更新、初始期限不动、旧值留延期历史）',
  )
}

/** 驳回延期（单位领导；意见必填） */
async function rejectExtension(pending: ExtensionView) {
  let comment: string
  try {
    const boxed = await ElMessageBox.prompt('驳回意见必填（记延期单与业务事件；不改当前期限）。', '驳回延期',
      { type: 'warning', confirmButtonText: '驳回', cancelButtonText: '取消', inputPlaceholder: '驳回意见（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '驳回意见必填') },
    )
    comment = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runExtensionAction(
    'reject',
    () => $fetch<unknown>(`/api/extensions/${pending.extensionId}/reject`, { method: 'POST', body: { comment } }),
    '已驳回延期（不改当前期限；整改责任人可按当前期限重新申请）',
  )
}

// ---------- 期限区块的展示辅助 ----------

/** 已延期过（当前期限晚于初始期限——延期批准的痕迹；初始期限不改写） */
const extended = computed(() => {
  const d = deadline.value
  return d !== null && d.dueOn !== null && d.originalDueOn !== null && d.dueOn !== d.originalDueOn
})

/** 申请入口的可用口径：期限已算（确认单已生效）、未关闭、无待审批项（权限另按 rectify.execute 显示） */
const canRequest = computed(() => {
  const e = extensions.value
  return e !== null && e.dueOn !== null && e.status !== 'closed' && e.status !== 'withdrawn' && e.pending === null
})
</script>

<template>
  <div class="rectify-page">
    <h2>整改办理</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="期限在确认单生效的同一事务按工作日历计算（初始期限此后不改写；日历或规则变化不静默重算历史）。延期由整改责任人申请、单位领导逐次审批：批准前当前期限不变，批准后旧值与新值都留在延期历史（延期不删除历史逾期事实）。根因填报与措施执行随后续工单点亮。" />

    <!-- 紧凑筛选条（办理相关的两项） -->
    <div class="filter-bar">
      <el-select v-model="filterForm.status" clearable placeholder="办理状态" style="width: 130px">
        <el-option v-for="(label, code) in ISSUE_STATUS_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <el-select v-model="filterForm.category" clearable placeholder="类别" style="width: 110px">
        <el-option label="发现项" value="finding" />
        <el-option label="观察项" value="observation" />
      </el-select>
      <span class="muted push">{{ loading ? '正在加载…' : `共 ${list.total} 条` }}</span>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <el-table :data="list.items" border size="small" empty-text="没有命中的问题（M2（里程碑 2，计划与执行）入账的问题会出现在这里）">
      <el-table-column label="编号" width="175">
        <template #default="{ row }">
          <span class="issue-code">{{ (row as IssueLedgerRow).number }}</span>
        </template>
      </el-table-column>
      <el-table-column label="事实摘要" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).fact ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="类别" width="90">
        <template #default="{ row }">{{ categoryLabel((row as IssueLedgerRow).category) }}</template>
      </el-table-column>
      <el-table-column label="责任部门" width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).departmentName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="当前期限" width="105">
        <template #default="{ row }">{{ (row as IssueLedgerRow).dueOn ?? '—（未生效）' }}</template>
      </el-table-column>
      <el-table-column label="办理状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="statusTag((row as IssueLedgerRow).status)">{{ statusLabel((row as IssueLedgerRow).status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="90" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openPanel(row as IssueLedgerRow)">办理</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 办理抽屉：期限区块＋延期区块＋占位 -->
    <el-drawer v-model="detailOpen" size="640px" :title="deadline ? `问题 ${deadline.number}` : '整改办理'">
      <el-alert v-if="panelError" type="error" :closable="false" :title="panelError" />
      <div v-if="deadline && extensions" class="detail">
        <div class="detail-head">
          <el-tag :type="statusTag(deadline.status)">{{ statusLabel(deadline.status) }}</el-tag>
          <el-tag v-if="extended" type="warning">已延期</el-tag>
          <span class="issue-code">{{ deadline.number }}</span>
        </div>

        <!-- 期限区块：当前期限、初始期限与计算依据快照（对照工作日清单核对届满日） -->
        <div class="block">
          <h4>期限</h4>
          <p>
            当前期限：<b>{{ deadline.dueOn ?? '—（确认单未生效，期限未计算）' }}</b>
            <template v-if="extended">（已延期）</template>；
            初始期限：<b>{{ deadline.originalDueOn ?? '—' }}</b>（确认生效时首次计算，此后不改写）
          </p>
          <template v-if="deadline.basisSnapshot">
            <p class="muted">
              生效日 {{ deadline.basisSnapshot.effectiveOn }} · 起算日 {{ deadline.basisSnapshot.startOn }}（生效次一工作日起算，
              {{ deadline.basisSnapshot.startRule }}） · {{ deadline.basisSnapshot.defaultWorkdays }} 个工作日届满
            </p>
            <p class="muted">
              日历配置：标识 {{ deadline.basisSnapshot.calendar.settingId }}（修订 {{ deadline.basisSnapshot.calendar.revisionNo }}），
              覆盖 {{ deadline.basisSnapshot.calendar.year }} 年，周末 {{ deadline.basisSnapshot.calendar.weekendDays.join('、') }}
            </p>
            <p class="workdays-title">实际采用的工作日清单（末位即届满日——对照核对）：</p>
            <div class="workdays">
              <span v-for="(day, index) in deadline.basisSnapshot.workdays" :key="day" class="workday"
                :class="{ due: index === deadline.basisSnapshot!.workdays.length - 1 }">
                {{ day }}<template v-if="index === deadline.basisSnapshot!.workdays.length - 1">（届满）</template>
              </span>
            </div>
            <p v-if="deadline.basisSnapshot.beyondCalendarNote" class="muted">{{ deadline.basisSnapshot.beyondCalendarNote }}</p>
            <p class="muted">计算依据快照随落值定格：日历或期限规则此后变化不静默重算历史（既有期限保留当时规则和结果）。</p>
          </template>
        </div>

        <!-- 延期区块：申请（整改责任人）、待审批（单位领导批准/驳回）、延期历史 -->
        <div class="block">
          <h4>延期</h4>

          <!-- 申请（rectify.execute；旧值取当前期限、只能后延、理由必填、同一时刻仅一项待审批） -->
          <div v-if="canExecute && canRequest" class="subform">
            <p class="form-title">申请延期（当前期限 {{ extensions.dueOn }}；批准前不变）</p>
            <div class="form-row">
              <el-date-picker v-model="extensionForm.requestedDueOn" type="date" value-format="YYYY-MM-DD"
                placeholder="申请延至（须晚于当前期限）" style="width: 200px" />
              <el-button size="small" type="primary" :loading="extensionBusy === 'request'" @click="submitExtensionRequest">提交申请</el-button>
            </div>
            <el-input v-model="extensionForm.reason" type="textarea" :rows="2" placeholder="延期理由（必填）" class="reason-input" />
          </div>
          <p v-else-if="extensions.dueOn === null" class="muted">确认单未生效、期限未计算，还不能申请延期。</p>
          <p v-else-if="extensions.pending === null && extensions.status === 'closed'" class="muted">问题已关闭，延期不再可办理。</p>

          <!-- 待审批项（rectify.approve——单位领导逐次审批；批准前不改当前期限） -->
          <template v-if="extensions.pending">
            <div class="subform pending-box">
              <p class="form-title">待审批的延期申请</p>
              <p>
                {{ extensions.pending.requestedBy.name ?? extensions.pending.requestedBy.id }} 申请：{{ extensions.pending.oldDueOn }} →
                <b>{{ extensions.pending.requestedDueOn }}</b>（{{ extensions.pending.requestedAt }}）
              </p>
              <p>理由：{{ extensions.pending.reason }}</p>
              <div v-if="canApprove" class="form-row">
                <el-button size="small" type="success" :loading="extensionBusy === 'approve'"
                  @click="approveExtension(extensions.pending)">批准</el-button>
                <el-button size="small" type="danger" :loading="extensionBusy === 'reject'"
                  @click="rejectExtension(extensions.pending)">驳回（意见必填）</el-button>
                <span class="muted">批准时核对旧值未漂移；批准后 updated_revision（修订号）递增。</span>
              </div>
              <p v-else class="muted">等待单位领导审批（须持延期审批权限）。</p>
            </div>
          </template>

          <!-- 延期历史（旧值/新值/理由/审批意见；延期不删除历史逾期事实；延期单不编号——以申请行为准） -->
          <el-table v-if="extensions.items.length" :data="extensions.items" border size="small" class="history-table">
            <el-table-column label="申请时间" width="165">
              <template #default="{ row }">{{ (row as ExtensionView).requestedAt }}</template>
            </el-table-column>
            <el-table-column label="申请人" width="90">
              <template #default="{ row }">{{ (row as ExtensionView).requestedBy.name ?? (row as ExtensionView).requestedBy.id }}</template>
            </el-table-column>
            <el-table-column label="旧期限 → 新期限" width="180">
              <template #default="{ row }">{{ (row as ExtensionView).oldDueOn }} → {{ (row as ExtensionView).requestedDueOn }}</template>
            </el-table-column>
            <el-table-column label="状态" width="80">
              <template #default="{ row }">
                <el-tag size="small" :type="(row as ExtensionView).status === 'approved' ? 'success' : (row as ExtensionView).status === 'rejected' ? 'danger' : 'warning'">
                  {{ (row as ExtensionView).statusLabel }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="理由与意见" min-width="160" show-overflow-tooltip>
              <template #default="{ row }">
                {{ (row as ExtensionView).reason }}
                <span v-if="(row as ExtensionView).approvalComment" class="muted">（审批意见：{{ (row as ExtensionView).approvalComment }}）</span>
              </template>
            </el-table-column>
          </el-table>
          <p v-else class="muted">还没有延期记录<template v-if="extensions.dueOn !== null">（无次数与时长硬上限，需要时按上方入口申请）</template>。</p>
        </div>

        <!-- 根因/措施占位（随工单 04、05 点亮） -->
        <div class="block">
          <h4>根因 / 措施（占位）</h4>
          <el-space wrap>
            <el-tag type="info">根因分析与观察项处置：随工单 04 点亮</el-tag>
            <el-tag type="info">措施与执行：随工单 05 点亮</el-tag>
          </el-space>
        </div>
      </div>
      <div v-else-if="panelLoading" class="muted">正在加载…</div>
    </el-drawer>
  </div>
</template>

<style scoped>
.rectify-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; flex: none; }
.push { margin-left: auto; }
.muted { color: #909399; font-size: 12px; }
.issue-code { font-family: Consolas, Menlo, monospace; }
.detail { display: flex; flex-direction: column; gap: 4px; }
.detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.block { margin-top: 10px; }
.block h4 { margin: 0 0 6px; font-size: 14px; }
.block p { margin: 0 0 4px; font-size: 13px; line-height: 1.7; }
.workdays-title { margin-top: 6px; }
.workdays { display: flex; flex-wrap: wrap; gap: 6px; }
.workday {
  padding: 1px 8px; font-size: 12px; font-family: Consolas, Menlo, monospace;
  border: 1px solid #dcdfe6; border-radius: 3px; color: #606266; background: #f5f7fa;
}
.workday.due { border-color: var(--el-color-primary); color: var(--el-color-primary); background: var(--el-color-primary-light-9); font-weight: 600; }
.subform { margin-top: 8px; padding: 8px; border: 1px solid #e4e7ed; border-radius: 4px; }
.subform p { margin: 0 0 6px; font-size: 13px; line-height: 1.7; }
.form-title { font-weight: 600; }
.form-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
.reason-input { margin-top: 6px; }
.pending-box { border-color: var(--el-color-warning-light-5); }
.history-table { margin-top: 8px; }
</style>
