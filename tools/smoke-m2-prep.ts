// 冒烟前置数据脚本（工单 05＋07 页面无头冒烟专用；不进测试基线）：向专属隔离库写入
// 「发布分册→标准检查单→批次审批发布→任务/成员/负责人→下发」的链条数据，
// 页面冒烟只驱动页面本身（队列、评估填写、自动保存、提交复核）。
// 运行：npx tsx tools/smoke-m2-prep.ts（连库经 DATABASE_URL 显式指向专属库 data/test-m2-smoke.db）
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import { appUser, checklist, organization, planChecklist } from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'

const dbUrl = process.env.DATABASE_URL
if (!dbUrl || !dbUrl.startsWith('data/test-')) {
  console.error('拒绝运行：DATABASE_URL 必须显式指向 data/test- 前缀的专属隔离库')
  process.exit(2)
}
// 存档目录同查（2026-11-26 险情后补：只查 DATABASE_URL 不够——importDocx 的存档根取 UPLOAD_DIR，
// 缺省时落到真实存档 data/uploads；冒烟/预置工具必须两个环境变量都显式指向 data/test- 前缀）
const uploadDir = process.env.UPLOAD_DIR
if (!uploadDir || !uploadDir.startsWith('data/test-')) {
  console.error('拒绝运行：UPLOAD_DIR 必须显式指向 data/test- 前缀的专属存档目录（不设会落到真实存档 data/uploads）')
  process.exit(2)
}
const db = useDb(dbUrl)
migrate(db, { migrationsFolder: join(process.cwd(), 'server/db/migrations') })
seed(db, '2026-11-25T00:00:00.000Z')

const userIdOf = (account: string) => {
  const row = db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
    .where(eq(appUser.account, account)).limit(1).all()[0]
  if (!row) throw new Error(`账号 ${account} 不存在`)
  return row
}
const admin = userIdOf('admin')
const ACTOR = { id: admin.id, account: 'admin', displayName: admin.display_name }
const shi = userIdOf('shiguoxiang')
const zhang = userIdOf('zhangzhiming')
const NOW = '2026-11-26T08:00:00.000Z'
const SHI = { id: shi.id, account: 'shiguoxiang', displayName: shi.display_name }
const ZHANG = { id: zhang.id, account: 'zhangzhiming', displayName: zhang.display_name }

async function main() {
  const docx = readFileSync(join(process.cwd(), 'materials/standards/ism-ed18-checklist/ism-org-en.docx'))
  const out = await importDocx('ism-org-en.docx', docx, ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: admin.id })
  publishStandardBatch(out.batchId!, {})
  syncStandardChecklists(db, ACTOR, NOW)

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（冒烟）' }, NOW).batchId
  const orgRow = db.select({ id: organization.id }).from(organization).where(eq(organization.code, 'NJFGS')).limit(1).all()[0]
  if (!orgRow) throw new Error('组织 NJFGS 不存在')
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（冒烟）', auditedUnitId: orgRow.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  const checklistIdOf = (code: string) => {
    const row = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()[0]
    if (!row) throw new Error(`检查单 ${code} 不存在`)
    return row.id
  }
  const cl11 = checklistIdOf('ORG 1.1')
  const cl12 = checklistIdOf('ORG 1.2')
  setPlanChecklists(db, ACTOR, e1, [{ checklistId: cl11 }, { checklistId: cl12 }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  const taskId = ensureTask(db, ACTOR, e1, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
  updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates: {} }, NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, e1)).orderBy(planChecklist.id).all()
  assignOwner(db, ACTOR, taskId, rows[0]!.id, SHI.id, NOW)
  assignOwner(db, ACTOR, taskId, rows[1]!.id, ZHANG.id, NOW)
  const outcome = dispatch(db, ACTOR, taskId, [rows[0]!.id, rows[1]!.id], NOW)
  console.log(`冒烟前置数据就绪：下发 ${outcome.dispatchedCount} 张（任务 ${taskId}）；负责人 史国向（ORG（组织）1.1，兼组长）、张志明（ORG（组织）1.2）`)
}

main().then(() => process.exit(0)).catch((error) => {
  console.error('冒烟前置数据失败：', error)
  process.exit(1)
})
