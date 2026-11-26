// 执行侧接口的共用入口小函数（工单 05、07，与 plan-http.ts / checklist-http.ts 同一思路）：
// 「id」路径参数取正整数（执行实例标识，非法 400）＋把当前用户组装成服务层操作人；
// 「itemKey」路径参数含冒号与点（S:ORG 1.1.1 / C:1 / T:1），客户端 encodeURIComponent 编码，
// 服务端拿到后若仍是百分号编码形态再解码一次（框架已解码时原样使用——双保险，键空间里没有字面百分号）；
// 报错映射走共用 domainResult（R13（第 13 轮）评审后收回另写的一份——共用函数扩展了可选 403）：ExecutionRejected（被拒绝）
// 转 400、ExecutionNotFound（找不到）转 404、ExecutionDenied（无权——分工与任务角色层面的拒绝）转 403，
// 原因一律放响应体 message。
// 队列与详情读取只要登录（requireLogin——范围过滤在服务层按查看者做）；保存、改派、追加临时项、提交、复核
// 的具体校验都在服务层（分工/负责人/组长），接口层不做权限码判定。
import { getRouterParam, type H3Event } from 'h3'
import { badRequest, domainResult } from './http-errors'
import { type PermissionCode, requireLogin, requirePermission } from './permission-service'
import { ExecutionDenied, ExecutionNotFound, ExecutionRejected } from './execution-service'
import type { PlanActor } from './plan-service'

/** 「id」路径参数取正整数：执行实例标识。非法给 400（原因放响应体 message） */
export function requireExecutionId(event: H3Event, label = '执行实例'): number {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest(`${label}标识必须是正整数`)
  return id
}

/** 「itemKey」路径参数：检查项键（含冒号与点）。框架已解码时原样使用，仍是编码形态时解码一次 */
export function requireItemKey(event: H3Event): string {
  const raw = getRouterParam(event, 'itemKey') ?? ''
  const key = raw.includes('%') ? decodeURIComponent(raw) : raw
  if (!key.trim()) throw badRequest('检查项键（itemKey）必填')
  return key
}

/** 受控执行接口的闸：确认已登录（未登录 401），返回服务层操作人（分工与任务角色的校验在服务层做）。
 *  可选传权限码（工单 08 的离线三接口用——offline.transfer 是执行侧唯一在接口层做权限码判定的例外组：
 *  离线是跨页面入口的独立作业面，接口层先行判码可在进入服务层前拦掉无权调用；R21（第 21 轮）兜底合一，消双重 requireLogin） */
export function requireExecutionActor(event: H3Event, permission?: PermissionCode): PlanActor {
  const user = permission ? requirePermission(event, permission) : requireLogin(event)
  return { id: user.id, account: user.account, displayName: user.displayName }
}

/**
 * 执行侧领域异常到接口响应的映射（共用 domainResult 的执行侧预设）：ExecutionRejected（被拒绝）转 400、
 * ExecutionNotFound（找不到）转 404、ExecutionDenied（无权）转 403；原因一律放响应体 message。
 */
export function executionResult<T>(run: () => T): T {
  return domainResult(run, {
    rejected: ExecutionRejected,
    missing: ExecutionNotFound,
    missingMessage: '执行实例不存在',
    forbidden: ExecutionDenied,
  })
}
