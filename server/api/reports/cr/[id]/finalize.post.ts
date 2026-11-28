// CR（符合性报告）定稿（CR-12/15，工单 04）：乐观锁核对（过期 400 可读）→基础字段完整（报告名称、
// 公司资料、声明正文非空——缺项逐项报出、不拼接后续步骤）→覆盖缺口与源变化提示定格
// warnings_snapshot_json（警示快照：缺口条款、源指纹比对提示、定稿人、时间——不拦截定稿）→
// 写定稿人/时间→原 final（有效）修订转 historical（历史）→当前草稿转 final（有效），同一事务；
// uq_report_period_final 部分唯一索引兜底并发（两个连接同时定稿同注册期，后到者收到可读错误）。
// 按人授权：需 report.finalize（归质量审计管理人员——D2）——权限闸在取 body 之前
// （未登录 401 登录门先拦，无权 403；坏 body 也不改变 403 形态）。
// 定稿记业务事件（对象类型 audit_report，动作 finalized）。
import { useDb } from '../../../../db'
import { requireReportActor, requireReportId } from '../../../../utils/report-http'
import { domainResult } from '../../../../utils/http-errors'
import { CrReportNotFound, CrReportRejected, finalizeCrReport } from '../../../../utils/cr-report-service'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.finalize')
  const reportId = requireReportId(event, '报告')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => finalizeCrReport(useDb(), actor, reportId, body, new Date().toISOString()), {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '报告不存在',
  })
})
