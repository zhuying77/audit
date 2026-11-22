// Nuxt 配置。三项依据 ADR-0001（架构决策记录，演示期技术选型）：
// - 演示用 SPA（单页应用）形态
// - better-sqlite3 是原生模块，声明为服务端外部依赖
// - 主题色对齐原型（原型主色 #006da6）
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  ssr: false,
  serverExternalPackages: ['better-sqlite3'],
  modules: ['@element-plus/nuxt'],
  css: ['~/assets/css/main.css'],
})
