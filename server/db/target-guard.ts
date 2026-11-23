// 目标库防护：种子、账本基线化、受控升级、标准迁移命令四个入口共用同一份判定——这是安全防护，只应有一份实现。
// 硬约束：脚本不得触碰真实开发库 data/audit.db 与真实存档 data/uploads。
// - 目标库地址只认显式给出的 DATABASE_URL：不给出就不动任何库，不缺省指向开发库。
// - 目标正是开发库 data/audit.db 时，还必须另设该入口自己的确认环境变量（值为 1），否则同样不动任何库。
// 本文件不依赖数据库驱动：配置文件 drizzle.config.ts 也会加载它，不连库的命令照样能读那份配置。

/** 真实开发库的路径（不论盘符、斜杠方向与大小写——Windows 下文件名不区分大小写） */
export const REAL_DATA_DB = /(^|[\\/])data[\\/]audit\.db$/i

/** 目标库不合格：没给地址、不是文件型数据库、或目标是开发库而没有另行确认。此时不应打开任何库 */
export class TargetRefused extends Error {}

export type TargetTool = {
  /** 入口的名字，用在报错里 */
  name: string
  /** 该入口的确认环境变量名：目标正是开发库时必须另设为 1（须经用户确认后才设置） */
  allowEnvName: string
  /** 经用户确认的「有意操作」指什么，用在报错里 */
  purpose: string
  /** 只接文件型数据库（不新建库、不接内存库）：基线化与升级载体置真 */
  fileOnly?: boolean
}

const isFileDatabase = (url: string): boolean => url !== ':memory:' && !url.startsWith('file:')

/** 目标库地址只认显式给出的 DATABASE_URL：不给出就不动任何库；目标正是开发库 data/audit.db 时，
 *  还要求显式给出本入口的确认环境变量（值为 1），否则同样不动任何库。返回合格的目标库地址 */
export function requireTargetUrl(databaseUrl: string | undefined, allowRealData: string | undefined, tool: TargetTool): string {
  if (!databaseUrl) {
    throw new TargetRefused(`未设置 DATABASE_URL：${tool.name}要求显式指定目标库，不默认指向开发库 data/audit.db`)
  }
  if (tool.fileOnly && !isFileDatabase(databaseUrl)) {
    throw new TargetRefused(`${tool.name}只支持文件型数据库，收到的是 ${databaseUrl}`)
  }
  if (REAL_DATA_DB.test(databaseUrl) && allowRealData !== '1') {
    throw new TargetRefused(
      `目标是开发库 data/audit.db：按硬约束脚本不得触碰它；经用户确认${tool.purpose}时，另设 ${tool.allowEnvName}=1`,
    )
  }
  return databaseUrl
}

/** drizzle-kit 的全部命令名 */
const COMMANDS = new Set(['generate', 'migrate', 'push', 'check', 'up', 'pull', 'introspect', 'drop', 'studio', 'export'])

/** drizzle-kit 里取值写在下一个参数里的选项（写成 --选项=取值 的不在此列；取自它自己的命令定义） */
const VALUE_OPTIONS = new Set([
  'config', 'dialect', 'driver', 'schema', 'out', 'name', 'prefix', 'casing',
  'tables-filter', 'schema-filter', 'schema-filters', 'extensions-filter',
  'url', 'host', 'port', 'user', 'password', 'database', 'ssl', 'auth-token', 'tls-security', 'introspect-casing',
])

/** 从 drizzle-kit 的命令行参数里认出命令名（不含程序名与前两个固定参数）：先跳过选项及其取值——
 *  `--config <路径> migrate` 里的路径不是命令名——第一个剩下的位置参数就是命令。认不出返回 undefined */
export function commandNameOf(argv: string[]): string | undefined {
  let skipNext = false
  for (const arg of argv) {
    if (skipNext) {
      skipNext = false
      continue
    }
    if (arg.startsWith('-')) {
      if (!arg.includes('=') && VALUE_OPTIONS.has(arg.replace(/^-+/, ''))) skipNext = true
      continue
    }
    return COMMANDS.has(arg) ? arg : undefined
  }
  return undefined
}

/** 标准迁移命令（npm run db:migrate，即 drizzle-kit migrate）的目标库，供 drizzle.config.ts 使用：
 *  命令是 migrate 时必须给出 DATABASE_URL，否则报错——不再缺省指向开发库 data/audit.db；
 *  其他命令原样返回（不连库的命令不设目标库也照常读配置；其他连库的命令不设时会被 drizzle-kit 自己的参数校验拒绝） */
export function migrateCommandTarget(argv: string[], databaseUrl: string | undefined): string | undefined {
  if (!databaseUrl && commandNameOf(argv) === 'migrate') {
    throw new TargetRefused(
      '未设置 DATABASE_URL：迁移要求显式指定目标库，不再缺省指向开发库 data/audit.db。'
      + '例：DATABASE_URL=./data/tmp-migrate.db npm run db:migrate',
    )
  }
  return databaseUrl
}
