<script setup lang="ts">
// 计划执行跟踪页（M2（里程碑 2，计划与执行）工单 09，PLAN-21—PLAN-23）：按年度、月份、单位、审计类型、组长
// 筛选任务明细（行＝任务，可展开实例清单——检查单、版本、负责人、计划执行日、状态、首次提交时间）；
// 汇总条显示总体完成率（completionRate 同一份函数，口径见规格「提交复核与完成口径」节——页面不另算）；
// 预警区两块——任务临期/逾期（notification_thresholds.taskDueRemindDays 两级＋逾期天数）与频次到期
// （audit_frequency 的 auditDueRemindDays / auditOverdueEscalationDays，档位映射 D13，推导不回写库）。
// 预警用文字标记而非纯颜色（UI-05）；催办按钮按 plan.write 显示（服务端校验不依赖按钮显隐），
// 给组长与未完成实例负责人写站内通知＋业务事件（同日不重复建通知）。页面只读对全体登录用户开放。
import type { TrackingView, TrackingTaskRow, FrequencyDueRow } from '~~/server/utils/tracking-service'
import type { OrgNode, UserProfile } from '~~/server/utils/user-service'
import { AUDIT_TYPE_NAMES } from '~~/server/utils/plan-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'

useHead({ title: '计划执行跟踪' })

const auth = useAuthStore()
/** 催办需编制权限（plan.write）；服务端校验不依赖按钮显隐 */
const canWrite = computed(() => auth.can('plan.write'))

/** 实例状态的中文标签与标签色（与任务工作区同一套显示） */
const EXECUTION_STATUS: Record<string, { label: string; type: 'success' | 'info' | 'warning' | 'danger' | 'primary' }> = {
  not_started: { label: '未开始', type: 'primary' },
  filling: { label: '填写中', type: 'warning' },
  submitted: { label: '已提交', type: 'success' },
  returned: { label: '退回补充', type: 'danger' },
  approved: { label: '已复核', type: 'success' },
  withdrawn: { label: '已撤回', type: 'info' },
}
const executionTag = (status: string) => EXECUTION_STATUS[status]?.type ?? 'info'
const executionLabel = (status: string) => EXECUTION_STATUS[status]?.label ?? status
/** 任务状态的中文标签 */
const TASK_STATUS: Record<string, { label: string; type: 'success' | 'info' | 'warning' | 'danger' | 'primary' }> = {
  preparing: { label: '排期准备', type: 'warning' },
  dispatched: { label: '已下发', type: 'primary' },
  in_progress: { label: '进行中', type: 'primary' },
  completed: { label: '已完成', type: 'success' },
  withdrawn: { label: '已撤回', type: 'info' },
}
const taskTag = (status: string) => TASK_STATUS[status]?.type ?? 'info'
const taskLabel = (status: string) => TASK_STATUS[status]?.label ?? status
const auditTypeOptions = Object.entries(AUDIT_TYPE_NAMES).map(([value, label]) => ({ value, label }))

/** 完成率文案：分子/分母与百分比；空分母「—」（不冒充 0%） */
function completionText(rate: { numerator: number; denominator: number; rate: number | null }): string {
  if (rate.denominator === 0) return '—'
  return `${rate.numerator}/${rate.denominator}（${Math.round(rate.rate! * 100)}%）`
}

// ---------- 筛选与加载 ----------

/** 紧凑筛选条（不合法值由服务端 400 拒绝并提示原因） */
const filterForm = reactive({
  year: null as number | null,
  month: null as string | null,
  unitId: null as number | null,
  auditType: null as string | null,
  leaderId: null as number | null,
})

const view = ref<TrackingView | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)

async function loadTracking() {
  loading.value = true
  try {
    const params: Record<string, string> = {}
    if (filterForm.year !== null) params.year = String(filterForm.year)
    if (filterForm.month) params.month = filterForm.month
    if (filterForm.unitId !== null) params.unitId = String(filterForm.unitId)
    if (filterForm.auditType) params.auditType = filterForm.auditType
    if (filterForm.leaderId !== null) params.leaderId = String(filterForm.leaderId)
    view.value = await $fetch<TrackingView>('/api/plans/tracking', { query: params })
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '跟踪数据加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

function resetFilter() {
  filterForm.year = null
  filterForm.month = null
  filterForm.unitId = null
  filterForm.auditType = null
  filterForm.leaderId = null
  void loadTracking()
}

watch(() => ({ ...filterForm }), () => { void loadTracking() })
onMounted(() => { void loadTracking() })

// ---------- 筛选候选（单位与组长） ----------

const unitOptions = ref<{ id: number; label: string }[]>([])
const leaderOptions = ref<UserProfile[]>([])

function flattenOrgs(nodes: OrgNode[], out: OrgNode[] = []): OrgNode[] {
  for (const node of nodes) {
    out.push(node)
    flattenOrgs(node.children, out)
  }
  return out
}

onMounted(async () => {
  try {
    const [orgs, auditors] = await Promise.all([
      $fetch<{ items: OrgNode[] }>('/api/roster/organizations'),
      $fetch<{ items: UserProfile[] }>('/api/roster/auditors'),
    ])
    unitOptions.value = flattenOrgs(orgs.items).map((n) => ({ id: n.id, label: `${n.name}（${n.code}）` }))
    leaderOptions.value = auditors.items.filter((u) => u.status === 'active')
  } catch {
    // 候选加载失败不阻塞跟踪主数据（筛选框仍可手输标识以外的空值）
  }
})

// ---------- 预警区 ----------

/** 任务临期/逾期的文字标记（UI-05：不只靠颜色——文字写明天数与档位） */
function deadlineText(deadline: TrackingTaskRow['deadline']): { text: string; type: 'danger' | 'warning' } | null {
  if (!deadline) return null
  if (deadline.hint === 'overdue') return { text: `已逾期 ${deadline.daysLate} 天`, type: 'danger' }
  return { text: deadline.windowDays !== null ? `${deadline.windowDays} 日内临期（剩 ${deadline.daysLeft} 天）` : `临期（剩 ${deadline.daysLeft} 天）`, type: 'warning' }
}

/** 有标记的任务行（预警区第一块） */
const markedTasks = computed(() =>
  (view.value?.tasks ?? []).filter((t) => t.deadline !== null))

/** 频次预警行（预警区第二块；只取临期与逾期，正常档不进预警区） */
const frequencyWarnings = computed(() =>
  (view.value?.frequencyBoard ?? []).filter((r) => r.hint === 'overdue' || r.hint === 'dueSoon'))
const frequencyOkCount = computed(() => (view.value?.frequencyBoard ?? []).length - frequencyWarnings.value.length)

/** 频次行的文字标记（UI-05） */
function frequencyText(row: FrequencyDueRow): { text: string; type: 'danger' | 'warning' | 'info' } | null {
  if (row.hint === 'overdue') {
    const escalated = row.escalationLevel > 0 ? '·已越升级线' : ''
    return { text: `已逾期 ${row.daysLate} 天${escalated}`, type: 'danger' }
  }
  if (row.hint === 'dueSoon') return { text: `临期（剩 ${row.daysLeft} 天）`, type: 'warning' }
  if (row.hint === 'ok') return { text: '正常', type: 'info' }
  return null
}

// ---------- 催办 ----------

const remindingTaskId = ref<number | null>(null)

async function remind(task: TrackingTaskRow) {
  if (!canWrite.value) return
  try {
    await ElMessageBox.confirm(
      `确定对任务 ${task.taskCode} 催办吗？将给组长与未完成实例的负责人各写一条站内通知（同日不重复建）。`,
      '催办确认',
      { type: 'warning', confirmButtonText: '催办', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  remindingTaskId.value = task.taskId
  try {
    const res = await $fetch<{ notifiedCount: number; skippedCount: number }>(`/api/tasks/${task.taskId}/remind`, { method: 'POST' })
    ElMessage.success(`已催办：新建通知 ${res.notifiedCount} 条${res.skippedCount ? `（${res.skippedCount} 人今日已催办过，不重复建）` : ''}`)
  } catch (err) {
    ElMessage.error(errorReason(err, '催办失败'))
  } finally {
    remindingTaskId.value = null
  }
}
</script>

<template>
  <div class="tracking-page">
    <h2>计划执行跟踪</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="按年度、月份、单位、审计类型与组长筛选任务明细（行＝任务，展开看各检查单实例的状态与进度）；完成率按已确认口径现算（分子＝有效计划范围内已首次提交的实例，分母＝当前有效计划行，调减的退出，各检查单等权）。"
      description="预警与到期日全部由事实推导、不回写库：任务临期/逾期按任务结束日期（临期提醒提前 3 或 7 天）；频次到期按单位×专业的上次审计事实与审计类型档位。催办给组长与未完成实例的负责人写站内通知。" />

    <!-- 紧凑筛选条 -->
    <div class="filter-bar">
      <el-date-picker v-model="filterForm.year" type="year" value-format="YYYY" placeholder="年度" clearable style="width: 100px"
        :disabled-date="(d: Date) => d.getFullYear() < 2000 || d.getFullYear() > 2100" />
      <el-date-picker v-model="filterForm.month" type="month" value-format="YYYY-MM" placeholder="月份" clearable style="width: 115px" />
      <el-select v-model="filterForm.unitId" filterable clearable placeholder="被审计单位" style="width: 190px">
        <el-option v-for="u in unitOptions" :key="u.id" :value="u.id" :label="u.label" />
      </el-select>
      <el-select v-model="filterForm.auditType" clearable placeholder="审计类型" style="width: 150px">
        <el-option v-for="t in auditTypeOptions" :key="t.value" :value="t.value" :label="t.label" />
      </el-select>
      <el-select v-model="filterForm.leaderId" filterable clearable placeholder="组长" style="width: 150px">
        <el-option v-for="u in leaderOptions" :key="u.id" :value="u.id" :label="u.displayName" />
      </el-select>
      <el-button link @click="resetFilter">重置</el-button>
      <span class="muted push">{{ loading ? '正在加载…' : `共 ${view?.tasks.length ?? 0} 个任务` }}</span>
    </div>

    <!-- 汇总条：总体完成率 -->
    <div class="summary-bar">
      <span class="summary-item">总体完成率：<b>{{ view ? completionText(view.completion) : '—' }}</b></span>
      <span class="summary-item muted">（口径：已首次提交的有效实例 ÷ 当前有效计划行；分母为零显示「—」）</span>
      <span class="summary-item">临期/逾期任务：<b>{{ markedTasks.length }}</b></span>
      <span class="summary-item">频次临期/逾期：<b>{{ frequencyWarnings.length }}</b><span class="muted">（正常 {{ frequencyOkCount }} 项）</span></span>
      <span class="muted push">数据截至 {{ view?.today ?? '—' }}（中国时区）</span>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <!-- 任务表格（可展开实例清单） -->
    <el-table v-if="view" :data="view.tasks" border size="small" empty-text="没有命中的任务（调整筛选条件，或在月度执行计划里排期建任务）">
      <el-table-column type="expand">
        <template #default="{ row }">
          <el-table :data="(row as TrackingTaskRow).instances" border size="small" class="instance-table" empty-text="还没有下发的实例">
            <el-table-column label="检查单" min-width="170" show-overflow-tooltip>
              <template #default="{ row }">
                {{ (row as TrackingTaskRow['instances'][number]).checklistCode ?? '—' }}
                {{ (row as TrackingTaskRow['instances'][number]).checklistName ?? '' }}
              </template>
            </el-table-column>
            <el-table-column label="执行版本" width="90">
              <template #default="{ row }">第 {{ (row as TrackingTaskRow['instances'][number]).versionRevisionNo ?? '—' }} 版</template>
            </el-table-column>
            <el-table-column label="负责人" width="100">
              <template #default="{ row }">{{ (row as TrackingTaskRow['instances'][number]).ownerName ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="计划执行日" width="110">
              <template #default="{ row }">{{ (row as TrackingTaskRow['instances'][number]).scheduledDate ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="executionTag((row as TrackingTaskRow['instances'][number]).status)">
                  {{ executionLabel((row as TrackingTaskRow['instances'][number]).status) }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="首次提交" width="110">
              <template #default="{ row }">{{ (row as TrackingTaskRow['instances'][number]).firstSubmittedOn ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="范围" width="80">
              <template #default="{ row }">
                <el-tag v-if="(row as TrackingTaskRow['instances'][number]).scopeStatus === 'reduced'" size="small" type="info">已调减</el-tag>
                <span v-else class="ok-text">有效</span>
              </template>
            </el-table-column>
          </el-table>
        </template>
      </el-table-column>
      <el-table-column label="任务" width="125">
        <template #default="{ row }">
          <span class="task-code">{{ (row as TrackingTaskRow).taskCode }}</span>
          <el-tag size="small" :type="taskTag((row as TrackingTaskRow).taskStatus)">{{ taskLabel((row as TrackingTaskRow).taskStatus) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="条目 / 批次" min-width="180" show-overflow-tooltip>
        <template #default="{ row }">
          {{ (row as TrackingTaskRow).entryCode }} {{ (row as TrackingTaskRow).entryName }}
          <span class="muted">· {{ (row as TrackingTaskRow).sourceType === 'special' ? '专项' : (row as TrackingTaskRow).batchCode ?? '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="被审计单位" width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as TrackingTaskRow).unitName }}</template>
      </el-table-column>
      <el-table-column label="类型" width="130" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as TrackingTaskRow).auditTypeLabel }}</template>
      </el-table-column>
      <el-table-column label="组长" width="90">
        <template #default="{ row }">{{ (row as TrackingTaskRow).leaderName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="起止日期" width="185">
        <template #default="{ row }">
          {{ (row as TrackingTaskRow).startDate ?? '—' }} ~ {{ (row as TrackingTaskRow).endDate ?? '—' }}
        </template>
      </el-table-column>
      <el-table-column label="实例进度" width="90">
        <template #default="{ row }">
          {{ (row as TrackingTaskRow).instances.filter((i) => i.firstSubmittedAt !== null).length }}/{{ (row as TrackingTaskRow).instances.length }}
        </template>
      </el-table-column>
      <el-table-column label="完成率（按条目）" width="130">
        <template #default="{ row }">
          <b>{{ completionText((row as TrackingTaskRow).completion) }}</b>
        </template>
      </el-table-column>
      <el-table-column label="临期/逾期" width="150">
        <template #default="{ row }">
          <el-tag v-if="deadlineText((row as TrackingTaskRow).deadline)" size="small" :type="deadlineText((row as TrackingTaskRow).deadline)!.type">
            {{ deadlineText((row as TrackingTaskRow).deadline)!.text }}
          </el-tag>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="90" fixed="right">
        <template #default="{ row }">
          <el-button v-if="canWrite && (row as TrackingTaskRow).deadline" link type="danger" size="small"
            :loading="remindingTaskId === (row as TrackingTaskRow).taskId"
            @click="remind(row as TrackingTaskRow)">催办</el-button>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
    </el-table>

    <!-- 预警区：任务临期/逾期 -->
    <div class="block">
      <div class="block-head">
        <h3>任务临期与逾期预警</h3>
        <span class="muted">按任务结束日期推导（临期提醒提前 3 或 7 天；无结束日期的任务不参与）；催办给组长与未完成实例的负责人写站内通知。</span>
      </div>
      <el-table :data="markedTasks" border size="small" empty-text="没有临期或逾期的任务">
        <el-table-column label="任务" width="120">
          <template #default="{ row }">{{ (row as TrackingTaskRow).taskCode }}</template>
        </el-table-column>
        <el-table-column label="条目" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as TrackingTaskRow).entryCode }} {{ (row as TrackingTaskRow).entryName }}</template>
        </el-table-column>
        <el-table-column label="被审计单位" width="110" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as TrackingTaskRow).unitName }}</template>
        </el-table-column>
        <el-table-column label="组长" width="90">
          <template #default="{ row }">{{ (row as TrackingTaskRow).leaderName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="结束日期" width="110">
          <template #default="{ row }">{{ (row as TrackingTaskRow).endDate }}</template>
        </el-table-column>
        <el-table-column label="标记" width="160">
          <template #default="{ row }">
            <el-tag size="small" :type="deadlineText((row as TrackingTaskRow).deadline)!.type">
              {{ deadlineText((row as TrackingTaskRow).deadline)!.text }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="未完成实例" width="90">
          <template #default="{ row }">
            {{ (row as TrackingTaskRow).instances.filter((i) => i.firstSubmittedAt === null && i.status !== 'withdrawn').length }} 张
          </template>
        </el-table-column>
        <el-table-column label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <el-button v-if="canWrite" link type="danger" size="small"
              :loading="remindingTaskId === (row as TrackingTaskRow).taskId"
              @click="remind(row as TrackingTaskRow)">催办</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 预警区：频次到期 -->
    <div class="block">
      <div class="block-head">
        <h3>频次到期预警（按单位×专业推导）</h3>
        <span class="muted">上次审计日期取实例首次提交事实；下次到期日按最近一次审计类型的档位加间隔（全面审计 24 个月、系统审计 12 个月、航站外委与驻站机构 36 个月；专项不计周期事实）；推导不回写库。</span>
      </div>
      <el-table :data="frequencyWarnings" border size="small" empty-text="没有临期或逾期的单位×专业">
        <el-table-column label="被审计单位" min-width="140" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as FrequencyDueRow).unitName }}</template>
        </el-table-column>
        <el-table-column label="专业" width="150">
          <template #default="{ row }">{{ (row as FrequencyDueRow).disciplineName }}（{{ (row as FrequencyDueRow).discipline }}）</template>
        </el-table-column>
        <el-table-column label="上次审计" width="110">
          <template #default="{ row }">{{ (row as FrequencyDueRow).lastAuditOn ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="下次到期" width="110">
          <template #default="{ row }">{{ (row as FrequencyDueRow).nextDueOn ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="标记" width="170">
          <template #default="{ row }">
            <el-tag v-if="frequencyText(row as FrequencyDueRow)" size="small" :type="frequencyText(row as FrequencyDueRow)!.type">
              {{ frequencyText(row as FrequencyDueRow)!.text }}
            </el-tag>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<style scoped>
.tracking-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; flex: none; }
.summary-bar { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; padding: 6px 10px; margin-bottom: 10px; flex: none; background: var(--audit-table-head, #eef6fb); border: 1px solid #d8e8f2; border-radius: 4px; font-size: 13px; }
.summary-item b { font-size: 14px; }
.block { margin-top: 16px; flex: none; }
.block-head { display: flex; align-items: baseline; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.block-head h3 { margin: 0; font-size: 15px; }
.push { margin-left: auto; }
.muted { color: #909399; font-size: 12px; }
.task-code { margin-right: 6px; }
.instance-table { margin: 4px 12px; width: auto; }
.ok-text { color: #67c23a; font-size: 12px; }
</style>
