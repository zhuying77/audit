// 符合性报告演示数据充实（2026-11-30，用户指示「对符合性报告模块按同样要求评审与优化」）：
// 在计划与整改演示数据（tools/demo-plan-data.ts、tools/demo-rectify-data.ts）之上，按需求第 12 章把报告模块
// 三个菜单都需要看到的内容补齐——全部经服务层、按真实流程走，不直接写业务表：
//   ① 报告模板：符合性报告模板、任务审计报告模板各一，均已发布；
//   ② 注册期 RP-2025（2025-01-01 至 2026-12-31，目标版本取已发布的标准版本），公司信息按统一字段表填写；
//   ③ 符合性报告：第 1 修订已定稿（有效），随后新建第 2 修订草稿（正文从第 1 修订带入）——列表能看到「有效＋编辑中」；
//   ④ 任务审计报告：机务专项已办结（经一次退回重提）、保卫专项审核中、签派系统审计草稿（任务实施中）。
//
// 运行（仓库根目录，须先跑过 tools/init-standard-library.ts、tools/demo-plan-data.ts、tools/demo-rectify-data.ts）：
//   npx tsx tools/demo-report-data.ts
//   DATABASE_URL 与 UPLOAD_DIR 必须显式给出：同属演练（data/test- 前缀）或同属真实（./data/audit.db 与 ./data/uploads，
//   且另设 DEMO_ALLOW_REAL_DATA=1——须经用户确认）。已有注册期 RP-2025 即拒绝，不重复造数。
import { existsSync } from 'node:fs'
import { desc, eq } from 'drizzle-orm'
import { useDb } from '../server/db'
import { appUser, auditTask, registrationPeriod, standardVersion } from '../server/db/schema'
import { createReportTemplate, publishReportTemplate } from '../server/utils/report-template-service'
import { createRegistrationPeriod } from '../server/utils/registration-period-service'
import { createCrDraft, finalizeCrReport, getCrReportDetail, updateCrBody } from '../server/utils/cr-report-service'
import { createArDraft, getArReportDetail, reviewAr, submitArReview, updateArBody } from '../server/utils/ar-report-service'

// ---------- 运行保护（与其他演示脚本同一套） ----------
const strip = (value: string) => value.replace(/^\.\//, '')
const dbUrl = process.env.DATABASE_URL ? strip(process.env.DATABASE_URL) : ''
const uploadDir = process.env.UPLOAD_DIR ? strip(process.env.UPLOAD_DIR) : ''
const rehearsal = dbUrl.startsWith('data/test-') && uploadDir.startsWith('data/test-')
const real = process.env.DEMO_ALLOW_REAL_DATA === '1' && dbUrl === 'data/audit.db' && uploadDir === 'data/uploads'
if (!rehearsal && !real) {
  console.error('拒绝运行：DATABASE_URL 与 UPLOAD_DIR 必须显式给出，且同属演练（都指向 data/test- 前缀）'
    + '或同属真实（./data/audit.db 与 ./data/uploads，并另设 DEMO_ALLOW_REAL_DATA=1——须经用户确认）。')
  process.exit(2)
}
if (!existsSync('server/db/schema.ts')) {
  console.error('拒绝运行：请在仓库根目录运行（当前目录下找不到 server/db/schema.ts）。')
  process.exit(2)
}

const db = useDb(process.env.DATABASE_URL)
const mode = real ? '真实开发库' : '演练副本'
const log = (step: string, detail: string) => console.log(`[${mode}] ${step}：${detail}`)
function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

// 业务时钟：报告编制发生在今天（北京时间）上午，按步递增 1 分钟
let clock = Date.now() - 3 * 3_600_000
const tick = () => new Date((clock += 60_000)).toISOString()

const actorOf = (account: string) => {
  const row = db.select({ id: appUser.id, account: appUser.account, displayName: appUser.displayName, status: appUser.status })
    .from(appUser).where(eq(appUser.account, account)).limit(1).all()[0]
  expect(row && row.status === 'active', `账号 ${account} 不存在或不在用`)
  return { id: row.id, account: row.account, displayName: row.displayName ?? row.account }
}
const taskIdOf = (code: string) => {
  const row = db.select({ id: auditTask.id }).from(auditTask).where(eq(auditTask.code, code)).limit(1).all()[0]
  expect(row, `任务 ${code} 不存在——先跑 tools/demo-plan-data.ts 与 tools/demo-rectify-data.ts`)
  return row.id
}

async function main() {
  const existing = db.select({ id: registrationPeriod.id }).from(registrationPeriod).where(eq(registrationPeriod.code, 'RP-2025')).all()
  expect(existing.length === 0, '已有注册期 RP-2025——本脚本只跑一次，不重复造数')
  const ADMIN = actorOf('admin')
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)

  // ① 模板
  const crTpl = createReportTemplate(db, ADMIN, { reportType: 'conformance', name: '2026 年度符合性报告模板（参照 2025 年报告结构）', validationNote: '参照本地 2025 年报告样例整理章节，未经 IATA（国际航协）正式格式校验。' }, tick())
  publishReportTemplate(db, ADMIN, crTpl.templateId, tick())
  const arTpl = createReportTemplate(db, ADMIN, { reportType: 'task', name: '任务审计报告模板', validationNote: '按公司审计报告四章结构整理。' }, tick())
  publishReportTemplate(db, ADMIN, arTpl.templateId, tick())
  log('报告模板', `符合性报告模板 ${crTpl.code}、任务审计报告模板 ${arTpl.code} 已发布`)

  // ② 注册期
  const version = db.select({ id: standardVersion.id, code: standardVersion.code, status: standardVersion.status })
    .from(standardVersion).orderBy(desc(standardVersion.id)).all().find((v) => v.status === 'published')
  expect(version, '没有已发布的标准版本——先跑 tools/init-standard-library.ts')
  const period = createRegistrationPeriod(db, ADMIN, {
    code: 'RP-2025', name: '2025—2026 注册期', startsOn: '2025-01-01', endsOn: '2026-12-31', standardVersionId: version.id,
    companyInfo: {
      companyName: '中国邮政航空有限责任公司', companyNameEn: 'China Postal Airlines Co., Ltd.', airlineCode: 'CF / CYZ',
      address: '江苏省南京市江宁区禄口国际机场', contact: '运行质量审计部（演示）',
    },
  }, tick())
  const periodId = period.periodId
  log('注册期', `RP-2025（2025-01-01 至 2026-12-31，目标版本 ${version.code}）`)

  // ③ 符合性报告：第 1 修订定稿，第 2 修订草稿
  const r1 = createCrDraft(db, ADMIN, { periodId, templateId: crTpl.templateId, language: 'en', assessmentCutoffOn: today, name: 'IOSA Conformance Report 2026' }, tick())
  let d1 = getCrReportDetail(db, r1.reportId)
  updateCrBody(db, ADMIN, r1.reportId, {
    updatedRevision: d1.report.updatedRevision,
    declarationText: 'China Postal Airlines Co., Ltd. declares that the conformity information in this report reflects the internal audits performed during the registration period and is accurate to the best of our knowledge. (Demo)',
    overviewText: 'China Postal Airlines operates an all-cargo fleet from its main base in Nanjing, serving the domestic express mail network and regional international routes. (Demo)',
    fleet: ['B737-800BCF × 22', 'B757-200PCF × 8', 'B737-400F × 3'],
  }, tick())
  d1 = getCrReportDetail(db, r1.reportId)
  finalizeCrReport(db, ADMIN, r1.reportId, { updatedRevision: d1.report.updatedRevision }, tick())
  const r2 = createCrDraft(db, ADMIN, { periodId, templateId: crTpl.templateId, language: 'en', assessmentCutoffOn: today, name: 'IOSA Conformance Report 2026（Rev 2）' }, tick())
  log('符合性报告', `第 1 修订已定稿（有效）；第 2 修订草稿编辑中（报告标识 ${r2.reportId}，正文从第 1 修订带入）`)

  // ④ 任务审计报告
  const WANG_LU = actorOf('wanglu'); const GUO_HUA = actorOf('guohua'); const CHEN = actorOf('chenwenxuan')
  const body = (id: number, texts: { overview: string; quality: string; execution: string; followUp: string }, actor = ADMIN) => {
    const d = getArReportDetail(db, id)
    updateArBody(db, actor, id, {
      updatedRevision: d.report.updatedRevision,
      overviewText: texts.overview, qualityText: texts.quality, executionText: texts.execution, followUpText: texts.followUp,
    }, tick())
  }
  const jw = createArDraft(db, WANG_LU, { taskId: taskIdOf('AP-2026-009'), templateId: arTpl.templateId, language: 'zh' }, tick())
  body(jw.reportId, {
    overview: '依据公司年度质量审计计划及三季度维修差错趋势，于 2026 年 10 月 19—23 日对机务工程部开展维修质量专项审计，审计组长王璐。',
    quality: '维修质量管理体系总体健全，工卡与放行流程执行较好；必检项目复核签字与维修记录保存清单存在薄弱点。',
    execution: '实施检查单 2 张，全部完成并复核；发现问题 5 项（发现项 4、观察项 1），其中 1 项已验证关闭，1 项观察项不整改关闭。',
    followUp: '持续关注放行检查单修订与夜班检验员配置；跟踪逾期问题的延期审批。',
  }, WANG_LU)
  submitArReview(db, WANG_LU, jw.reportId, tick())
  reviewAr(db, ADMIN, jw.reportId, { decision: 'return', comment: '执行情况请写明各检查单的完成日期。' }, tick())
  body(jw.reportId, {
    overview: '依据公司年度质量审计计划及三季度维修差错趋势，于 2026 年 10 月 19—23 日对机务工程部开展维修质量专项审计，审计组长王璐。',
    quality: '维修质量管理体系总体健全，工卡与放行流程执行较好；必检项目复核签字与维修记录保存清单存在薄弱点。',
    execution: '实施检查单 2 张（MNT 1.11、MNT 1.12，均于 10 月 20 日完成评估、10 月 23 日复核通过）；发现问题 5 项（发现项 4、观察项 1），其中 1 项已验证关闭，1 项观察项不整改关闭。',
    followUp: '持续关注放行检查单修订与夜班检验员配置；跟踪逾期问题的延期审批。',
  }, WANG_LU)
  submitArReview(db, WANG_LU, jw.reportId, tick())
  reviewAr(db, ADMIN, jw.reportId, { decision: 'pass', comment: '同意办结。' }, tick())

  const bw = createArDraft(db, GUO_HUA, { taskId: taskIdOf('AP-2026-010'), templateId: arTpl.templateId, language: 'zh' }, tick())
  body(bw.reportId, {
    overview: '冬航季开始前，于 2026 年 11 月 16—20 日对保卫部开展航空安保管理专项审计，审计组长郭华。',
    quality: '安保培训与证件管理制度齐全，执行环节的记录完整性有待加强。',
    execution: '实施检查单 2 张，全部完成并复核；发现问题 5 项（发现项 4、观察项 1），目前处于确认与根因分析阶段。',
    followUp: '关注控制区通行证注销与安保检查问题复查机制的建立。',
  }, GUO_HUA)
  submitArReview(db, GUO_HUA, bw.reportId, tick())

  const dsp = createArDraft(db, CHEN, { taskId: taskIdOf('AP-2026-004'), templateId: arTpl.templateId, language: 'zh' }, tick())
  log('审计报告', `${jw.number} 已办结（经一次退回重提）；${bw.number} 审核中；${dsp.number} 草稿（签派审计进行中，未实施范围单独列示）`)
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(`[${mode}] 报告演示数据失败：`, error instanceof Error ? error.message : error)
  process.exit(1)
})
