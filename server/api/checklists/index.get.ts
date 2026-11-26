// 检查单列表（M1（里程碑 1）工单 06）：按种类、专业、标准版本、关键词筛选；登录即可（读接口）。
// kind 入参不合法给 400 可读原因；page / size 夹取（与条款库查询同一口径）。
// 工单 11 加两个落点筛选（规格「M2（里程碑 2，计划与执行）的落点」，M1（里程碑 1，检查单）没有页面消费、由端到端用例核对）：
// - selectable=true：只返回在用且有生效版本的检查单，供计划预挂；
// - standardItemId=<条款标识>：只返回生效版本里引用了该条款的检查单，给条款详情的「关联检查单」留落点。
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
  const selectableParam = queryStringParam(q.selectable)
  if (selectableParam !== undefined && selectableParam !== 'true')
    throw badRequest(`selectable 筛选值不合法：${selectableParam}（只认 true）`)
  const standardItemParam = queryStringParam(q.standardItemId)
  let standardItemId: number | undefined
  if (standardItemParam !== undefined) {
    standardItemId = Number(standardItemParam)
    if (!Number.isInteger(standardItemId) || standardItemId <= 0)
      throw badRequest('条款标识必须是正整数')
  }
  return listChecklists({
    kind,
    discipline: queryStringParam(q.discipline),
    standardVersion: queryStringParam(q.standardVersion),
    q: queryStringParam(q.q),
    selectable: selectableParam === 'true',
    standardItemId,
  }, q.page, q.size)
}))
