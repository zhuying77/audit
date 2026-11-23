<script setup lang="ts">
// 系统盾徽（线性图标）：框架壳顶栏与登录页共用，免得两处各画一遍后走样。
// 颜色取所在处的文字色，由使用处决定
withDefaults(defineProps<{ size?: number }>(), { size: 18 })
</script>

<template>
  <svg class="brandmark" viewBox="0 0 20 20" :width="size" :height="size" fill="none" stroke="currentColor"
    stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M10 2 3 5v5c0 4 3 7 7 8 4-1 7-4 7-8V5z" />
    <path d="M6.5 10.2 9 12.7 13.6 8" />
  </svg>
</template>
