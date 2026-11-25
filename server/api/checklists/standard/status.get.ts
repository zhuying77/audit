// 标准检查单生成状态（M1（里程碑 1）工单 06）：已发布标准的分组数、已生成数、待生成或需更新数。
// 「需更新」用生成服务里同一个不写库的比较判断，不另写一套；登录即可（读接口）。
// 路由说明：/api/checklists/standard/… 是静态段，与参数段 /api/checklists/[id] 并存——
// 静态段优先匹配（端到端用例实证），不会被 [id] 接走。
import { withMissingTableReason } from '../../../utils/http-errors'
import { useDb } from '../../../db'
import { standardChecklistStatus } from '../../../utils/standard-checklist-service'

export default defineEventHandler(() => withMissingTableReason(() =>
  standardChecklistStatus(useDb())))
