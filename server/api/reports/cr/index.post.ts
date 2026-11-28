// 创建 CR（符合性报告）草稿（CR-01，汇编）：注册期（限 active〔在用〕）＋模板（限 conformance〔符合性
// 报告〕且 published〔已发布〕）＋语言（缺省 en〔英文〕——D4）＋统计截止日（缺省今天）＋名称；
// 创建即跑引擎写采用行与取数轨迹；模板适用版本不一致的提示随响应返回（不拦截）。
// 按人授权：需 report.write——权限闸在取 body 之前（未登录 401 登录门先拦，无权 403）。
// 汇编记业务事件（对象类型 audit_report）。报错映射走共用函数 domainResult。
import { useDb } from '../../../db'
import { requireReportActor } from '../../../utils/report-http'
import { createCrDraft, CrReportNotFound, CrReportRejected } from '../../../utils/cr-report-service'
import { domainResult } from '../../../utils/http-errors'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.write')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  return domainResult(() => createCrDraft(useDb(), actor, body, new Date().toISOString()), {
    rejected: CrReportRejected,
    missing: CrReportNotFound,
    missingMessage: '注册期或模板不存在',
  })
})
