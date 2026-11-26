// 保存一项评估（工单 05，EXEC-06—EXEC-12）：PATCH /api/executions/[id]/assessments/[itemKey]。
// 请求体带 updated_revision（并发校验）与 checklist_version_id（版本校验——已换版提示重新载入）；
// 字段：结论（标准五态/内部三态分域）、不适用理由、实际评估日期、评估说明、参考文件及章节、审计行动、成熟度
// （人工档位＋支撑说明）、问题草稿补齐字段（工单 07——结论为不符合时自动派生/补齐草稿问题）。
// 仅该检查项的当前分工人可保存（他人含组长得 403）；路径参数含冒号与点，客户端须 encodeURIComponent。
import { readBody } from 'h3'
import { useDb } from '../../../../db'
import { saveAssessment } from '../../../../utils/execution-service'
import { badRequest } from '../../../../utils/http-errors'
import type { DraftIssuePatch } from '../../../../utils/submission-service'
import { executionResult, requireExecutionActor, requireExecutionId, requireItemKey } from '../../../../utils/execution-http'

export default defineEventHandler(async (event) => {
  const id = requireExecutionId(event)
  const itemKey = requireItemKey(event)
  const actor = requireExecutionActor(event)
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  if (!Number.isInteger(body.updatedRevision) || (body.updatedRevision as number) <= 0)
    throw badRequest('updated_revision 必填且是正整数（页面加载时的检查项修订号）')
  if (!Number.isInteger(body.checklistVersionId) || (body.checklistVersionId as number) <= 0)
    throw badRequest('checklist_version_id 必填且是正整数（页面加载时的实例版本标识）')
  return executionResult(() => saveAssessment(useDb(), actor, id, itemKey, {
    updatedRevision: body.updatedRevision as number,
    checklistVersionId: body.checklistVersionId as number,
    conclusion: body.conclusion,
    notApplicableReason: body.notApplicableReason,
    assessedOn: body.assessedOn,
    comment: body.comment,
    referenceDocuments: body.referenceDocuments,
    actions: body.actions,
    maturity: body.maturity,
    draftIssue: body.draftIssue as DraftIssuePatch | undefined,
  }, new Date().toISOString()))
})
