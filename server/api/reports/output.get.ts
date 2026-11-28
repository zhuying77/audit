// 输出参数读取（D8）：当前生效的 report_output 取值（字体清单、水印四参、页面参数）与修订号。
// 登录即可（只读）；没有生效版本或取值坏时 value 为 null（页面如实显示「未装入配置」——不伪造默认值）。
// 另带该配置的版本清单（修订号与状态——照 setting-service 的只读惯例，页面显示历史沿革提示）。
import { desc, eq } from 'drizzle-orm'
import { useDb } from '../../db'
import { appSetting } from '../../db/schema'
import { withMissingTableReason } from '../../utils/http-errors'
import { readReportOutputSetting, REPORT_OUTPUT_CODE } from '../../utils/setting-service'

export default defineEventHandler(() => withMissingTableReason(() => {
  const db = useDb()
  const revisions = db.select({ revisionNo: appSetting.revisionNo, status: appSetting.status, createdAt: appSetting.createdAt })
    .from(appSetting).where(eq(appSetting.code, REPORT_OUTPUT_CODE))
    .orderBy(desc(appSetting.revisionNo)).all()
  const active = revisions.find((r) => r.status === 'active') ?? null
  return {
    current: readReportOutputSetting(db),
    revisions,
    hasActive: active !== null,
  }
}))
