// 被审计单位人员（整改责任人候选）：GET /api/roster/unit-people?departmentId=N——登录即可（只读名录，
// 与审计员名册同口径）；返回责任部门及其下级组织的在用账号。部门还没有账号时返回空数组，页面退回审计员名册。
import { badRequest, withMissingTableReason } from '../../utils/http-errors'
import { requireLogin } from '../../utils/permission-service'
import { RosterRejected, listUnitPeople } from '../../utils/user-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const raw = getQuery(event).departmentId
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) throw badRequest('责任部门标识必须是正整数')
  return withMissingTableReason(() => {
    try {
      return { items: listUnitPeople(id) }
    } catch (e) {
      if (e instanceof RosterRejected) throw badRequest(e.message)
      throw e
    }
  })
})
