<script setup lang="ts">
// 「返回工作台/通知中心」条（M4（里程碑 4，报告）工单 07，PORTAL-04）：待办的直达入口带
// returnUrl（返回工作台参数）跳进业务页时，业务页顶部识别并显示本条——回 Portal（门户）入口由参数
// 指定（工作台或通知中心），没有参数时不渲染（业务页既有版面零变化）。注：通知直达入口当前未拼
// returnUrl（返回工作台参数——R20（第 20 轮）规范轴补注；PORTAL-04（门户需求第 4 条）仅要求待办带返回；
// 要通知也带回程，在 portal-bell.vue 的 openItem 与 notifications.vue 的 openSource 补 query 即可）。回程不缓存当前业务页状态，
// 回到门户后各区块按最新数据重载（待办办结后自然消失——PORTAL-05）。
const route = useRoute()

/** 参数里的回程地址：只认站内 /portal/ 路径（防外链注入），其余值忽略 */
const returnUrl = computed<string | null>(() => {
  const raw = route.query.returnUrl
  const value = typeof raw === 'string' ? raw : Array.isArray(raw) ? String(raw[0] ?? '') : ''
  return value.startsWith('/portal/') ? value : null
})

/** 回程按钮的显示名：按目标页面给可读称呼 */
const label = computed(() =>
  returnUrl.value?.startsWith('/portal/notifications') ? '返回通知中心' : '返回工作台')
</script>

<template>
  <div v-if="returnUrl" class="portal-return-bar">
    <el-button size="small" @click="navigateTo(returnUrl!)">{{ label }}</el-button>
    <span class="return-note">本页由{{ label.replace('返回', '') }}直达进入，办理完成后请返回查看最新待办与通知</span>
  </div>
</template>

<style scoped>
.portal-return-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.return-note { font-size: 12px; color: var(--el-text-color-secondary); }
</style>
