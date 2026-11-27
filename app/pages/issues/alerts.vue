<script setup lang="ts">
// 整改预警页（M3（里程碑 3，整改闭环）工单 07，ARCH-01、义务⑧⑩、D7；模块④「逾期预警＋通知界面」演示点）：
// 打开页面即触发现算与通知行同步（GET /api/issues/alerts——推导不回写，issue 无任何列被写；临期通知整改责任人、
// 逾期升级通知整改责任人＋原发现审计员——站内通知行按收件人＋事件键幂等，重复打开不重复写）。
// 分级列表：档位标注三色区分（逾期升级最醒目、普通逾期次之、临期主题蓝）、剩余/逾期天数、按责任单位与办理状态
// 筛选（档位卡片也可点选过滤）；催办动作（单项/批量）按 ledger.manage 显示——给整改责任人写站内通知行并记事件
//（服务端校验不依赖按钮显隐——双闸口径）。无调度器：档位随「今天」在每次打开时现算（配置阈值见页面头注）。
import type { AlertRow, AlertView, AlertSyncOutcome, IssueRemindOutcome } from '~~/server/utils/alert-derivation'
import {
  ALERT_KIND_LABELS, alertKindType, issueStatusLabel, issueStatusType, ISSUE_STATUS_LABELS,
} from '~~/server/utils/issue-labels'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'
import { useAuthStore } from '~/stores/auth'

useHead({ title: '整改预警' })

const auth = useAuthStore()
/** 催办需台账管理权限（ledger.manage——质量审计管理人员）；服务端校验不依赖按钮显隐 */
const canManage = computed(() => auth.can('ledger.manage'))

const statusLabel = (s: string) => issueStatusLabel(s)

// ---------- 一屏数据（打开即现算＋同步通知行） ----------

const view = ref<(AlertView & { sync: AlertSyncOutcome }) | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)

async function load(silent = false) {
  loading.value = true
  try {
    view.value = await $fetch<AlertView & { sync: AlertSyncOutcome }>('/api/issues/alerts')
    loadError.value = null
    if (!silent && view.value.sync.notificationsCreated > 0) {
      ElMessage.info(`已按当前档位同步站内通知：本次新建 ${view.value.sync.notificationsCreated} 条（重复打开不重复写）`)
    }
  } catch (err) {
    loadError.value = errorReason(err, '整改预警加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}
onMounted(() => { void load() })

// ---------- 筛选（档位卡片点选＋责任单位与办理状态下拉——客户端过滤全量分级列表） ----------

/** 档位过滤（null＝全部）：点统计卡片切换、再点同一个清空 */
const filterKind = ref<string | null>(null)
const filterDepartmentId = ref<number | null>(null)
const filterStatus = ref<string | null>(null)

const departmentOptions = computed(() => {
  const seen = new Map<number, string>()
  for (const row of view.value?.rows ?? []) {
    if (row.departmentId !== null && row.departmentName !== null) seen.set(row.departmentId, row.departmentName)
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, z) => a.name.localeCompare(z.name, 'zh-Hans-CN'))
})

const filteredRows = computed(() => (view.value?.rows ?? []).filter((row) =>
  (filterKind.value === null || row.kind === filterKind.value)
  && (filterDepartmentId.value === null || row.departmentId === filterDepartmentId.value)
  && (filterStatus.value === null || row.status === filterStatus.value)))

function toggleKind(kind: string) {
  filterKind.value = filterKind.value === kind ? null : kind
}
function resetFilter() {
  filterKind.value = null
  filterDepartmentId.value = null
  filterStatus.value = null
}

/** 统计卡片（按当前责任单位与办理状态筛选后的各档计数——卡片与表格同一份数据） */
const kindCounts = computed(() => {
  const rows = (view.value?.rows ?? []).filter((row) =>
    (filterDepartmentId.value === null || row.departmentId === filterDepartmentId.value)
    && (filterStatus.value === null || row.status === filterStatus.value))
  return {
    overdue_escalated: rows.filter((r) => r.kind === 'overdue_escalated').length,
    overdue_normal: rows.filter((r) => r.kind === 'overdue_normal').length,
    due_soon: rows.filter((r) => r.kind === 'due_soon').length,
  }
})

/** 剩余/逾期天数的展示（逾期红色加粗、临期主题蓝） */
function daysText(row: AlertRow): string {
  if (row.kind === 'due_soon') return `剩 ${row.daysLeft} 天`
  return `逾期 ${row.daysLate} 天`
}

// ---------- 催办（单项/批量——ledger.manage；给整改责任人写站内通知行并记事件） ----------

const remindingIds = ref<Set<number>>(new Set())
const batchReminding = ref(false)
const selection = ref<AlertRow[]>([])
const tableRef = ref()

function remindResultText(outcomes: IssueRemindOutcome[]): string {
  const created = outcomes.reduce((sum, o) => sum + o.notifiedCount, 0)
  const skipped = outcomes.reduce((sum, o) => sum + o.skippedCount, 0)
  return `已向 ${outcomes.length} 个问题的整改责任人发出催办通知（新建 ${created} 条${
    skipped > 0 ? `、${skipped} 条今日已催办过未重复建` : ''}），催办事实已记入办理时间线`
}

async function remindRow(row: AlertRow) {
  if (!canManage.value || remindingIds.value.has(row.issueId)) return
  remindingIds.value.add(row.issueId)
  try {
    const outcome = await $fetch<IssueRemindOutcome>(`/api/issues/${row.issueId}/remind`, { method: 'POST' })
    ElMessage.success(`问题 ${outcome.number} 催办完成（${outcome.levelLabel}）：${remindResultText([outcome])}`)
    await load(true)
  } catch (err) {
    ElMessage.error(errorReason(err, '催办失败，请稍后重试'))
  } finally {
    remindingIds.value.delete(row.issueId)
  }
}

async function remindSelected() {
  if (!canManage.value || batchReminding.value || selection.value.length === 0) return
  const numbers = selection.value.map((r) => r.number)
  try {
    await ElMessageBox.confirm(
      `确定对选中的 ${numbers.length} 个问题批量催办吗？将向各问题的整改责任人发出站内催办通知（同日重复催办不重复建通知行）。`,
      '批量催办确认',
      { type: 'warning', confirmButtonText: '催办', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  batchReminding.value = true
  try {
    const outcomes = await $fetch<IssueRemindOutcome[]>('/api/issues/remind-batch', {
      method: 'POST',
      body: { issueIds: selection.value.map((r) => r.issueId) },
    })
    ElMessage.success(remindResultText(outcomes))
    selection.value = []
    tableRef.value?.clearSelection()
    await load(true)
  } catch (err) {
    ElMessage.error(errorReason(err, '批量催办失败，请稍后重试'))
  } finally {
    batchReminding.value = false
  }
}
</script>

<template>
  <div class="alerts-page">
    <h2>整改预警</h2>
    <el-alert type="info" :closable="false" class="head-note"
      :title="`打开本页时按「今天」现算临期与逾期分级（不回写问题数据）：剩余天数命中临期提醒档（当前配置 ${
        view ? view.remindDays.join('、') : '—'
      } 日）标临期档位；逾期天数命中升级阈值（当前配置 ${view ? view.escalationDays.join('、') : '—'} 日）为逾期升级档、其余为普通逾期。命中档位的问题自动写站内通知：临期通知整改责任人，逾期升级同时通知整改责任人与原发现审计员（重复打开不重复写）。「今天」＝ ${
        view?.today ?? '—'
      }。`" />

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <!-- 档位统计卡片（点击切换档位过滤；卡片计数随责任单位与办理状态筛选联动） -->
    <div class="stat-cards">
      <button
        v-for="kind in ['overdue_escalated', 'overdue_normal', 'due_soon'] as const"
        :key="kind" type="button" class="stat-card"
        :class="[`stat-${kind}`, { active: filterKind === kind }]"
        @click="toggleKind(kind)"
      >
        <span class="stat-count">{{ kindCounts[kind] }}</span>
        <span class="stat-label">{{ ALERT_KIND_LABELS[kind] }}</span>
        <span class="stat-sub">
          {{ kind === 'due_soon' ? '距期限命中提醒档' : kind === 'overdue_normal' ? '已逾期、未越升级阈值' : '已越过升级阈值，双收件人通知' }}
        </span>
      </button>
      <div class="stat-meta">
        <p v-if="view">共 {{ view.summary.total }} 条预警 · 生成于 {{ formatChinaTime(view.generatedAt) }}</p>
        <p v-if="view" class="muted">本次打开新建通知行 {{ view.sync.notificationsCreated }} 条、新记逾期事件 {{ view.sync.eventsCreated }} 条</p>
        <el-button size="small" :loading="loading" @click="load()">刷新（按今天重算）</el-button>
      </div>
    </div>

    <!-- 紧凑筛选条 -->
    <div class="filter-bar">
      <el-select v-model="filterDepartmentId" filterable clearable placeholder="责任单位" style="width: 190px">
        <el-option v-for="d in departmentOptions" :key="d.id" :value="d.id" :label="d.name" />
      </el-select>
      <el-select v-model="filterStatus" clearable placeholder="办理状态" style="width: 130px">
        <el-option v-for="(label, code) in ISSUE_STATUS_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <el-button v-if="canManage" size="small" type="warning" :disabled="selection.length === 0" :loading="batchReminding"
        @click="remindSelected">
        批量催办{{ selection.length > 0 ? `（${selection.length}）` : '' }}
      </el-button>
      <el-button link @click="resetFilter">重置</el-button>
      <span class="muted push">{{ loading ? '正在加载…' : `当前显示 ${filteredRows.length} 条` }}</span>
    </div>

    <el-table ref="tableRef" :data="filteredRows" border size="small" v-loading="loading"
      empty-text="当前没有临期或逾期的整改问题（确认单生效后按期限现算；已关闭与已撤销的不参与）"
      @selection-change="(rows: AlertRow[]) => (selection = rows)">
      <el-table-column v-if="canManage" type="selection" width="40" fixed="left" />
      <el-table-column label="档位" width="130" fixed="left">
        <template #default="{ row }">
          <el-tag size="small" :type="alertKindType((row as AlertRow).kind)" effect="dark">
            {{ (row as AlertRow).levelLabel }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="剩余/逾期" width="95" fixed="left">
        <template #default="{ row }">
          <span :class="(row as AlertRow).kind === 'due_soon' ? 'days-left' : 'days-late'">{{ daysText(row as AlertRow) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="编号" width="175">
        <template #default="{ row }">
          <span class="issue-code">{{ (row as AlertRow).number }}</span>
        </template>
      </el-table-column>
      <el-table-column label="事实摘要" min-width="210" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as AlertRow).fact ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="类别" width="86">
        <template #default="{ row }">{{ (row as AlertRow).categoryLabel ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="责任部门" width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as AlertRow).departmentName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="整改责任人" width="100" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as AlertRow).responsiblePersonName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="当前期限" width="100">
        <template #default="{ row }">{{ (row as AlertRow).dueOn }}</template>
      </el-table-column>
      <el-table-column label="办理状态" width="92">
        <template #default="{ row }">
          <el-tag size="small" :type="issueStatusType((row as AlertRow).status)">{{ statusLabel((row as AlertRow).status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column v-if="canManage" label="操作" width="80" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" size="small"
            :loading="remindingIds.has((row as AlertRow).issueId)"
            @click="remindRow(row as AlertRow)">催办</el-button>
        </template>
      </el-table-column>
    </el-table>

    <p class="muted foot-note">
      催办只对临期或逾期的问题办理（需台账管理权限）：向整改责任人发出站内催办通知并记入办理时间线，同日重复催办不重复建通知行；
      逾期升级的问题在打开本页时已自动通知整改责任人与原发现审计员。通知只写站内数据（无通知中心页面与邮件渠道）。
    </p>
  </div>
</template>

<style scoped>
.alerts-page { display: flex; flex-direction: column; gap: 10px; }
.head-note { margin-bottom: 0; }
.stat-cards { display: flex; align-items: stretch; gap: 10px; }
.stat-card {
  flex: 1; display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
  padding: 10px 14px; border: 1px solid var(--el-border-color); border-radius: 6px;
  background: var(--el-fill-color-extra-light); cursor: pointer; text-align: left;
}
.stat-card:hover { border-color: var(--el-color-primary-light-5); }
.stat-card.active { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
.stat-count { font-size: 26px; font-weight: 700; line-height: 1.1; }
.stat-label { font-size: 14px; font-weight: 600; }
.stat-sub { font-size: 12px; color: var(--el-text-color-secondary); }
.stat-overdue_escalated .stat-count, .stat-overdue_escalated .stat-label { color: var(--el-color-danger); }
.stat-overdue_normal .stat-count, .stat-overdue_normal .stat-label { color: var(--el-color-warning); }
.stat-due_soon .stat-count, .stat-due_soon .stat-label { color: var(--el-color-primary); }
.stat-meta { display: flex; flex-direction: column; justify-content: center; gap: 4px; min-width: 220px; }
.stat-meta p { margin: 0; font-size: 13px; }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.muted { color: var(--el-text-color-secondary); font-size: 12px; }
.push { margin-left: auto; }
.issue-code { font-family: var(--el-font-family-mono, monospace); font-size: 12px; }
.days-late { color: var(--el-color-danger); font-weight: 700; }
.days-left { color: var(--el-color-primary); font-weight: 600; }
.foot-note { margin: 0; line-height: 1.7; }
</style>
