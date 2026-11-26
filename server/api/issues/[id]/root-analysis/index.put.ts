// 保存根因分析（M3（里程碑 3，整改闭环）工单 04，RCA-01）：PUT /api/issues/[id]/root-analysis。
// body：{ method, process, analyst, evidenceNote, causes }——分析方法（five_why（5Why（五问法））/fishbone
// （鱼骨图）/free（自由分析））、过程、分析人员、证据依据说明与根因条目清单（一个问题多条——domain-001
// 第 4 条；带 id 更新、不带 id 新增、清单外的删除，排序按清单顺序服务端赋值）。需 rectify.execute
// （无权 403、未登录 401——权限闸在取 body 之前）；仅 root_analysis（根因分析）阶段且 draft（草稿）/
// returned（已退回）可保存（submitted（待审批）与 approved（已批准）各拒——批准后锁定，domain-002 第 4 条）；
// 形状不合法、内容缺项各 400（可读原因）；问题不存在 404。保存记 root_analysis_saved 业务事件。
import { useDb } from '../../../../db'
import { RootCauseNotFound, RootCauseRejected, saveAnalysis } from '../../../../utils/root-cause-service'
import { domainResult } from '../../../../utils/http-errors'
import { requirePermission } from '../../../../utils/permission-service'

export default defineEventHandler(async (event) => {
  const id = Number(getRouterParam(event, 'id'))
  // 权限闸在取 body 之前（无权者不读请求体）
  const user = requirePermission(event, 'rectify.execute')
  const actor = { id: user.id, account: user.account, displayName: user.displayName }
  const body = await readBody<Record<string, unknown> | null>(event).catch(() => null)
  const input = body !== null && typeof body === 'object'
    ? {
        method: body.method,
        process: body.process,
        analyst: body.analyst,
        evidenceNote: body.evidenceNote,
        causes: body.causes,
      }
    : {}
  return domainResult(() => saveAnalysis(useDb(), actor, id, input, new Date().toISOString()), {
    rejected: RootCauseRejected,
    missing: RootCauseNotFound,
    missingMessage: `问题 ${getRouterParam(event, 'id') ?? id} 不存在`,
  })
})
