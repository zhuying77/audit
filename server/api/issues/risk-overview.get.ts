// 风险等级评估总览（原型 m5（整改闭环）「风险等级评估」页签）：GET /api/issues/risk-overview。
// 只读、登录即可（与不符合项台账读口径一致）：当前生效的风险矩阵与版本、人工调整记录、在账问题按等级分布。
import { useDb } from '../../db'
import { requireLogin } from '../../utils/permission-service'
import { riskOverview } from '../../utils/risk-overview-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  return riskOverview(useDb())
})
