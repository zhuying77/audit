// 检查单模板写接口的共用入口小函数（工单 10，与 checklists/ 的 checklist-http.ts 同一思路）：
// 「id」路径参数取正整数（模板修订标识，非法 400）＋把当前用户组装成服务层操作人。
// 两类权限分开（规格「检查单模板」）：模板维护动作需 checklist.template.manage；生成检查单需 checklist.custom.write。
import { getRouterParam, type H3Event } from 'h3'
import { requirePermission, type PermissionCode } from './permission-service'
import { badRequest } from './http-errors'
import type { ChecklistActor } from './custom-checklist-service'

/** 「id」路径参数取正整数：模板修订标识。非法给 400（原因放响应体 message） */
export function requireTemplateId(event: H3Event): number {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest('模板修订标识必须是正整数')
  return id
}

/** 受控模板接口的闸：判权并返回服务层操作人（requirePermission 的会话用户收拢成 ChecklistActor） */
export function requireTemplateActor(event: H3Event, permission: PermissionCode): ChecklistActor {
  const user = requirePermission(event, permission)
  return { id: user.id, account: user.account, displayName: user.displayName }
}
