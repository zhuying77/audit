// Nuxt 配置：Element Plus（ element-ui 组件库的 Vue 3 实现）经模块引入
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  modules: ['@element-plus/nuxt'],
  css: ['~/assets/css/main.css'],
})
