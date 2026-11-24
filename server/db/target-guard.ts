// 目标库防护：种子、账本基线化、受控升级、标准迁移命令四个入口共用同一份判定——这是安全防护，只应有一份实现。
// 硬约束：脚本不得触碰真实开发库 data/audit.db 与真实存档 data/uploads。
// - 目标库地址只认显式给出的 DATABASE_URL：不给出就不动任何库，不缺省指向开发库。
// - 目标正是开发库 data/audit.db 时，还必须另设该入口自己的确认环境变量（值为 1），否则同样不动任何库。
// 本文件不依赖数据库驱动：配置文件 drizzle.config.ts 也会加载它，不连库的命令照样能读那份配置。
import { resolve } from 'node:path'

/** 开发库的路径形状：最后两级是 data/audit.db——不论它在哪个目录下（临时目录里照这个形状放的副本同样算），
 *  不论斜杠方向与大小写（Windows 下文件名不区分大小写）。只拿来判定规范化之后的路径，见 isRealDataDbPath */
const REAL_DATA_DB = /(^|[\\/])data[\\/]audit\.db$/i

/** 目标库是不是开发库 data/audit.db。先规范化再判定——写法不同、打开的却是同一个文件的地址才拦得住：
 *  1. 解析成绝对路径（相对路径按当前工作目录找，数据库引擎也是这样找的）：`.`、`..`、重复的斜杠随之消掉；
 *  2. 去掉结尾的句点、空格与斜杠：Windows 打开文件时忽略它们。2026-11-24 实测，`data/audit.db.`、`data/audit.db `、
 *     `data/audit.db...`、`data/audit.db/`、`data/audit.db/.` 打开的都是 data/audit.db；
 *  3. 不区分大小写匹配路径形状。
 *  所以 `./data/./audit.db`、`data//audit.db`、`x/../data/audit.db`、`data\audit.db.` 这些写法都会被认出来。
 *  管不到的写法：指向 data 目录或库文件的链接（符号链接、目录联接）与硬链接——那得有人特意去建，不是误操作会有的。
 *  相对路径按 cwd（当前工作目录）解析，缺省是进程的当前工作目录 */
export function isRealDataDbPath(databaseUrl: string, cwd: string = process.cwd()): boolean {
  return REAL_DATA_DB.test(resolve(cwd, databaseUrl).replace(/(?:[. ]|[\\/])+$/, ''))
}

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
 *  还要求 allowRealData 为真（命令行入口把「本入口的确认环境变量取值为 1」转成这个布尔值；须经用户确认后才设置），
 *  否则同样不动任何库。返回合格的目标库地址——原样返回，不改写调用方给的写法 */
export function requireTargetUrl(databaseUrl: string | undefined, allowRealData: boolean, tool: TargetTool): string {
  if (!databaseUrl) {
    throw new TargetRefused(`未设置 DATABASE_URL：${tool.name}要求显式指定目标库，不默认指向开发库 data/audit.db`)
  }
  if (tool.fileOnly && !isFileDatabase(databaseUrl)) {
    throw new TargetRefused(`${tool.name}只支持文件型数据库，收到的是 ${databaseUrl}`)
  }
  if (isRealDataDbPath(databaseUrl) && !allowRealData) {
    throw new TargetRefused(
      `目标是开发库 data/audit.db：按硬约束脚本不得触碰它；经用户确认${tool.purpose}时，另设 ${tool.allowEnvName}=1`,
    )
  }
  return databaseUrl
}

/** drizzle-kit 的命令名（pull 是 introspect 的别名）。help 是它自己留用的名字，不算命令 */
const COMMANDS = new Set(['generate', 'migrate', 'push', 'check', 'up', 'pull', 'introspect', 'drop', 'studio', 'export'])

/** drizzle-kit 的帮助与版本开关；它们后面若跟 0、1、true、false 之一，那一个也被当作开关的取值吃掉 */
const HELP_OR_VERSION = new Set(['--help', '-h', '--version', '-v'])
const BOOLEAN_WORDS = new Set(['0', '1', 'true', 'false'])

/** 从 drizzle-kit 的命令行参数（不含程序名与前两个固定参数）里认出命令名。照抄它自己的算法
 *  （2026-11-24 对照 node_modules/drizzle-kit/bin.cjs 0.31.11 里的 getCommand，并在临时目录的仓库复制品里实跑核对）：
 *  - 不带等号的选项一律吃掉下一个参数——不问它是哪种选项、它认不认识。所以 `--config <路径> migrate` 里的路径
 *    不是命令名；`--breakpoints migrate` 在 drizzle-kit 眼里根本没有命令（只打印帮助）；
 *  - 帮助与版本开关本身不算，后面跟布尔取值时连它一起跳过；
 *  - 第一个剩下的位置参数就是命令；不是它认识的命令名，或者一个都没剩下，返回 undefined。
 *  失败关闭：认不出命令名时，只要没给目标库，drizzle.config.ts 就不带连接参数（见 migrateCommandTarget） */
export function commandNameOf(argv: string[]): string | undefined {
  let skipNext = false
  for (const [index, arg] of argv.entries()) {
    if (skipNext) {
      skipNext = false
      continue
    }
    if (HELP_OR_VERSION.has(arg)) {
      if (BOOLEAN_WORDS.has((argv[index + 1] ?? '').toLowerCase())) skipNext = true
      continue
    }
    if (arg.startsWith('-')) {
      if (!arg.includes('=')) skipNext = true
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
