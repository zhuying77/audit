// 生成 / 更新标准检查单（M1（里程碑 1）工单 06）：页面上「生成/更新标准检查单」动作的落点，幂等。
// 按人授权：需 standard.checklist.sync——未登录 401（登录门先拦），审计员等无权者 403；
// 操作人与发生时间由服务端取当前用户与当前时刻，不从客户端接收。
import { useDb } from '../../../db'
import { requirePermission } from '../../../utils/permission-service'
import { syncStandardChecklists } from '../../../utils/standard-checklist-service'

export default defineEventHandler((event) => {
  const user = requirePermission(event, 'standard.checklist.sync')
  return syncStandardChecklists(
    useDb(),
    { id: user.id, account: user.account, displayName: user.displayName },
    new Date().toISOString(),
  )
})
