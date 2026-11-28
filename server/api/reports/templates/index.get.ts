// 报告模板列表（只读）：按编码汇总，关键词筛编号或名称。登录即可（只读；管理需 report.template.manage）。
import { useDb } from '../../../db'
import { getQuery } from 'h3'
import { withMissingTableReason } from '../../../utils/http-errors'
import { listReportTemplates } from '../../../utils/report-template-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const query = getQuery(event)
  const q = typeof query.q === 'string' ? query.q : undefined
  const page = query.page
  const size = query.size
  return listReportTemplates(useDb(), q, page, size)
}))
