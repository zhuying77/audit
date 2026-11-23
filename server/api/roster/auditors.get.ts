// 审计员名册：可按专业（discipline=专业码）与组织（organizationId=组织标识）筛选，两个都可选。
// 筛选值引用了不存在的专业或单位 → 400；库里没有表（尚未迁移）→ 500 并说明原因。
// 两类原因都放响应体 message（用户可读）；状态行短语只用标准 HTTP（超文本传输协议）状态短语
import { badRequest, withMissingTableReason } from '../../utils/http-errors'
import { RosterRejected, listAuditors } from '../../utils/user-service'

// 名册不分页、一次返回全部，所以不另给「总数」——它恒等于清单长度
export default defineEventHandler((event) => {
  const query = getQuery(event)
  const discipline = typeof query.discipline === 'string' && query.discipline !== '' ? query.discipline : undefined
  let organizationId: number | undefined
  if (query.organizationId !== undefined && query.organizationId !== '') {
    const id = Number(query.organizationId)
    if (!Number.isInteger(id) || id <= 0) throw badRequest('组织标识必须是正整数')
    organizationId = id
  }
  return withMissingTableReason(() => {
    try {
      return { items: listAuditors({ disciplineCode: discipline, organizationId }) }
    } catch (e) {
      if (e instanceof RosterRejected) throw badRequest(e.message)
      throw e
    }
  })
})
