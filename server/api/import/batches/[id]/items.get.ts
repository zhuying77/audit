// 批次逐条解析结果：分页 + 子部分筛选（T2 预览）
import { listBatchItems } from '../../../../utils/import-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  const q = getQuery(event)
  return listBatchItems(
    id,
    typeof q.subsection === 'string' && q.subsection ? q.subsection : undefined,
    Number(q.page) || 1,
    Number(q.size) || 20,
  )
})
