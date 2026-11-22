import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'server/**/*.test.ts'],
    hookTimeout: 300_000, // e2e（端到端）首次 build（构建）耗时较长
    testTimeout: 120_000,
  },
})
