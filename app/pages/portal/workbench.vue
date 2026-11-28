<script setup lang="ts">
// 我的工作台（M4（里程碑 4，报告）工单 07，PORTAL-01—08、D7）：待办/已办/消息三区块＋数量与逾期临期
// 标记＋近期安排与实施进度。口径（服务端 portal-service.ts 同一份——页面只做展示与跳转）：
// - 待办两类（D7）：个人＝未完成且 assigned_to＝本人；角色＝assigned_to 空且本人持流程快照节点权限码
//   （如 AR〔审计报告〕审核）——行上以「个人/角色」标签区分；
// - 直达与返回（PORTAL-04）：点「办理」带 returnUrl（返回工作台参数）进业务页；业务页顶部识别并显示
//   「返回工作台」条；本页**没有「标为完成」类旁路动作**——只能进业务对象按其校验办理；
// - 同步（PORTAL-05）：办结/撤回/退回/重派后事件置完成/取消（既有行为），回到本页重载即消失；
// - 已办（PORTAL-08）：本人办理动作——页面明确标识「当前归属业务的状态视图，非完整个人操作历史」；
// - 消息（PORTAL-07）：未读预览＋全部已读＋进通知中心；已读只影响通知本身；
// - 近期与进度（PORTAL-06）：本人相关近期任务（未来 taskDueRemindDays 窗内）＋实施进度（M2（里程碑 2，
//   计划与执行）完成率推导直连——进度不因整改未关闭扣减，RULE-04）。
// 无后台轮询（ADR-0001〔架构决策记录第 1 号〕无调度器）：数据在进入本页与手动操作后刷新。
import type { DoneListResult, NotificationListResult, TodoListResult, UpcomingView, WorkbenchSummary } from '~~/server/utils/portal-service'
// 环节类型与词表从零依赖的 portal-labels 导入（portal-service 引数据库层——页面不能从它导运行时值，照 issue-labels 先例）
import { TODO_STAGE_LABELS, type TodoStage } from '~~/server/utils/portal-labels'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

useHead({ title: '我的工作台' })

// ---------- 数据加载（进入页面取一次；办理/已读后手动刷新） ----------

const summary = ref<WorkbenchSummary | null>(null)
const todos = ref<TodoListResult | null>(null)
const done = ref<DoneListResult | null>(null)
const upcoming = ref<UpcomingView | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)

// ---------- 待办筛选（环节、期限、关键词——PORTAL-03） ----------

const filterStage = ref<TodoStage | ''>('')
const filterDue = ref<'' | 'overdue' | 'due_soon'>('')
const filterKeyword = ref('')
const todoPage = ref(1)

async function loadTodos() {
  todos.value = await $fetch<TodoListResult>('/api/portal/todos', {
    query: {
      stage: filterStage.value || undefined,
      due: filterDue.value || undefined,
      keyword: filterKeyword.value || undefined,
      page: todoPage.value,
      pageSize: 20,
    },
  })
}

async function load() {
  loading.value = true
  try {
    const [, summaryRes, doneRes, upcomingRes] = await Promise.all([
      loadTodos(),
      $fetch<WorkbenchSummary>('/api/portal/summary'),
      $fetch<DoneListResult>('/api/portal/done', { query: { page: 1, pageSize: 5 } }),
      $fetch<UpcomingView>('/api/portal/upcoming'),
    ])
    summary.value = summaryRes
    done.value = doneRes
    upcoming.value = upcomingRes
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '工作台加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

onMounted(() => { void load() })

function resetTodoFilter() {
  filterStage.value = ''
  filterDue.value = ''
  filterKeyword.value = ''
  todoPage.value = 1
  void loadTodos()
}

watch([filterStage, filterDue], () => {
  todoPage.value = 1
  void loadTodos()
})
watch(todoPage, () => { void loadTodos() })

/** 待办直达（PORTAL-04）：入口带 returnUrl（返回工作台参数）——业务页识别后显示「返回工作台」 */
function goTodo(row: TodoListResult['items'][number]) {
  const joiner = row.route.includes('?') ? '&' : '?'
  void navigateTo(`${row.route}${joiner}returnUrl=${encodeURIComponent('/portal/workbench')}`)
}

// ---------- 消息预览（未读前 5 条；全部已读；进通知中心） ----------

const notices = ref<NotificationListResult | null>(null)
const markingAll = ref(false)

async function loadNotices() {
  notices.value = await $fetch<NotificationListResult>('/api/portal/notifications', { query: { box: 'unread', page: 1, pageSize: 5 } })
}
onMounted(() => { void loadNotices() })

async function markAllRead() {
  if (markingAll.value) return
  markingAll.value = true
  try {
    const res = await $fetch<{ marked: number }>('/api/portal/notifications/read-all', { method: 'POST' })
    ElMessage.success(`已将 ${res.marked} 条通知标为已读（已读只影响通知本身，不改变业务办理状态）`)
    await Promise.all([loadNotices(), load()])
  } catch (err) {
    ElMessage.error(errorReason(err, '全部已读失败，请稍后重试'))
  } finally {
    markingAll.value = false
  }
}

/** 常用入口（PORTAL-06「常用入口」）：按登录即可访问的高频页面列——具体动作权限在各页面内判定 */
const quickLinks = [
  { label: '待实施检查单', to: '/execution/pending' },
  { label: '已实施检查单', to: '/execution/submitted' },
  { label: '整改办理', to: '/issues/rectify' },
  { label: '不符合项台账', to: '/issues' },
  { label: 'CR（符合性报告）管理', to: '/reports/cr' },
  { label: '审计报告管理', to: '/reports/ar' },
]
</script>

<template>
  <div class="workbench-page">
    <div class="page-head">
      <h2>我的工作台</h2>
      <span class="muted">按登录身份现算（个人＋角色两类待办、本人已办与通知）；无后台推送，办理与已读后刷新可见最新状态</span>
      <el-button size="small" class="push" :loading="loading" @click="load()">刷新</el-button>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <!-- 数量卡片（PORTAL-03：待办数、逾期数、临期数＋未读通知与近期安排） -->
    <div class="stat-cards">
      <div class="stat-card">
        <span class="stat-count">{{ summary?.todos.total ?? '—' }}</span>
        <span class="stat-label">我的待办</span>
        <span class="stat-sub">个人 {{ summary?.todos.personal ?? '—' }} · 角色 {{ summary?.todos.role ?? '—' }}（持节点权限码）</span>
      </div>
      <div class="stat-card stat-overdue">
        <span class="stat-count">{{ summary?.todos.overdue ?? '—' }}</span>
        <span class="stat-label">逾期待办</span>
        <span class="stat-sub">期限早于今天的待办</span>
      </div>
      <div class="stat-card stat-soon">
        <span class="stat-count">{{ summary?.todos.dueSoon ?? '—' }}</span>
        <span class="stat-label">临期待办</span>
        <span class="stat-sub">任务窗 {{ upcoming?.windowDays ?? '—' }} 日内 / 整改窗按配置</span>
      </div>
      <div class="stat-card">
        <span class="stat-count">{{ summary?.unreadNotifications ?? '—' }}</span>
        <span class="stat-label">未读通知</span>
        <span class="stat-sub">顶栏铃铛与通知中心同一口箱</span>
      </div>
      <div class="stat-card">
        <span class="stat-count">{{ summary?.upcomingCount ?? '—' }}</span>
        <span class="stat-label">近期安排</span>
        <span class="stat-sub">未来 {{ upcoming?.windowDays ?? '—' }} 天内我相关的检查</span>
      </div>
    </div>

    <!-- 区块一：待办（PORTAL-01/02/03/04/05） -->
    <section class="block">
      <div class="block-head">
        <h3>待办</h3>
        <div class="filter-bar">
          <el-select v-model="filterStage" style="width: 150px" placeholder="环节">
            <el-option label="全部环节" value="" />
            <el-option v-for="(label, code) in TODO_STAGE_LABELS" :key="code" :value="code" :label="label" />
          </el-select>
          <el-select v-model="filterDue" style="width: 110px" placeholder="期限">
            <el-option label="全部期限" value="" />
            <el-option label="逾期" value="overdue" />
            <el-option label="临期" value="due_soon" />
          </el-select>
          <el-input v-model="filterKeyword" style="width: 180px" placeholder="关键词（名称/编号/单位）" clearable
            @keyup.enter="todoPage = 1; loadTodos()" @clear="todoPage = 1; loadTodos()" />
          <el-button size="small" type="primary" @click="todoPage = 1; loadTodos()">筛选</el-button>
          <el-button link @click="resetTodoFilter">重置</el-button>
          <span class="muted push">当前显示 {{ todos?.total ?? 0 }} 条</span>
        </div>
      </div>
      <el-table :data="todos?.items ?? []" border size="small" v-loading="loading"
        empty-text="当前没有待办（业务提交/下发/退回等流程指向本人或所持角色权限时出现在这里）">
        <el-table-column label="标记" width="86" fixed="left">
          <template #default="{ row }">
            <el-tag size="small" :type="(row as TodoListResult['items'][number]).kind === 'role' ? 'warning' : 'primary'">
              {{ (row as TodoListResult['items'][number]).kind === 'role' ? '角色' : '个人' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="环节" width="120">
          <template #default="{ row }">{{ (row as TodoListResult['items'][number]).stageLabel }}</template>
        </el-table-column>
        <el-table-column label="任务名称" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as TodoListResult['items'][number]).title }}</template>
        </el-table-column>
        <el-table-column label="来源编号" width="150" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as TodoListResult['items'][number]).sourceNumber ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="责任单位" width="120" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as TodoListResult['items'][number]).unitName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="期限" width="150">
          <template #default="{ row }">
            <span v-if="(row as TodoListResult['items'][number]).dueMark === 'overdue'" class="days-late">
              {{ (row as TodoListResult['items'][number]).dueOn }}（逾期 {{ (row as TodoListResult['items'][number]).daysLeft }} 天）
            </span>
            <span v-else-if="(row as TodoListResult['items'][number]).dueMark === 'due_soon'" class="days-left">
              {{ (row as TodoListResult['items'][number]).dueOn }}（剩 {{ (row as TodoListResult['items'][number]).daysLeft }} 天）
            </span>
            <span v-else>{{ (row as TodoListResult['items'][number]).dueOn ?? '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">{{ (row as TodoListResult['items'][number]).statusLabel }}</template>
        </el-table-column>
        <el-table-column label="操作" width="70" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="goTodo(row as TodoListResult['items'][number])">办理</el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="(todos?.total ?? 0) > (todos?.pageSize ?? 20)" class="pager">
        <el-pagination layout="prev, pager, next" :total="todos?.total ?? 0" :page-size="todos?.pageSize ?? 20"
          :current-page="todoPage" @current-change="(p: number) => (todoPage = p)" />
      </div>
      <p class="muted block-note">
        待办按未完成业务事件现算：办理、撤回、退回或重派后自动消失、不重复生成；本工作台不提供「标为完成」——只能进入业务对象按其校验办理（PORTAL-04/05）。
      </p>
    </section>

    <!-- 区块二：已办（PORTAL-08）＋区块三：消息（PORTAL-07） -->
    <div class="two-col">
      <section class="block">
        <div class="block-head">
          <h3>已办（最近 5 条）</h3>
          <span class="muted">共 {{ done?.total ?? 0 }} 条</span>
        </div>
        <el-table :data="done?.items ?? []" border size="small"
          empty-text="还没有本人办理动作（提交/审批/复核/核对等办理后出现在这里）">
          <el-table-column label="时间" width="140">
            <template #default="{ row }">{{ formatChinaTime((row as DoneListResult['items'][number]).occurredAt) }}</template>
          </el-table-column>
          <el-table-column label="事项" min-width="170" show-overflow-tooltip>
            <template #default="{ row }">{{ (row as DoneListResult['items'][number]).title }}</template>
          </el-table-column>
          <el-table-column label="环节" width="105">
            <template #default="{ row }">{{ (row as DoneListResult['items'][number]).stageLabel }}</template>
          </el-table-column>
          <el-table-column label="结果" width="130">
            <template #default="{ row }">
              {{ (row as DoneListResult['items'][number]).actionLabel }} · {{ (row as DoneListResult['items'][number]).resultLabel }}
            </template>
          </el-table-column>
        </el-table>
        <el-alert type="info" :closable="false" class="block-note"
          title="当前展示的是本人办理的业务事件（当前归属业务的状态视图），不是完整的个人操作历史；完整操作历史见「系统管理 → 操作日志」（需相应查看权限）。" />
      </section>

      <section class="block">
        <div class="block-head">
          <h3>消息（未读前 5 条）</h3>
          <div>
            <span class="muted">未读 {{ notices?.unread ?? 0 }} 条</span>
            <el-button link size="small" :disabled="(notices?.unread ?? 0) === 0" :loading="markingAll" @click="markAllRead">全部已读</el-button>
          </div>
        </div>
        <div class="notice-list">
          <p v-if="notices && notices.items.length === 0" class="bell-empty muted">没有未读通知</p>
          <NuxtLink v-for="n in notices?.items ?? []" :key="n.id" :to="n.route ?? '/portal/notifications'" class="notice-item">
            <span class="notice-head">
              <span class="notice-cat">{{ n.category }}</span>
              <span class="notice-time">{{ formatChinaTime(n.createdAt) }}</span>
            </span>
            <span class="notice-title">{{ n.title }}</span>
          </NuxtLink>
        </div>
        <div class="block-note">
          <NuxtLink to="/portal/notifications" class="link">进入通知中心（分类筛选与分页）</NuxtLink>
          <span class="muted">已读只影响通知本身，不改变业务办理状态（PORTAL-07）</span>
        </div>
      </section>
    </div>

    <!-- 区块四：近期安排与进度（PORTAL-06） -->
    <section class="block">
      <div class="block-head">
        <h3>近期安排与实施进度</h3>
        <span class="muted">今天 {{ upcoming?.today ?? '—' }} · 临期窗 {{ upcoming?.windowDays ?? '—' }} 天（taskDueRemindDays）</span>
      </div>
      <div class="two-col">
        <div>
          <el-table :data="upcoming?.rows ?? []" border size="small"
            empty-text="未来临期窗内没有我相关的未提交检查安排（任务成员或实例负责人才算相关）">
            <el-table-column label="计划执行日" width="105">
              <template #default="{ row }">
                {{ (row as UpcomingView['rows'][number]).scheduledDate }}
                <span class="days-left">（剩 {{ (row as UpcomingView['rows'][number]).daysLeft }} 天）</span>
              </template>
            </el-table-column>
            <el-table-column label="检查单" min-width="160" show-overflow-tooltip>
              <template #default="{ row }">
                {{ (row as UpcomingView['rows'][number]).checklistCode }} {{ (row as UpcomingView['rows'][number]).checklistName }}
              </template>
            </el-table-column>
            <el-table-column label="任务" min-width="130" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as UpcomingView['rows'][number]).taskName ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="负责人" width="80">
              <template #default="{ row }">{{ (row as UpcomingView['rows'][number]).ownerName ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="状态" width="70">
              <template #default="{ row }">{{ (row as UpcomingView['rows'][number]).statusLabel }}</template>
            </el-table-column>
          </el-table>
        </div>
        <div class="progress-col">
          <div class="progress-item">
            <h4>总体实施进度</h4>
            <p class="progress-rate">{{ upcoming?.progress.rateLabel ?? '—' }}</p>
            <p class="muted">已提交 {{ upcoming?.progress.numerator ?? '—' }} / 有效计划 {{ upcoming?.progress.denominator ?? '—' }}（M2（里程碑 2，计划与执行）完成率推导直连——进度不因整改未关闭扣减，RULE-04）</p>
          </div>
          <div v-if="(upcoming?.entryProgress.length ?? 0) > 0" class="progress-item">
            <h4>我参与条目的进度</h4>
            <ul class="entry-progress">
              <li v-for="e in upcoming?.entryProgress ?? []" :key="e.entryId">
                <span>{{ e.entryCode }} {{ e.entryName }}</span>
                <span>{{ e.rateLabel }}（{{ e.numerator }}/{{ e.denominator }}）</span>
              </li>
            </ul>
          </div>
          <div class="progress-item">
            <h4>常用入口</h4>
            <div class="quick-links">
              <NuxtLink v-for="link in quickLinks" :key="link.to" :to="link.to" class="quick-link">{{ link.label }}</NuxtLink>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.workbench-page { display: flex; flex-direction: column; gap: 10px; }
.page-head { display: flex; align-items: center; gap: 10px; }
.page-head h2 { margin: 0; font-size: 18px; }
.push { margin-left: auto; }
.muted { color: var(--el-text-color-secondary); font-size: 12px; }
.stat-cards { display: flex; gap: 10px; }
.stat-card {
  flex: 1; display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
  padding: 10px 14px; border: 1px solid var(--el-border-color); border-radius: 6px;
  background: var(--el-fill-color-extra-light);
}
.stat-count { font-size: 26px; font-weight: 700; line-height: 1.1; }
.stat-label { font-size: 14px; font-weight: 600; }
.stat-sub { font-size: 12px; color: var(--el-text-color-secondary); }
.stat-overdue .stat-count, .stat-overdue .stat-label { color: var(--el-color-danger); }
.stat-soon .stat-count, .stat-soon .stat-label { color: var(--el-color-primary); }
.block { border: 1px solid var(--el-border-color-lighter); border-radius: 6px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.block-head { display: flex; align-items: center; gap: 10px; }
.block-head h3 { margin: 0; font-size: 15px; }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-left: auto; }
.pager { display: flex; justify-content: flex-end; }
.block-note { margin: 0; }
.two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: start; }
.notice-list { display: flex; flex-direction: column; gap: 4px; }
.notice-item {
  display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; text-decoration: none;
  border: 1px solid var(--el-border-color-lighter); border-radius: 5px; background: var(--el-color-primary-light-9);
}
.notice-item:hover { border-color: var(--el-color-primary-light-5); }
.notice-head { display: flex; align-items: center; gap: 6px; }
.notice-cat {
  font-size: 11px; color: var(--el-color-primary); border: 1px solid var(--el-color-primary-light-5);
  border-radius: 2px; padding: 0 4px; line-height: 16px;
}
.notice-time { margin-left: auto; font-size: 11px; color: var(--el-text-color-secondary); }
.notice-title { font-size: 13px; color: var(--el-text-color-primary); }
.bell-empty { margin: 16px 0; text-align: center; }
.link { color: var(--el-color-primary); text-decoration: none; font-size: 13px; }
.block-note { display: flex; align-items: center; gap: 10px; }
.progress-col { display: flex; flex-direction: column; gap: 10px; }
.progress-item h4 { margin: 0 0 4px; font-size: 13px; }
.progress-rate { margin: 0; font-size: 24px; font-weight: 700; color: var(--el-color-primary); }
.entry-progress { margin: 0; padding-left: 18px; font-size: 12px; }
.entry-progress li { display: flex; justify-content: space-between; gap: 8px; line-height: 1.8; }
.quick-links { display: flex; flex-wrap: wrap; gap: 6px; }
.quick-link {
  font-size: 12px; color: var(--el-color-primary); text-decoration: none;
  border: 1px solid var(--el-color-primary-light-5); border-radius: 3px; padding: 2px 8px;
}
.quick-link:hover { background: var(--el-color-primary-light-9); }
.days-late { color: var(--el-color-danger); font-weight: 700; }
.days-left { color: var(--el-color-primary); font-weight: 600; }
</style>
