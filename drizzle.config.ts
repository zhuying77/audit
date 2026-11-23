import { defineConfig } from 'drizzle-kit'
import { migrateCommandTarget } from './server/db/target-guard'

// 目标库只认显式给出的 DATABASE_URL，不再缺省指向开发库 data/audit.db。
// 2026-11-24 有一次不带参数的 `npm run db:migrate` 直接落到了开发库上（当时迁移在别处失败并回滚，库才没动）；
// 现在这样的调用一律拒绝执行。手工迁移写成：DATABASE_URL=<目标库> npm run db:migrate
// 不连库的命令（generate、check 等）不设 DATABASE_URL 也照常读这份配置。
// 注意一个事实：drizzle-kit 命令行启动时会自动加载当前目录的 .env，其中若有 DATABASE_URL 会被当作目标库
//（环境变量里已经有的不会被它覆盖）。仓库根目录目前没有 .env。
const url = migrateCommandTarget(process.argv.slice(2), process.env.DATABASE_URL)

export default defineConfig({
  dialect: 'sqlite',
  schema: './server/db/schema.ts',
  out: './server/db/migrations',
  // 没给目标库就不带连接参数：其他连库的命令（push、pull 等）同样会被拒绝，而不是落到开发库上
  ...(url ? { dbCredentials: { url } } : {}),
})
