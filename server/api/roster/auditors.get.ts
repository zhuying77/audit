// 审计员名册：可按专业（discipline=专业码）与组织（organizationId=组织标识）筛选，两个都可选。
// 筛选值引用了不存在的专业或单位 → 400；库里没有表（尚未迁移）→ 500 并说明原因。
// 两类原因都放响应体 message（用户可读）；状态行短语只用标准 HTTP（超文本传输协议）状态短语
import { readableDbError } from '../../utils/db-http'
import { RosterRejected, listAuditors } from '../../utils/user-service'

export default defineEventHandler((event) => {
  const query = getQuery(event)
  const discipline = typeof query.discipline === 'string' && query.discipline !== '' ? query.discipline : undefined
  let organizationId: number | undefined
  if (query.organizationId !== undefined && query.organizationId !== '') {
    const id = Number(query.organizationId)
    if (!Number.isInteger(id) || id <= 0) {
      throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: '组织标识必须是正整数' })
    }
    organizationId = id
  }
  return readableDbError(() => {
    try {
      const items = listAuditors({ disciplineCode: discipline, organizationId })
      return { total: items.length, items }
    } catch (e) {
      if (e instanceof RosterRejected) throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: e.message })
      throw e
    }
  })
})
