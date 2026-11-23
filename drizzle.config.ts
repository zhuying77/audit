import { defineConfig } from 'drizzle-kit'

// 目标库只认显式给出的 DATABASE_URL，不再缺省指向开发库 data/audit.db。
// 2026-11-24 有一次不带参数的 `npm run db:migrate` 直接落到了开发库上（当时迁移在别处失败并回滚，库才没动）；
// 现在这样的调用一律拒绝执行。手工迁移写成：DATABASE_URL=./data/audit.db npm run db:migrate
// 不连库的命令（generate、check 等）不设 DATABASE_URL 也照常读这份配置；判断依据是命令行里的命令名。
const url = process.env.DATABASE_URL
const command = process.argv.slice(2).find((arg) => !arg.startsWith('-'))
if (!url && command === 'migrate') {
  throw new Error(
    '未设置 DATABASE_URL：迁移要求显式指定目标库，不再缺省指向开发库 data/audit.db。'
    + '例：DATABASE_URL=./data/audit.db npm run db:migrate',
  )
}

export default defineConfig({
  dialect: 'sqlite',
  schema: './server/db/schema.ts',
  out: './server/db/migrations',
  // 没给目标库就不带连接参数：其他连库的命令（push、pull 等）同样会被拒绝，而不是落到开发库上
  ...(url ? { dbCredentials: { url } } : {}),
})
