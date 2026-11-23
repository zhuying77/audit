<script setup lang="ts">
// 应用入口。框架壳（蓝色顶栏 + 左侧两级导航 + 内容区，对齐原型框架）在 layouts/default.vue；登录页不套壳。
// 这里做两件事：统一的页面标题，以及确认登录状态——
//   打开系统时向服务端问一次「当前是谁」；已登录时访问登录页 → 回首页。
// 这里没有登录门，也不做权限拦截：没登录照样能打开任何页面（规格：权限拦截本切片不做，随 M1 起逐模块落实）。
// 确认登录状态失败时静默按未登录处理（见 app/stores/auth.ts），不弹错误——既有的标准导入等页面打开时不该因此每次都报错。
// 单页应用形态下没有服务端生成的页面标题，由各页面声明、这里统一加系统名
import { storeToRefs } from 'pinia'
import { useAuthStore } from '~/stores/auth'

useHead({ titleTemplate: (title) => (title ? `${title} · 运行质量审计管理系统` : '运行质量审计管理系统') })

const route = useRoute()
const auth = useAuthStore()
const { user } = storeToRefs(auth) // 要在监听里用的用户对象：从 store 里取出来仍是响应式的
const isLoginPage = computed(() => route.path === '/login')

onMounted(() => {
  auth.refresh()
})

// 已登录时访问登录页 → 回首页。登录成功后登录页自己不做跳转，都汇到这里
watch([user, isLoginPage], () => {
  if (user.value && isLoginPage.value) navigateTo('/', { replace: true })
})
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
