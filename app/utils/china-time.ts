// 中国时区（东八区）的时间显示辅助（M0（里程碑 0）工单 03）：设计文档第 5 节要求「界面按中国时区展示」。
// 库里的时间是零时区的时间串、日期是「年-月-日」；这里只做显示层的换算，不改库里的值。
// M1（里程碑 1）工单 02 起，「今天」的函数前后端只有一份：todayInChina 的实现搬到 shared/utils/china-date.ts
// （服务端不允许引用 app/ 下的代码，共用代码只能住在 shared/），这里转出同一个函数——
// 页面与既有测试的导入路径都不用改，服务端也从 shared/ 那份导入，不另写第二份。
import { CHINA_OFFSET_MS } from '#shared/utils/china-date'

export { todayInChina } from '#shared/utils/china-date'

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
