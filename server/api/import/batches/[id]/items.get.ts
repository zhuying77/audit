// 批次逐条解析结果：分页 + 子部分码精确筛选（T2 预览）
import { batchExists, clampPage, listBatchItems } from '../../../../utils/import-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  if (!batchExists(id)) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '批次不存在' })
  const q = getQuery(event)
  const { page, size } = clampPage(q.page, q.size)
  return listBatchItems(
    id,
    typeof q.subsection === 'string' && q.subsection ? q.subsection : undefined,
    page,
    size,
  )
})
