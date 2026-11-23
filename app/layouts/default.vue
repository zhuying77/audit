<script setup lang="ts">
// 框架壳：蓝色顶栏 + 深色窄侧栏 + 内容区（邮航蓝界面规范：设计交接第 5 节；取值对齐原型共享框架 sms-frame.css）。
// 登录页不套这个壳。顶栏右侧：已登录显示当前用户（姓名与岗位）与退出入口，未登录显示「登录」入口。
// 这里没有登录门：没登录照样立刻渲染页面，不等「当前是谁」的确认结果。侧栏按真实功能组织，只列已经有的页面。
import { storeToRefs } from 'pinia'
import { errorReason } from '~/utils/error-reason'
import { useAuthStore } from '~/stores/auth'

const route = useRoute()
const auth = useAuthStore()
const { user } = storeToRefs(auth) // 模板里的当前用户：从 store 里取出来，仍是响应式的

const menus: { label: string; children: { label: string; to: string }[] }[] = [
  {
    label: '审计事项管理',
    children: [
      { label: '标准导入', to: '/items/import' },
      { label: '事项清单', to: '/items' },
    ],
  },
  { label: '审计员资质管理', children: [{ label: '审计员档案', to: '/auditors' }] },
  { label: '系统管理', children: [{ label: '参数配置', to: '/settings' }] },
]

const loggingOut = ref(false)
async function onCommand(command: string | number | object) {
  if (command !== 'logout' || loggingOut.value) return
  loggingOut.value = true
  try {
    await auth.logout()
    // 退出后主动去登录页。没有登录门，系统里只有这一处和「已登录访问登录页 → 回首页」会主动跳转
    await navigateTo('/login')
  } catch (err) {
    ElMessage.error(errorReason(err, '退出失败，请重试'))
  } finally {
    loggingOut.value = false
  }
}
</script>

<template>
  <el-container class="shell">
    <el-header class="topbar" height="44px">
      <NuxtLink to="/" class="brand">
        <svg class="brandmark" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor"
          stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10 2 3 5v5c0 4 3 7 7 8 4-1 7-4 7-8V5z" />
          <path d="M6.5 10.2 9 12.7 13.6 8" />
        </svg>
        <span class="appname">运行质量审计管理系统</span>
      </NuxtLink>
      <span class="demo-badge">演示</span>
      <div class="top-actions">
        <el-dropdown v-if="user" trigger="click" placement="bottom-end" @command="onCommand">
          <button type="button" class="top-user">
            <span class="user-name">{{ user.displayName }}</span>
            <span class="user-title">· {{ user.jobTitle ?? '未登记' }}</span>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <li class="user-card">
                <p><b>{{ user.displayName }}</b><span class="user-card-muted">（账号 {{ user.account }}）</span></p>
                <p>岗位：{{ user.jobTitle ?? '未登记' }}</p>
                <p>资质等级：{{ user.grade ?? '未登记' }}</p>
                <p>授权专业：{{ user.disciplines.map((d) => d.name).join('、') || '无' }}</p>
                <p class="user-card-muted">资质等级与专业授权仅作档案展示，不绑定操作权限。</p>
              </li>
              <el-dropdown-item command="logout" divided>退出登录</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <!-- 没登录时的入口：只是一条链接，不挡任何页面 -->
        <NuxtLink v-else to="/login" class="top-login">登录</NuxtLink>
      </div>
    </el-header>
    <!-- 主体容器必须允许收缩到比内容更矮：否则纵向壳里的子项默认「最小高度 = 内容高度」，会被长页面撑开而溢出壳外 -->
    <el-container class="shell-body">
      <el-aside width="178px" class="sidebar">
        <nav class="menu">
          <template v-for="m in menus" :key="m.label">
            <div class="menu-group">{{ m.label }}</div>
            <NuxtLink v-for="c in m.children" :key="c.to" :to="c.to" class="menu-item"
              :class="{ selected: route.path === c.to }">
              {{ c.label }}
            </NuxtLink>
          </template>
        </nav>
      </el-aside>
      <el-main class="content">
        <NuxtPage />
      </el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.shell { height: 100vh; }
.shell-body { min-height: 0; }
.topbar {
  display: flex; align-items: center; gap: 10px; padding: 0 15px;
  color: #fff;
  background: linear-gradient(100deg, #001923 0, #004777 31%, #087faa 100%);
  border-bottom: 3px solid #00a0bf;
}
.brand { display: flex; align-items: center; gap: 8px; color: #fff; text-decoration: none; }
.appname { font-size: 16px; font-weight: 600; letter-spacing: 0.5px; }
.brandmark { flex: none; color: #dce634; }
.demo-badge {
  flex: none; padding: 0 4px; font-size: 10px; line-height: 16px;
  color: #bcd7e6; border: 1px solid #6d9cb6; border-radius: 2px;
}
.top-actions { margin-left: auto; display: flex; align-items: center; }
.top-user {
  display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 9px;
  border: 0; border-radius: 4px; background: transparent; color: #fff; font-size: 13px; cursor: pointer;
}
.top-user:hover, .top-login:hover { background: rgba(255, 255, 255, 0.08); }
.top-login {
  display: flex; align-items: center; height: 30px; padding: 0 9px;
  border-radius: 4px; color: #fff; font-size: 13px; text-decoration: none;
}
.user-title { font-size: 12px; color: #cfe6f2; }
.user-card { padding: 12px 16px; list-style: none; font-size: 13px; line-height: 1.9; white-space: nowrap; }
.user-card p { margin: 0; }
.user-card-muted { color: #909399; font-size: 12px; }
.sidebar { display: flex; flex-direction: column; background: var(--audit-nav); overflow-x: hidden; }
.menu { padding-bottom: 12px; }
.menu-group { padding: 12px 15px 4px; font-size: 12px; color: #91a9b8; }
.menu-item {
  display: flex; align-items: center; height: 34px; padding: 0 13px 0 15px;
  border-left: 3px solid transparent;
  color: #e1edf5; font-size: 13px; text-decoration: none;
}
.menu-item:hover { background: var(--audit-nav-hover); color: #fff; }
.menu-item.selected { background: var(--audit-nav-selected); border-left-color: #17b8dd; color: #fff; }
</style>
