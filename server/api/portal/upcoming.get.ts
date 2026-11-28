// 近期安排与进度读接口（M4（里程碑 4，报告）工单 07，PORTAL-06）：GET /api/portal/upcoming。
// 本人相关近期任务（任务成员或实例负责人、scheduled_date 未来 taskDueRemindDays 天内且未提交未撤回）＋
// 实施进度（复用 M2（里程碑 2，计划与执行）完成率推导——进度不因整改未关闭扣减，RULE-04）。
// 登录即可、按本人过滤；只读不记操作日志。
import { useDb } from '../../db'
import { requireLogin } from '../../utils/permission-service'
import { listUpcoming } from '../../utils/portal-service'

export default defineEventHandler((event) => {
  const user = requireLogin(event)
  return listUpcoming(useDb(), user.id, new Date().toISOString())
})
