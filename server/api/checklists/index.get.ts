// 检查单列表（M1（里程碑 1）工单 06）：按种类、专业、标准版本、关键词筛选；登录即可（读接口）。
// kind 入参不合法给 400 可读原因；page / size 夹取（与条款库查询同一口径）。
import { badRequest, withMissingTableReason } from '../../utils/http-errors'
import { queryStringParam } from '../../utils/http-query'
import { listChecklists } from '../../utils/checklist-query-service'

/** 检查单种类（schema 的 check 约束同款词表） */
const KINDS = ['standard', 'custom_standard', 'internal']

export default defineEventHandler((event) => withMissingTableReason(() => {
  const q = getQuery(event)
  const kind = queryStringParam(q.kind)
  if (kind && !KINDS.includes(kind))
    throw badRequest(`种类筛选值不合法：${kind}（只认 ${KINDS.join(' / ')}）`)
  return listChecklists({
    kind,
    discipline: queryStringParam(q.discipline),
    standardVersion: queryStringParam(q.standardVersion),
    q: queryStringParam(q.q),
  }, q.page, q.size)
}))
