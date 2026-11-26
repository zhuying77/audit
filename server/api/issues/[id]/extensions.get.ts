// 问题的延期清单（M3（里程碑 3，整改闭环）工单 03）：GET /api/issues/[id]/extensions——待审批项、延期历史
// （旧值/新值/理由/审批意见）与当前期限。读接口，登录即可（只读全量）；问题不存在 404、标识不合法 400
// （报错走共用映射，原因放响应体 message）。端到端断言在工单 09 统一落。
import { useDb } from '../../../db'
import { ExtensionNotFound, ExtensionRejected, listByIssue } from '../../../utils/extension-service'
import { domainResult } from '../../../utils/http-errors'
import { requireLogin } from '../../../utils/permission-service'

export default defineEventHandler((event) => {
  requireLogin(event)
  const id = Number(getRouterParam(event, 'id'))
  return domainResult(() => listByIssue(useDb(), id), {
    rejected: ExtensionRejected,
    missing: ExtensionNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
