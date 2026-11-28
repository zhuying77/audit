// 创建 AR（审计报告）草稿（AR-01，起草）：任务（限 in_progress〔进行中〕/completed〔已完成〕）＋模板
//（限 task〔任务〕且 published〔已发布〕）＋语言（缺省 zh〔中文〕）；编号创建时按 numbering AR（审计报告）
// 取号写 name 列；创建即预填（任务与条目信息、已实施范围、检查统计、关联问题、未实施范围）写采用行
//（entry_key＝评估标识，不按条款去重）。
// 按人授权（D6）：该任务的审计组长（任务角色）先放行，其余需 report.write——目标任务标识在 body 里，
// 先读 body 取任务再判权（取舍见工单 Comments：闸在任何副作用之前，坏 body 不改变 403 形态）。
// 起草记业务事件（对象类型 audit_report）。报错映射走共用函数 domainResult。
import { useDb } from '../../../db'
import { requireArWriteActor, requireReportActor } from '../../../utils/report-http'
import { createArDraft, ArReportNotFound, ArReportRejected } from '../../../utils/ar-report-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  // 闸在副作用之前：目标任务取自 body——任务标识合法即按「组长先放行、其余 report.write」判权；
  // 标识不合法时没有可判的任务角色，直接按权限码判（入参校验随后的服务调用给可读 400）
  const taskId = Number(body.taskId)
  const actor = Number.isInteger(taskId) && taskId > 0
    ? domainResult(() => requireArWriteActor(event, taskId), {
      rejected: ArReportRejected,
      missing: ArReportNotFound,
      missingMessage: '任务不存在',
    })
    : requireReportActor(event, 'report.write')
  return domainResult(() => createArDraft(useDb(), actor, body, new Date().toISOString()), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '任务或模板不存在',
  })
})
