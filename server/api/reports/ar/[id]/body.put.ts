// 保存 AR（审计报告）四章正文（AR-01：审计概况、质量评价、执行情况、后续关注事项）：可空长文本逐章
// 校验（限长 5000 字），保存带 updated_revision（修订版本）乐观锁（过期 400 可读）；只对该任务当前修订的
// draft（草稿）/returned（已退回）开放。预填与采用行不动（正文编辑不记业务事件——分工沿 CR〔符合性报告〕）。
// 按人授权（D6）：该任务的审计组长（任务角色）先放行，其余需 report.write——闸在取 body 之前。
import { useDb } from '../../../../db'
import { requireArWriteActor, requireReportId } from '../../../../utils/report-http'
import { domainResult } from '../../../../utils/http-errors'
import { arTaskIdOf, ArReportNotFound, ArReportRejected, updateArBody } from '../../../../utils/ar-report-service'

export default defineEventHandler(async (event) => {
  const reportId = requireReportId(event, '报告')
  // 权限闸在取 body 之前（票面约定：无权者不给读 body 的机会；先经报告取任务判组长，再查权限码）
  const actor = domainResult(() => requireArWriteActor(event, arTaskIdOf(useDb(), reportId)), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
  })
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => updateArBody(useDb(), actor, reportId, body, new Date().toISOString()), {
    rejected: ArReportRejected,
    missing: ArReportNotFound,
    missingMessage: '报告不存在',
  })
})
