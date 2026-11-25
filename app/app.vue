<script setup lang="ts">
// 应用入口。框架壳（蓝色顶栏 + 左侧两级导航 + 内容区，对齐原型框架）在 layouts/default.vue；登录页不套壳。
// 这里做两件事：统一的页面标题，以及登录页的去向——已登录的人不在登录页停留：
//   在登录页登录成功 → 去回跳地址（校验后）或首页。登录页自己不做跳转，都汇到这里。
// 登录门本身不在这里：服务端一道（server/middleware/auth-gate.ts，管浏览器直接打开地址与全部接口），
// 应用内跳转一道（app/middleware/auth.global.ts）；「已登录时进入登录页」那种情形由路由中间件直接改道，用不到这里。
// 确认登录状态的那一次请求由路由中间件触发（经状态仓库里只发一次的承诺），这里不再自己发。
// 确认不了登录状态时静默按未登录处理（见 app/stores/auth.ts），不弹错误——既有的标准导入等页面打开时不该因此每次都报错。
// 单页应用形态下没有服务端生成的页面标题，由各页面声明、这里统一加系统名
import { storeToRefs } from 'pinia'
import { useAuthStore } from '~/stores/auth'
import { LOGIN_ROUTE_NAME, loginRedirectTarget } from '~/utils/login-redirect'

useHead({ titleTemplate: (title) => (title ? `${title} · 运行质量审计管理系统` : '运行质量审计管理系统') })

const route = useRoute()
const auth = useAuthStore()
const { user } = storeToRefs(auth) // 要在监听里用的用户对象：从 store 里取出来仍是响应式的
// 登录页的路由名（带结尾斜杠的写法（/login/）也匹配到它）与回跳地址的判断都收在 app/utils/login-redirect.ts，与路由中间件共用
const isLoginPage = computed(() => route.name === LOGIN_ROUTE_NAME)

// 在登录页且已登录 → 去回跳地址（校验后）或首页。回跳地址只接受站内相对路径，判断与路由中间件是同一个函数
watch([user, isLoginPage], () => {
  if (user.value && isLoginPage.value) navigateTo(loginRedirectTarget(route.query.redirect), { replace: true })
})
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
