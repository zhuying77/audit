// 报告侧写接口的共用入口小函数（M4（里程碑 4，报告）工单 01，与检查单模板的 template-http.ts 同一思路）：
// 「id」路径参数取正整数（非法 400）＋把当前用户组装成服务层操作人（ReportActor）。
// 权限码两类（规格「权限与菜单」）：注册期维护、模板管理与输出参数配置需 report.template.manage；
// 报告汇编与定稿的码（report.write/report.finalize 等）随工单 03—05 各自接入。
// 工单 05 加 requireArWriteActor：AR（审计报告）起草与提交的闸——任务组长（任务角色，D6）先放行、
// 其余查 report.write（「先判任务角色再查权限码」——票面约定）。
import { getRouterParam, type H3Event } from 'h3'
import { requirePermission, requireLogin, type PermissionCode } from './permission-service'
import { badRequest } from './http-errors'
import { isArTaskLeader } from './ar-report-service'
import { useDb } from '../db'

/** 服务层操作人（报告侧各服务共用；接口层从会话用户组装——R04（第 4 轮）判断题②挪到本共用入口处定义，
 *  工单 03—05 的服务与接口都从这一处取，避免反向依赖具体服务） */
export interface ReportActor {
  id: number
  account: string
  displayName?: string | null
}

/** 「id」路径参数取正整数：注册期或模板修订的标识。非法给 400（原因放响应体 message） */
export function requireReportId(event: H3Event, noun: string): number {
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id) || id <= 0) throw badRequest(`${noun}标识必须是正整数`)
  return id
}

/** 受控报告接口的闸：判权并返回服务层操作人（requirePermission 的会话用户收拢成 ReportActor）。
 *  权限闸在取 body 之前调用（票面约定：无权者不给读 body 的机会，坏 body 也不改变 403 形态） */
export function requireReportActor(event: H3Event, permission: PermissionCode): ReportActor {
  const user = requirePermission(event, permission)
  return { id: user.id, account: user.account, displayName: user.displayName }
}

/** AR（审计报告）写接口的闸（工单 05，D6）：该任务的审计组长（任务角色——audit_task.leader_id 或
 *  任务成员角色 leader，同 M2〔里程碑 2，计划与执行〕复核权先例）先放行，其余查 report.write；
 *  「先判任务角色再查权限码」——无权者经 requirePermission 得 403 并记 permission.denied 留痕 */
export function requireArWriteActor(event: H3Event, taskId: number): ReportActor {
  const user = requireLogin(event)
  if (isArTaskLeader(useDb(), taskId, user.id))
    return { id: user.id, account: user.account, displayName: user.displayName }
  return requireReportActor(event, 'report.write')
}
