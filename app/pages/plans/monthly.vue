<script setup lang="ts">
// 月度执行计划页（M2（里程碑 2，计划与执行）工单 04）：按月提取已发布年度条目与已批准专项（同源视图），
// 条目卡片上「排期」幂等创建任务（一条计划安排一个任务——D3），任务工作区里做排期（任务起止日期与各检查单
// 计划执行日）、组长确认、成员添加、检查单负责人分配（整专业授权校验——义务④）、模板行「转为检查单」（D4：
// 转出的草稿须审批生效后才能下发）、审前准备记录（D6：纯记录无必填），然后单项或批量下发（重复点击不重复生成）、
// 撤回（仅限无人填写）与撤回后的重新下发（复活同一行）。
// 排期、分配、转单、下发、撤回入口按 plan.write 显示（服务端校验不依赖按钮显隐）；页面只读对全体登录用户开放。
// 工作区对「已分配负责人但其授权已失效、已暂停或已到期」的行显示警示标记（打开时现算、不回写——QUAL-05）。
import type {
  MonthlyEntryRow, PreparationNote, TaskDetailView, TaskPlanRowView,
} from '~~/server/utils/task-dispatch-service'
import type { UserProfile } from '~~/server/utils/user-service'
import { DISCIPLINE_NAMES } from '~~/server/utils/disciplines'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime, todayInChina } from '~/utils/china-time'

useHead({ title: '月度执行计划' })

const auth = useAuthStore()
/** 排期、分配、转单、下发、撤回需编制权限；服务端校验不依赖按钮显隐 */
const canWrite = computed(() => auth.can('plan.write'))

const disciplineText = (codes: string[]) => codes.map((c) => DISCIPLINE_NAMES[c as keyof typeof DISCIPLINE_NAMES] ?? c).join('、')

/** 任务与实例状态的中文标签（schema 的状态词表） */
const TASK_STATUS: Record<string, { label: string; type: 'success' | 'info' | 'warning' | 'danger' | 'primary' }> = {
  preparing: { label: '排期准备', type: 'warning' },
  dispatched: { label: '已下发', type: 'primary' },
  in_progress: { label: '进行中', type: 'primary' },
  completed: { label: '已完成', type: 'success' },
  withdrawn: { label: '已撤回', type: 'info' },
}
const EXECUTION_STATUS: Record<string, { label: string; type: 'success' | 'info' | 'warning' | 'danger' | 'primary' }> = {
  not_started: { label: '未开始', type: 'primary' },
  filling: { label: '填写中', type: 'warning' },
  submitted: { label: '已提交', type: 'success' },
  returned: { label: '退回补充', type: 'danger' },
  approved: { label: '已复核', type: 'success' },
  withdrawn: { label: '已撤回', type: 'info' },
}
const taskTag = (status: string) => TASK_STATUS[status]?.type ?? 'info'
const taskLabel = (status: string) => TASK_STATUS[status]?.label ?? status
const executionTag = (status: string) => EXECUTION_STATUS[status]?.type ?? 'info'
const executionLabel = (status: string) => EXECUTION_STATUS[status]?.label ?? status
/** 任务事件动作的中文标签 */
const EVENT_ACTION_LABELS: Record<string, string> = {
  created: '创建任务',
  rescheduled: '排期与组长变更',
  members_updated: '成员变动',
  owner_assigned: '分配负责人',
  template_instantiated: '模板转单',
  preparation_saved: '审前准备',
}
const eventActionText = (action: string) => EVENT_ACTION_LABELS[action] ?? action
/** 审前准备类型的常用选项（自由填写也允许——纯记录无必填，D6） */
const PREP_CATEGORIES = ['审计通知', '资料准备', '文件审查', '其他']

// ---------- 月度条目清单 ----------

const month = ref(todayInChina().slice(0, 7))
const entries = ref<MonthlyEntryRow[]>([])
const entriesLoading = ref(false)
const entriesError = ref<string | null>(null)

async function loadEntries() {
  entriesLoading.value = true
  try {
    const res = await $fetch<{ items: MonthlyEntryRow[] }>(`/api/tasks?month=${month.value}`)
    entries.value = res.items
    entriesError.value = null
  } catch (err) {
    entriesError.value = errorReason(err, '月度条目加载失败，请稍后重试')
  } finally {
    entriesLoading.value = false
  }
}

watch(month, () => loadEntries())
onMounted(() => loadEntries())

// ---------- 成员候选（在用账号——名册） ----------

const rosterOptions = ref<UserProfile[]>([])
async function loadRoster() {
  if (rosterOptions.value.length) return
  try {
    const res = await $fetch<{ items: UserProfile[] }>('/api/roster/auditors')
    rosterOptions.value = res.items.filter((u) => u.status === 'active')
  } catch (err) {
    ElMessage.error(errorReason(err, '成员候选加载失败，请稍后重试'))
  }
}
const rosterName = (id: number) => rosterOptions.value.find((u) => u.id === id)?.displayName ?? `用户 ${id}`

// ---------- 任务工作区（抽屉） ----------

const drawerOpen = ref(false)
const detail = ref<TaskDetailView | null>(null)
const detailLoading = ref(false)

/** 排期表单：任务起止日期、组长与各计划行的计划执行日（本地编辑，保存时一并提交） */
const scheduleForm = reactive({ startDate: '' as string, endDate: '' as string, leaderId: null as number | null })
const rowDates = ref<Record<number, string>>({})
/** 成员多选 */
const memberIds = ref<number[]>([])
/** 审前准备的本地编辑行 */
const prepRows = ref<(PreparationNote & { key: number })[]>([])
let prepKeySeed = 1
/** 批量下发的勾选 */
const selectedRowIds = ref<number[]>([])
const saving = ref(false)

async function openTask(taskId: number) {
  drawerOpen.value = true
  detailLoading.value = true
  detail.value = null
  try {
    await hydrate(await $fetch<TaskDetailView>(`/api/tasks/${taskId}`))
  } catch (err) {
    ElMessage.error(errorReason(err, '任务详情加载失败，请稍后重试'))
    drawerOpen.value = false
  } finally {
    detailLoading.value = false
  }
}

async function reloadTask() {
  if (detail.value === null) return
  try {
    await hydrate(await $fetch<TaskDetailView>(`/api/tasks/${detail.value.taskId}`))
  } catch (err) {
    ElMessage.error(errorReason(err, '任务刷新失败，请稍后重试'))
  }
}

/** 把详情灌进本地编辑状态 */
async function hydrate(loaded: TaskDetailView) {
  detail.value = loaded
  scheduleForm.startDate = loaded.startDate ?? ''
  scheduleForm.endDate = loaded.endDate ?? ''
  scheduleForm.leaderId = loaded.leaderId
  memberIds.value = loaded.members.map((m) => m.userId)
  rowDates.value = Object.fromEntries(loaded.rows.map((r) => [r.id, r.scheduledDate ?? '']))
  prepRows.value = loaded.preparation.map((p) => ({ ...p, key: prepKeySeed++ }))
  selectedRowIds.value = []
  await loadRoster()
}

/** 条目入口：没有任务先幂等创建（首次排期），再打开工作区 */
async function openEntry(row: MonthlyEntryRow) {
  if (!canWrite.value) {
    // 只读访客也要能看：有任务打开工作区，没有任务提示需要编制权限
    if (row.taskId !== null) await openTask(row.taskId)
    else ElMessage.info('这个条目还没有排期建任务；排期需要「编制年度批次与条目、专项立项、月度排期与分工、转单、下发与撤回、调减申请、催办」权限')
    return
  }
  if (row.taskId !== null) {
    await openTask(row.taskId)
    return
  }
  saving.value = true
  try {
    const created = await $fetch<{ taskId: number; code: string; created: boolean }>('/api/tasks', {
      method: 'POST', body: { planEntryId: row.entryId },
    })
    ElMessage.success(created.created ? `已创建任务 ${created.code}（排期准备）` : `任务 ${created.code} 已存在，直接打开`)
    await loadEntries()
    await openTask(created.taskId)
  } catch (err) {
    ElMessage.error(errorReason(err, '创建任务失败，请稍后重试'))
  } finally {
    saving.value = false
  }
}

/** 保存排期与组长（任务起止日期、组长、各计划行计划执行日一并提交） */
async function saveSchedule() {
  if (detail.value === null) return
  if (scheduleForm.startDate && scheduleForm.endDate && scheduleForm.endDate < scheduleForm.startDate) {
    ElMessage.warning('任务结束日期不能早于开始日期')
    return
  }
  saving.value = true
  try {
    const dates: Record<string, string | null> = {}
    for (const row of detail.value.rows) {
      const value = rowDates.value[row.id] ?? ''
      dates[String(row.id)] = value ? value : null
    }
    await $fetch(`/api/tasks/${detail.value.taskId}`, {
      method: 'PATCH',
      body: { schedule: { startDate: scheduleForm.startDate || null, endDate: scheduleForm.endDate || null, leaderId: scheduleForm.leaderId, dates } },
    })
    ElMessage.success('排期已保存')
    await reloadTask()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存排期失败，请稍后重试'))
  } finally {
    saving.value = false
  }
}

async function saveMembers() {
  if (detail.value === null) return
  saving.value = true
  try {
    await $fetch(`/api/tasks/${detail.value.taskId}`, { method: 'PATCH', body: { members: memberIds.value } })
    ElMessage.success('任务成员已保存')
    await reloadTask()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存成员失败，请稍后重试'))
  } finally {
    saving.value = false
  }
}

function addPrepRow() {
  prepRows.value.push({ category: '', content: '', date: '', key: prepKeySeed++ })
}
function removePrepRow(key: number) {
  prepRows.value = prepRows.value.filter((r) => r.key !== key)
}
async function savePreparation() {
  if (detail.value === null) return
  saving.value = true
  try {
    await $fetch(`/api/tasks/${detail.value.taskId}`, {
      method: 'PATCH',
      body: {
        preparation: prepRows.value.map((r) => ({
          category: r.category || null,
          content: r.content || null,
          date: r.date || null,
        })),
      },
    })
    ElMessage.success('审前准备已保存')
    await reloadTask()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存审前准备失败，请稍后重试'))
  } finally {
    saving.value = false
  }
}

/** 分配检查单负责人（限任务成员；服务端做整专业授权校验，无授权会被拒并提示原因） */
async function assignOwner(row: TaskPlanRowView, userId: number | null) {
  if (detail.value === null || userId === null) return
  try {
    await $fetch(`/api/tasks/${detail.value.taskId}`, {
      method: 'PATCH',
      body: { owner: { planChecklistId: row.id, userId } },
    })
    ElMessage.success(`已把「${rowSourceText(row)}」的负责人分配给 ${rosterName(userId)}`)
    await reloadTask()
  } catch (err) {
    ElMessage.error(errorReason(err, '分配负责人失败'))
    await reloadTask()
  }
}

// ---------- 模板转单（D4） ----------

const convertOpen = ref(false)
const convertTarget = ref<TaskPlanRowView | null>(null)
const convertName = ref('')
const converting = ref(false)

function openConvert(row: TaskPlanRowView) {
  convertTarget.value = row
  convertName.value = row.templateName ?? ''
  convertOpen.value = true
}

async function doConvert() {
  const target = convertTarget.value
  if (target === null || detail.value === null) return
  converting.value = true
  try {
    const created = await $fetch<{ checklistCode: string }>(`/api/tasks/${detail.value.taskId}/instantiate`, {
      method: 'POST',
      body: { planChecklistId: target.id, name: convertName.value },
    })
    ElMessage.success(`已生成检查单 ${created.checklistCode}（草稿第 1 版）：到「自制检查单」提交审批生效后，回这里下发`)
    convertOpen.value = false
    await reloadTask()
  } catch (err) {
    ElMessage.error(errorReason(err, '转为检查单失败，请稍后重试'))
  } finally {
    converting.value = false
  }
}

// ---------- 下发与撤回 ----------

const dispatching = ref(false)

async function dispatchRows(ids: number[]) {
  if (detail.value === null || !ids.length) return
  try {
    await ElMessageBox.confirm(
      `确定下发选中的 ${ids.length} 张检查单吗？下发后各负责人会在待办里看到分单（重复点击不会重复生成）。`,
      '下发检查单',
      { type: 'info', confirmButtonText: '下发', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  dispatching.value = true
  try {
    const res = await $fetch<{ dispatchedCount: number }>(`/api/tasks/${detail.value.taskId}/dispatch`, {
      method: 'POST', body: { planChecklistIds: ids },
    })
    ElMessage.success(`已下发 ${res.dispatchedCount} 张检查单`)
    await reloadTask()
    await loadEntries()
  } catch (err) {
    ElMessage.error(errorReason(err, '下发失败'))
    await reloadTask()
  } finally {
    dispatching.value = false
  }
}

async function withdrawExecution(row: TaskPlanRowView) {
  if (row.executionId === null) return
  try {
    await ElMessageBox.confirm(
      `确定撤回「${rowSourceText(row)}」吗？仅限还没有人填写的实例；撤回后调整再重新下发（复活同一行）。`,
      '撤回检查单',
      { type: 'warning', confirmButtonText: '撤回', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await $fetch(`/api/executions/${row.executionId}/withdraw`, { method: 'POST' })
    ElMessage.success(`已撤回「${rowSourceText(row)}」（待办同步取消）`)
    await reloadTask()
    await loadEntries()
  } catch (err) {
    ElMessage.error(errorReason(err, '撤回失败'))
    await reloadTask()
  }
}

// ---------- 展示小工具 ----------

/** 行的来源文案：检查单（编号＋名称）或模板（编号＋修订） */
function rowSourceText(row: TaskPlanRowView): string {
  if (row.kind === 'checklist') return `${row.checklistCode ?? ''} ${row.checklistName ?? ''}`.trim() || `计划行 ${row.id}`
  return `模板 ${row.templateCode ?? ''} 第 ${row.templateRevisionNo ?? '—'} 修订`
}

/** 行的版本/状态文案与类型（不能下发的行给明确提示——票面验收） */
function rowVersionInfo(row: TaskPlanRowView): { text: string; type: 'success' | 'info' | 'warning' } {
  if (row.kind === 'template') return { text: '模板——未转单，不能下发', type: 'warning' }
  if (row.effectiveVersionId !== null) return { text: `生效第 ${row.effectiveRevisionNo} 版`, type: 'success' }
  const pinned = row.pinnedRevisionNo !== null ? `第 ${row.pinnedRevisionNo} 版（${row.pinnedVersionStatus === 'draft' ? '草稿' : row.pinnedVersionStatus === 'under_review' ? '审批中' : row.pinnedVersionStatus === 'returned' ? '退回' : row.pinnedVersionStatus})` : '无版本'
  return { text: `草稿——需审批生效后才能下发（当前 ${pinned}）`, type: 'warning' }
}

const dispatchableRows = computed(() => detail.value?.rows.filter((r) => r.dispatchBlockReason === null) ?? [])
const selectedDispatchable = computed(() => selectedRowIds.value.filter((id) =>
  dispatchableRows.value.some((r) => r.id === id)))
</script>

<template>
  <div class="monthly-plans">
    <h2>月度执行计划</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="按月提取计划月份命中的已发布年度条目与全部已批准专项（同源视图，不复制计划数据）：排期（首次排期即建任务）→ 确认组长 → 添加成员 → 给每张检查单分配负责人（校验整专业授权与有效期）→ 模板行「转为检查单」（转出的草稿须审批生效）→ 记审前准备 → 单项或批量下发。"
      description="撤回仅限还没人填写的实例，撤回后可调整再重新下发（复活同一行）。对已分配负责人但其授权已失效、已暂停或已到期的行，工作区显示警示标记（打开时现算）。" />

    <!-- 月度条目清单 -->
    <div class="block">
      <div class="block-head">
        <h3>当月条目</h3>
        <el-date-picker v-model="month" type="month" value-format="YYYY-MM" placeholder="选择月份" style="width: 130px" />
        <span class="muted">{{ entriesLoading ? '正在加载…' : `共 ${entries.length} 条` }}</span>
      </div>
      <el-alert v-if="entriesError" type="error" :closable="false" :title="entriesError" />
      <el-table v-else :data="entries" border size="small" empty-text="这个月还没有命中的已发布年度条目或已批准专项">
        <el-table-column label="条目编号" width="120">
          <template #default="{ row }">{{ (row as MonthlyEntryRow).entryCode }}</template>
        </el-table-column>
        <el-table-column label="名称" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as MonthlyEntryRow).entryName }}</template>
        </el-table-column>
        <el-table-column label="来源" width="120">
          <template #default="{ row }">
            <el-tag size="small" :type="(row as MonthlyEntryRow).sourceType === 'special' ? 'warning' : 'info'">
              {{ (row as MonthlyEntryRow).sourceType === 'special' ? '专项（已批准）' : `年度 · ${(row as MonthlyEntryRow).batchCode ?? '—'}` }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="被审计单位" width="120" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as MonthlyEntryRow).unitName }}</template>
        </el-table-column>
        <el-table-column label="计划月份" width="120">
          <template #default="{ row }">{{ (row as MonthlyEntryRow).plannedMonthFrom }} ~ {{ (row as MonthlyEntryRow).plannedMonthUntil }}</template>
        </el-table-column>
        <el-table-column label="任务" width="130">
          <template #default="{ row }">
            <template v-if="(row as MonthlyEntryRow).taskCode">
              <span class="task-code">{{ (row as MonthlyEntryRow).taskCode }}</span>
              <el-tag size="small" :type="taskTag((row as MonthlyEntryRow).taskStatus ?? '')">{{ taskLabel((row as MonthlyEntryRow).taskStatus ?? '') }}</el-tag>
            </template>
            <span v-else class="muted">未排期</span>
          </template>
        </el-table-column>
        <el-table-column label="组长" width="90">
          <template #default="{ row }">{{ (row as MonthlyEntryRow).leaderName ?? (row as MonthlyEntryRow).proposedLeaderName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="起止日期" width="190">
          <template #default="{ row }">{{ (row as MonthlyEntryRow).startDate && (row as MonthlyEntryRow).endDate ? `${(row as MonthlyEntryRow).startDate} ~ ${(row as MonthlyEntryRow).endDate}` : '—' }}</template>
        </el-table-column>
        <el-table-column label="预挂行" width="70">
          <template #default="{ row }">{{ (row as MonthlyEntryRow).planChecklistCount }}</template>
        </el-table-column>
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" :loading="saving && (row as MonthlyEntryRow).taskId === null"
              @click="openEntry(row as MonthlyEntryRow)">{{ (row as MonthlyEntryRow).taskId === null ? '排期（建任务）' : '打开工作区' }}</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 任务工作区（抽屉） -->
    <el-drawer v-model="drawerOpen" size="82%" :close-on-click-modal="false" title="月度排期工作区">
      <p v-if="detailLoading" class="muted">正在加载任务…</p>
      <template v-else-if="detail">
        <div class="block-head">
          <h3>{{ detail.code }}（{{ detail.name }}）</h3>
          <el-tag size="small" :type="taskTag(detail.status)">{{ detail.statusLabel }}</el-tag>
          <span class="muted">条目 {{ detail.entry.code }} · {{ detail.entry.unitName }} · {{ detail.entry.plannedMonthFrom }} ~ {{ detail.entry.plannedMonthUntil }}</span>
          <div class="push action-row">
            <el-button v-if="canWrite && dispatchableRows.length" type="primary" size="small"
              :disabled="!selectedDispatchable.length" :loading="dispatching"
              @click="dispatchRows(selectedDispatchable)">批量下发{{ selectedDispatchable.length ? `（${selectedDispatchable.length}）` : '' }}</el-button>
          </div>
        </div>
        <p class="muted meta">创建时间 {{ formatChinaTime(detail.createdAt) }}<template v-if="detail.dispatchedAt"> · 首次下发 {{ formatChinaTime(detail.dispatchedAt) }}</template></p>

        <!-- 排期与组长 -->
        <h4 class="section-head">排期与组长</h4>
        <el-form label-width="100px" class="schedule-form" inline>
          <el-form-item label="开始日期">
            <el-date-picker v-model="scheduleForm.startDate" type="date" value-format="YYYY-MM-DD" placeholder="任务开始" :disabled="!canWrite" style="width: 150px" />
          </el-form-item>
          <el-form-item label="结束日期">
            <el-date-picker v-model="scheduleForm.endDate" type="date" value-format="YYYY-MM-DD" placeholder="任务结束" :disabled="!canWrite" style="width: 150px" />
          </el-form-item>
          <el-form-item label="组长">
            <el-select v-model="scheduleForm.leaderId" filterable clearable placeholder="默认取拟派组长" :disabled="!canWrite" style="width: 180px">
              <el-option v-for="u in rosterOptions" :key="u.id" :value="u.id" :label="`${u.displayName}（${u.account}）`" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="canWrite">
            <el-button size="small" type="primary" :loading="saving" @click="saveSchedule">保存排期与组长</el-button>
          </el-form-item>
        </el-form>

        <!-- 成员 -->
        <h4 class="section-head">任务成员</h4>
        <div class="members-row">
          <el-select v-model="memberIds" multiple filterable placeholder="从在用账号选择（候选为在用账号）" :disabled="!canWrite" class="members-select">
            <el-option v-for="u in rosterOptions" :key="u.id" :value="u.id" :label="`${u.displayName}（${u.account}）`" />
          </el-select>
          <el-button v-if="canWrite" size="small" type="primary" :loading="saving" @click="saveMembers">保存成员</el-button>
          <span class="muted">检查单负责人只能从任务成员里分配；分配时校验整专业授权与有效期。</span>
        </div>

        <!-- 预挂行 -->
        <h4 class="section-head">预挂检查单与模板（{{ detail.rows.length }} 行）</h4>
        <el-table :data="detail.rows" border size="small" @selection-change="(rows: TaskPlanRowView[]) => selectedRowIds = rows.map((r) => r.id)">
          <el-table-column v-if="canWrite" type="selection" width="36" :selectable="(row: TaskPlanRowView) => row.dispatchBlockReason === null" />
          <el-table-column label="类型" width="80">
            <template #default="{ row }">
              <el-tag size="small" :type="(row as TaskPlanRowView).kind === 'checklist' ? 'info' : 'warning'">
                {{ (row as TaskPlanRowView).kind === 'checklist' ? '检查单' : '模板' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="来源" min-width="190" show-overflow-tooltip>
            <template #default="{ row }">{{ rowSourceText(row as TaskPlanRowView) }}</template>
          </el-table-column>
          <el-table-column label="版本 / 状态" width="215">
            <template #default="{ row }">
              <el-tag size="small" :type="rowVersionInfo(row as TaskPlanRowView).type">{{ rowVersionInfo(row as TaskPlanRowView).text }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="专业" width="110" show-overflow-tooltip>
            <template #default="{ row }">{{ disciplineText((row as TaskPlanRowView).disciplines) || '—' }}</template>
          </el-table-column>
          <el-table-column label="计划执行日" width="150">
            <template #default="{ row }">
              <el-date-picker v-if="canWrite" v-model="rowDates[(row as TaskPlanRowView).id]" type="date" value-format="YYYY-MM-DD"
                placeholder="选日期（随「保存排期」提交）" style="width: 135px" />
              <span v-else>{{ (row as TaskPlanRowView).scheduledDate ?? '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="负责人" width="170">
            <template #default="{ row }">
              <el-select v-if="canWrite" :model-value="(row as TaskPlanRowView).ownerId" filterable placeholder="从任务成员选择"
                :disabled="!detail?.members.length" style="width: 150px" @change="(value: number) => assignOwner(row as TaskPlanRowView, value)">
                <el-option v-for="m in detail?.members ?? []" :key="m.userId" :value="m.userId" :label="m.displayName" />
              </el-select>
              <template v-else>{{ (row as TaskPlanRowView).ownerName ?? '—' }}</template>
            </template>
          </el-table-column>
          <el-table-column label="授权" width="90">
            <template #default="{ row }">
              <el-tooltip v-if="(row as TaskPlanRowView).authorizationWarning" :content="(row as TaskPlanRowView).authorizationWarning ?? ''" placement="top">
                <el-tag size="small" type="danger">警示</el-tag>
              </el-tooltip>
              <span v-else-if="(row as TaskPlanRowView).ownerId !== null" class="ok-text">有效</span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="实例状态" width="90">
            <template #default="{ row }">
              <el-tag v-if="(row as TaskPlanRowView).executionStatus" size="small" :type="executionTag((row as TaskPlanRowView).executionStatus ?? '')">
                {{ executionLabel((row as TaskPlanRowView).executionStatus ?? '') }}
              </el-tag>
              <span v-else class="muted">未下发</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="170" fixed="right">
            <template #default="{ row }">
              <el-button v-if="canWrite && (row as TaskPlanRowView).kind === 'template'" link type="primary"
                @click="openConvert(row as TaskPlanRowView)">转为检查单</el-button>
              <el-tooltip v-else-if="canWrite && (row as TaskPlanRowView).dispatchBlockReason" :content="(row as TaskPlanRowView).dispatchBlockReason ?? ''" placement="top">
                <el-button link type="info" disabled>不能下发</el-button>
              </el-tooltip>
              <el-button v-if="canWrite && (row as TaskPlanRowView).dispatchBlockReason === null" link type="success"
                :loading="dispatching" @click="dispatchRows([(row as TaskPlanRowView).id])">下发</el-button>
              <el-button v-if="canWrite && (row as TaskPlanRowView).withdrawable" link type="danger"
                @click="withdrawExecution(row as TaskPlanRowView)">撤回</el-button>
            </template>
          </el-table-column>
        </el-table>
        <p v-if="detail.rows.some((r) => r.dispatchBlockReason)" class="muted meta">
          不能下发的行：{{ detail.rows.filter((r) => r.dispatchBlockReason).map((r) => `${rowSourceText(r)}——${r.dispatchBlockReason}`).join('；') }}
        </p>

        <!-- 审前准备 -->
        <h4 class="section-head">审前准备（通知、资料、文审等，纯记录、无必填）</h4>
        <el-table v-if="canWrite" :data="prepRows" border size="small" empty-text="还没有记录（可留空直接下发）">
          <el-table-column label="类型" width="180">
            <template #default="{ row }">
              <el-select v-model="(row as PreparationNote & { key: number }).category" filterable allow-create placeholder="如：审计通知" style="width: 160px">
                <el-option v-for="c in PREP_CATEGORIES" :key="c" :value="c" :label="c" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="内容" min-width="260">
            <template #default="{ row }">
              <el-input v-model="(row as PreparationNote & { key: number }).content" placeholder="记录事项内容（可空）" />
            </template>
          </el-table-column>
          <el-table-column label="日期" width="150">
            <template #default="{ row }">
              <el-date-picker v-model="(row as PreparationNote & { key: number }).date" type="date" value-format="YYYY-MM-DD" placeholder="可空" style="width: 135px" />
            </template>
          </el-table-column>
          <el-table-column label="操作" width="80">
            <template #default="{ row }">
              <el-button link type="danger" @click="removePrepRow((row as PreparationNote & { key: number }).key)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <template v-else>
          <el-table :data="detail.preparation" border size="small" empty-text="没有记录">
            <el-table-column label="类型" width="140">
              <template #default="{ row }">{{ (row as PreparationNote).category ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="内容" min-width="240">
              <template #default="{ row }">{{ (row as PreparationNote).content ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="日期" width="120">
              <template #default="{ row }">{{ (row as PreparationNote).date ?? '—' }}</template>
            </el-table-column>
          </el-table>
        </template>
        <div v-if="canWrite" class="prep-actions">
          <el-button size="small" @click="addPrepRow">添加一条</el-button>
          <el-button size="small" type="primary" :loading="saving" @click="savePreparation">保存审前准备</el-button>
        </div>

        <!-- 任务事件 -->
        <h4 class="section-head">任务事件（创建、排期与组长变更、成员、负责人、转单、审前准备）</h4>
        <el-table :data="detail.events" border size="small" empty-text="还没有事件">
          <el-table-column label="动作" width="140">
            <template #default="{ row }">{{ eventActionText((row as { action: string }).action) }}</template>
          </el-table-column>
          <el-table-column label="操作人" width="110">
            <template #default="{ row }">{{ (row as { actorName: string }).actorName || '—' }}</template>
          </el-table-column>
          <el-table-column label="时间" width="150">
            <template #default="{ row }">{{ formatChinaTime((row as { occurredAt: string }).occurredAt) }}</template>
          </el-table-column>
          <el-table-column label="状态" min-width="120" show-overflow-tooltip>
            <template #default="{ row }">{{ (row as { state: string }).state === 'pending' ? '待办' : (row as { state: string }).state === 'cancelled' ? '已取消' : '已办结' }}</template>
          </el-table-column>
        </el-table>
      </template>
    </el-drawer>

    <!-- 模板转单对话框 -->
    <el-dialog v-model="convertOpen" title="模板转为检查单" width="520px" :close-on-click-modal="false">
      <el-form label-width="110px">
        <el-form-item label="来源模板">
          <span>{{ convertTarget ? rowSourceText(convertTarget) : '' }}</span>
        </el-form-item>
        <el-form-item label="检查单名称">
          <el-input v-model="convertName" maxlength="100" show-word-limit placeholder="沿用模板名（可改）" />
        </el-form-item>
      </el-form>
      <el-alert type="info" :closable="false"
        title="转出的是草稿第 1 版检查单：到「自制检查单」提交审批并生效后，才能回这里下发（原选择保留、行不变）。" />
      <template #footer>
        <el-button @click="convertOpen = false">取消</el-button>
        <el-button type="primary" :loading="converting" @click="doConvert">转为检查单</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.monthly-plans { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
.block { margin-bottom: 18px; flex: none; }
.block-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.block-head h3 { margin: 0; font-size: 15px; }
.push { margin-left: auto; }
.action-row { display: flex; gap: 0; }
.muted { color: #909399; font-size: 12px; }
.meta { margin: 4px 0 10px; }
.task-code { margin-right: 6px; }
.section-head { margin: 16px 0 8px; font-size: 14px; }
.schedule-form { padding: 0; }
.members-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.members-select { width: 420px; }
.prep-actions { display: flex; gap: 8px; margin-top: 8px; }
.ok-text { color: #67c23a; font-size: 12px; }
</style>
