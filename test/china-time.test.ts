// 中国时区显示辅助的回归测试（M0（里程碑 0）工单 03）：设计文档第 5 节要求「界面按中国时区展示」。
// 期望值按「零时区加八小时」手工推算，不调用被测函数。纯函数，不碰任何库
import { describe, expect, it } from 'vitest'
import { authorizedDisciplineText, formatChinaTime, isExpiredOn, todayInChina } from '../app/utils/china-time'

describe('中国时区的显示辅助（M0（里程碑 0）工单 03）', () => {
  it('「今天」按中国时区算：零时区 16:00 起就算次日，不受浏览器所在时区影响', () => {
    expect(todayInChina(new Date('2026-11-23T15:59:59.000Z'))).toBe('2026-11-23') // 北京时间 23 日 23:59:59
    expect(todayInChina(new Date('2026-11-23T16:00:00.000Z'))).toBe('2026-11-24') // 北京时间 24 日 0 点
    expect(todayInChina(new Date('2026-11-24T02:30:00.000Z'))).toBe('2026-11-24') // 北京时间 24 日 10:30
  })

  it('零时区时间串按中国时区显示；没有时区标记的照原样截取', () => {
    expect(formatChinaTime('2026-11-23T12:00:00.000Z')).toBe('2026-11-23 20:00:00')
    expect(formatChinaTime('2026-12-31T18:05:09.000Z')).toBe('2027-01-01 02:05:09') // 跨年照样换算
    expect(formatChinaTime('2026-11-24T08:00:00')).toBe('2026-11-24 08:00:00')
  })

  it('有效期：截止日当天仍算有效，过了截止日才算过期', () => {
    expect(isExpiredOn('2027-12-30', '2027-12-31')).toBe(true)
    expect(isExpiredOn('2027-12-31', '2027-12-31')).toBe(false)
    expect(isExpiredOn('2028-01-01', '2027-12-31')).toBe(false)
  })

  it('授权专业的显示文本：中文名用顿号连接，过了有效期的标「已过期」，一个都没有时是「无」', () => {
    expect(authorizedDisciplineText([], '2026-11-24')).toBe('无')
    expect(authorizedDisciplineText([{ name: '组织与管理', validUntil: '2027-12-31' }], '2026-11-24')).toBe('组织与管理')
    expect(authorizedDisciplineText([
      { name: '地面保障', validUntil: '2026-01-31' }, { name: '组织与管理', validUntil: '2027-12-31' },
    ], '2026-11-24')).toBe('地面保障（已过期）、组织与管理')
    expect(authorizedDisciplineText([{ name: '安保', validUntil: '2026-11-24' }], '2026-11-24')).toBe('安保') // 截止日当天仍算有效
  })
})
