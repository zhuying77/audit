// 操作日志查询接口（M1（里程碑 1，检查单）工单 05，需求 SYS-08）：系统管理员在「系统管理 → 操作日志」页取数。
// 只有持 log.operation.view（种子只有系统管理员绑）的身份可读——其他人 403、未登录 401（登录门先拦）；
// 服务端校验不依赖侧栏菜单是否显示。
// 入参校验：操作人须为正整数、动作须在清单内（operation-log-service.ts 的 OPERATION_ACTIONS）、
// 起止日期须为「年-月-日」的真实日期且起不晚于止——不合法返回 400 并说明原因；分页参数由服务层夹取（页大小 1—100）。
// 响应还带 actors（日志里实际出现过的操作人）：页面的操作人下拉用——按人筛只能筛到记过日志的人，
// 所以下拉从日志本身取人，而不是另立一份全量账号清单（登录失败行的操作人标识为空，不在下拉里，靠动作筛）。
import { useDb } from '../../db'
import { badRequest } from '../../utils/http-errors'
import { OPERATION_ACTIONS, listOperationLogActors, listOperationLogs, type OperationAction } from '../../utils/operation-log-service'
import { requirePermission } from '../../utils/permission-service'

/** 「年-月-日」的合法形态（再由 Date.parse 挡住 2026-02-30 这类不存在的日期） */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export default defineEventHandler((event) => {
  requirePermission(event, 'log.operation.view')
  const q = getQuery(event)
  const str = (v: unknown): string | undefined => typeof v === 'string' && v ? v : undefined

  const actorRaw = str(q.actor)
  let actorId: number | undefined
  if (actorRaw !== undefined) {
    actorId = Math.floor(Number(actorRaw))
    if (!/^\d+$/.test(actorRaw) || actorId < 1) throw badRequest('操作人必须是正整数')
  }

  const actionRaw = str(q.action)
  let action: OperationAction | undefined
  if (actionRaw !== undefined) {
    if (!(actionRaw in OPERATION_ACTIONS)) throw badRequest(`未知的动作：${actionRaw}`)
    action = actionRaw as OperationAction
  }

  const dateOf = (v: unknown, label: string): string | undefined => {
    const raw = str(v)
    if (raw === undefined) return undefined
    if (!DATE_PATTERN.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00.000Z`))) {
      throw badRequest(`${label}必须是「年-月-日」的真实日期，形如 2026-11-25`)
    }
    return raw
  }
  const from = dateOf(q.from, '起始日期')
  const to = dateOf(q.to, '截止日期')
  // 起止要么都给、要么都不给（半边的日期区间没有明确的业务含义，按不合法处理）
  if ((from === undefined) !== (to === undefined)) throw badRequest('起止日期要一起给出')
  if (from !== undefined && to !== undefined && from > to) throw badRequest('起始日期不能晚于截止日期')

  const { total, items } = listOperationLogs(useDb(), { actorId, action, from, to, page: q.page, size: q.size })
  return { total, items, actors: listOperationLogActors(useDb()) }
})
