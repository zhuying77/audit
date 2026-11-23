// 中国时区（东八区）的时间显示辅助（M0 工单 03）：设计文档第 5 节要求「界面按中国时区展示」。
// 库里的时间是零时区的时间串、日期是「年-月-日」；这里只做显示层的换算，不改库里的值。

/** 中国标准时间比零时区快八小时 */
const CHINA_OFFSET_MS = 8 * 60 * 60 * 1000

/** 中国时区的「今天」，形如 2026-11-24。判断有效期是否已过一律用它，不用浏览器本地时区 */
export function todayInChina(now: Date = new Date()): string {
  return new Date(now.getTime() + CHINA_OFFSET_MS).toISOString().slice(0, 10)
}

/** 把零时区的时间串按中国时区（东八区）显示成「年-月-日 时:分:秒」。
 *  没有时区标记的串（如 2026-11-24T08:00:00）无从换算，照原样截取日期与时间 */
export function formatChinaTime(value: string): string {
  const ms = value.endsWith('Z') ? Date.parse(value) : Number.NaN
  if (Number.isNaN(ms)) return value.slice(0, 19).replace('T', ' ')
  return new Date(ms + CHINA_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ')
}

/** 有效期是否已经过了：截止日当天仍算有效。两个参数都是「年-月-日」 */
export function isExpiredOn(validUntil: string, today: string): boolean {
  return validUntil < today
}

/** 授权专业的显示文本：中文名用顿号连接，过了有效期的后面标「（已过期）」；一个都没有时是「无」 */
export function authorizedDisciplineText(
  disciplines: { name: string; validUntil: string }[],
  today: string,
): string {
  return disciplines
    .map((d) => (isExpiredOn(d.validUntil, today) ? `${d.name}（已过期）` : d.name))
    .join('、') || '无'
}
