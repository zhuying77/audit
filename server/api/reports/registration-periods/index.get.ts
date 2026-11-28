// 注册期列表（只读）：全部注册期（含历史），带目标标准版本、专业范围与报告引用计数（大于 0 时内容只读）。
// 登录即可（读接口不过权限判定——规格「权限与菜单」：注册期维护需 report.template.manage，查看只要登录）。
import { useDb } from '../../../db'
import { withMissingTableReason } from '../../../utils/http-errors'
import { listRegistrationPeriods } from '../../../utils/registration-period-service'

export default defineEventHandler(() => withMissingTableReason(() => ({ items: listRegistrationPeriods(useDb()) })))
