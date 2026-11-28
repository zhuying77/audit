// AR（审计报告）台账（任务维度，只读）：任务类型报告按任务＋修订号列出（编号〔＝name〕、状态、办结信息、
// 采用/问题/未实施计数与源比对提示），并附可起草任务清单（in_progress〔进行中〕/completed〔已完成〕任务
// 与其报告现状——起草向导的任务选择）。登录即可（只读）；起草与提交需 report.write（或任务组长）、
// 审核与办结需 report.review（页面按钮按权限显示）。
import { useDb } from '../../../db'
import { withMissingTableReason } from '../../../utils/http-errors'
import { listArDraftableTasks, listArReports } from '../../../utils/ar-report-service'

export default defineEventHandler(() => withMissingTableReason(() => ({
  reports: listArReports(useDb()),
  draftableTasks: listArDraftableTasks(useDb()),
})))
