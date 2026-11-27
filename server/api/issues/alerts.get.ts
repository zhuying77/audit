// 整改预警读接口（M3（里程碑 3，整改闭环）工单 07，ARCH-01、义务⑧⑩）：GET /api/issues/alerts。
// 打开预警页即触发现算（deriveAlerts——推导不回写，issue 无任何列被写）＋同步通知行与逾期事件
//（syncNotifications——临期通知整改责任人、逾期升级通知整改责任人＋原发现审计员（D7）；eventKey 幂等——
// 重复打开不重复写）＋返回分级列表（各档计数与剩余/逾期天数）。登录即可（读接口不记操作日志——
// 沿「不记一般查询」口径）；无调度器——预警在页面打开时现算（架构决策记录第 1 号「一个进程＋一个文件」）。
// 端到端断言在工单 09 统一落。
import { useDb } from '../../db'
import { deriveAlerts, syncNotifications } from '../../utils/alert-derivation'
import { requireLogin } from '../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const now = new Date().toISOString()
  const view = deriveAlerts(useDb(), now)
  const sync = syncNotifications(useDb(), view, now)
  return { ...view, sync }
})
