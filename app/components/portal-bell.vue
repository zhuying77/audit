<script setup lang="ts">
// 顶栏铃铛（M4（里程碑 4，报告）工单 07，PORTAL-07）：未读数徽标＋弹层（未读/全部两档、逐条/全部已读、
// 直达来源——按对象类型路由）。M2（里程碑 2，计划与执行）D19「只写数据」攒下的通知行在这里首次有读取入口。
// 无后台轮询（ADR-0001〔架构决策记录第 1 号〕「一个进程＋一个文件」，无调度器——Out of Scope 明确
// 不做实时推送）：未读数在挂载与路由切换时取一次、弹层打开与手动操作后刷新；铃铛为内联 SVG（可缩放
// 矢量图形，图标库零依赖——本票零新增依赖）。已读只动通知行 read_at——业务行不变（服务端口径，页面只发已读请求）。
import type { NotificationListResult, NotificationRow } from '~~/server/utils/portal-service'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

const route = useRoute()

const unread = ref(0)
const box = ref<'unread' | 'all'>('unread')
const list = ref<NotificationListResult | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)

/** 未读数（徽标）：挂载与路由切换时各取一次——导航回来能看到最新状态，不做后台轮询 */
async function loadUnread() {
  try {
    const res = await $fetch<{ unread: number }>('/api/portal/notifications/unread-count')
    unread.value = res.unread
  } catch { /* 未读数取不到时保持旧值——弹层打开时的列表加载会再给可读原因 */ }
}
onMounted(() => { void loadUnread() })
watch(() => route.fullPath, () => { void loadUnread() })

/** 弹层列表（打开时与切档时拉取；最多 10 条，完整分页在通知中心页） */
async function loadList() {
  loading.value = true
  try {
    list.value = await $fetch<NotificationListResult>('/api/portal/notifications', {
      query: { box: box.value, page: 1, pageSize: 10 },
    })
    unread.value = list.value.unread
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '通知加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

function switchBox(target: 'unread' | 'all') {
  if (box.value === target) return
  box.value = target
  void loadList()
}

/** 逐条已读＋进入来源：未读的先置已读（只动 read_at）再跳转；没有登记路由的如实提示不可直达 */
const navigatingId = ref(0)
async function openItem(row: NotificationRow) {
  if (navigatingId.value) return
  navigatingId.value = row.id
  try {
    if (row.readAt === null) {
      await $fetch(`/api/portal/notifications/${row.id}/read`, { method: 'POST' })
    }
    if (row.route) {
      await navigateTo(row.route)
    } else {
      ElMessage.info('这条通知的来源对象没有登记直达页面，请在对应业务菜单中查看')
    }
  } catch (err) {
    ElMessage.error(errorReason(err, '通知处理失败，请稍后重试'))
  } finally {
    navigatingId.value = 0
  }
}

/** 全部已读（本人全部未读写 read_at——同一时刻）；完成后未读数归零、列表按当前档位刷新 */
const markingAll = ref(false)
async function markAll() {
  if (markingAll.value) return
  markingAll.value = true
  try {
    const res = await $fetch<{ marked: number }>('/api/portal/notifications/read-all', { method: 'POST' })
    ElMessage.success(`已将 ${res.marked} 条通知标为已读（已读只影响通知本身，不改变业务办理状态）`)
    await loadList()
  } catch (err) {
    ElMessage.error(errorReason(err, '全部已读失败，请稍后重试'))
  } finally {
    markingAll.value = false
  }
}
</script>

<template>
  <el-popover placement="bottom-end" :width="380" trigger="click"
    @show="() => loadList()">
    <template #reference>
      <button type="button" class="top-bell" title="消息通知">
        <!-- 内联 SVG（可缩放矢量图形）铃铛（图标库零依赖——本票零新增依赖；顶栏既有布局不变，只在其左侧加一项） -->
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        <span v-if="unread > 0" class="bell-badge">{{ unread > 99 ? '99+' : unread }}</span>
      </button>
    </template>
    <div class="bell-panel">
      <div class="bell-head">
        <span class="bell-title">消息通知</span>
        <div class="bell-tabs">
          <button type="button" class="bell-tab" :class="{ active: box === 'unread' }" @click="switchBox('unread')">
            未读{{ list && list.unread > 0 ? `（${list.unread}）` : '' }}
          </button>
          <button type="button" class="bell-tab" :class="{ active: box === 'all' }" @click="switchBox('all')">全部</button>
        </div>
        <el-button link size="small" :disabled="unread === 0" :loading="markingAll" @click="markAll">全部已读</el-button>
      </div>
      <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
      <div v-loading="loading" class="bell-list">
        <p v-if="list && list.items.length === 0" class="bell-empty">
          {{ box === 'unread' ? '没有未读通知' : '还没有通知' }}
        </p>
        <button v-for="row in list?.items ?? []" :key="row.id" type="button" class="bell-item"
          :class="{ unread: row.readAt === null }" @click="openItem(row)">
          <span class="bell-item-head">
            <span class="bell-dot" :class="{ on: row.readAt === null }" />
            <span class="bell-cat">{{ row.category }}</span>
            <span class="bell-time">{{ formatChinaTime(row.createdAt) }}</span>
          </span>
          <span class="bell-item-title">{{ row.title }}</span>
          <span class="bell-item-content">{{ row.content }}</span>
          <span class="bell-item-go">{{ row.route ? '进入来源' : '来源无直达页面' }}</span>
        </button>
      </div>
      <div class="bell-foot">
        <NuxtLink to="/portal/notifications" class="bell-all">查看全部（通知中心）</NuxtLink>
        <span class="bell-note">已读只影响通知本身，不改变业务办理状态</span>
      </div>
    </div>
  </el-popover>
</template>

<style scoped>
.top-bell {
  position: relative; display: flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border: 0; border-radius: 4px;
  background: transparent; color: #fff; cursor: pointer;
}
.top-bell:hover { background: rgba(255, 255, 255, 0.08); }
.bell-badge {
  position: absolute; top: 1px; right: -2px; min-width: 16px; padding: 0 4px;
  border-radius: 8px; background: #f56c6c; color: #fff;
  font-size: 10px; line-height: 15px; font-weight: 600;
}
.bell-panel { display: flex; flex-direction: column; gap: 6px; }
.bell-head { display: flex; align-items: center; gap: 8px; }
.bell-title { font-size: 14px; font-weight: 600; }
.bell-tabs { display: flex; gap: 2px; margin-left: auto; }
.bell-tab {
  border: 0; background: transparent; padding: 2px 8px; border-radius: 3px;
  font-size: 12px; color: var(--el-text-color-regular); cursor: pointer;
}
.bell-tab.active { background: var(--el-color-primary-light-9); color: var(--el-color-primary); font-weight: 600; }
.bell-list { display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto; min-height: 60px; }
.bell-empty { margin: 20px 0; text-align: center; color: var(--el-text-color-secondary); font-size: 12px; }
.bell-item {
  display: flex; flex-direction: column; gap: 2px; padding: 7px 8px; text-align: left;
  border: 1px solid var(--el-border-color-lighter); border-radius: 5px;
  background: var(--el-fill-color-blank); cursor: pointer; width: 100%;
}
.bell-item:hover { border-color: var(--el-color-primary-light-5); background: var(--el-color-primary-light-9); }
.bell-item.unread { background: var(--el-color-primary-light-9); }
.bell-item-head { display: flex; align-items: center; gap: 6px; }
.bell-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--el-border-color); flex: none; }
.bell-dot.on { background: var(--el-color-primary); }
.bell-cat {
  font-size: 11px; color: var(--el-color-primary); border: 1px solid var(--el-color-primary-light-5);
  border-radius: 2px; padding: 0 4px; line-height: 16px; flex: none;
}
.bell-time { margin-left: auto; font-size: 11px; color: var(--el-text-color-secondary); }
.bell-item-title { font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.bell-item-content {
  font-size: 12px; color: var(--el-text-color-regular); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.bell-item-go { font-size: 11px; color: var(--el-color-primary); }
.bell-foot { display: flex; align-items: center; gap: 8px; border-top: 1px solid var(--el-border-color-lighter); padding-top: 6px; }
.bell-all { font-size: 12px; color: var(--el-color-primary); text-decoration: none; }
.bell-note { margin-left: auto; font-size: 11px; color: var(--el-text-color-secondary); }
</style>
