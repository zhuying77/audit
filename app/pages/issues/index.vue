<script setup lang="ts">
// 不符合项台账页（M3（里程碑 3，整改闭环）工单 01，ISSUE-01—05）：列表＋八项筛选＋详情抽屉
// （事实、风险三值与矩阵快照、来源追溯、办理时间线；确认单/根因/措施/验证四个区块占位，
// 随工单 02—06 逐张点亮）。只读对全体登录用户开放（需求 4.1 节管理层/查询人员行：读接口登录即可且全量）；
// 撤销按钮按 ledger.manage 显示（服务端校验不依赖按钮显隐）、仅「确认单不存在或未生效」的已入账问题可撤销（D6）；
// 来源差异「源评估已变化」由服务端现算（推导不写库——M2（里程碑 2，计划与执行）D21 移交的问题侧）。
import type { IssueDetail, IssueLedgerRow } from '~~/server/utils/issue-ledger-service'
import type { OrgNode } from '~~/server/utils/user-service'
import type { TrackingView } from '~~/server/utils/tracking-service'
import { flattenOrgs } from '~/utils/org-tree'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'

useHead({ title: '不符合项台账' })

const auth = useAuthStore()
/** 撤销需台账管理权限（ledger.manage）；服务端校验不依赖按钮显隐 */
const canManage = computed(() => auth.can('ledger.manage'))

/** 办理状态标签（词表从服务端单一来源导入的显示副本——页面不导入服务端代码，键值与服务端 ISSUE_STATUS_LABELS 一致） */
const STATUS_LABELS: Record<string, string> = {
  awaiting_confirmation: '待确认', root_analysis: '根因分析', action_planning: '措施计划',
  rectifying: '整改中', awaiting_verification: '待验证', closed: '已关闭', withdrawn: '已撤销',
}
const STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  awaiting_confirmation: 'primary', root_analysis: 'warning', action_planning: 'warning',
  rectifying: 'warning', awaiting_verification: 'warning', closed: 'success', withdrawn: 'info',
}
const statusLabel = (s: string) => STATUS_LABELS[s] ?? s
const statusTag = (s: string) => STATUS_TYPE[s] ?? 'info'
const categoryLabel = (c: string | null) => (c === 'finding' ? '发现项' : c === 'observation' ? '观察项' : '—')
/** 时间线动作的中文显示（与 M2（里程碑 2，计划与执行）写入的动作名对应；未识别的照原样显示） */
const ACTION_LABELS: Record<string, string> = {
  registered: '正式入账', withdrawn: '受控撤销', draft_discarded: '草稿废弃',
}
const actionLabel = (a: string) => ACTION_LABELS[a] ?? a

// ---------- 筛选与加载 ----------

/** 紧凑筛选条（八项；不合法值由服务端 400 拒绝并提示原因） */
const filterForm = reactive({
  departmentId: null as number | null,
  taskId: null as number | null,
  clauseNo: '' as string,
  category: null as string | null,
  riskLevel: null as number | null,
  status: null as string | null,
  discoveredRange: null as [string, string] | null,
  closedRange: null as [string, string] | null,
})

const list = ref<{ total: number; items: IssueLedgerRow[] }>({ total: 0, items: [] })
const loading = ref(false)
const loadError = ref<string | null>(null)

async function loadIssues() {
  loading.value = true
  try {
    const params: Record<string, string> = {}
    if (filterForm.departmentId !== null) params.departmentId = String(filterForm.departmentId)
    if (filterForm.taskId !== null) params.taskId = String(filterForm.taskId)
    if (filterForm.clauseNo.trim()) params.clauseNo = filterForm.clauseNo.trim()
    if (filterForm.category) params.category = filterForm.category
    if (filterForm.riskLevel !== null) params.riskLevel = String(filterForm.riskLevel)
    if (filterForm.status) params.status = filterForm.status
    if (filterForm.discoveredRange) {
      params.discoveredFrom = filterForm.discoveredRange[0]
      params.discoveredTo = filterForm.discoveredRange[1]
    }
    if (filterForm.closedRange) {
      params.closedFrom = filterForm.closedRange[0]
      params.closedTo = filterForm.closedRange[1]
    }
    list.value = await $fetch<typeof list.value>('/api/issues', { query: params })
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '台账加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

function resetFilter() {
  filterForm.departmentId = null
  filterForm.taskId = null
  filterForm.clauseNo = ''
  filterForm.category = null
  filterForm.riskLevel = null
  filterForm.status = null
  filterForm.discoveredRange = null
  filterForm.closedRange = null
  void loadIssues()
}

watch(() => ({ ...filterForm }), () => { void loadIssues() })
onMounted(() => { void loadIssues() })

// ---------- 筛选候选（单位与任务） ----------

const unitOptions = ref<{ id: number; label: string }[]>([])
const taskOptions = ref<{ id: number; label: string }[]>([])

onMounted(async () => {
  try {
    const [orgs, tracking] = await Promise.all([
      $fetch<{ items: OrgNode[] }>('/api/roster/organizations'),
      $fetch<TrackingView>('/api/plans/tracking'),
    ])
    unitOptions.value = flattenOrgs(orgs.items).map((n) => ({ id: n.id, label: `${n.name}（${n.code}）` }))
    taskOptions.value = tracking.tasks.map((t) => ({ id: t.taskId, label: `${t.taskCode} ${t.entryName}` }))
  } catch {
    // 候选加载失败不阻塞台账主数据（筛选框仍可留空看全量）
  }
})

// ---------- 详情抽屉 ----------

const detail = ref<IssueDetail | null>(null)
const detailOpen = ref(false)
const detailError = ref<string | null>(null)

async function openDetail(row: IssueLedgerRow) {
  detailOpen.value = true
  detail.value = null
  detailError.value = null
  try {
    detail.value = await $fetch<IssueDetail>(`/api/issues/${row.issueId}`)
  } catch (err) {
    detailError.value = errorReason(err, '问题详情加载失败')
  }
}

// ---------- 受控撤销（D6：仅「确认单不存在或未生效」的已入账问题） ----------

const withdrawingId = ref<number | null>(null)

async function withdraw(row: IssueLedgerRow) {
  if (!canManage.value) return
  let reason: string
  try {
    const boxed = await ElMessageBox.prompt(
      `确定撤销问题「${row.number}」吗？撤销原因必填；撤销后问题保留在台账（标「已撤销」），不再进入确认与整改。`,
      '受控撤销确认',
      {
        type: 'warning', confirmButtonText: '撤销', cancelButtonText: '取消',
        inputPlaceholder: '撤销原因（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '撤销原因必填'),
      },
    )
    reason = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  withdrawingId.value = row.issueId
  try {
    await $fetch(`/api/issues/${row.issueId}/withdraw`, { method: 'POST', body: { reason } })
    ElMessage.success(`问题 ${row.number} 已撤销（台账保留「已撤销」记录）`)
    await loadIssues()
    if (detail.value?.issueId === row.issueId) detail.value = await $fetch<IssueDetail>(`/api/issues/${row.issueId}`)
  } catch (err) {
    ElMessage.error(errorReason(err, '撤销失败'))
  } finally {
    withdrawingId.value = null
  }
}
</script>

<template>
  <div class="ledger-page">
    <h2>不符合项台账</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="只展示已入账问题（已撤销的保留展示；草稿由评估页管理）。来源差异由服务端现算（不回写库）：当前评估结论已不在不符合集合的问题标「源评估已变化」，未签认的可受控撤销，已签认或已进入整改的只保持并展示两边结论。" />

    <!-- 紧凑筛选条（八项） -->
    <div class="filter-bar">
      <el-select v-model="filterForm.departmentId" filterable clearable placeholder="责任单位" style="width: 180px">
        <el-option v-for="u in unitOptions" :key="u.id" :value="u.id" :label="u.label" />
      </el-select>
      <el-select v-model="filterForm.taskId" filterable clearable placeholder="任务" style="width: 200px">
        <el-option v-for="t in taskOptions" :key="t.id" :value="t.id" :label="t.label" />
      </el-select>
      <el-input v-model="filterForm.clauseNo" placeholder="条款编号（来源快照检索）" clearable style="width: 190px" />
      <el-select v-model="filterForm.category" clearable placeholder="类别" style="width: 110px">
        <el-option label="发现项" value="finding" />
        <el-option label="观察项" value="observation" />
      </el-select>
      <el-select v-model="filterForm.riskLevel" clearable placeholder="风险等级" style="width: 110px">
        <el-option v-for="n in [1, 2, 3, 4]" :key="n" :value="n" :label="['一级', '二级', '三级', '四级'][n - 1]" />
      </el-select>
      <el-select v-model="filterForm.status" clearable placeholder="办理状态" style="width: 120px">
        <el-option v-for="(label, code) in STATUS_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <el-date-picker v-model="filterForm.discoveredRange" type="daterange" value-format="YYYY-MM-DD"
        range-separator="~" start-placeholder="发现日期起" end-placeholder="发现日期止" style="width: 230px" />
      <el-date-picker v-model="filterForm.closedRange" type="daterange" value-format="YYYY-MM-DD"
        range-separator="~" start-placeholder="关闭日期起" end-placeholder="关闭日期止" style="width: 230px" />
      <el-button link @click="resetFilter">重置</el-button>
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
      <el-table-column label="类别" width="110">
        <template #default="{ row }">
          <span>{{ categoryLabel((row as IssueLedgerRow).category) }}</span>
          <span v-if="(row as IssueLedgerRow).categoryUpgraded" class="muted">
            （原{{ categoryLabel((row as IssueLedgerRow).originalCategory) }}）
          </span>
        </template>
      </el-table-column>
      <el-table-column label="风险" width="120">
        <template #default="{ row }">
          <template v-if="(row as IssueLedgerRow).riskLevelLabel">
            <span>{{ (row as IssueLedgerRow).riskLevelLabel }}</span>
            <span class="muted">{{ (row as IssueLedgerRow).adjustedRiskLevel !== null ? '（调整）' : '（自动）' }}</span>
          </template>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="责任部门" width="120" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).departmentName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="当前期限" width="100">
        <template #default="{ row }">{{ (row as IssueLedgerRow).dueOn ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="办理状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="statusTag((row as IssueLedgerRow).status)">{{ statusLabel((row as IssueLedgerRow).status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="来源" width="130">
        <template #default="{ row }">
          <el-tag v-if="(row as IssueLedgerRow).divergence" size="small" type="danger">源评估已变化</el-tag>
          <span v-else class="muted">{{ (row as IssueLedgerRow).sourceClauseNo ?? '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="130" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openDetail(row as IssueLedgerRow)">详情</el-button>
          <el-button v-if="canManage && (row as IssueLedgerRow).canWithdraw" link type="danger" size="small"
            :loading="withdrawingId === (row as IssueLedgerRow).issueId"
            @click="withdraw(row as IssueLedgerRow)">撤销</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 详情抽屉 -->
    <el-drawer v-model="detailOpen" size="620px" :title="detail ? `问题 ${detail.number}` : '问题详情'">
      <el-alert v-if="detailError" type="error" :closable="false" :title="detailError" />
      <div v-if="detail" class="detail">
        <div class="detail-head">
          <el-tag :type="detail.ledgerStatus === 'withdrawn' ? 'info' : 'success'">{{ detail.ledgerStatusLabel }}</el-tag>
          <el-tag :type="statusTag(detail.status)">{{ statusLabel(detail.status) }}</el-tag>
          <el-tag v-if="detail.divergence" type="danger">源评估已变化</el-tag>
          <span class="muted">入账 {{ detail.registeredAt ?? '—' }} · 发现日 {{ detail.discoveredOn }}</span>
        </div>
        <el-alert v-if="detail.divergence" type="warning" :closable="false" class="block"
          :title="`源评估已变化：入账时结论「${detail.divergence.registeredConclusionLabel}」，当前评估结论「${detail.divergence.currentConclusionLabel}」`"
          description="未签认的问题可受控撤销；已签认或已进入整改的只保持并展示两边结论（COMMON-05 从严）。" />

        <div class="block">
          <h4>事实</h4>
          <p class="fact-text">{{ detail.fact ?? '—' }}</p>
          <p class="muted">发现人：{{ detail.discoveredBy.name ?? detail.discoveredBy.id }} · 类别：{{ categoryLabel(detail.category) }}<template v-if="detail.categoryUpgraded">（原{{ categoryLabel(detail.originalCategory) }}，升级留痕）</template></p>
        </div>

        <div class="block">
          <h4>风险（三值与矩阵快照）</h4>
          <p>
            严重度 {{ detail.risk.severity ?? '—' }} × 可能性 {{ detail.risk.likelihood ?? '—' }} ＝ 乘积 {{ detail.risk.riskValue ?? '—' }}；
            自动等级 <b>{{ detail.risk.automaticRiskLevelLabel ?? '—' }}</b>
            <template v-if="detail.risk.adjustedRiskLevel !== null">；人工调整等级 <b>{{ detail.risk.adjustedRiskLevelLabel }}</b></template>
            ；当前等级 <b>{{ detail.risk.currentLevelLabel ?? '—' }}</b>
          </p>
          <p class="muted">矩阵快照随入账定格（新矩阵不重算历史）；风险调整入口随工单 02 的确认单编制点亮。</p>
        </div>

        <div class="block">
          <h4>责任</h4>
          <p>责任部门：{{ detail.responsibility.departmentName ?? '—' }} · 责任人：{{ detail.responsibility.responsiblePersonName ?? '—' }}</p>
          <p class="muted">当前期限：{{ detail.deadline.dueOn ?? '—（确认单生效后由期限计算写入）' }}</p>
        </div>

        <div v-if="detail.source" class="block">
          <h4>来源与追溯</h4>
          <p>
            条款/检查项：{{ detail.source.displayNo ?? '—' }}（键 {{ detail.source.itemKey ?? '—' }}，{{ detail.source.sourceType === 'standard' ? '标准项' : detail.source.sourceType === 'internal' ? '内部项' : detail.source.sourceType ?? '—' }}）
          </p>
          <p>
            检查单：{{ detail.source.checklistCode ?? '—' }} 第 {{ detail.source.checklistVersionRevisionNo ?? '—' }} 版 ·
            任务：<NuxtLink v-if="detail.source.taskId" :to="`/plans/tracking`" class="link">{{ detail.source.taskCode ?? detail.source.taskId }}</NuxtLink>
            <span v-else>—</span>
          </p>
          <p>
            执行实例：{{ detail.source.executionId ?? '—' }}
            <NuxtLink v-if="detail.source.executionId" :to="`/execution/assessment?id=${detail.source.executionId}`" class="link">打开评估页</NuxtLink>
            · 评估行：{{ detail.source.assessmentId }}（实际评估日 {{ detail.source.assessedOn ?? '—' }}）
          </p>
        </div>

        <div class="block">
          <h4>确认单 / 根因 / 措施 / 验证（占位）</h4>
          <el-space wrap>
            <el-tag type="info">确认单：随工单 02 点亮</el-tag>
            <el-tag type="info">根因与处置：随工单 04 点亮</el-tag>
            <el-tag type="info">措施执行：随工单 05 点亮</el-tag>
            <el-tag type="info">整改验证：随工单 06 点亮</el-tag>
          </el-space>
        </div>

        <div v-if="detail.withdrawal" class="block">
          <h4>撤销事实</h4>
          <p>撤销人：{{ detail.withdrawal.byName ?? '—' }} · 撤销时间：{{ detail.withdrawal.at ?? '—' }}</p>
          <p>原因：{{ detail.withdrawal.reason ?? '—' }}</p>
        </div>

        <div class="block">
          <h4>办理时间线（业务事件）</h4>
          <el-timeline v-if="detail.timeline.length">
            <el-timeline-item v-for="e in detail.timeline" :key="e.id" :timestamp="e.occurredAt">
              <b>{{ actionLabel(e.action) }}</b> · {{ e.actorName || '—' }}
              <span v-if="e.comment" class="muted">（{{ e.comment }}）</span>
              <p v-if="e.action === 'withdrawn' && e.snapshot && typeof e.snapshot === 'object' && 'reason' in (e.snapshot as Record<string, unknown>)" class="muted">
                原因：{{ String((e.snapshot as Record<string, unknown>).reason) }}
              </p>
            </el-timeline-item>
          </el-timeline>
          <p v-else class="muted">还没有业务事件</p>
        </div>

        <div v-if="canManage && detail.canWithdraw" class="block actions">
          <el-button type="danger" :loading="withdrawingId === detail.issueId" @click="withdraw({ issueId: detail.issueId, number: detail.number } as IssueLedgerRow)">
            受控撤销
          </el-button>
          <span class="muted">仅「确认单不存在或未生效」的已入账问题可撤销（原因必填；撤销后保留台账记录）。</span>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.ledger-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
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
.fact-text { white-space: pre-wrap; }
.link { color: var(--el-color-primary); text-decoration: none; }
.actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
</style>
