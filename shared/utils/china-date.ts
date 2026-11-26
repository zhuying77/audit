// 中国时区的「今天」——前后端共用的一份实现（M1（里程碑 1）工单 02）。
// 以前住在 app/utils/china-time.ts（M0（里程碑 0）工单 03），但服务端不允许引用 app/ 下的代码，
// 而权限有效期等服务端判断同样要「按中国时区算今天」，所以函数体搬到 Nuxt 的 shared/ 目录
// （Nuxt 留给前后端共用代码的目录，路径别名 #shared；类型检查本来就覆盖它）。
// 页面仍从 app/utils/china-time.ts 导入（那里转出这一份），服务端从本文件直接导入，不另写第二份；
// 测试不经打包器，解析不了 #shared 别名（依赖包 @nuxt/kit 的报错提示也是这么说的），
// vitest.config.ts 里补了一条别名指向仓库根目录的 shared/。

/** 中国标准时间比零时区快八小时 */
export const CHINA_OFFSET_MS = 8 * 60 * 60 * 1000

/** 中国时区的「今天」，形如 2026-11-24。判断有效期是否已过一律用它，不用浏览器本地时区 */
export function todayInChina(now: Date = new Date()): string {
  return new Date(now.getTime() + CHINA_OFFSET_MS).toISOString().slice(0, 10)
}

/** 零时区时间串或日期 → 中国时区的「年-月-日」；没有时区标记的串无从换算，按原样截取日期。
 *  原先住在 plan-derivation（服务端日期换算），编号服务又自写一份年/年月提取——三处并行收在这一份
 *  （R09 判断题，里程碑末专项清理；各服务的导入直接走本份，plan-derivation 不再转出以免自动导入重名） */
export function chinaDateOf(value: string): string {
  const ms = value.endsWith('Z') ? Date.parse(value) : Number.NaN
  if (Number.isNaN(ms)) return value.slice(0, 10)
  return new Date(ms + CHINA_OFFSET_MS).toISOString().slice(0, 10)
}
