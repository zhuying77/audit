// 计划接口的共用入口小函数（工单 01、02，与 checklist-http.ts / template-http.ts 同一思路）：
// 「id」路径参数取正整数（批次 / 条目标识，非法 400）＋把当前用户组装成服务层操作人；
// 审批接口的快照权限码校验照 M1（里程碑 1，检查单）自制检查单审批接口的做法（工单 09 做法 1）：
// 权限码以对象上的流程快照为准（plan-service 的 planApprovePermissionOf——快照为空退回读当前生效配置），
// 不在系统权限表里的码一律拒绝（不给兜底放行）；先 requireLogin（401）再看快照码（403），
// 拒绝时记一行 permission.denied 操作日志（与 requirePermission 的拒绝行为一致）。
import { createError, getRouterParam, type H3Event } from 'h3'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { PERMISSIONS, requireLogin, type PermissionCode } from './permission-service'
import { recordOperation } from './operation-log-service'
import { badRequest } from './http-errors'
import { planApprovePermissionOf, type PlanActor } from './plan-service'

type Db = BetterSQLite3Database<typeof import('../db/schema')>

/** 「id」路径参数取正整数：计划对象（批次 / 条目）标识。非法给 400（原因放响应体 message） */
export function requirePlanId(event: H3Event, label: string): number {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest(`${label}标识必须是正整数`)
  return id
}

/** 受控计划接口的闸：判权并返回服务层操作人（requirePermission 的会话用户收拢成 PlanActor） */
export function requirePlanActor(event: H3Event, permission: PermissionCode): PlanActor {
  const user = requirePermission(event, permission)
  return { id: user.id, account: user.account, displayName: user.displayName }
}

/**
 * 审批接口的权限闸（工单 02）：审批要求的权限码以对象上的流程快照为准（planApprovePermissionOf 取首节点）；
 * 快照里的权限码不在系统权限表里时直接拒绝（不给兜底放行）——先 requireLogin（401）再看快照码（403），
 * 拒绝时记一行 permission.denied 操作日志（与 requirePermission 的拒绝行为一致）。返回服务层操作人。
 */
export function requirePlanReviewer(event: H3Event, db: Db, snapshotJson: string | null, target: { objectType: string; objectId: number }): PlanActor {
  requireLogin(event)
  const permission = planApprovePermissionOf(db, snapshotJson)
  if (!(permission in PERMISSIONS)) {
    const user = requireLogin(event)
    recordOperation(db, {
      actorId: user.id,
      actor: { account: user.account, displayName: user.displayName },
      action: 'permission.denied',
      result: 'failure',
      details: { permission, objectType: target.objectType, objectId: target.objectId },
    })
    throw createError({
      statusCode: 403,
      statusMessage: 'Forbidden',
      message: `流程快照里的审批权限码「${permission}」不是系统登记的权限，拒绝审批`,
    })
  }
  return requirePlanActor(event, permission as PermissionCode)
}
