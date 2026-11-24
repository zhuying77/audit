// 标准检查单内容（T5）：一张组单（版本 + 专业 + 子部分）下的全部条款，只读引用视图。
import { createError } from 'h3'
import { badRequest, withMissingTableReason } from '../../../utils/http-errors'
import { getChecklistContent } from '../../../utils/item-library-service'

export default defineEventHandler((event) => withMissingTableReason(() => {
  const q = getQuery(event)
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const version = str(q.version)
  const discipline = str(q.discipline)
  const subsection = str(q.subsection)
  if (!version || !discipline || !subsection)
    throw badRequest('查看标准检查单内容需要同时提供 version（标准版本）、discipline（专业）与 subsection（子部分）三个参数')
  const content = getChecklistContent({ version, discipline, subsection })
  if (!content) throw createError({ statusCode: 404, statusMessage: 'Not Found', message: '该标准检查单不存在（这个范围下没有已发布条款）' })
  return content
}))
