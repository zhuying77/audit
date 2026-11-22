<script setup lang="ts">
// 页面壳：顶栏 + 左侧两级导航 + 内容区（对齐原型 m3 框架）
const menus = [
  {
    label: '审计事项管理',
    children: [
      { label: '标准导入', to: '/items/import' },
      { label: '事项清单', to: '/items' },
    ],
  },
]
const route = useRoute()
</script>

<template>
  <el-container class="shell">
    <el-header class="topbar" height="48px">
      <span class="brand">运行质量审计管理系统</span>
      <el-tag size="small" type="info" effect="plain">演示</el-tag>
    </el-header>
    <el-container>
      <el-aside width="200px" class="sidebar">
        <el-menu :default-active="route.path" router>
          <template v-for="m in menus" :key="m.label">
            <div class="menu-group">{{ m.label }}</div>
            <el-menu-item v-for="c in m.children" :key="c.to" :index="c.to">
              {{ c.label }}
            </el-menu-item>
          </template>
        </el-menu>
      </el-aside>
      <el-main class="content">
        <NuxtPage />
      </el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.shell { height: 100vh; }
.topbar {
  display: flex; align-items: center; gap: 10px;
  border-bottom: 1px solid var(--el-border-color-light);
}
.brand { font-weight: 600; }
.sidebar { border-right: 1px solid var(--el-border-color-light); }
.menu-group {
  padding: 12px 20px 4px; font-size: 12px; color: var(--el-text-color-secondary);
}
</style>
