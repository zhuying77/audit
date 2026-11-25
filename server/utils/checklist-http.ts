// 检查单写接口的共用入口小函数（R18 规范轴建议 1，里程碑末专项清理抽出）：server/api/checklists/ 下
// 八个写接口原本各自重复「id / revision 路径参数正整数校验（非法 400）＋把当前用户组装成服务层操作人」，
// 收在这里一份实现。行为与原各接口一致：参数校验先于判权、400 文案不变。
// 与 http-errors.ts 的 domainResult 同一思路——接口层形状的共用逻辑放 util；这是检查单接口专用的一份，
// 不并入更通用的文件。
import { getRouterParam, type H3Event } from 'h3'
import { requirePermission, type PermissionCode } from './permission-service'
import { badRequest } from './http-errors'
import type { ChecklistActor } from './custom-checklist-service'

/** 「id」路径参数取正整数：检查单标识。非法给 400（原因放响应体 message，文案与原各接口的一致） */
export function requireChecklistId(event: H3Event): number {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('检查单标识必须是正整数')
  return id
}

/** 「revision」路径参数取正整数：版本修订号。非法给 400（文案与原各接口的一致） */
export function requireChecklistRevision(event: H3Event): number {
  const revision = Number(getRouterParam(event, 'revision'))
  if (!Number.isInteger(revision) || revision <= 0) throw badRequest('修订号必须是正整数')
  return revision
}

/** 受控检查单接口的闸：判权并返回服务层操作人——requirePermission 的会话用户收拢成
 *  ChecklistActor（id、account、displayName；各写接口原本就地组装这三字段，这里收成一份） */
export function requireChecklistActor(event: H3Event, permission: PermissionCode): ChecklistActor {
  const user = requirePermission(event, permission)
  return { id: user.id, account: user.account, displayName: user.displayName }
}
