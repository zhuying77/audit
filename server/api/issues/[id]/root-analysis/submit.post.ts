// 提交根因审批（M3（里程碑 3，整改闭环）工单 04，RCA-02、义务⑪）：POST /api/issues/[id]/root-analysis/submit。
// 整改责任人（rectify.execute——权限闸在取 body 之前）把已保存的分析与条目送单位领导整体审批：
// root_approval_status 转 submitted（写 root_submitted_by/at），rectify_workflow 流程快照（配置标识、修订号、
// 节点）记 pending 业务事件（issue 无快照列——「字段撑不住」清单第 9 条）；待办落点＝流程权限持有人里
// 与问题责任单位同树的第一人。无内容/无条目、阶段不符（未生效）、已提交/已批准各 400（可读原因）；
// 问题不存在 404。
import { useDb } from '../../../../db'
import { RootCauseNotFound, RootCauseRejected, submit as submitRootAnalysis } from '../../../../utils/root-cause-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler((event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体；本接口无 body，闸照样先行）
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  return domainResult(() => submitRootAnalysis(useDb(), actor, id, new Date().toISOString()), {
    rejected: RootCauseRejected,
    missing: RootCauseNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
