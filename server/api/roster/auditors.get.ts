// 审计员名册：可按专业（discipline=专业码）与组织（organizationId=组织标识）筛选，两个都可选。
// 筛选值引用了不存在的专业或单位 → 400；库里没有表（尚未迁移）→ 500 并说明原因。
// 两类原因都放响应体 message（用户可读）；状态行短语只用标准 HTTP（超文本传输协议）状态短语。
// 名册按「审计员」角色取人（M1（里程碑 1）工单 04）：库里没有任何在用的角色绑定时（开发库尚未重跑种子，规格待用户裁定 D8，
// 2026-11-25 裁定同意）清单必为空，响应体带可读提示 notice——绑定总数用权限服务里现成的统计
import { useDb } from '../../db'
import { badRequest, withMissingTableReason } from '../../utils/http-errors'
import { activeBindingCount } from '../../utils/permission-service'
import { RosterRejected, listAuditors } from '../../utils/user-service'

/** 开发库还没装入角色绑定数据时的空名册提示（票面原文；页面把它显示在表格上方） */
const NO_BINDING_NOTICE = '这个库还没有装入角色绑定数据。名册按『审计员』角色取人，请重跑种子。'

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
      const items = listAuditors({ disciplineCode: discipline, organizationId })
      if (items.length) return { items }
      // 清单为空且全库没有任何在用的角色绑定：名册取不到人不是筛选太严，是库还没装数据——给出可读提示
      if (activeBindingCount(useDb()) > 0) return { items }
      return { items, notice: NO_BINDING_NOTICE }
    } catch (e) {
      if (e instanceof RosterRejected) throw badRequest(e.message)
      throw e
    }
  })
})
