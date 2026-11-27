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

// ---------- 日期运算三件（M3（里程碑 3，整改闭环）工单 03 的期限推算所用；R10 判断题③收拢： ----------
// ---------- 本文件是日期运算的唯一一份，两处服务的私有副本已删，后续票（预警、保留期）从这里取 ----------

/** 星期名（sunday（星期日）..saturday（星期六））：weekdayNameOf 的取值源，工作日历配置的 weekendDays 校验同用 */
export const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

/** 「年-月-日」平移 N 个日历日（按零时区解析再取串，避免本地时区扰动——纯日历日运算，与时区无关；
 *  n 可负）。M3（里程碑 3，整改闭环）里程碑末清理收拢：端到端测试里两份私有副本（一份以 todayInChina
 *  包裹、一份直接取 ISO（国际标准）串——两版对「UTC（协调世界时）午夜锚点＋整日平移」等价，核过语义
 *  后收一份）与 nextDay 的内联公式同源，统一安家在这里 */
export function shiftDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
}

/** 「年-月-日」的次一自然日（shiftDays 的 n=1 特例——委托同一份，不再内联公式） */
export function nextDay(date: string): string {
  return shiftDays(date, 1)
}

/** 「年-月-日」的星期名（sunday..saturday；按零时区取星期——纯日历日运算） */
export function weekdayNameOf(date: string): string {
  return WEEKDAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()]!
}

/** 「年-月-日」是否真实存在的日历日（格式＋可解析＋往返一致）。往返校验不可省：零时区 ISO（国际标准）
 * 串里日历上不存在的日子（如 2026-11-31）会被 JS（JavaScript）引擎静默滚到下一天（2026-12-01），
 * 只查 NaN（非数）拦不住——要落库的日期值（期限、延期申请）必须拒收这种串；可读报错文案由调用侧拼 */
export function isValidCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  if (Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return false
  return new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date
}

/** 「年-月-日」加 N 个日历年（M3（里程碑 3，整改闭环）工单 04 的归档保留期用）：按日历年加年、同月同日，
 *  不固定当作 365×N 天；目标年没有 2 月 29 日（闰年 2 月 29 日归档、加三个日历年落在平年）时取 3 月 1 日
 *  ——设计 7.3「按日历年算」与规格「归档日加三个日历年」的口径。日历上只有 2 月 29 日会在平年不存在，
 *  其余同月日每年都在，无需另设兜底 */
export function addCalendarYears(date: string, years: number): string {
  if (!isValidCalendarDate(date)) throw new Error(`addCalendarYears：不是「年-月-日」的真实日历日「${date}」`)
  if (!Number.isInteger(years) || years <= 0) throw new Error(`addCalendarYears：年数必须是正整数，收到「${String(years)}」`)
  const targetYear = Number(date.slice(0, 4)) + years
  const candidate = `${targetYear}${date.slice(4)}`
  return isValidCalendarDate(candidate) ? candidate : `${targetYear}-03-01`
}
