<script setup lang="ts">
// 通知中心（M4（里程碑 4，报告）工单 07，PORTAL-07——M2（里程碑 2，计划与执行）D19 兑现位的完整页）：
// 本人通知行的分类筛选（分派/待办/临期/逾期——库内业务分类值）、档位（未读/全部）、分页、逐条/全部已读、
// 进入来源（按对象类型路由——audit_task〔任务〕/checklist_execution〔检查单实例〕/issue〔问题〕/
// audit_report〔审计报告〕四类有直达页面，其余类型如实显示「无直达页面」）。已读只写 read_at——
// 业务行不变（业务待办完成状态与通知已读状态分别维护，PORTAL-07 后半句）。登录即可、按本人过滤。
import type { NotificationListResult, NotificationRow } from '~~/server/utils/portal-service'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

useHead({ title: '通知中心' })

/** 分类筛选的候选（规格「铃铛与通知中心」条列的四分类；库里出现其他分类值时仍在「全部」里如实展示） */
const CATEGORY_OPTIONS = ['分派', '待办', '临期', '逾期'] as const

const box = ref<'unread' | 'all'>('all')
const category = ref('')
const page = ref(1)
const pageSize = 20
const list = ref<NotificationListResult | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)

async function load() {
  loading.value = true
  try {
    list.value = await $fetch<NotificationListResult>('/api/portal/notifications', {
      query: { box: box.value, category: category.value || undefined, page: page.value, pageSize },
    })
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '通知加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}
onMounted(() => { void load() })

function switchBox(target: 'unread' | 'all') {
  if (box.value === target) return
  box.value = target
  page.value = 1
  void load()
}

function switchCategory(value: string) {
  category.value = value
  page.value = 1
  void load()
}

function resetFilter() {
  box.value = 'all'
  category.value = ''
  page.value = 1
  void load()
}

/** 逐条已读（只动 read_at——业务行不变）；已读后再点不再发请求 */
async function markRead(row: NotificationRow) {
  if (row.readAt !== null) return
  try {
    await $fetch(`/api/portal/notifications/${row.id}/read`, { method: 'POST' })
    await load()
  } catch (err) {
    ElMessage.error(errorReason(err, '已读失败，请稍后重试'))
  }
}

/** 进入来源：未读的先置已读再跳转；无直达路由的如实提示（不硬造入口） */
const navigatingId = ref(0)
async function openSource(row: NotificationRow) {
  if (navigatingId.value) return
  navigatingId.value = row.id
  try {
    if (row.readAt === null) await markRead(row)
    if (row.route) await navigateTo(row.route)
    else ElMessage.info('这条通知的来源对象没有登记直达页面，请在对应业务菜单中查看')
  } catch (err) {
    ElMessage.error(errorReason(err, '进入来源失败，请稍后重试'))
  } finally {
    navigatingId.value = 0
  }
}

/** 全部已读：本人全部未读写 read_at（同一时刻）；完成后未读数归零 */
const markingAll = ref(false)
async function markAll() {
  if (markingAll.value || (list.value?.unread ?? 0) === 0) return
  markingAll.value = true
  try {
    const res = await $fetch<{ marked: number }>('/api/portal/notifications/read-all', { method: 'POST' })
    ElMessage.success(`已将 ${res.marked} 条通知标为已读（已读只影响通知本身，不改变业务办理状态）`)
    await load()
  } catch (err) {
    ElMessage.error(errorReason(err, '全部已读失败，请稍后重试'))
  } finally {
    markingAll.value = false
  }
}

function urgencyType(urgency: string): 'danger' | 'warning' | 'info' {
  if (urgency === 'high') return 'danger'
  if (urgency === 'low') return 'info'
  return 'warning'
}
</script>

<template>
  <div class="notifications-page">
    <div class="page-head">
      <h2>通知中心</h2>
      <span class="muted">按登录身份过滤（只看本人的通知）；已读只影响通知本身，不改变业务办理状态</span>
      <el-button size="small" class="push" :loading="loading" @click="load()">刷新</el-button>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <!-- 紧凑筛选条：档位（未读/全部）＋分类（分派/待办/临期/逾期）＋全部已读 -->
    <div class="filter-bar">
      <el-radio-group :model-value="box" size="small" @update:model-value="switchBox($event as 'unread' | 'all')">
        <el-radio-button value="all">全部</el-radio-button>
        <el-radio-button value="unread">未读{{ list && list.unread > 0 ? `（${list.unread}）` : '' }}</el-radio-button>
      </el-radio-group>
      <el-select :model-value="category" style="width: 120px" placeholder="分类" @update:model-value="switchCategory(String($event ?? ''))">
        <el-option label="全部分类" value="" />
        <el-option v-for="c in CATEGORY_OPTIONS" :key="c" :value="c" :label="c" />
      </el-select>
      <el-button size="small" :disabled="(list?.unread ?? 0) === 0" :loading="markingAll" @click="markAll">全部已读</el-button>
      <el-button link @click="resetFilter">重置</el-button>
      <span class="muted push">当前显示 {{ list?.total ?? 0 }} 条 · 未读 {{ list?.unread ?? 0 }} 条</span>
    </div>

    <el-table :data="list?.items ?? []" border size="small" v-loading="loading"
      empty-text="没有符合条件的通知（预警、催办与各流程通知在产生时写入，站内只写数据、无邮件渠道）">
      <el-table-column label="状态" width="70" fixed="left">
        <template #default="{ row }">
          <el-tag size="small" :type="(row as NotificationRow).readAt === null ? 'danger' : 'info'">
            {{ (row as NotificationRow).readAt === null ? '未读' : '已读' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="分类" width="80">
        <template #default="{ row }">
          <el-tag size="small" :type="urgencyType((row as NotificationRow).urgency)" effect="plain">
            {{ (row as NotificationRow).category }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="标题" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as NotificationRow).title }}</template>
      </el-table-column>
      <el-table-column label="内容" min-width="280" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as NotificationRow).content }}</template>
      </el-table-column>
      <el-table-column label="来源对象" width="130">
        <template #default="{ row }">
          {{ (row as NotificationRow).objectType }} {{ (row as NotificationRow).objectId }}
        </template>
      </el-table-column>
      <el-table-column label="时间" width="150">
        <template #default="{ row }">{{ formatChinaTime((row as NotificationRow).createdAt) }}</template>
      </el-table-column>
      <el-table-column label="已读时间" width="150">
        <template #default="{ row }">{{ (row as NotificationRow).readAt ? formatChinaTime((row as NotificationRow).readAt!) : '—' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="130" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" size="small" :loading="navigatingId === (row as NotificationRow).id"
            @click="openSource(row as NotificationRow)">
            {{ (row as NotificationRow).route ? '进入来源' : '无直达页面' }}
          </el-button>
          <el-button v-if="(row as NotificationRow).readAt === null" link size="small" @click="markRead(row as NotificationRow)">标为已读</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination layout="total, prev, pager, next" :total="list?.total ?? 0" :page-size="pageSize"
        :current-page="page" @current-change="(p: number) => { page = p; load() }" />
    </div>

    <p class="muted foot-note">
      通知与待办分别维护：待办按业务事件未完成状态现算（办理/撤回/退回后自然消失），通知已读只影响通知本身；
      重复预警与催办按收件人＋事件键幂等（同档不重复写）。通知渠道只做站内（邮件不做——演示边界）。
    </p>
  </div>
</template>

<style scoped>
.notifications-page { display: flex; flex-direction: column; gap: 10px; }
.page-head { display: flex; align-items: center; gap: 10px; }
.page-head h2 { margin: 0; font-size: 18px; }
.push { margin-left: auto; }
.muted { color: var(--el-text-color-secondary); font-size: 12px; }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pager { display: flex; justify-content: flex-end; }
.foot-note { margin: 0; line-height: 1.7; }
</style>
