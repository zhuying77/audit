// 覆盖率页的注册期选择器（工单 08，6.3.4）：GET /api/analysis/coverage/periods。
// 返回全部注册期（active〔在用〕与 historical〔历史〕都列——旧期重算是合法取数场景）。
// 登录即可、只读。
import { useDb } from '../../../db'
import { requireLogin } from '../../../utils/permission-service'
import { withMissingTableReason } from '../../../utils/http-errors'
import { listAnalysisPeriods } from '../../../utils/analysis-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  requireLogin(event)
  return { items: listAnalysisPeriods(useDb()) }
}))
