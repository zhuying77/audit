import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      // M1（里程碑 1）工单 02：「今天」的实现住在 shared/utils/china-date.ts（前后端共用一份，别名 #shared 由 Nuxt 注册）。
      // 测试不经打包器，解析不了 #shared 别名（依赖包 @nuxt/kit 的报错提示也是这么说的），
      // 这里补一条别名指向仓库根目录的 shared/
      '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'server/**/*.test.ts'],
    hookTimeout: 300_000, // e2e（端到端）首次 build（构建）耗时较长
    testTimeout: 120_000,
  },
})
