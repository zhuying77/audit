// CR（符合性报告）列表（只读）：按注册期＋修订号排序，带各修订与历史标识（当前草稿／已废弃草稿／有效）
// 与采用/缺口计数。登录即可（只读）；汇编、编辑、刷新需 report.write（页面按钮按权限显示）。
import { useDb } from '../../../db'
import { withMissingTableReason } from '../../../utils/http-errors'
import { listCrReports } from '../../../utils/cr-report-service'

export default defineEventHandler(() => withMissingTableReason(() => listCrReports(useDb())))
