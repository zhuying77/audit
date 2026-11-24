// 标准检查单列表（T5，D1 组单派生视图）：已发布条款按（版本, 专业, 子部分）聚合的只读清单。
// 与 T4 发布摘要的 checklistGroups 同一派生口径（不建检查单表）。
import { withMissingTableReason } from '../../utils/http-errors'
import { listChecklistGroups } from '../../utils/item-library-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const q = getQuery(event)
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
  return listChecklistGroups({
    version: str(q.version),
    discipline: str(q.discipline),
    q: str(q.q),
  })
}))
