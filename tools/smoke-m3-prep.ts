// 冒烟前置数据脚本（M3（里程碑 3，整改闭环）工单 01「不符合项台账」、工单 02「现场问题确认单」与
// 工单 03「期限计算与延期」无头冒烟专用；不进测试基线）：
// 向专属隔离库写入「发布分册→标准检查单→批次审批发布→任务/成员/负责人→下发→填写→提交入账」的链条数据，
// 产出两条已入账问题（第一条的源评估结论已翻转——台账差异标记用；第二条保持待确认——受控撤销用）。
// 工单 02 起加参数 --with-confirmation：再产出第三条已入账问题，并把它的确认单在脚本里走到签认生效
//（编制→受控补充→上传附件→提交核对→核对退回→补充重提→核对通过→签认生效；问题转 root_analysis（根因分析），
// 生效事务同刻落期限三列与计算依据快照——工单 03 已接入），供台账页「确认单」区块与状态翻转展示用。
// 工单 03 起加参数 --with-extension（隐含 --with-confirmation）：对第三条问题再走一次「申请延期→单位领导批准」，
// 产出带期限与一次已批准延期的问题，供整改办理页的期限区块（对照快照工作日清单核对届满日）与延期历史展示用。
// 运行：npx tsx tools/smoke-m3-prep.ts [--with-confirmation] [--with-extension]（连库经 DATABASE_URL 显式指向专属库
// data/test-m3-smoke.db；存档目录同查 UPLOAD_DIR——两个环境变量都显式指向 data/test- 前缀，写法照 tools/smoke-m2-prep.ts）
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { asc, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, auditPlanEntry, checklist, checklistExecution, issue, organization, planChecklist,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { saveAssessment } from '../server/utils/execution-service'
import { submit } from '../server/utils/submission-service'
import {
  checkConfirmation, createConfirmation, signConfirmation, submitConfirmation, updateContent,
  uploadConfirmationAttachment,
} from '../server/utils/confirmation-service'
import { approve, request } from '../server/utils/extension-service'

const WITH_CONFIRMATION = process.argv.includes('--with-confirmation') || process.argv.includes('--with-extension')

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
const ACTOR = { id: admin.id, account: 'admin', displayName: admin.displayName }
const shi = userIdOf('shiguoxiang')
const SHI = { id: shi.id, account: 'shiguoxiang', displayName: shi.displayName }
const NOW = '2026-11-26T08:00:00.000Z'

async function main() {
  const docx = readFileSync(join(process.cwd(), 'materials/standards/ism-ed18-checklist/ism-org-en.docx'))
  const out = await importDocx('ism-org-en.docx', docx, ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: admin.id })
  publishStandardBatch(out.batchId!, {})
  syncStandardChecklists(db, ACTOR, NOW)

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（台账冒烟）' }, NOW).batchId
  const orgRow = db.select({ id: organization.id }).from(organization).where(eq(organization.code, 'NJFGS')).limit(1).all()[0]
  if (!orgRow) throw new Error('组织 NJFGS 不存在')
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（台账冒烟）', auditedUnitId: orgRow.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  const checklistIdOf = (code: string) => {
    const row = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()[0]
    if (!row) throw new Error(`检查单 ${code} 不存在`)
    return row.id
  }
  setPlanChecklists(db, ACTOR, e1, [{ checklistId: checklistIdOf('ORG 1.1') }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  const taskId = ensureTask(db, ACTOR, e1, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id], NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, e1)).orderBy(asc(planChecklist.id)).all()
  updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates: { [String(rows[0]!.id)]: '2027-11-20' } }, NOW)
  assignOwner(db, ACTOR, taskId, rows[0]!.id, SHI.id, NOW)
  const outcome = dispatch(db, ACTOR, taskId, [rows[0]!.id], NOW)
  const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, rows[0]!.id)).limit(1).all()
  if (!execution) throw new Error('没有实例')

  // 填写：前两或三个检查项定为不符合（草稿资料齐全），其余符合——提交后入账对应数量的问题
  const problemCount = WITH_CONFIRMATION ? 3 : 2
  const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
  for (const [index, item] of items.entries()) {
    const isProblem = index < problemCount
    saveAssessment(db, SHI, execution.id, item.itemKey, {
      updatedRevision: item.updatedRevision,
      checklistVersionId: execution.checklistVersionId,
      conclusion: isProblem ? 'documented_only' : 'documented_implemented',
      assessedOn: '2027-11-20',
      ...(isProblem
        ? { draftIssue: { fact: `冒烟用不符合事实（第 ${index + 1} 项）：手册已更新但现场作业指导书未同步。`, severity: index === 0 ? 2 : 4, likelihood: index === 0 ? 3 : 5, departmentId: orgRow.id, responsiblePersonId: SHI.id } }
        : {}),
    }, NOW)
  }
  const submitted = submit(db, SHI, execution.id, NOW)
  if (submitted.registeredIssues.length !== problemCount) throw new Error(`入账问题数不对：${submitted.registeredIssues.length}`)

  // 第一条的源评估结论翻转为符合（直改评估行构造 M2（里程碑 2，计划与执行）D21 场景）——台账差异标记用
  const first = db.select().from(issue).where(eq(issue.number, submitted.registeredIssues[0]!.number)).limit(1).all()[0]!
  db.update(assessment).set({ conclusion: 'documented_implemented' }).where(eq(assessment.id, first.assessmentId)).run()

  // --with-confirmation：第三条的确认单在脚本里走到签认生效（工单 02 冒烟——台账页「确认单」区块与状态翻转展示用）。
  // 生效事务同刻落期限三列（工单 03 真实现）：生效日＝中国时区 2026-11-26（周四）→ 起算 11-27（周五）、
  // 手工重算工作日 27、30、12-01..04、12-07..10——届满 2026-12-10（11/12 月无例外日，纯周末规则）
  if (WITH_CONFIRMATION) {
    const third = db.select().from(issue).where(eq(issue.number, submitted.registeredIssues[2]!.number)).limit(1).all()[0]!
    const created = createConfirmation(db, ACTOR, third.id, NOW)
    updateContent(db, ACTOR, third.id, { fact: '冒烟第三项（补充后）：手册与作业指导书均已更新，残留一处签署缺失。' }, NOW)
    uploadConfirmationAttachment(db, ACTOR, third.id, {
      originalName: '冒烟依据附件.txt', mediaType: 'text/plain',
      data: Buffer.from('冒烟用确认单依据附件：现场照片清单。', 'utf8'),
    }, NOW)
    submitConfirmation(db, ACTOR, third.id, NOW)
    checkConfirmation(db, ACTOR, third.id, { decision: 'return', comment: '冒烟退回：补一句影响范围说明。' }, NOW)
    updateContent(db, ACTOR, third.id, { fact: '冒烟第三项（重提）：手册与作业指导书均已更新，残留一处签署缺失；影响限于南京基地一处。' }, NOW)
    submitConfirmation(db, ACTOR, third.id, NOW)
    checkConfirmation(db, ACTOR, third.id, { decision: 'pass' }, NOW)
    signConfirmation(db, ACTOR, third.id, { comment: '冒烟签认：同意，按确认事实执行整改。' }, NOW)
    const [signedIssue] = db.select().from(issue).where(eq(issue.id, third.id)).limit(1).all()
    if (signedIssue!.status !== 'root_analysis' || signedIssue!.dueOn !== '2026-12-10' || signedIssue!.originalDueOn !== '2026-12-10')
      throw new Error(`确认单生效后问题状态或期限不对：status=${signedIssue!.status} dueOn=${signedIssue!.dueOn}`)
    console.log(`  确认单生效用（已转根因分析、期限 2026-12-10）：${third.number}（确认单 ${created.number}）`)

    // --with-extension（工单 03 冒烟）：对第三条问题走一次「申请延期→单位领导批准」——
    // 当前期限 2026-12-10 → 批准延至 2026-12-31（初始期限保持 2026-12-10，延期历史留旧值与新值）
    if (process.argv.includes('--with-extension')) {
      const requested = request(db, ACTOR, third.id, { requestedDueOn: '2026-12-31', reason: '冒烟延期：备件到货延期，需顺延整改完成日期。' }, NOW)
      approve(db, ACTOR, requested.extensionId, { comment: '冒烟批准：情况属实，同意顺延。' }, NOW)
      const [extended] = db.select().from(issue).where(eq(issue.id, third.id)).limit(1).all()
      if (extended!.dueOn !== '2026-12-31' || extended!.originalDueOn !== '2026-12-10')
        throw new Error(`延期批准后期限不对：dueOn=${extended!.dueOn} originalDueOn=${extended!.originalDueOn}`)
      console.log(`  延期链用（当前期限 2026-12-31、初始期限 2026-12-10、延期历史 1 条已批准）：${third.number}`)
    }
  }
  const [entry] = db.select({ code: auditPlanEntry.code }).from(auditPlanEntry).where(eq(auditPlanEntry.id, e1)).limit(1).all()
  console.log(`冒烟前置数据就绪：下发 ${outcome.dispatchedCount} 张（任务 ${taskId}、条目 ${entry?.code}）；入账问题 ${submitted.registeredIssues.length} 条——`)
  console.log(`  差异标记用（源评估已翻转）：${submitted.registeredIssues[0]!.number}`)
  console.log(`  受控撤销用（待确认）：${submitted.registeredIssues[1]!.number}`)
}

main().then(() => process.exit(0)).catch((error) => {
  console.error('冒烟前置数据失败：', error)
  process.exit(1)
})
