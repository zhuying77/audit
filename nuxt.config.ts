// Nuxt 配置。依据 ADR-0001（架构决策记录，演示期技术选型）：
// - 演示用 SPA（单页应用）形态
// - 主题色对齐原型（原型主色 #006da6）
// - better-sqlite3 为原生模块：ADR（架构决策记录）写「需声明为服务端外部依赖，脚手架时按实际版本验证」。
//   2026-11-23 按 Nuxt 4.5.2 验证的结论：配置项 serverExternalPackages 已不存在（nitro 层也不再从本文件传入），
//   无需声明——端到端测试走的是真实生产构建，不声明也能正常使用。
// - 状态管理用 Pinia（ADR（架构决策记录）第 1 号决策表）：经 @pinia/nuxt 模块接入；
//   第一个跨页面共享的状态是「当前用户」（M0（里程碑 0）工单 03，app/stores/auth.ts）
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  ssr: false,
  modules: ['@element-plus/nuxt', '@pinia/nuxt'],
  css: ['~/assets/css/main.css'],
  nitro: {
    externals: {
      // pdfjs-dist（T4 的 PDF（便携文档格式）交叉校验）必须内联打包：外置时 Nitro 只拷入口文件，
      // 它的 fake worker 要动态 import 同目录的 pdf.worker.mjs，运行时找不到
      // （实测报「Setting up fake worker failed」）。内联后动态导入随包生成，部署自洽。
      inline: ['pdfjs-dist'],
    },
  },
})
