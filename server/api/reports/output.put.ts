// 输出参数写入（D8——仓库首个配置写入口）：编辑 report_output 写新修订号（旧版自动转 historical〔历史〕
// ——照 app_setting 版本化惯例），修改记操作日志动作 config.update（对象＝配置编码，记在日志详情——
// 服务层 saveReportOutputSetting 落）。全局设置变化不自动改变已定稿报告（PDF-03——新报告创建时取快照，
// 工单 03 落地）。按人授权：需 report.template.manage——权限闸在取 body 之前。取值校验在服务层（400 可读）。
import { useDb } from '../../db'
import { requireReportActor } from '../../utils/report-http'
import { badRequest } from '../../utils/http-errors'
import { OutputSettingRejected, saveReportOutputSetting } from '../../utils/setting-service'

export default defineEventHandler(async (event) => {
  const actor = requireReportActor(event, 'report.template.manage')
  const body = await readBody<Record<string, unknown>>(event).catch(() => null) ?? {}
  try {
    // 兼容 { value: {...} } 包装与直接给取值对象两种形态（页面按直接对象提交）
    return saveReportOutputSetting(useDb(), actor, body.value ?? body, new Date().toISOString())
  } catch (error) {
    if (error instanceof OutputSettingRejected) throw badRequest(error.message)
    throw error
  }
})
